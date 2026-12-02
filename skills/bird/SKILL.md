---
name: bird
description: 'Read and search X (Twitter) with a revamped bird CLI: posts, threads, replies, profiles, search, lists, news and more. Use it for any x.com or twitter.com link or account, instead of fetching, scraping or browsing those pages. Also use it when the task does not name X, to find what people, maintainers or companies say about a topic, release or incident, or what is trending now; web search misses most of X.'
---

# bird

`bird --help` and `bird <command> --help` are the complete, current reference. Read them before your first command.

What the help leaves to you:

- When bird finds login cookies, it acts as the owner's real X account. Run only the read commands. The write commands (tweet, reply, follow, unfollow, unbookmark, delete) act in public under the owner's name and can get the account blocked; they are the owner's to run.
- Bound each read with `-n` or `--max-pages`. Reads also go out as the owner's account, and an unbounded `--all` on a busy search or thread can hit X's rate limits.
