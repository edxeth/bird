import { describe, expect, it } from 'vitest';
import { FxTwitterClient } from '../src/lib/fxtwitter-client.js';
import { fakeFxFetch, fxFixture } from './fxtwitter-fake.js';

const ROOT_ID = '2126342689159344501';
const FOLLOW_UP_ID = '2126342727529074950';
const ok = (body: unknown) => ({ status: 200, body });

function client(routes: Parameters<typeof fakeFxFetch>[0], quoteDepth = 1) {
  const fake = fakeFxFetch(routes);
  const sleeps: number[] = [];
  const fx = new FxTwitterClient({
    fetch: fake.fetch,
    quoteDepth,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { fx, requests: fake.requests, sleeps };
}

describe('FxTwitterClient.getTweet', () => {
  // Requirement: read maps /2/status/{id} to TweetData, with view and quote counts and media.
  it('maps a post with counts, video and author', async () => {
    const { fx } = client({ [`/2/status/${ROOT_ID}`]: ok(fxFixture('status-v2.json')) });
    const result = await fx.getTweet(ROOT_ID);
    expect(result.success).toBe(true);
    expect(result.tweet).toMatchObject({
      id: ROOT_ID,
      text: 'introducing rsrc\n\nlet your agents read x, reddit, and 5 other sites web search misses\n\nfree and open source. cli + agent skill',
      author: { username: 'samuelxzhang', name: 'Samuel Zhang' },
      authorId: '1685436190621634560',
      createdAt: 'Fri Nov 27 15:49:37 +0000 2026',
      likeCount: 1632,
      retweetCount: 77,
      replyCount: 62,
      quoteCount: 18,
      viewCount: 114165,
      conversationId: ROOT_ID,
    });
    expect(result.tweet?.inReplyToStatusId).toBeUndefined();
    expect(result.tweet?.media).toEqual([
      {
        type: 'video',
        url: 'https://pbs.twimg.com/amplify_video_thumb/2126342672277241856/img/A2neA1aAKZZXJ34R.jpg',
        videoUrl:
          'https://video.twimg.com/amplify_video/2126342672277241856/vid/avc1/1280x720/UY-b10fzzj8PLfC5.mp4?tag=29',
        durationMs: 24298,
        width: 1280,
        height: 720,
      },
    ]);
    expect(result.tweet?._raw).toBeUndefined();
  });

  // Requirement: no login and no personal data; FxTwitter needs a User-Agent.
  it('sends a bird User-Agent and no cookies to api.fxtwitter.com', async () => {
    const { fx, requests } = client({ [`/2/status/${ROOT_ID}`]: ok(fxFixture('status-v2.json')) });
    await fx.getTweet(ROOT_ID);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(`https://api.fxtwitter.com/2/status/${ROOT_ID}`);
    expect(requests[0]?.headers['user-agent']).toMatch(/^bird\/\S+ \(\+https:\/\/github\.com\/steipete\/bird\)$/);
    expect(Object.keys(requests[0]?.headers ?? {}).map((key) => key.toLowerCase())).not.toContain('cookie');
  });

  // Requirement: --json-full puts the FxTwitter post object in _raw.
  it('keeps the FxTwitter post object in _raw with includeRaw', async () => {
    const body = fxFixture('status-v2.json');
    const { fx } = client({ [`/2/status/${ROOT_ID}`]: ok(body) });
    const result = await fx.getTweet(ROOT_ID, { includeRaw: true });
    expect(result.tweet?._raw).toEqual(body.status);
  });

  it('maps the quoted post, down to quoteDepth', async () => {
    const routes = { '/2/status/2127152777759723753': ok(fxFixture('status-v2-quote.json')) };
    const deep = await client(routes, 1).fx.getTweet('2127152777759723753');
    expect(deep.tweet?.quotedTweet).toMatchObject({ id: ROOT_ID, viewCount: 114168 });
    const flat = await client(routes, 0).fx.getTweet('2127152777759723753');
    expect(flat.tweet?.quotedTweet).toBeUndefined();
  });

  // FxTwitter removes a media link from text, so a photo-only post has empty text; it is still a post.
  it('maps a photo-only post with empty text', async () => {
    const { fx } = client({ '/2/status/1964084223871971826': ok(fxFixture('status-v2-photo-only.json')) });
    const result = await fx.getTweet('1964084223871971826');
    expect(result.tweet?.text).toBe('');
    expect(result.tweet?.media).toEqual([
      { type: 'photo', url: 'https://pbs.twimg.com/media/G0HULMeWMAA-IGM.png?name=orig', width: 736, height: 515 },
    ]);
  });

  // Articles: the text is the title and the Draft.js body, as with the cookies backend, not the article link.
  it('renders an X Article body', async () => {
    const { fx } = client({ '/2/status/2115492459862257788': ok(fxFixture('status-article.trimmed.json')) });
    const result = await fx.getTweet('2115492459862257788');
    const title =
      'X Launches Elections Portal for Tracking 2026 US Midterm Polls, Forecasts, Results & Live Discussion';
    expect(result.tweet?.article?.title).toBe(title);
    expect(result.tweet?.text.startsWith(`${title}\n\nBuilt with nonpartisan data`)).toBe(true);
    expect(result.tweet?.text).toContain('# Key Features');
    expect(result.tweet?.text).toContain('[Decision Desk HQ](https://x.com/DecisionDeskHQ)');
  });

  // Requirement: FxTwitter errors become bird errors naming the operation and the ID.
  it.each([
    [404, 'err-status-notfound.json', 'FxTwitter found no post 123 (HTTP 404)'],
    [400, 'err-status-badid.json', 'FxTwitter rejected the request for post 123 (HTTP 400): id: tweet ID must be'],
    [503, 'search-503.json', 'FxTwitter cannot serve post 123 right now (HTTP 503): X/Twitter search is unavailable'],
    [429, { code: 429 }, 'FxTwitter rate limit reached while reading post 123 (HTTP 429'],
  ])('reports HTTP %i naming the post', async (status, body, message) => {
    const { fx } = client({ '/2/status/123': { status, body: typeof body === 'string' ? fxFixture(body) : body } });
    const result = await fx.getTweet('123');
    expect(result.success).toBe(false);
    expect(result.error).toContain(message);
  });

  // Review F5: FxTwitter requests never follow a redirect (it could lead to x.com); a redirect is an error.
  it('does not follow a redirect and names its origin', async () => {
    const { fx, requests } = client({
      '/2/status/123': { status: 302, body: {}, headers: { location: 'https://x.com/i/status/123' } },
    });
    expect(await fx.getTweet('123')).toEqual({
      success: false,
      error:
        'FxTwitter redirected the request for post 123 to https://x.com (HTTP 302); bird does not follow redirects from FxTwitter',
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.redirect).toBe('manual');
  });

  it('reports a network failure naming the post', async () => {
    const { fx } = client({ '/2/status/123': new Error('getaddrinfo ENOTFOUND') });
    expect(await fx.getTweet('123')).toEqual({
      success: false,
      error: 'FxTwitter request for post 123 failed: getaddrinfo ENOTFOUND',
    });
  });
});

describe('FxTwitterClient conversations', () => {
  // Requirement (review F1): thread = the whole conversation, also when opened at a reply: bird reads the root's
  // /2/conversation, so other people's replies to the root are included, not only the reply's own branch.
  it("thread opened at a reply contains other people's replies to the root", async () => {
    const rootPage = fxFixture('conversation-v2.trimmed.json');
    const { fx, requests } = client({
      [`/2/conversation/${FOLLOW_UP_ID}`]: ok(fxFixture('conversation-v2-reply.json')),
      [`/2/conversation/${ROOT_ID}`]: ok(rootPage),
    });
    const result = await fx.getThread(FOLLOW_UP_ID);
    expect(result.success).toBe(true);
    expect(result.tweets?.map((tweet) => tweet.id)).toEqual([
      ROOT_ID,
      FOLLOW_UP_ID,
      '2126352979976683634',
      '2126387036609519844',
      '2126488018726826421',
      '2126491807391621553',
    ]);
    expect(result.tweets?.[1]).toMatchObject({
      text: 'https://github.com/SamuelZ12/research-sources',
      inReplyToStatusId: ROOT_ID,
    });
    expect(new Set(result.tweets?.map((tweet) => tweet.conversationId))).toEqual(new Set([ROOT_ID]));
    // The cursor continues the root's conversation.
    expect(result.success && result.nextCursor).toBe((rootPage.cursor as { bottom: string }).bottom);
    expect(requests.map((request) => request.url)).toEqual([
      `https://api.fxtwitter.com/2/conversation/${FOLLOW_UP_ID}`,
      `https://api.fxtwitter.com/2/conversation/${ROOT_ID}`,
    ]);
  });

  // Review F1: a thread resumed at a reply continues the root's conversation from the cursor, without the posts above.
  it('thread resumed at a reply reads the root conversation from the cursor', async () => {
    const { fx, requests } = client({
      [`/2/conversation/${FOLLOW_UP_ID}`]: ok(fxFixture('conversation-v2-reply.json')),
      [`/2/conversation/${ROOT_ID}?cursor=c1`]: ok(fxFixture('conversation-v2.trimmed.json')),
    });
    const result = await fx.getThreadPaged(FOLLOW_UP_ID, { cursor: 'c1', maxPages: 1 });
    expect(result.tweets?.map((tweet) => tweet.id)).toEqual([
      '2126352979976683634',
      '2126387036609519844',
      '2126488018726826421',
      '2126491807391621553',
    ]);
    expect(requests.map((request) => request.url)).toEqual([
      `https://api.fxtwitter.com/2/conversation/${FOLLOW_UP_ID}`,
      `https://api.fxtwitter.com/2/conversation/${ROOT_ID}?cursor=c1`,
    ]);
  });

  it('thread of a root lists the root and every reply, oldest first, with the next cursor', async () => {
    const page = fxFixture('conversation-v2.trimmed.json');
    const { fx } = client({ [`/2/conversation/${ROOT_ID}`]: ok(page) });
    const result = await fx.getThread(ROOT_ID);
    expect(result.tweets?.map((tweet) => tweet.id)).toEqual([
      ROOT_ID,
      '2126352979976683634',
      '2126387036609519844',
      '2126488018726826421',
      '2126491807391621553',
    ]);
    expect(result.success && result.nextCursor).toBe((page.cursor as { bottom: string }).bottom);
    expect(result.partialConversation).toBeUndefined();
  });

  // Requirement: replies = direct replies, as the cookies backend filters them; a page without replies ends the read;
  // a read that ends with fewer direct replies than the post's count is marked (review F2: direct, not nested).
  it('replies keeps direct replies, stops at an empty page and marks a cut conversation', async () => {
    const page1 = fxFixture('conversation-v2.trimmed.json');
    const cursor1 = (page1.cursor as { bottom: string }).bottom;
    const page2 = { ...page1, replies: [], cursor: { bottom: 'next-empty' } };
    const { fx, requests, sleeps } = client({
      [`/2/conversation/${ROOT_ID}`]: ok(page1),
      [`/2/conversation/${ROOT_ID}?cursor=${encodeURIComponent(cursor1)}`]: ok(page2),
    });
    const result = await fx.getRepliesPaged(ROOT_ID, { pageDelayMs: 5 });
    expect(result.success).toBe(true);
    expect(result.tweets?.map((tweet) => tweet.id)).toEqual([
      '2126387036609519844',
      '2126488018726826421',
      '2126352979976683634',
    ]);
    expect(result.success && result.nextCursor).toBeUndefined();
    expect(result.partialConversation).toEqual({ kind: 'fewer-replies', postId: ROOT_ID, received: 3, expected: 62 });
    expect(requests).toHaveLength(2);
    expect(sleeps).toEqual([5]);
  });

  // Requirement: replies without paging flags reads one page of direct replies and returns the cursor to continue.
  it('replies reads one page of direct replies with the next cursor', async () => {
    const page = fxFixture('conversation-v2.trimmed.json');
    const { fx, requests } = client({ [`/2/conversation/${ROOT_ID}`]: ok(page) });
    const result = await fx.getReplies(ROOT_ID);
    expect(result.tweets?.map((tweet) => tweet.id)).toEqual([
      '2126387036609519844',
      '2126488018726826421',
      '2126352979976683634',
    ]);
    expect(result.success && result.nextCursor).toBe((page.cursor as { bottom: string }).bottom);
    expect(requests).toHaveLength(1);
  });

  // Review F2: nested replies do not count toward the post's reply count; any shortfall is reported, not only < 50%.
  const post = (id: string, parent: string | null, replies = 0) => ({
    type: 'status',
    id,
    text: 'post',
    author: { screen_name: 'alice' },
    replies,
    replying_to: parent ? { status: parent } : null,
  });
  it.each([
    ['one direct and one nested reply of 4', [post('2', '1'), post('3', '2')], { received: 1, expected: 4 }],
    ['two direct replies of 4', [post('2', '1'), post('3', '1')], { received: 2, expected: 4 }],
    ['all direct replies of 2', [post('2', '1'), post('3', '1')], undefined],
  ])('marks an ended read with %s', async (_name, replies, shortfall) => {
    const focal = post('1', null, shortfall?.expected ?? 2);
    const { fx } = client({ '/2/conversation/1': ok({ code: 200, status: focal, thread: [focal], replies }) });
    for (const result of [
      await fx.getRepliesPaged('1', { pageDelayMs: 0 }),
      await fx.getThreadPaged('1', { pageDelayMs: 0 }),
    ]) {
      expect(result.partialConversation).toEqual(shortfall && { kind: 'fewer-replies', postId: '1', ...shortfall });
    }
  });

  // Review F2: a resumed read cannot count the replies of earlier runs, so reaching the end says so.
  it('marks a resumed read that reached the end as unchecked', async () => {
    const focal = post('1', null, 4);
    const { fx } = client({
      '/2/conversation/1?cursor=c': ok({ code: 200, status: focal, thread: [focal], replies: [post('2', '1')] }),
    });
    const result = await fx.getRepliesPaged('1', { cursor: 'c', pageDelayMs: 0 });
    expect(result.partialConversation).toEqual({ kind: 'resumed', postId: '1' });
  });

  // Review F3: a malformed page is an error naming the operation and the post, not an empty success.
  it.each([
    ['replies is not a list', { replies: 'bad' }, '"replies" is not a list'],
    ['replies is missing', { replies: undefined }, '"replies" is not a list'],
    ['thread is not a list', { thread: {} }, '"thread" is not a list'],
  ])('rejects a conversation page where %s', async (_name, change, detail) => {
    const focal = post('1', null, 1);
    const { fx } = client({
      '/2/conversation/1': ok({ code: 200, status: focal, thread: [focal], replies: [], ...change }),
    });
    const result = await fx.getReplies('1');
    expect(result.success).toBe(false);
    expect(result.error).toBe(`FxTwitter sent a malformed page for conversation of post 1: ${detail}`);
  });

  // Closure review F1: the root is the post without a parent, found by following replying_to; a page whose thread
  // holds only the opened reply does not make that reply the root.
  it('follows the parent link when the thread list omits the ancestors', async () => {
    const root = post('1', null, 2);
    const child = post('2', '1');
    const sibling = post('3', '1');
    const { fx, requests } = client({
      '/2/conversation/2': ok({ code: 200, status: child, thread: [child], replies: [] }),
      '/2/conversation/1': ok({ code: 200, status: root, thread: [root], replies: [child, sibling] }),
    });
    const result = await fx.getThread('2');
    expect(result.success).toBe(true);
    expect(result.tweets?.map((tweet) => tweet.id).sort()).toEqual(['1', '2', '3']);
    expect(requests.map((request) => request.url.replace('https://api.fxtwitter.com', ''))).toEqual([
      '/2/conversation/2',
      '/2/conversation/1',
    ]);
  });

  // Closure review F1: FxTwitter may list the parent before the root (seen live for 2126491807391621553); a root
  // already on the page is used without further lookups, however deep the reply.
  it('recognizes a root listed anywhere on the page of a deep reply', async () => {
    const posts = Array.from({ length: 12 }, (_, i) =>
      post(String(i + 1), i === 0 ? null : String(i), i === 0 ? 1 : 0),
    );
    const opened = posts[11];
    const { fx, requests } = client({
      '/2/conversation/12': ok({
        code: 200,
        status: opened,
        thread: [...posts.slice(0, 11).reverse(), opened],
        replies: [],
      }),
      '/2/conversation/1': ok({ code: 200, status: posts[0], thread: [posts[0]], replies: [] }),
    });
    const result = await fx.getThread('12');
    expect(result.success).toBe(true);
    expect(result.tweets).toHaveLength(12);
    expect(new Set(result.tweets?.map((tweet) => tweet.conversationId))).toEqual(new Set(['1']));
    expect(requests).toHaveLength(2);
  });

  // Closure review F1: when a parent cannot be read, the thread fails naming the post; a reply is never taken as root.
  it('fails naming the post when its parent cannot be found', async () => {
    const child = post('2', '1');
    const { fx } = client({
      '/2/conversation/2': ok({ code: 200, status: child, thread: [child], replies: [] }),
      '/2/conversation/1': { status: 404, body: fxFixture('err-status-notfound.json') },
    });
    const result = await fx.getThread('2');
    expect(result.success).toBe(false);
    expect(result.error).toBe(
      'FxTwitter: cannot find post 1, the parent of post 2, to read its whole conversation: FxTwitter found no conversation of post 1 (HTTP 404)',
    );
  });

  // Closure review F2: a direct reply to the root that only the opened chain holds counts toward the reply count.
  it('counts direct replies from the opened chain toward the reply count', async () => {
    const root = post('1', null, 1);
    const child = post('2', '1');
    const { fx } = client({
      '/2/conversation/2': ok({ code: 200, status: child, thread: [root, child], replies: [] }),
      '/2/conversation/1': ok({ code: 200, status: root, thread: [root], replies: [] }),
    });
    const result = await fx.getThread('2');
    expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1', '2']);
    expect(result.partialConversation).toBeUndefined();
  });

  // A resumed read continues the replies; like the cookies backend it does not repeat the posts above them.
  it('thread from a cursor leaves out the post and its ancestors', async () => {
    const page = fxFixture('conversation-v2.trimmed.json');
    // The first request finds the conversation root (here the post itself); the second reads from the cursor.
    const { fx } = client({
      [`/2/conversation/${ROOT_ID}`]: ok(page),
      [`/2/conversation/${ROOT_ID}?cursor=c1`]: ok(page),
    });
    const result = await fx.getThreadPaged(ROOT_ID, { cursor: 'c1', maxPages: 1 });
    expect(result.tweets?.map((tweet) => tweet.id)).not.toContain(ROOT_ID);
    expect(result.tweets).toHaveLength(4);
    expect(result.partialConversation).toBeUndefined();
  });

  it('reports a missing post naming the conversation', async () => {
    const { fx } = client({ '/2/conversation/123': { status: 404, body: fxFixture('err-status-notfound.json') } });
    expect(await fx.getThread('123')).toEqual({
      success: false,
      error: 'FxTwitter found no conversation of post 123 (HTTP 404)',
    });
  });
});

describe('FxTwitterClient profiles and timelines', () => {
  // FxTwitter quirk: a profile by screen name answers a false "User not found" at times; bird retries.
  it('retries a profile lookup that answers 404, then uses the user ID', async () => {
    const notFound = { status: 404, body: fxFixture('err-profile-flaky-404.json') };
    const { fx, sleeps } = client({
      '/2/profile/samuelxzhang': [notFound, notFound, ok(fxFixture('profile-v2-byid.json'))],
    });
    expect(await fx.getUserIdByUsername('@samuelxzhang')).toEqual({
      success: true,
      userId: '1685436190621634560',
      username: 'samuelxzhang',
      name: 'Samuel Zhang',
    });
    expect(sleeps).toEqual([1000, 1000]);
  });

  it('gives up after three 404s and says the account may exist', async () => {
    const { fx, requests } = client({
      '/2/profile/ghost': { status: 404, body: fxFixture('err-profile-flaky-404.json') },
    });
    const result = await fx.getUserIdByUsername('ghost');
    expect(result.success).toBe(false);
    expect(result.error).toContain('FxTwitter found no profile @ghost (HTTP 404): User not found (3 tries)');
    expect(result.error).toContain('--backend cookies');
    expect(requests).toHaveLength(3);
  });

  // Requirement: user-tweets pages with FxTwitter cursors; pages overlap by a post, so posts are de-duplicated.
  const p1 = fxFixture('profile-statuses-p1.trimmed.json');
  const p2raw = fxFixture('profile-statuses-p2.trimmed.json');
  const p1Results = p1.results as Array<{ id: string }>;
  const p2 = { ...p2raw, results: [p1Results[2], ...(p2raw.results as unknown[])] };
  const c1 = (p1.cursor as { bottom: string }).bottom;
  const c2 = (p2raw.cursor as { bottom: string }).bottom;
  const timelineRoutes = {
    '/2/profile/id:42/statuses': ok(p1),
    [`/2/profile/id:42/statuses?cursor=${encodeURIComponent(c1)}`]: ok(p2),
    [`/2/profile/id:42/statuses?cursor=${encodeURIComponent(c2)}`]: ok({
      code: 200,
      results: [],
      cursor: { bottom: 'x' },
    }),
  };

  it('reads pages until the end, without the repeated post', async () => {
    const { fx } = client(timelineRoutes);
    const result = await fx.getUserTweetsPaged('42', 50, { pageDelayMs: 0 });
    expect(result.success && result.tweets.map((tweet) => tweet.id)).toEqual([
      '2127405306661704159',
      '2127152777759723753',
      '2127144925070307761',
      '2124652750227329244',
      '2124653213055864918',
    ]);
    expect(result.success && result.nextCursor).toBeUndefined();
  });

  it('stops at -n inside a page and resumes from that page', async () => {
    const { fx } = client(timelineRoutes);
    const result = await fx.getUserTweetsPaged('42', 4, { pageDelayMs: 0 });
    expect(result.success && result.tweets).toHaveLength(4);
    expect(result).toMatchObject({ nextCursor: c1, limitCutPage: true });
  });

  // Review F3: a timeline page without a results list is an error naming the timeline, not an empty success.
  it('rejects a timeline page without results', async () => {
    const { fx } = client({ '/2/profile/id:42/statuses': ok({ code: 200, message: 'unexpected schema' }) });
    expect(await fx.getUserTweetsPaged('42', 20)).toEqual({
      success: false,
      error: 'FxTwitter sent a malformed page for timeline of user ID 42: "results" is not a list',
    });
  });

  it('retries a timeline page once after a false 404', async () => {
    const notFound = { status: 404, body: fxFixture('err-profile-flaky-404.json') };
    const { fx, requests } = client({ '/2/profile/id:42/statuses': [notFound, ok(p1)] });
    const result = await fx.getUserTweetsPaged('42', 3);
    expect(result.success && result.tweets).toHaveLength(3);
    expect(requests).toHaveLength(2);
  });
});
