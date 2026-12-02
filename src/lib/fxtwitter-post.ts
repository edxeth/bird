/**
 * Maps FxTwitter API v2 post objects (https://api.fxtwitter.com/2/status/{id} and the posts inside conversation and
 * timeline responses) to bird's TweetData. The input is untrusted JSON: a field of the wrong type counts as missing.
 */
import type { TweetData, TweetMedia } from './twitter-client-types.js';
import { renderContentState } from './twitter-client-utils.js';

/** An FxTwitter post object as FxTwitter sent it; --json-full puts it in `_raw`. Its shape differs from GraphQL's. */
export type FxRawPost = Readonly<Record<string, unknown>>;

/** A post read from FxTwitter. */
export type FxTweetData = TweetData<FxRawPost>;

/** Options for mapping one FxTwitter post. */
export interface FxPostMapOptions {
  /** Levels of quoted posts to map (0: none). */
  quoteDepth: number;
  /** Keep the FxTwitter post object in `_raw`. */
  includeRaw?: boolean;
}

/** `value` as a JSON object, or undefined when it is not one. */
export function asRecord(value: unknown): FxRawPost | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as FxRawPost) // SAFETY: a non-null, non-array object; every field is read as unknown and checked.
    : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function asDimension(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function bestMp4Url(item: FxRawPost): string | undefined {
  const formats = Array.isArray(item.formats) ? item.formats : [];
  const mp4s = formats.flatMap((entry) => {
    const format = asRecord(entry);
    const url = asNonEmptyString(format?.url);
    if (!format || !url || format.container !== 'mp4') {
      return [];
    }
    const bitrate = typeof format.bitrate === 'number' && Number.isFinite(format.bitrate) ? format.bitrate : -1;
    return [{ url, bitrate }];
  });
  mp4s.sort((a, b) => b.bitrate - a.bitrate);
  return mp4s[0]?.url ?? asNonEmptyString(item.url);
}

/** media.all entries: photos keep their URL; videos and GIFs get the thumbnail as url and the best mp4 as videoUrl. */
function mapMedia(media: unknown): TweetMedia[] | undefined {
  const all = asRecord(media)?.all;
  if (!Array.isArray(all)) {
    return undefined;
  }
  const mapped = all.flatMap((entry): TweetMedia[] => {
    const item = asRecord(entry);
    const url = asNonEmptyString(item?.url);
    if (!item || !url) {
      return [];
    }
    const size = { width: asDimension(item.width), height: asDimension(item.height) };
    const dimensions = size.width && size.height ? size : {};
    if (item.type === 'photo') {
      return [{ type: 'photo', url, ...dimensions }];
    }
    if (item.type !== 'video' && item.type !== 'gif') {
      return [];
    }
    const mediaItem: TweetMedia = {
      type: item.type === 'gif' ? 'animated_gif' : 'video',
      url: asNonEmptyString(item.thumbnail_url) ?? url,
      ...dimensions,
    };
    const videoUrl = bestMp4Url(item);
    if (videoUrl) {
      mediaItem.videoUrl = videoUrl;
    }
    if (typeof item.duration === 'number' && Number.isFinite(item.duration) && item.duration >= 0) {
      mediaItem.durationMs = Math.round(item.duration * 1000);
    }
    return [mediaItem];
  });
  return mapped.length > 0 ? mapped : undefined;
}

function asInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

/** Draft.js blocks with a string type and text; entity ranges with integer key, offset and length. */
function parseArticleBlocks(blocks: unknown[]) {
  return blocks.flatMap((entry) => {
    const block = asRecord(entry);
    const type = asString(block?.type);
    const text = asString(block?.text);
    if (!block || type === undefined || text === undefined) {
      return [];
    }
    const ranges = Array.isArray(block.entityRanges) ? block.entityRanges : [];
    const entityRanges = ranges.flatMap((rangeEntry) => {
      const range = asRecord(rangeEntry);
      const key = asInteger(range?.key);
      const offset = asInteger(range?.offset);
      const length = asInteger(range?.length);
      return key === undefined || offset === undefined || length === undefined ? [] : [{ key, offset, length }];
    });
    return [{ key: asString(block.key) ?? '', type, text, entityRanges }];
  });
}

/** Draft.js entityMap (FxTwitter sends a list of { key, value }) with the fields the renderer reads. */
function parseArticleEntities(entityMap: unknown) {
  const entries = Array.isArray(entityMap) ? entityMap : [];
  return entries.flatMap((entry) => {
    const record = asRecord(entry);
    const value = asRecord(record?.value);
    const key = asString(record?.key);
    const type = asString(value?.type);
    if (!value || key === undefined || type === undefined) {
      return [];
    }
    const data = asRecord(value.data);
    return [
      {
        key,
        value: {
          type,
          mutability: asString(value.mutability) ?? '',
          data: {
            markdown: asString(data?.markdown),
            url: asString(data?.url),
            tweetId: asString(data?.tweetId),
          },
        },
      },
    ];
  });
}

/** The article as text: its title, then its Draft.js body rendered like the cookies backend renders it. */
function articleText(article: FxRawPost, title: string): string | undefined {
  const content = asRecord(article.content);
  if (!content || !Array.isArray(content.blocks)) {
    return undefined;
  }
  const body = renderContentState({
    blocks: parseArticleBlocks(content.blocks),
    entityMap: parseArticleEntities(content.entityMap),
  });
  if (!body) {
    return undefined;
  }
  return body.startsWith(title) ? body : `${title}\n\n${body}`;
}

/**
 * Maps an FxTwitter post object to TweetData, or undefined when it is not a readable post (a tombstone, or no id or
 * author). `text` is FxTwitter's text: t.co links are already expanded and media links removed. A post that replies to
 * nothing is its own conversation root; for replies the conversation is unknown here (see the conversation reader).
 */
export function mapFxPost(value: unknown, options: FxPostMapOptions): FxTweetData | undefined {
  const post = asRecord(value);
  const author = asRecord(post?.author);
  const id = asNonEmptyString(post?.id);
  const username = asNonEmptyString(author?.screen_name);
  if (!post || !author || !id || !username || (post.type !== undefined && post.type !== 'status')) {
    return undefined;
  }

  const replyingTo = asRecord(post.replying_to);
  const inReplyToStatusId = asNonEmptyString(replyingTo?.status);
  const article = asRecord(post.article);
  const articleTitle = asNonEmptyString(article?.title);

  const tweet: FxTweetData = {
    id,
    text: (article && articleTitle ? articleText(article, articleTitle) : undefined) ?? asString(post.text) ?? '',
    author: { username, name: asNonEmptyString(author.name) ?? username },
    authorId: asNonEmptyString(author.id),
    createdAt: asNonEmptyString(post.created_at),
    replyCount: asCount(post.replies),
    retweetCount: asCount(post.reposts),
    likeCount: asCount(post.likes),
    quoteCount: asCount(post.quotes),
    viewCount: asCount(post.views),
    conversationId: inReplyToStatusId ? undefined : id,
    inReplyToStatusId,
    media: mapMedia(post.media),
  };
  if (article && articleTitle) {
    const previewText = asNonEmptyString(article.preview_text);
    tweet.article = previewText ? { title: articleTitle, previewText } : { title: articleTitle };
  }
  if (options.quoteDepth > 0 && post.quote !== undefined && post.quote !== null) {
    tweet.quotedTweet = mapFxPost(post.quote, { ...options, quoteDepth: options.quoteDepth - 1 });
  }
  if (options.includeRaw) {
    tweet._raw = post;
  }
  return tweet;
}
