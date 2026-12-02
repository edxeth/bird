import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mapFxPost } from '../src/lib/fxtwitter-post.js';
import { expandShortLinks } from '../src/lib/twitter-client-utils.js';

// Property tests for the FxTwitter post parser and the t.co link expansion of the cookies backend. Generated inputs
// carry the expected value (the oracle), so no property recomputes the answer the way the code does.
const RUNS = { numRuns: 300, seed: 20261202 };
const T_CO_CODE_REGEX = /^[A-Za-z0-9]{1,10}$/;
const WORD_REGEX = /^[^\s]{0,12}$/;

const idArb = fc.bigInt({ min: 1n, max: 2n ** 63n - 1n }).map(String);
const handleArb = fc.stringMatching(/^[A-Za-z0-9_]{1,15}$/);
/** A count as FxTwitter may send it: a valid count, null, or a value of the wrong kind. */
const countArb = fc.oneof(
  fc.nat(),
  fc.constant(null),
  fc.constant(-1),
  fc.double({ noInteger: true, noNaN: true }),
  fc.string(),
);
const expectedCount = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

describe('mapFxPost (property)', () => {
  // FxTwitter JSON is untrusted: any value maps to a post or to undefined, never to an exception.
  it('never throws, and a mapped post always has an ID and a handle', () => {
    fc.assert(
      fc.property(fc.oneof(fc.jsonValue(), fc.anything()), fc.nat({ max: 3 }), (value, quoteDepth) => {
        const tweet = mapFxPost(value, { quoteDepth });
        expect(tweet === undefined || (tweet.id.length > 0 && tweet.author.username.length > 0)).toBe(true);
      }),
      RUNS,
    );
  });

  // Any JSON object with arbitrary extra or wrongly typed fields: still no exception.
  it('never throws on posts with fields of any type', () => {
    const fieldArb = fc.oneof(fc.jsonValue(), fc.constant(undefined));
    fc.assert(
      fc.property(
        fc.record({
          id: fc.oneof(idArb, fieldArb),
          text: fieldArb,
          author: fc.oneof(fc.record({ screen_name: fc.oneof(handleArb, fieldArb), name: fieldArb }), fieldArb),
          media: fc.oneof(fc.record({ all: fc.array(fc.dictionary(fc.string(), fc.jsonValue())) }), fieldArb),
          article: fc.oneof(
            fc.record({ title: fieldArb, content: fc.record({ blocks: fc.array(fieldArb), entityMap: fieldArb }) }),
            fieldArb,
          ),
          quote: fieldArb,
          replying_to: fieldArb,
        }),
        (post) => {
          expect(() => mapFxPost(post, { quoteDepth: 2, includeRaw: true })).not.toThrow();
        },
      ),
      RUNS,
    );
  });

  // Requirement: counts (likes, reposts, replies, quotes, views) map to TweetData; anything but a whole count is unknown.
  it('maps ID, handle, reply target and every count, and drops counts that are not whole numbers', () => {
    fc.assert(
      fc.property(
        idArb,
        handleArb,
        fc.option(idArb, { nil: undefined }),
        fc.tuple(countArb, countArb, countArb, countArb, countArb),
        (id, handle, parentId, [likes, reposts, replies, quotes, views]) => {
          const post = {
            type: 'status',
            id,
            text: 'hi',
            author: { screen_name: handle },
            replying_to: parentId ? { status: parentId } : null,
            likes,
            reposts,
            replies,
            quotes,
            views,
          };
          const tweet = mapFxPost(post, { quoteDepth: 0 });
          expect(tweet).toMatchObject({ id, author: { username: handle, name: handle } });
          expect(tweet?.likeCount).toBe(expectedCount(likes));
          expect(tweet?.retweetCount).toBe(expectedCount(reposts));
          expect(tweet?.replyCount).toBe(expectedCount(replies));
          expect(tweet?.quoteCount).toBe(expectedCount(quotes));
          expect(tweet?.viewCount).toBe(expectedCount(views));
          expect(tweet?.inReplyToStatusId).toBe(parentId);
          // A post that replies to nothing starts its own conversation.
          expect(tweet?.conversationId).toBe(parentId ? undefined : id);
        },
      ),
      RUNS,
    );
  });

  it('rejects tombstones and posts without an ID or author handle', () => {
    fc.assert(
      fc.property(
        idArb,
        handleArb,
        fc.constantFrom('tombstone', 'no-id', 'no-handle', 'empty-id'),
        (id, handle, kind) => {
          const post =
            kind === 'tombstone'
              ? { type: 'tombstone', id, author: { screen_name: handle }, message: 'deleted' }
              : kind === 'no-id'
                ? { author: { screen_name: handle } }
                : kind === 'empty-id'
                  ? { id: '', author: { screen_name: handle } }
                  : { id, author: { name: handle } };
          expect(mapFxPost(post, { quoteDepth: 1 })).toBeUndefined();
        },
      ),
      RUNS,
    );
  });
});

describe('expandShortLinks (property)', () => {
  const codeArb = fc.stringMatching(T_CO_CODE_REGEX);
  const wordArb = fc.stringMatching(WORD_REGEX).filter((word) => !word.includes('t.co/'));
  const destinationArb = fc.webUrl({ withQueryParameters: true, withFragments: true });
  // A text made of words and t.co links, each link either listed (with its destination) or not (a media link).
  const pieceArb = fc.oneof(
    wordArb.map((word) => ({ text: word, link: undefined })),
    fc
      .tuple(codeArb, fc.option(destinationArb, { nil: undefined }))
      .map(([code, destination]) => ({ text: `https://t.co/${code}`, link: { code, destination } })),
  );

  // Requirement: every listed t.co link becomes its destination; unlisted links (media) and other text stay.
  it('replaces exactly the listed links and keeps everything else', () => {
    fc.assert(
      fc.property(fc.array(pieceArb, { maxLength: 12 }), fc.constantFrom(' ', '\n', ' — '), (pieces, separator) => {
        // One destination per code: a code listed twice keeps its first destination, as one X entity list would.
        const destinations = new Map<string, string>();
        const unlisted = new Set<string>();
        for (const piece of pieces) {
          if (piece.link?.destination && !unlisted.has(piece.link.code) && !destinations.has(piece.link.code)) {
            destinations.set(piece.link.code, piece.link.destination);
          } else if (piece.link && !destinations.has(piece.link.code)) {
            unlisted.add(piece.link.code);
          }
        }
        const urls = [...destinations].map(([code, destination]) => ({
          url: `https://t.co/${code}`,
          expanded_url: destination,
        }));
        const text = pieces.map((piece) => piece.text).join(separator);
        const expected = pieces
          .map((piece) => (piece.link ? (destinations.get(piece.link.code) ?? piece.text) : piece.text))
          .join(separator);
        expect(expandShortLinks(text, urls)).toBe(expected);
      }),
      RUNS,
    );
  });
});
