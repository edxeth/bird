# Changelog

## Unreleased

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
- `user-tweets` reads up to 2000 posts (100 pages) per run instead of 200 (10 pages), still waiting `--delay` between pages; the library `getUserTweetsPaged()` cap rose the same way (`USER_TWEETS_MAX_PAGES`).

### Fixed
- `query-ids --fresh` no longer crashes with a stack trace when x.com links no `responsive-web` client bundles (x.com now serves the `x-web` app). It names each discovery page's cause (HTTP error, or the `x-web` entry it serves), says that bird keeps its cached or baked-in IDs, and exits 1; it also exits 1 when the bundles hold none of the operations, and lists on stderr the operations a refresh did not find. The `x-web` app's Relay query IDs are not adopted: X rejects them with HTTP 422 for bird's request variables.
- `user-tweets`, `search`, `mentions`, `bookmarks` (also `--folder-id`), `likes`, `list-timeline` and the client methods `getUserTweetsPaged()`, `searchUserTweets()`, `search()`, `searchUsers()`, `getLikes()`, `getBookmarks()`, `getBookmarkFolderTimeline()` and `getListTimeline()` no longer skip posts when continuing after `-n`/`limit` ended inside a page: the returned cursor now re-reads that page (continuing may repeat a few posts; `-n` stays exact). When `-n` ends inside the first page of a run, no cursor is returned (`limitCutPage: true` in the client result) and the CLI suggests a larger `-n` on stderr. `getUserTweetsPaged({ wholePages: true })` still returns whole pages.
- `search`, `bookmarks`, `list-timeline` and `likes` print the cursor to continue on stderr in the default text output too, and plain-text output keeps the full body of X Articles that start with a `# Title` heading.
- Plain-text, Markdown and Obsidian output show an X Article's text instead of its preview whenever the text holds more than the title, such as the full body `read` fetches for an article without its title; the preview is shown only when there is nothing else.
- `whoami` and everything that needs the current account (`likes`, `lists`, `mentions` and `followers`/`following` without `--user`) work again: X retired the `account/settings.json` and `verify_credentials.json` endpoints, and the settings page now carries `viewerId`/`viewerScreenName` (the display name only in escaped Relay JSON).
- Bookmarking (`bookmark()` in the client) works again: X retired `CreateBookmark` (HTTP 404); bird now sends `BookmarkAdd` with `{ tweetId }`, as the x.com web app does.
- Timelines no longer drop posts that X wraps as `TweetWithVisibilityResults`; `list-timeline` returned no posts at all for such lists.
- `followers`/`following -n` stay exact when X returns more users than asked (seen: 50 for `-n 3`); the extra users are re-read by the cursor or a larger `-n`, never skipped.
- `search --all`/`--max-pages` now read the next cursor from `TimelineReplaceEntry` instructions, where X puts it on later search pages; before, paging could stop after the second page. Media-grid pages (`TimelineAddToModule`) are parsed too.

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
