# bird 🐦 — fast X CLI for tweeting, replying, and reading

`bird` is a fast X CLI for tweeting, replying, and reading via X/Twitter GraphQL (cookie auth).

## About this fork

bird was created by Peter Steinberger ([@steipete](https://x.com/steipete)); his original repository is gone. This fork
starts from bird v0.8.0 as preserved in
[LaceLetho/bird-cli-backup at commit `4430a9b`](https://github.com/LaceLetho/bird-cli-backup/commit/4430a9bb76fd876692a5b6f147d8ad5ab832386f)
(v0.8.0 plus a fix of the `list-timeline` query ID). Everything after that commit is maintained here, including:

- Reading without an X login through FxTwitter (`--backend fxtwitter`): `read`, `thread`, `replies`, `user-tweets`.
- `--markdown` and `--obsidian` output, `search --type` tabs (top, people, media and more), and t.co links accepted
  and expanded.
- `delete` for your own posts and reposts, a dry run unless `--yes`.
- `whoami`, bookmarking and timelines working again after X API changes, and many paging fixes.
- A `--help` that lets a person or an AI agent reach a goal from it alone, and an agent skill (`skills/bird`).

The full list is in [CHANGELOG.md](CHANGELOG.md), from 0.9.0 on.

## Disclaimer

This project uses X/Twitter’s **undocumented** web GraphQL API (and cookie auth). X can change endpoints, query IDs,
and anti-bot behavior at any time — **expect this to break without notice**.

**Strong recommendation: Do not use bird to tweet. You will hit blocks very quickly. Use it to read tweets.
Bots are not welcome on X/Twitter. If you absolutely have to, use browser automation instead, or pay for the Twitter API to create tweets.**

## Backends: what works without login

`--backend <auto|cookies|fxtwitter>` (or the config key `backend`; the flag wins) picks where reads come from:

- `auto` (default): your X cookies when `auth_token` and `ct0` are found; otherwise the public FxTwitter API for
  `read`, `thread`, `replies` and `user-tweets`, with one info line on stderr. Other commands then fail for
  missing credentials.
- `cookies`: X's web GraphQL API as your logged-in account. Every command.
- `fxtwitter`: api.fxtwitter.com. No login, no cookies read, no X account involved. Public posts only. Serves
  `read` (and `bird <id-or-url>`), `thread`, `replies` and `user-tweets` (without `--since`/`--until`); any
  other command exits 2 before any request.

```bash
bird --backend fxtwitter thread https://x.com/samuelxzhang/status/2126342689159344501 --all --json
```

A failure on one backend is never retried on the other, and a `--cursor` works only on the backend that printed
it. `bird --help` lists the other FxTwitter differences (reply order, incomplete large conversations).

## Install

bird is not published to npm. Install it from a clone (needs Bun, and Node.js 22 or newer to run it):

```bash
git clone https://github.com/edxeth/bird.git
cd bird
bun install
bun run build:dist
bun link   # puts `bird` on your PATH (~/.bun/bin), pointing at this clone
```

Update: `git pull && bun install && bun run build:dist`.

### Agent skill

`skills/bird` is a small skill that points an AI agent to `bird --help` and keeps it to read commands. Link it into your agent's skills folder:

```bash
ln -s "$PWD/skills/bird" ~/.pi/agent/skills/bird   # pi
ln -s "$PWD/skills/bird" ~/.claude/skills/bird     # Claude Code
```

## Quickstart

```bash
# Show the logged-in account
bird whoami

# Discover command help
bird help whoami

# Read a tweet (URL or ID)
bird read https://x.com/user/status/1234567890123456789
bird 1234567890123456789 --json

# Thread + replies
bird thread https://x.com/user/status/1234567890123456789
bird replies 1234567890123456789
bird replies 1234567890123456789 --max-pages 3 --json
bird thread 1234567890123456789 --max-pages 3 --json

# Search + mentions
bird search "from:steipete" -n 5
bird search "bird cli" --type top          # top | latest (default) | people | media | photos | videos
bird search "steipete" --type people --json
bird mentions -n 5
bird mentions --user @steipete -n 5

# User tweets (profile timeline)
bird user-tweets @steipete -n 20
bird user-tweets @steipete -n 50 --json
bird user-tweets @steipete -n 2000                              # up to 100 pages, 1s apart
bird user-tweets @steipete --since 2020-01-01 --until 2020-02-01  # date range via X search

# Bookmarks
bird bookmarks -n 5
bird bookmarks --folder-id 123456789123456789 -n 5 # https://x.com/i/bookmarks/<folder-id>
bird bookmarks --all --json
bird bookmarks --all --max-pages 2 --json
bird bookmarks --include-parent --json
bird unbookmark 1234567890123456789
bird unbookmark https://x.com/user/status/1234567890123456789

# Delete your own posts (dry run unless --yes)
bird delete 1234567890123456789
bird delete 1234567890123456789 --yes
bird delete --timeline -n 100 --before 2024-01-01
bird delete --timeline -n 100 --before 2024-01-01 --yes

# Likes
bird likes -n 5

# News and trending topics (AI-curated from Explore tabs)
bird news --ai-only -n 10
bird news --sports -n 5

# Lists
bird list-timeline 1234567890 -n 20
bird list-timeline https://x.com/i/lists/1234567890 --all --json
bird list-timeline 1234567890 --max-pages 3 --json

# Following (who you follow)
bird following -n 20
bird following --user 12345678 -n 10  # by user ID
bird following --user @steipete -n 10  # by handle (or x.com profile URL)

# Followers (who follows you)
bird followers -n 20
bird followers --user 12345678 -n 10  # by user ID
bird followers --user steipete -n 10   # by handle

# Refresh GraphQL query IDs cache (no rebuild)
bird query-ids --fresh
```

## News & Trending

Fetch AI-curated news and trending topics from X's Explore page tabs:

```bash
# Fetch 10 news items from all tabs (default: For You, News, Sports, Entertainment)
bird news -n 10

# Fetch only AI-curated news (filters out regular trends)
bird news --ai-only -n 20

# Fetch from specific tabs
bird news --news-only --ai-only -n 10
bird news --sports -n 15
bird news --entertainment --ai-only -n 5

# Include related tweets for each news item
bird news --with-tweets --tweets-per-item 3 -n 10

# Combine multiple tab filters
bird news --sports --entertainment -n 20

# JSON output
bird news --json -n 5
bird news --json-full --ai-only -n 10  # includes raw API response
```

Tab options (can be combined):

- `--for-you` — Fetch from For You tab only
- `--news-only` — Fetch from News tab only
- `--sports` — Fetch from Sports tab only
- `--entertainment` — Fetch from Entertainment tab only
- `--trending-only` — Fetch from Trending tab only

By default, the command fetches from For You, News, Sports, and Entertainment tabs (Trending excluded to reduce noise). Headlines are automatically deduplicated across tabs.

## Library

`bird` can be used as a library (same GraphQL client as the CLI). After `bun link` in your bird clone (see Install), run `bun link @edxeth/bird` in your project:

```ts
import { TwitterClient, resolveCredentials } from '@edxeth/bird';

const { cookies } = await resolveCredentials({ cookieSource: 'safari' });
const client = new TwitterClient({ cookies });

// Search for tweets (type: 'latest' (default) | 'top' | 'media' | 'photos' | 'videos')
const searchResult = await client.search('from:steipete', 50);
const topResult = await client.search('bird cli', 20, { type: 'top' });

// Search for people (user profiles)
const peopleResult = await client.searchUsers('steipete', 10);

// Fetch news and trending topics from all tabs (default: For You, News, Sports, Entertainment)
const newsResult = await client.getNews(10, { aiOnly: true });

// Fetch from specific tabs with related tweets
const sportsNews = await client.getNews(10, {
  aiOnly: true,
  withTweets: true,
  tabs: ['sports', 'entertainment'],
});
```

Account details (About profile):

```ts
const aboutResult = await client.getUserAboutAccount('steipete');
if (aboutResult.success && aboutResult.aboutProfile) {
  console.log(aboutResult.aboutProfile.accountBasedIn);
}
```

Fields:

- `accountBasedIn`
- `source`
- `createdCountryAccurate`
- `locationAccurate`
- `learnMoreUrl`

## Commands

- `bird tweet "<text>"` — post a new tweet.
- `bird reply <tweet-id-or-url> "<text>"` — reply to a tweet using its ID or URL.
- `bird help [command]` — show help (or help for a subcommand).
- `bird query-ids [--fresh] [--json]` — inspect or refresh cached GraphQL query IDs.
- `bird home [-n count] [--following] [--json] [--json-full]` — fetch your home timeline (For You) or Following feed.
- `bird read <tweet-id-or-url> [--json | --markdown | --obsidian]` — fetch tweet content as text, JSON or Markdown.
- `bird <tweet-id-or-url> [--json]` — shorthand for `read` when only a URL or ID is provided.
- `bird replies <tweet-id-or-url> [--all] [--max-pages n] [--cursor string] [--delay ms] [--json]` — list replies to a tweet.
- `bird thread <tweet-id-or-url> [--all] [--max-pages n] [--cursor string] [--delay ms] [--json]` — show the full conversation thread.
- `bird search "<query>" [-t, --type top|latest|people|media|photos|videos] [-n count] [--all] [--max-pages n] [--cursor string] [--json] [--json-full]` — search like the X search tabs; `--type` defaults to `latest`. `media` is the Media tab; `photos`/`videos` are the Media tab narrowed with X's `filter:images`/`filter:videos` operators. `people` returns user profiles (printed like `followers`; `--json` gives an array of users, or `{ users, nextCursor }` when paging; `--json-full` adds no `_raw` for users), the other types return tweets; `--max-pages` requires `--all` or `--cursor`.
- `bird mentions [-n count] [--user @handle] [--json]` — find tweets mentioning a user (defaults to the authenticated user).
- `bird user-tweets <@handle> [-n count] [--cursor string] [--max-pages n] [--delay ms] [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--json]` — get tweets from a user's profile timeline; up to 2000 posts (100 pages, `--delay` ms apart, default 1000) per run. `--since` (inclusive) and `--until` (exclusive) are UTC dates and switch to X search (`from:handle since:… until:…`), which reaches older posts than the profile timeline; search results include replies and leave out reposts. A `--cursor` from a date-range run only continues a run with the same dates. X's profile timeline itself stops paging after some depth (reports range from a few hundred to about 3200 posts); when it ends before `-n`, bird prints the `--until` date to continue through search. Search is not guaranteed complete for old posts either; narrower `--since`/`--until` windows tend to return more.
- `bird bookmarks [-n count] [--folder-id id] [--all] [--max-pages n] [--cursor string] [--expand-root-only] [--author-chain] [--author-only] [--full-chain-only] [--include-ancestor-branches] [--include-parent] [--thread-meta] [--sort-chronological] [--json]` — list your bookmarked tweets (or a specific bookmark folder); expansion flags control thread context; `--max-pages` requires `--all` or `--cursor`.
- `bird unbookmark <tweet-id-or-url...>` — remove one or more bookmarks by tweet ID or URL.
- `bird delete [tweet-id-or-url...] [--stdin] [--timeline] [-n count] [--cursor string] [--before date] [--after date] [--delay ms] [--yes] [--json]` — delete your own posts and undo your own reposts; dry run unless `--yes`. See "Delete flags" below.
- `bird likes [-n count] [--all] [--max-pages n] [--cursor string] [--json] [--json-full]` — list your liked tweets; `--max-pages` requires `--all` or `--cursor`.
- `bird news [-n count] [--ai-only] [--with-tweets] [--tweets-per-item n] [--for-you] [--news-only] [--sports] [--entertainment] [--trending-only] [--json]` — fetch news and trending topics from X's Explore tabs.
- `bird trending` — alias for `news` command.
- `bird lists [--member-of] [-n count] [--json]` — list your lists (owned or memberships).
- `bird list-timeline <list-id-or-url> [-n count] [--all] [--max-pages n] [--cursor string] [--json]` — get tweets from a list timeline; `--max-pages` alone implies `--all`, next to `--cursor` it caps the pages of the `-n` read.
- `bird following [--user <user>] [-n count] [--cursor string] [--all] [--max-pages n] [--json]` — list users that you (or another user) follow; `--max-pages` requires `--all`. `--user` takes a user ID, `@handle`, `handle`, or x.com profile URL; digits alone are read as a user ID, so write `@12345` for an all-digit handle.
- `bird followers [--user <user>] [-n count] [--cursor string] [--all] [--max-pages n] [--json]` — list users that follow you (or another user); `--max-pages` requires `--all`. `--user` as for `following`.
- `bird about <@handle> [--json]` — get account origin and location information for a user.
- `bird whoami` — print which Twitter account your cookies belong to.
- `bird check` — show which credentials are available and where they were sourced from.

Bookmarks flags (`-n` counts the bookmarks selected, not the posts printed: thread expansion can print more posts than `-n`):

- `--expand-root-only`: expand threads only when the bookmark is a root tweet.
- `--author-chain`: keep only the bookmarked author's connected self-reply chain.
- `--author-only`: include all tweets from the bookmarked author within the thread.
- `--full-chain-only`: keep the entire reply chain connected to the bookmarked tweet (all authors).
- `--include-ancestor-branches`: include sibling branches for ancestors when using `--full-chain-only`.
- `--include-parent`: include the direct parent tweet for non-root bookmarks.
- `--thread-meta`: add thread metadata fields to each tweet.
- `--sort-chronological`: sort output globally oldest to newest (default preserves bookmark order).

Delete flags:

- Sources (combine freely; duplicates are removed): IDs or URLs as arguments, `--stdin` (IDs or URLs separated by spaces or newlines), and `--timeline` (your profile timeline, newest first).
- `-n, --count <n>`: with `--timeline`, about how many timeline entries to examine (default 20, max 200 per run). bird reads at most n/20 pages (rounded up) and keeps every entry of each page, so a run can examine a few more or fewer than n. The timeline is the profile "Posts" tab: your posts and reposts, but most replies are missing; delete replies by ID.
- `--cursor <string>`: with `--timeline`, continue after the entries of an earlier run. Each run starts at your newest entry unless you pass `--cursor`; when X offers older entries, the run prints the next cursor (`nextCursor` in JSON); a run that prints no cursor reached the end of the timeline. Use it after a dry run, and when the filters matched nothing in the entries that were read.
- `--before <date>` / `--after <date>`: keep only posts created strictly before/after the time. `YYYY-MM-DD` means UTC midnight; a date-time needs a zone (`2024-01-31T18:00:00Z`).
- `--delay <ms>`: wait between deletions (default 1000).
- `--yes`: really delete. Without it the command only prints the plan.
- `--json`: print `{ dryRun, account, items[], nextCursor?, error? }` (`error` is set when the timeline could not be read; nothing was changed then); each item has `id`, `status` (`planned`, `done`, `skipped`, `failed`), `action` (`delete` or `undo-repost`), `sourceId` for reposts, `createdAt`, `text`, and `reason`.
- A requested post that X cannot find (for example, deleted by an earlier run) is skipped, not failed, so a rerun with the same IDs exits 0 when nothing is left to do.
- Reposts are undone before posts are deleted. When undoing your repost of a post fails, the run does not delete that post: it is skipped with the reason, and the other posts are deleted.
- Own posts are deleted; own reposts are undone (the original stays). Posts by other accounts are never touched; a requested one counts as failed. Exit 1 if any post failed or the account or timeline could not be read; exit 2 for invalid arguments or `delete` options (a malformed global option exits 1, as for every command). Post URLs must be `x.com` or `twitter.com` status URLs.
- X reports success for `DeleteTweet` even when the ID does not exist, so `bird` reads every post and checks its author against the logged-in account before it changes anything.

Global options:

- `--auth-token <token>`: set the `auth_token` cookie manually.
- `--ct0 <token>`: set the `ct0` cookie manually.
- `--cookie-source <safari|chrome|firefox>`: choose browser cookie source (repeatable; order matters).
- `--chrome-profile <name>`: Chrome profile name for cookie extraction (e.g., `Default`, `Profile 2`).
- `--chrome-profile-dir <path>`: Chrome/Chromium profile directory or cookie DB path for cookie extraction.
- `--firefox-profile <name>`: Firefox profile for cookie extraction.
- `--cookie-timeout <ms>`: cookie extraction timeout for keychain/OS helpers (milliseconds).
- `--timeout <ms>`: abort requests after the given timeout (milliseconds).
- `--quote-depth <n>`: max quoted tweet depth in JSON output (default: 1; 0 disables).
- `--plain`: stable output (no emoji, no color).
- `--markdown` / `--obsidian` (tweet commands): Markdown output; see "Markdown and Obsidian output" below.
- `--no-emoji`: disable emoji output.
- `--no-color`: disable ANSI colors (or set `NO_COLOR=1`).
- `--media <path>`: attach media file (repeatable, up to 4 images or 1 video).
- `--alt <text>`: alt text for the corresponding `--media` (repeatable).

## Authentication (GraphQL)

GraphQL mode uses your existing X/Twitter web session (no password prompt). It sends requests to internal
X endpoints and authenticates via cookies (`auth_token`, `ct0`).

Write operations:

- `tweet`/`reply` primarily use GraphQL (`CreateTweet`).
- If GraphQL returns error `226` (“automated request”), `bird` falls back to the legacy `statuses/update.json` endpoint.

`bird` resolves credentials in this order:

1. CLI flags: `--auth-token`, `--ct0`
2. Environment variables: `AUTH_TOKEN`, `CT0` (fallback: `TWITTER_AUTH_TOKEN`, `TWITTER_CT0`)
3. Browser cookies via `@steipete/sweet-cookie` (override via `--cookie-source` order)

Browser cookie sources:

- Safari: `~/Library/Cookies/Cookies.binarycookies` (fallback: `~/Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies`)
- Chrome: `~/Library/Application Support/Google/Chrome/<Profile>/Cookies`
- Firefox: `~/Library/Application Support/Firefox/Profiles/<profile>/cookies.sqlite`
  - For Chromium variants (Arc/Brave/etc), pass a profile directory or cookie DB via `--chrome-profile-dir`.

## Config (JSON5)

Config precedence: CLI flags > project config > global config > `BIRD_*` env vars. Cookies: `--auth-token`/`--ct0` >
`AUTH_TOKEN`/`CT0` env > browsers.

- Global: `~/.config/bird/config.json5`
- Project: `./.birdrc.json5`

Example `~/.config/bird/config.json5`:

```json5
{
  // Cookie source order for browser extraction (string or array)
  cookieSource: ['firefox', 'safari'],
  chromeProfileDir: '/path/to/Chromium/Profile',
  firefoxProfile: 'default-release',
  cookieTimeoutMs: 30000,
  timeoutMs: 20000,
  quoteDepth: 1,
}
```

Environment shortcuts:

- `BIRD_TIMEOUT_MS`
- `BIRD_COOKIE_TIMEOUT_MS`
- `BIRD_QUOTE_DEPTH`

## Output

- `--json` prints raw tweet objects for read/replies/thread/search/mentions/user-tweets/bookmarks/likes.
- When using `--json` with pagination (`--all`, `--cursor`, `--max-pages`, or for `user-tweets` when `-n > 20`), output is `{ tweets, nextCursor }`. Otherwise, when more results are available, the `--cursor` to continue is printed on stderr (in every output format), so stdout keeps its shape.
- `-n` is exact for `user-tweets`, `search`, `mentions`, `bookmarks`, `likes` and `list-timeline`: a run returns at most `-n` results. X cursors mark page boundaries, so when `-n` ends inside a page, the printed `--cursor` reads that page again and continuing may repeat a few posts (none are skipped). When `-n` ends inside the first page of a run, no cursor can continue it; bird then says so on stderr, and a rerun with a larger `-n` shows the rest. `mentions` has no `--cursor`: when `-n` ends inside its first page it suggests a larger `-n`, and when X offers more (also after 3 pages in a row without new posts) it prints on stderr the `bird search "@handle" -n … --cursor "…"` command that continues, keeping JSON stdout an array.
- `--cursor` without `--all` reads up to `-n` from that cursor (the command's default count when `-n` is not given). `--all`, with or without `--cursor`, ignores `-n` and reads to the end, or up to `--max-pages`. `--max-pages` next to `--cursor` alone caps the pages of that `-n` read (also for `list-timeline`); for `list-timeline`, `--max-pages` without `--cursor` implies `--all`.
- A page that holds only posts the run already has, or none, does not end a run while X returns a new cursor. After 3 such pages in a row the run stops and prints that cursor, so nothing is skipped.
- `-n` and `--max-pages` take positive whole numbers; `0`, `-1`, `1.5` or `10abc` fail before any request (and before a t.co link is resolved), naming the value, also next to `--all`, which does not apply `-n`.
- `replies` and `thread` without `--all`/`--max-pages` read one page; when X offers more, the `--cursor` to continue goes to stderr (JSON stays an array). `thread <id> --cursor …` keeps the conversation of `<id>`: when the page at the cursor does not hold that post (a thread opened on a reply), bird reads the post's first page once more to learn its conversation.
- `read` returns full text for Notes and Articles when present.
- Use `--plain` for stable, script-friendly output (no emoji, no color).
- Tweet IDs and URLs may also be `t.co` short links (`bird read https://t.co/AbC123`). bird requests the link from t.co once, without cookies and without following the redirect, and reads the target from the `Location` header (or the HTML meta refresh; when the page does not name one target clearly, bird fails instead of guessing); a link that does not lead to an x.com/twitter.com post fails with an error naming the link. `mobile.twitter.com`, `mobile.x.com`, `vxtwitter.com`, `fxtwitter.com` and `fixupx.com` post URLs work too. (`delete` keeps its strict parser and accepts only IDs and x.com/twitter.com URLs.)

### Markdown and Obsidian output

`read`, `replies`, `thread`, `search`, `mentions`, `bookmarks`, `likes`, `list-timeline`, `user-tweets` and `home` accept:

- `--markdown`: Markdown for saving or feeding to an AI tool. Per post: a heading with name and handle, the text (X Articles as Markdown), media links (`![photo](…)`, `[video](…)`), the quoted post as a blockquote, then date (ISO 8601), the stats X sent (a missing count is left out, not shown as 0) and link. Posts are separated by `---`. No ANSI colors, emoji labels or other control characters. Post text stays literal: `[`, `]`, backticks, backslashes and a `<` that could start an HTML tag are escaped, so a post cannot add links, images, HTML or Obsidian embeds (`![[…]]`) to the note. A post line cannot open a block around bird's own lines either: a leading `~~~`, `#` heading, `>`, or a line of only `-`, `=`, `*` or `_` is escaped, as are `%%` and `$$`. X Article bodies are Markdown and are kept.
- `--obsidian`: the same Markdown with YAML frontmatter, so the output can be saved as a note. One post: `type: "x-post"`, `id`, `url`, `author`, `handle`, `created`, `likes`/`retweets`/`replies` and `tags`. Several posts: `type: "x-posts"`, `count`, `ids`, `handles`, `tags`. All string values are double-quoted and escaped.

`--markdown` and `--obsidian` cannot be combined with each other or with `--json`/`--json-full`; such a combination fails with `error: option '--markdown' cannot be used with option '--json'`. (`--json --json-full` together is accepted, as before, and acts as `--json-full`.) With no results, stdout stays empty and the "No … found." notice goes to stderr. When more results are available, the `--cursor …` to continue (or the advice to use a larger `-n`) also goes to stderr.

```bash
bird read https://x.com/steipete/status/1234567890123456789 --obsidian > note.md
bird thread 1234567890123456789 --markdown | pbcopy
```

<!-- prettier-ignore -->
```markdown
---
type: "x-post"
id: "1234567890123456789"
url: "https://x.com/steipete/status/1234567890123456789"
author: "Peter: \"the\" #1"
handle: "steipete"
created: "2026-12-01T20:19:24.000Z"
likes: 42
retweets: 5
replies: 3
tags:
  - "x"
---

### Peter: "the" \#1 (@steipete)

Shipping bird 0.9: Markdown output!
#cli #obsidian

![photo](https://pbs.twimg.com/media/abc.jpg)

> **Quoting Alice (@alice)**
>
> Will bird ever export notes?
>
> - Link: <https://x.com/alice/status/1111111111111111111>

- Date: 2026-12-01T20:19:24.000Z
- Likes: 42 · Retweets: 5 · Replies: 3
- Link: <https://x.com/steipete/status/1234567890123456789>
```

### JSON Schema

When using `--json`, tweet objects include:

| Field               | Type    | Description                                                             |
| ------------------- | ------- | ----------------------------------------------------------------------- |
| `id`                | string  | Tweet ID                                                                |
| `text`              | string  | Full tweet text (includes Note/Article content when present)            |
| `author`            | object  | `{ username, name }`                                                    |
| `authorId`          | string? | Author's user ID                                                        |
| `createdAt`         | string  | Timestamp                                                               |
| `replyCount`        | number  | Number of replies                                                       |
| `retweetCount`      | number  | Number of retweets                                                      |
| `likeCount`         | number  | Number of likes                                                         |
| `conversationId`    | string  | Thread conversation ID                                                  |
| `inReplyToStatusId` | string? | Parent tweet ID (present if this is a reply)                            |
| `quotedTweet`       | object? | Embedded quote tweet (same schema; depth controlled by `--quote-depth`) |

When using `--json` with `following`/`followers`, user objects include:

| Field             | Type     | Description                |
| ----------------- | -------- | -------------------------- |
| `id`              | string   | User ID                    |
| `username`        | string   | Username/handle            |
| `name`            | string   | Display name               |
| `description`     | string?  | User bio                   |
| `followersCount`  | number?  | Followers count            |
| `followingCount`  | number?  | Following count            |
| `isBlueVerified`  | boolean? | Blue verified flag         |
| `profileImageUrl` | string?  | Profile image URL          |
| `createdAt`       | string?  | Account creation timestamp |

When using `--json` with `news`/`trending`, news objects include:

| Field         | Type    | Description                                            |
| ------------- | ------- | ------------------------------------------------------ |
| `id`          | string  | Unique identifier for the news item                    |
| `headline`    | string  | News headline or trend title                           |
| `category`    | string? | Category (e.g., "AI · Technology", "Trending", "News") |
| `timeAgo`     | string? | Relative time (e.g., "2h ago")                         |
| `postCount`   | number? | Number of posts                                        |
| `description` | string? | Item description                                       |
| `url`         | string? | URL to the trend or news article                       |
| `tweets`      | array?  | Related tweets (only when `--with-tweets` is used)     |
| `_raw`        | object? | Raw API response (only when `--json-full` is used)     |

## Query IDs (GraphQL)

X rotates GraphQL “query IDs” frequently. Each GraphQL operation is addressed as:

- `operationName` (e.g. `TweetDetail`, `CreateTweet`)
- `queryId` (rotating ID baked into X’s web client bundles)

`bird` ships with a baseline mapping in `src/lib/query-ids.json` (copied into `dist/` on build). At runtime,
it can refresh that mapping by scraping X’s public web client bundles and caching the result on disk.

Runtime cache:

- Default path: `~/.config/bird/query-ids-cache.json`
- Override path: `BIRD_QUERY_IDS_CACHE=/path/to/file.json`
- TTL: 24h (stale cache is still used, but marked “not fresh”)

Auto-recovery:

- On GraphQL `404` (query ID invalid), `bird` forces a refresh once and retries.
- For `TweetDetail`/`SearchTimeline`, `bird` also rotates through a small set of known fallback IDs to reduce
  breakage while refreshing.

Refresh on demand:

```bash
bird query-ids --fresh
```

The refresh reads the legacy `responsive-web` client bundles. Since late 2026 x.com serves a new app (`x-web`)
whose Relay query IDs X rejects for bird's requests (HTTP 422), so bird does not use them. While x.com serves
only `x-web`, `query-ids --fresh` exits `1` and names each page's cause, and bird keeps using the cached or
baked-in IDs. Requested operations a refresh does not find are listed on stderr.

Exit codes:

- `0`: success (also when nothing was found)
- `1`: runtime error (network, missing credentials, not found), parse errors (unknown option, missing argument), and
  invalid values in most commands
- `2`: rejected before any request: a command or flag the FxTwitter backend cannot serve, an invalid config
  `backend`, bad input to `delete`, `user-tweets`, `list-timeline` or `mentions --user`, and `bird help <unknown>`

## Version

`bird --version` prints `package.json` version plus current git sha when available, e.g. `0.3.0 (3df7969b)`.

## Media uploads

- Attach media with `--media` (repeatable) and optional `--alt` per item.
- Up to 4 images/GIFs, or 1 video (no mixing). Supported: jpg, jpeg, png, webp, gif, mp4, mov.
- Images/GIFs + 1 video supported (uploads via Twitter legacy upload endpoint + cookies; video may take longer to process).

Example:

```bash
bird tweet "hi" --media img.png --alt "desc"
```

## Development

```bash
cd ~/Projects/bird
bun install
bun run build       # dist/ + bun binary
bun run build:dist  # dist/ only
bun run build:binary

bun run dev tweet "Test"     # runs src/cli.ts with tsx
bun run dev --plain check

bun run test          # vitest (not `bun test`, which is bun's own runner)
bun run typecheck     # tsc --noEmit
bun run lint          # oxlint, type-aware (.oxlintrc.json)
bun run format        # oxfmt (.oxfmtrc.json); format:check only checks
bun run deadcode      # fallow dead-code (.fallowrc.jsonc)
bun run check         # all of the above plus the build, as CI runs it
```

## Notes

- GraphQL uses internal X endpoints and can be rate limited (429).
- Query IDs rotate; refresh at runtime with `bird query-ids --fresh` (or update the baked baseline via `bun run graphql:update`).
