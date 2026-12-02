import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { validCookies } from './twitter-client-fixtures.js';

// Response shapes follow captures/parsers of the X web SearchTimeline (People: Scweet search_people_page.json;
// Top: FxEmbed neo.json; Media grid + TimelineAddToModule: nitter/twikit/gallery-dl; page>=2 TimelineReplaceEntry
// cursors: Scweet search_page2_replace_entry_cursor.json). See the implementation report for links.

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

const tweetResult = (id: string) => ({
  __typename: 'Tweet',
  rest_id: id,
  legacy: {
    full_text: `tweet-${id}`,
    created_at: '2026-01-01T00:00:00Z',
    reply_count: 0,
    retweet_count: 0,
    favorite_count: 0,
    conversation_id_str: id,
  },
  core: { user_results: { result: { legacy: { screen_name: 'root', name: 'Root' } } } },
});

const tweetEntry = (id: string) => ({
  entryId: `tweet-${id}`,
  content: {
    entryType: 'TimelineTimelineItem',
    itemContent: { itemType: 'TimelineTweet', __typename: 'TimelineTweet', tweet_results: { result: tweetResult(id) } },
  },
});

const userResult = (id: string, screenName: string) => ({
  __typename: 'User',
  rest_id: id,
  is_blue_verified: true,
  core: { screen_name: screenName, name: screenName.toUpperCase(), created_at: 'Mon Jan 01 00:00:00 +0000 2024' },
  avatar: { image_url: `https://pbs.twimg.com/${screenName}.jpg` },
});

const userEntry = (id: string, screenName: string) => ({
  entryId: `user-${id}`,
  content: {
    entryType: 'TimelineTimelineItem',
    itemContent: {
      itemType: 'TimelineUser',
      __typename: 'TimelineUser',
      userDisplayType: 'User',
      user_results: { result: userResult(id, screenName) },
    },
  },
});

const cursorEntry = (cursorType: 'Top' | 'Bottom', value: string) => ({
  entryId: `cursor-${cursorType.toLowerCase()}-0`,
  content: { entryType: 'TimelineTimelineCursor', __typename: 'TimelineTimelineCursor', cursorType, value },
});

const replaceCursor = (cursorType: 'Top' | 'Bottom', value: string) => ({
  type: 'TimelineReplaceEntry',
  entry_id_to_replace: `cursor-${cursorType.toLowerCase()}-0`,
  entry: cursorEntry(cursorType, value),
});

const gridItem = (id: string) => ({
  entryId: `search-grid-0-tweet-${id}`,
  item: {
    itemContent: {
      itemType: 'TimelineTweet',
      __typename: 'TimelineTweet',
      tweetDisplayType: 'MediaGrid',
      tweet_results: { result: tweetResult(id) },
    },
  },
});

const timeline = (instructions: unknown[]) => ({
  ok: true,
  status: 200,
  json: async () => ({ data: { search_by_raw_query: { search_timeline: { timeline: { instructions } } } } }),
});

const sentVariables = (call: unknown[]) =>
  JSON.parse(new URL(call[0] as string).searchParams.get('variables') as string) as {
    rawQuery: string;
    product: string;
    cursor?: string;
  };

describe('TwitterClient search result types', () => {
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockFetch = vi.fn<typeof fetch>();
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  it.each([
    ['top', 'Top', 'cats'],
    ['latest', 'Latest', 'cats'],
    ['media', 'Media', 'cats'],
    ['photos', 'Media', 'cats filter:images'],
    ['videos', 'Media', 'cats filter:videos'],
  ] as const)('requests the X web search tab for type %s (product %s)', async (type, product, rawQuery) => {
    mockFetch.mockResolvedValue(timeline([{ type: 'TimelineAddEntries', entries: [] }]));

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.search('cats', 5, { type });

    expect(result.success).toBe(true);
    expect(sentVariables(mockFetch.mock.calls[0])).toMatchObject({ product, rawQuery });
  });

  it('keeps the Latest product when no type is given', async () => {
    mockFetch.mockResolvedValue(timeline([{ type: 'TimelineAddEntries', entries: [] }]));

    const client = new TwitterClient({ cookies: validCookies });
    await client.search('cats', 5);

    expect(sentVariables(mockFetch.mock.calls[0])).toMatchObject({ product: 'Latest', rawQuery: 'cats' });
  });

  it('returns user profiles for people search from TimelineUser entries', async () => {
    mockFetch.mockResolvedValue(
      timeline([
        {
          type: 'TimelineAddEntries',
          entries: [userEntry('42', 'cat'), userEntry('43', 'kitten'), cursorEntry('Bottom', 'people-c1')],
        },
      ]),
    );

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.searchUsers('cats', 2);

    expect(sentVariables(mockFetch.mock.calls[0])).toMatchObject({ product: 'People', rawQuery: 'cats' });
    expect(result).toEqual({
      success: true,
      users: [
        {
          id: '42',
          username: 'cat',
          name: 'CAT',
          description: undefined,
          followersCount: undefined,
          followingCount: undefined,
          isBlueVerified: true,
          profileImageUrl: 'https://pbs.twimg.com/cat.jpg',
          createdAt: 'Mon Jan 01 00:00:00 +0000 2024',
        },
        {
          id: '43',
          username: 'kitten',
          name: 'KITTEN',
          description: undefined,
          followersCount: undefined,
          followingCount: undefined,
          isBlueVerified: true,
          profileImageUrl: 'https://pbs.twimg.com/kitten.jpg',
          createdAt: 'Mon Jan 01 00:00:00 +0000 2024',
        },
      ],
      nextCursor: 'people-c1',
    });
  });

  it('pages people search from a resume cursor and stops at maxPages with the next cursor', async () => {
    mockFetch
      .mockResolvedValueOnce(
        timeline([{ type: 'TimelineAddEntries', entries: [userEntry('1', 'a'), cursorEntry('Bottom', 'p2')] }]),
      )
      .mockResolvedValueOnce(
        timeline([{ type: 'TimelineAddEntries', entries: [userEntry('2', 'b'), cursorEntry('Bottom', 'p3')] }]),
      );

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getAllSearchUsers('cats', { cursor: 'p1', maxPages: 2 });

    expect(result.success).toBe(true);
    if (!result.success) {
      return;
    }
    expect(result.users.map((user) => user.username)).toEqual(['a', 'b']);
    expect(result.nextCursor).toBe('p3');
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(sentVariables(mockFetch.mock.calls[0]).cursor).toBe('p1');
    expect(sentVariables(mockFetch.mock.calls[1])).toMatchObject({ cursor: 'p2', product: 'People' });
  });

  it('pages media grid results delivered via TimelineAddToModule moduleItems', async () => {
    mockFetch
      .mockResolvedValueOnce(
        timeline([
          {
            type: 'TimelineAddEntries',
            entries: [
              {
                entryId: 'search-grid-0',
                content: {
                  entryType: 'TimelineTimelineModule',
                  displayType: 'VerticalGrid',
                  items: [gridItem('1'), gridItem('2')],
                },
              },
              cursorEntry('Top', 'm-top'),
              cursorEntry('Bottom', 'm2'),
            ],
          },
        ]),
      )
      .mockResolvedValueOnce(
        timeline([
          { type: 'TimelineAddEntries', entries: [cursorEntry('Top', 'm-top'), cursorEntry('Bottom', 'm3')] },
          { type: 'TimelineAddToModule', moduleEntryId: 'search-grid-0', prepend: false, moduleItems: [gridItem('3')] },
        ]),
      )
      .mockResolvedValueOnce(timeline([{ type: 'TimelineAddEntries', entries: [cursorEntry('Bottom', 'm4')] }]));

    const client = new TwitterClient({ cookies: validCookies });
    // The empty third page still hands out a new cursor, so it is not the end; maxPages stops the run there.
    const result = await client.getAllSearchResults('cats', { type: 'photos', maxPages: 3 });

    expect(result.success).toBe(true);
    expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1', '2', '3']);
    expect(result.nextCursor).toBe('m4');
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(sentVariables(mockFetch.mock.calls[1])).toMatchObject({ cursor: 'm2', product: 'Media' });
    expect(sentVariables(mockFetch.mock.calls[2]).cursor).toBe('m3');
  });

  it('follows TimelineReplaceEntry bottom cursors on later pages', async () => {
    mockFetch
      .mockResolvedValueOnce(
        timeline([{ type: 'TimelineAddEntries', entries: [tweetEntry('1'), cursorEntry('Bottom', 'c2')] }]),
      )
      .mockResolvedValueOnce(
        timeline([
          { type: 'TimelineAddEntries', entries: [tweetEntry('2')] },
          replaceCursor('Top', 't2'),
          replaceCursor('Bottom', 'c3'),
        ]),
      )
      .mockResolvedValueOnce(
        timeline([
          { type: 'TimelineAddEntries', entries: [tweetEntry('3')] },
          replaceCursor('Top', 't3'),
          replaceCursor('Bottom', 'c4'),
        ]),
      );

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getAllSearchResults('cats', { maxPages: 3 });

    expect(result.success).toBe(true);
    expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1', '2', '3']);
    expect(result.nextCursor).toBe('c4');
    expect(sentVariables(mockFetch.mock.calls[2]).cursor).toBe('c3');
  });

  it('returns only tweets from the mixed Top tab, skipping its people module', async () => {
    mockFetch.mockResolvedValue(
      timeline([
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryId: 'toptabsrpusermodule-1',
              content: {
                entryType: 'TimelineTimelineModule',
                displayType: 'Vertical',
                header: { text: 'People' },
                items: [
                  {
                    entryId: 'toptabsrpusermodule-1-user-42',
                    item: {
                      itemContent: {
                        itemType: 'TimelineUser',
                        __typename: 'TimelineUser',
                        userDisplayType: 'UserDetailed',
                        user_results: { result: userResult('42', 'cat') },
                      },
                    },
                  },
                ],
              },
            },
            tweetEntry('7'),
            tweetEntry('8'),
            cursorEntry('Bottom', 'top-c2'),
          ],
        },
      ]),
    );

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.search('cats', 5, { type: 'top' });

    expect(result.success).toBe(true);
    expect(sentVariables(mockFetch.mock.calls[0]).product).toBe('Top');
    expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['7', '8']);
  });
});
