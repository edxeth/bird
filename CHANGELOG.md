# Changelog

## 0.11.0 — 2026-12-02

### Breaking Changes

- The package is renamed from `@steipete/bird` to `@edxeth/bird`, marked private, and no longer published to npm or Homebrew; `npm install -g @steipete/bird` and `brew install steipete/tap/bird` install the original bird, not this fork. Install from a clone with `bun link` (README, "Install"), and import the library as `@edxeth/bird` after `bun link @edxeth/bird`. If you already linked a clone, run `bun unlink` before you pull this change and `bun link` after it.

### Added

- Added `skills/bird`, an agent skill that sends an AI agent to `bird --help`, keeps it to the read commands and to a few pages per read (README, "Agent skill").

### Changed

- Changed the FxTwitter User-Agent to name this fork: `bird/<version> (+https://github.com/edxeth/bird)` instead of the original repository.

### Removed

- Removed the bird.fast website (the `docs/` site files and `CNAME`); the README is the documentation.

## 0.10.0 — 2026-12-02

### Added

- Global `--backend <auto|cookies|fxtwitter>` (also the config key `backend`; the flag wins) to read without an X login through the public FxTwitter API (`api.fxtwitter.com`). `auto` (default) keeps the cookies backend when `auth_token` and `ct0` are found and otherwise reads via FxTwitter, saying so in one stderr line; `cookies` is the previous behavior; `fxtwitter` reads no cookies and sends nothing to X's GraphQL API. FxTwitter serves `read` (and the `bird <id-or-url>` shorthand), `thread` and `replies` (`/2/conversation`; replies are the direct replies, as with cookies) and `user-tweets` (`/2/profile/id:<id>/statuses`); every other command, and `user-tweets --since/--until`, fails with `--backend fxtwitter` before any request. There is no fallback between backends after the choice. Paging flags work with FxTwitter cursors (not interchangeable with X cursors); `--json-full` puts the FxTwitter post object in `_raw`. `thread` opened at a reply reads the root's conversation, so other branches are included. When a FxTwitter conversation read ends with fewer direct replies than X's (approximate) reply count, a stderr note says the conversation may be incomplete; a read resumed with `--cursor` that ends says completeness cannot be checked. Malformed FxTwitter pages and redirects are errors (bird does not follow FxTwitter redirects). In `auto`, real cookie extraction failures (permission denied, keyring errors) are still printed as warnings before the info line. The top-level help has a "Backends" section with the differences.
- `viewCount` and `quoteCount` on posts (JSON, library `TweetData`), shown in the `read` stats line (when known) and in Markdown/Obsidian output.

### Changed

- t.co links in post text (also long posts and quoted posts) are replaced by their destination URLs from X's link entities; the t.co link of attached media stays as before.
- Library types: `TweetData`, `GetTweetResult` and `SearchResult` take an optional type parameter for `_raw` (default: the GraphQL result, as before).
- `bird --help` is written so a person or an AI agent can reach a goal from it alone: commands are grouped by whether they need a login and whether they change your X account, and new sections cover inputs, output (stdout vs stderr, JSON shapes), paging, login lookup order, risk, exit codes, config and env. Each `bird <command> --help` states what it returns, whether it needs a login, its default `-n`, paging and examples, and points to `bird --help` instead of repeating it. The README has a short section on what works without a login, and its exit-code and config-precedence notes now match the code (flags win over config, config wins over `BIRD_*` env).
- `follow`/`unfollow` take an argument of digits alone as a user ID, as their help says; before, it was tried as a user name first. Write `@12345` for a user name of digits only.
- `delete --yes --timeline` warns on stderr that a real run chooses its posts again and can find posts the dry run did not list. `bird delete --help` shows how to delete exactly the listed posts: pass the dry run's `--json` IDs to `bird delete --stdin --yes`.
- The query ID cache (`query-ids-cache.json`) records each code's own fetch time (`fetchedAtByOperation`) and the codes found inside their operation's own object (`verifiedOperations`); `fetchedAt` is now the oldest code's time. The file is replaced in one step, refreshes from several bird processes take a lock file next to it (`<cache>.lock`), and a symlinked cache keeps its link. bird versions without these fields still read the file.
- New runtime dependency: `xstate` 5, which drives the status of each `delete` item.

### Fixed

- `bird about 12345678` (an all-digit handle) no longer fails with "too many arguments": bird treated it as the `bird <post>` read shorthand because `about` was missing from its command list. The list now comes from the registered commands and aliases.
- `following` and `followers` with `--json` but no paging flag now print `Next cursor: <c>` on stderr when there are more users, as text output already did; before, plain `--json` gave no way to read the next page.
- `delete` undoes reposts before it deletes posts, and keeps a post (status `skipped`, with the reason) when undoing your repost of it failed; before, the post could be deleted while the repost stayed. A post requested by ID for which X answers with a different post now fails before anything is changed, instead of planning the other post.
- `unfollow` could send a follow query ID (`8h9JVdV8dlSyqyRDJEPCsA`) as a fallback, and treated X error 160 ("already following") as success. Each of `follow` and `unfollow` now sends only codes of its own operation: built-in codes, its own fallbacks and cached codes marked verified; a code known for the other operation is never sent. Error 160 counts as success only for `follow`. Cached codes from older bird versions are not used for follow/unfollow until `bird query-ids --fresh` runs again.
- `query-ids --fresh` (and `bun run graphql:update`) no longer pair an operation name with a query ID up to 4000 characters away, which could take a neighbouring operation's code: a name and a code count only as keys of one object literal. A refresh keeps the cached codes of operations it did not refresh instead of dropping them, and dates new codes from when discovery began.
- Posting with media no longer sends the post when X has not finished processing the upload: an upload still unfinished after 20 status checks fails, also when a status reply has no `processing_info`; before, bird posted after the 20th check or at the first such reply.

## 0.9.0 — 2026-12-02

### Added

- `delete` command to delete your own posts and undo your own reposts by ID/URL, from stdin, or from your profile timeline, with `--before`/`--after` filters and `--cursor` to continue with older timeline entries; dry run unless `--yes`, `--json` report. A requested post that no longer exists is skipped, so reruns are safe.
- Twitter client `deleteTweet()` (GraphQL `DeleteTweet`).
- `following`/`followers --user` accept `@handle`, `handle`, or an x.com profile URL besides a numeric user ID (digits alone stay a user ID; use `@12345` for an all-digit handle).
- `user-tweets --since/--until YYYY-MM-DD` read posts in a date range through X search (`from:handle since:… until:…`), which reaches older posts than the profile timeline; Twitter client `searchUserTweets()`.
- `--markdown` and `--obsidian` output for tweet commands (read, replies, thread, search, mentions, bookmarks, likes, list-timeline, user-tweets, home): Markdown with author, handle, date, post link, text (X Articles as Markdown), media links and quoted posts, no colors; `--obsidian` adds YAML frontmatter (`type`, `id`, `url`, `author`, `handle`, `created`, stats, `tags`). `--markdown`/`--obsidian` are rejected together with each other or with `--json`/`--json-full` (`--json --json-full` stays accepted); the cursor to continue goes to stderr.
- t.co short links (`https://t.co/…` or `t.co/…`) are accepted wherever a tweet ID or URL is (read, replies, thread, reply, unbookmark, and the `bird <url>` shorthand); bird reads the redirect target from t.co without cookies and fails naming the link when it does not lead to a post. The shorthand now also recognizes `mobile.twitter.com`, `mobile.x.com`, `vxtwitter.com`, `fxtwitter.com` and `fixupx.com` post URLs.
- `search --type top|latest|people|media|photos|videos` to pick the X search tab (default `latest`, unchanged); `photos`/`videos` narrow the Media tab with `filter:images`/`filter:videos`. `people` returns user profiles, printed like `followers`; JSON, `--all`, `--max-pages` and `--cursor` work for every type.
- Twitter client `search()`/`getAllSearchResults()` accept a `type` option; new `searchUsers()`/`getAllSearchUsers()` for people search.

### Changed

- `--cursor` without `--all` now respects `-n` (or the command's default count) in `search` (also `--type people`), `bookmarks` (also `--folder-id`), `likes` and `list-timeline`; before, it read every remaining page. `--all`, with or without `--cursor`, still reads to the end or up to `--max-pages`. The client count methods `search()`, `searchUsers()`, `getBookmarks()`, `getBookmarkFolderTimeline()`, `getLikes()` and `getListTimeline()` accept `cursor` and `maxPages` options. For `bookmarks`, `-n` limits the bookmarks selected; thread expansion can still print more posts.
- `-n`/`--count` and `--max-pages` must be positive whole numbers: `1.5`, `10abc` and `-1` fail before any request, naming the value, instead of being truncated or accepted (`search`, `mentions`, `bookmarks`, `likes`, `list-timeline`, `user-tweets`, `followers`, `following`, `replies`, `thread`). The paged client methods (`getUserTweetsPaged()`, `searchUserTweets()`, `search()`, `searchUsers()`, `getBookmarks()`, `getBookmarkFolderTimeline()`, `getLikes()`, `getListTimeline()`, their `getAll*` variants, `getRepliesPaged()`, `getThreadPaged()`) return `{ success: false, error }` for a count or `maxPages` that is not a safe positive integer (NaN, a fraction, zero or less, Infinity); before, `maxPages: NaN` disabled the 100-page cap.
- `user-tweets` reads up to 2000 posts (100 pages) per run instead of 200 (10 pages), still waiting `--delay` between pages; the library `getUserTweetsPaged()` cap rose the same way (`USER_TWEETS_MAX_PAGES`).
- Tooling: development uses bun instead of pnpm (`bun.lock`; the `@steipete/sweet-cookie` patch is applied through bun's `patchedDependencies`). oxfmt replaces Biome for formatting (`bun run format`, `bun run format:check`) and oxlint 1.96 carries the former Biome lint rules (`.oxlintrc.json`, including `eqeqeq`, `no-fallthrough`, `no-case-declarations` and `.js` import extensions), except Biome's `useTopLevelRegex`, which has no oxlint equivalent. fallow checks for dead code (`bun run deadcode`), and `bun run check` runs the type check, format check, lint, dead-code check, tests and build, as CI does. Internal helpers that only their own module used are no longer exported from their modules, and `dist/lib/twitter-client.js` no longer re-exports types that the package entry exports from their own modules; the package entry exports are unchanged, but deep imports of those names from `@steipete/bird/dist/...` break. `bun run dev` now runs the CLI (`src/cli.ts`) instead of the library entry. Installing the package with npm, pnpm or bun is unaffected.
- Library (source-compatibility notes): `OperationName` has `BookmarkAdd` instead of `CreateBookmark`; the CLI context (`src/cli/shared.ts`) replaces the synchronous `extractTweetId` with an async `resolveTweetId`, and `printTweets`/`printTweetsResult` take `format` instead of `json`; successful `SearchResult`s may carry `limitCutPage`, and a resumed call whose first page was cut returns its starting cursor, so a non-null `nextCursor` does not always advance. `getUserTweets()` follows `getUserTweetsPaged()` (exact limit, 100-page cap). New package exports: `SEARCH_RESULT_TYPES`, `SearchResultType`, `SearchTweetType`, `SearchPaginationOptions`, `SearchUsersPaginationOptions`, `SearchUsersResult`.

### Fixed

- `list-timeline` uses the current `ListLatestTweetsTimeline` query ID (`EaZggwYxthCW30dKBN807Q`) as its built-in fallback; the old fallback ID had expired.
- `query-ids --fresh` no longer crashes with a stack trace when x.com links no `responsive-web` client bundles (x.com now serves the `x-web` app). It names each discovery page's cause (HTTP error, or the `x-web` entry it serves), says that bird keeps its cached or baked-in IDs, and exits 1; it also exits 1 when the bundles hold none of the operations, and lists on stderr the operations a refresh did not find. The `x-web` app's Relay query IDs are not adopted: X rejects them with HTTP 422 for bird's request variables.
- `user-tweets`, `search`, `mentions`, `bookmarks` (also `--folder-id`), `likes`, `list-timeline` and the client methods `getUserTweetsPaged()`, `searchUserTweets()`, `search()`, `searchUsers()`, `getLikes()`, `getBookmarks()`, `getBookmarkFolderTimeline()` and `getListTimeline()` no longer skip posts when continuing after `-n`/`limit` ended inside a page: the returned cursor now re-reads that page (continuing may repeat a few posts; `-n` stays exact). When `-n` ends inside the first page of a run, no cursor is returned (`limitCutPage: true` in the client result) and the CLI suggests a larger `-n` on stderr. `getUserTweetsPaged({ wholePages: true })` still returns whole pages.
- `search`, `bookmarks`, `list-timeline` and `likes` print the cursor to continue on stderr in the default text output too, and plain-text output keeps the full body of X Articles that start with a `# Title` heading.
- Plain-text, Markdown and Obsidian output show an X Article's text instead of its preview whenever the text holds more than the title, such as the full body `read` fetches for an article without its title; the preview is shown only when there is nothing else.
- `whoami` and everything that needs the current account (`likes`, `lists`, `mentions` and `followers`/`following` without `--user`) work again: X retired the `account/settings.json` and `verify_credentials.json` endpoints, and the settings page now carries `viewerId`/`viewerScreenName` (the display name only in escaped Relay JSON). The name is read from the viewer's own user record; JSON-shaped text in other fields, such as another person's bio, is not decoded.
- Bookmarking (`bookmark()` in the client) works again: X retired `CreateBookmark` (HTTP 404); bird now sends `BookmarkAdd` with `{ tweetId }`, as the x.com web app does.
- Timelines no longer drop posts that X wraps as `TweetWithVisibilityResults`; `list-timeline` returned no posts at all for such lists.
- `followers`/`following -n` stay exact when X returns more users than asked (seen: 50 for `-n 3`); the extra users are re-read by the cursor or a larger `-n`, never skipped.
- Paging no longer ends at a page that adds no new posts (empty, or only posts already read) while X still returns a new cursor: `user-tweets` (also with `--since`/`--until`), `search`, `bookmarks`, `likes`, `list-timeline` and `followers`/`following --all` read on, stop when a cursor repeats, and after 3 such pages in a row (or at `-n`/`--max-pages`) return that cursor instead of none. `replies`/`thread` paging, which already read on, now also stops at a cursor that comes back and after 3 such pages in a row, returning that cursor.
- `replies` and `thread` without `--all`/`--max-pages` print the cursor to continue on stderr when X offers more (in every output format; JSON stays an array); `getReplies()`/`getThread()` return the page's `nextCursor`.
- `search --all`/`--max-pages` now read the next cursor from `TimelineReplaceEntry` instructions, where X puts it on later search pages; before, paging could stop after the second page. Media-grid pages (`TimelineAddToModule`) are parsed too.
- `--markdown`/`--obsidian` keep other people's post text literal: Obsidian embeds and wikilinks (`![[…]]`, `[[…]]`), Markdown links and images, code spans and HTML tags written in a post (also in quoted posts and article previews) are escaped instead of becoming active syntax, and control characters such as ESC are removed from each field before it is escaped (so `<\rmark>` cannot become an active `<mark>`). A line of post text cannot open a block around bird's own lines: a leading `~~~` code fence, `#` heading, `>` blockquote, or a line of only `-`, `=`, `*` or `_` (a setext underline, thematic break or `---` YAML marker) is escaped, as are Obsidian's `%%` comments and `$$` math blocks; names and article titles stay on their heading line. bird's own headings, media and post links, and X Article bodies stay Markdown.
- The default text output strips terminal control characters (ESC, CSI, BEL, carriage return) from post text, names, article titles, profile bios and list names, descriptions and owners, so a post cannot recolor, clear or rewrite your terminal. This also covers the `user-tweets` progress line on stderr ("Fetching tweets from …"/"Searching posts from …"), `whoami`, `news` items and post previews, the handle `follow`/`unfollow` print, and `about`. JSON output is unchanged. A user whose bio X sends as `null` is printed without a bio.
- `--markdown`/`--obsidian` show only the engagement counts X sent; a missing count is no longer printed as 0.
- Obsidian frontmatter is valid YAML for every name: an unpaired UTF-16 surrogate, which YAML cannot hold, is written as U+FFFD instead of a `\ud800` escape that libyaml rejects.
- A t.co link that does not lead to a post now names only the short link and the target's scheme and host in the error, not the full target with its path, query string, fragment or credentials; an invalid target URL is not printed.
- t.co resolution reads the meta refresh with a small HTML tokenizer that knows tag boundaries and quoted attribute values, so meta tag text inside an attribute value, an HTML comment, or a `script`, `style`, `template`, `textarea` or `title` element is ignored, while `<noscript>` content (where t.co puts its refresh) still counts. Character references in the refresh URL are decoded. When the page does not name one target clearly (refresh elements with different targets, a character reference bird does not decode, an unclear `url` key), bird reports an error instead of guessing. Only `http`/`https` targets on X post hosts count (a redirect to `ftp://x.com/…/status/…` is no longer taken for a post).
- `--json-full` keeps the `TweetWithVisibilityResults` wrapper (with `limitedActionResults`) in `_raw` for wrapped posts; the normalized fields still come from the post inside. `delete` looks inside the wrapper, so a wrapped repost is still undone, never deleted.
- `query-ids --fresh` reports a failed feature-overrides refresh next to a failed query ID refresh instead of hiding it behind a stack trace, and its exit status comes from whether discovery found any operation, not from comparing the cache time with the clock (an unchanged cache dated in the future gave exit 0). The query ID store gains `refreshWithOutcome()`; `refresh()` is unchanged. Concurrent refreshes each report their own outcome: calls for the same operations and force share one refresh, and other calls run one after another against the shared cache.
- `list-timeline --cursor C --max-pages N -n K` returns at most `K` posts: `--max-pages` next to `--cursor` (without `--all`) now caps the pages of the `-n` read, as in `search`, `bookmarks` and `likes`; before, it implied `--all` and ignored `-n`. `--max-pages` without `--cursor` still implies `--all`.
- An invalid `-n` is rejected before any request also next to `--all` (or `list-timeline --max-pages`), which does not apply it: `search x --all -n 10abc` fails instead of searching (`search`, `bookmarks`, `likes`, `list-timeline`). `replies`/`thread` check `--max-pages` before resolving a t.co link. The client count methods (`search()`, `searchUsers()`, `getBookmarks()`, `getBookmarkFolderTimeline()`, `getLikes()`, `getListTimeline()`, `getUserTweetsPaged()`, `searchUserTweets()`) reject the string `'unlimited'` like any other non-number count; before, it read every page. Only the `getAll*` methods read without a count.
- `getThreadPaged(id, { cursor })` (and `thread <id> --cursor`) no longer drops the rest of a conversation when `<id>` is a reply that the page at the cursor does not hold: it reads the post's conversation ID from its first page (one extra request) instead of taking `<id>` for the root.
- `mentions` no longer ends silently when X offers more: after 3 search pages in a row without new posts (or when more posts are available), it prints on stderr the `bird search "@handle" -n … --cursor "…"` command that continues; JSON stdout stays an array.
- `read`/`getTweet()` fetch the full body of a title-only X Article also when X wraps the post as `TweetWithVisibilityResults` (in the TweetDetail result, in the conversation entries or in the author's article timeline); before, a wrapped Article showed only its title, or was not found among the conversation entries. `_raw` keeps the wrapper.
- `whoami` reads the display name from the settings page's Relay JSON by decoding it and matching the viewer's `screen_name`, whatever the field order, other fields in between, escaping or other users in the payload.

## 0.8.0 — 2026-01-19

### Added

- `bookmarks` thread expansion controls (`--expand-root-only`, `--author-chain`, `--author-only`, `--full-chain-only`, `--include-ancestor-branches`, `--include-parent`, `--thread-meta`, `--sort-chronological`) for richer context exports (#55) — thanks @kkretschmer2.
- `--chrome-profile-dir` to point at Chromium profile directories or cookie DB files (Arc/Brave/etc) for cookie extraction (#16) — thanks @tekumara.
- `about` command to report account origin/location metadata (#51) — thanks @pjtf93.
- `follow`/`unfollow` commands to manage follows (#54) — thanks @citizenlee.
- Twitter client now supports like/unlike/retweet/unretweet/bookmark via the engagement mixin (#53) — thanks @the-vampiire.

### Fixed

- `bookmarks` expanded JSON now preserves pagination `nextCursor`, and full-chain filtering only includes ancestor branches when requested.
- Follow/unfollow REST fallback now supports cursor pagination for followers/following (#54).
- About account live coverage now verifies data extraction paths (#51) — thanks @pjtf93.

### Tests

- Live tests now exercise engagement mutations (opt-in) (#53) — thanks @the-vampiire.

## 0.7.0 — 2026-01-12

### Added

- `home` command for the "For You" and "Following" home timelines (#31) — thanks @odysseus0.
- `news`/`trending` command for Explore tabs with AI-curated headlines (#39) — thanks @aavetis.
- `user-tweets` command to fetch a user's profile timeline (#34) — thanks @crcatala.
- `replies` and `thread` now support pagination (`--all`, `--max-pages`, `--cursor`, `--delay`) (#35) — thanks @crcatala.
- `search` now supports pagination (`--all`, `--max-pages`, `--cursor`) (#42) — thanks @pjtf93.
- `likes` now supports pagination (`--all`, `--max-pages`, `--cursor`) (#44) — thanks @jsholmes.
- `list-timeline` now supports pagination (`--all`, `--max-pages`, `--cursor`) (#30) — thanks @zheli.
- Rich text output now shows article previews, quoted tweets, and media links (#32) — thanks @odysseus0.
- Long-form article tweets now render rich Draft.js content blocks/entities (#36) — thanks @crcatala.

### Changed

- Library typing: `SearchResult` is now a discriminated union (so `error` only exists when `success: false`).

### Fixed

- Lists GraphQL feature flags updated to prevent 400s (#27) — thanks @zheli.
- Lists feature overrides now scope new GraphQL flags correctly (#50) — thanks @ryanh-ai.
- Tweet detail parsing now tolerates partial GraphQL errors when usable data exists (#48) — thanks @jsholmes.
- News output now respects `--tweets-per-item`, keeps unique IDs, and parses non-add entry instructions (#39) — thanks @aavetis.
- Following/followers pagination now guards repeat cursors and standardizes JSON output (#28) — thanks @malpern.
- Likes pagination now follows cursors and avoids stalling on duplicate pages (#12) — thanks @titouv.
- macOS cookie extraction now supports Brave keychain storage (#40) — thanks @gakonst.
- Terminal hyperlinks now sanitize control characters before emitting OSC 8 sequences (#29) — thanks @mafulafunk.
- `pnpm run build:dist` now succeeds after tightening JSON/pagination option typing in tweet output commands.

### Tests

- Following: split following/likes tests + cover cursor handling (#33) — thanks @VACInc.

## 0.6.0 — 2026-01-05

### Added

- Bookmark exports now support pagination (`--all`, `--max-pages`) with retries (#15) — thanks @Nano1337.
- `lists` + `list-timeline` commands for Twitter Lists (#21) — thanks @harperreed
- Tweet JSON output now includes media items (photos, videos, GIFs) (#14) — thanks @Hormold
- Bookmarks can resume pagination from a cursor (#26) — thanks @leonho
- `unbookmark` command to remove bookmarked tweets (#22) — thanks @mbelinky.

### Changed

- Feature flags can be overridden at runtime via `features.json` (refreshable via `query-ids`).

### Fixed

- GraphQL feature flags now include `post_ctas_fetch_enabled` to avoid 400s (#38) — thanks @philipp-spiess.

## 0.5.1 — 2026-01-01

### Changed

- `bird --help` now includes explicit “Shortcuts” and “JSON Output” sections (documents `bird <tweet-id-or-url>` shorthand + `--json`).
- Release docs now include explicit npm publish verification steps.

### Fixed

- `pnpm bird --help` now works (dev script runs the CLI entrypoint, not the library entrypoint).
- `following`/`followers` now fall back to internal v1.1 REST endpoints when GraphQL returns `404`.

### Tests

- Add root help output regression test.
- Add opt-in live CLI test suite (real GraphQL calls; skipped by default; gated via `BIRD_LIVE=1`).

## 0.5.0 — 2026-01-01

### Added

- `likes` command to list your liked tweets (thanks @swairshah).
- Quoted tweet data in JSON output + `--quote-depth` (thanks @alexknowshtml).
- `following`/`followers` commands to list users (thanks @lockmeister).

### Changed

- Query ID updater now tracks the Likes GraphQL operation.
- Query ID updater now tracks Following/Followers GraphQL operations.
- Query ID updater now tracks BookmarkFolderTimeline and keeps bookmark query IDs seeded.
- `following`/`followers` JSON user fields are now camelCase (`followersCount`, `followingCount`, `isBlueVerified`, `profileImageUrl`, `createdAt`).
- Cookie extraction timeout is now configurable (default 30s on macOS) via `--cookie-timeout` / `BIRD_COOKIE_TIMEOUT_MS` (thanks @tylerseymour).
- Search now paginates beyond 20 results when using `-n` (thanks @ryanh-ai).
- Library exports are now separated from the CLI entrypoint for easier embedding.

## 0.4.1 — 2025-12-31

### Added

- `bookmarks` command to list your bookmarked tweets.
- `bookmarks --folder-id` to fetch bookmark folders (thanks @tylerseymour).

### Changed

- Cookie extraction now uses `@steipete/sweet-cookie` (drops `sqlite3` CLI + custom browser readers in `bird`).
- Query ID updater now tracks the Bookmarks GraphQL operation.
- Lint rules stricter (block statements, no-negation-else, useConst/useTemplate, top-level regex, import extension enforcement).
- `pnpm lint` now runs both Biome and oxlint (type-aware).

### Tests

- Coverage thresholds raised to 90% statements/lines/functions (80% branches).
- Added targeted Twitter client coverage suites.

## 0.4.0 — 2025-12-26

### Added

- Cookie source selection: `--cookie-source safari|chrome|firefox` (repeatable) + `cookieSource` config (string or array).

### Fixed

- `tweet`/`reply`: fallback to `statuses/update.json` when GraphQL `CreateTweet` returns error 226 (“automated request”).

### Breaking

- Remove `allowSafari`/`allowChrome`/`allowFirefox` config toggles in favor of `cookieSource` ordering.

## 0.3.0 — 2025-12-26

### Added

- Safari cookie extraction (`Cookies.binarycookies`) + `allowSafari` config toggle.

### Changed

- Removed the Sweetistics engine + fallback. `bird` is GraphQL-only.
- Browser cookie fallback order: Safari → Chrome → Firefox.

### Tests

- Enforce coverage thresholds (>= 70% statements/branches/functions/lines) + expand unit coverage for version/output/Twitter client branches.

## 0.2.0 — 2025-12-26

### Added

- Output controls: `--plain`, `--no-emoji`, `--no-color` (respects `NO_COLOR`).
- `help` command: `bird help <command>`.
- Runtime GraphQL query ID refresh: `bird query-ids --fresh` (cached on disk; auto-retry on 404; override cache via `BIRD_QUERY_IDS_CACHE`).
- GraphQL media uploads via `--media` (up to 4 images/GIFs, or 1 video).

### Fixed

- CLI `--version`: read version from `package.json`/`VERSION` (no hardcoded string) + append git sha when available.

### Changed

- `mentions`: no hardcoded user; defaults to authenticated user or accepts `--user @handle`.
- GraphQL query ID updater: correctly pairs `operationName` ↔ `queryId` (CreateTweet/CreateRetweet/etc).
- `build:dist`: copies `src/lib/query-ids.json` into `dist/lib/query-ids.json` (keeps `dist/` in sync).
- `--engine graphql`: strict GraphQL-only (disables Sweetistics fallback).

## 0.1.1 — 2025-12-26

### Changed

- Engine default now `auto` (GraphQL primary; Sweetistics only on fallback when configured).

### Tests

- Add engine resolution tests for auto/default behavior.

### Fixed

- GraphQL read: rotate TweetDetail query IDs with fallback to avoid 404s.

## 0.1.0 — 2025-12-20

### Added

- CLI commands: `tweet`, `reply`, `read`, `replies`, `thread`, `search`, `mentions`, `whoami`, `check`.
- URL/ID shorthand for `read`, plus `--json` output where supported.
- GraphQL engine with cookie auth from Firefox/Chrome/env/flags (macOS browsers).
- Sweetistics engine (API key) with automatic fallback when configured.
- Media uploads via Sweetistics with per-item alt text (images or single video).
- Long-form Notes and Articles extraction for full text output.
- Thread + reply fetching with full conversation parsing.
- Search + mentions via GraphQL (latest timeline).
- JSON5 config files (`~/.config/bird/config.json5`, `./.birdrc.json5`) with engine defaults, profiles, allowChrome/allowFirefox, and timeoutMs.
- Request timeouts (`--timeout`, `timeoutMs`) for GraphQL and Sweetistics calls.
- Bun-compiled standalone binary via `pnpm run build`.
- Query ID refresh helper: `pnpm run graphql:update`.
