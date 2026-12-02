# Releasing bird

bird ships from GitHub only: no npm package and no Homebrew formula. Users install from a clone (README, "Install").

1. Version bump
   - Update `package.json` `version` (semver, e.g., `0.11.0`).
   - Update `CHANGELOG.md` and tag the release section.

2. Clean build & checks
   - `bun install`
   - `bun run check` (typecheck, format, lint, dead code, tests, build)

3. Git tag
   - Commit, then `git tag v<version> && git push origin main v<version>`.

4. Optional: GitHub release
   - Create it from the tag with the changelog notes.
   - Attach the single-file binary from `bun run build:binary` (`./bird`) if you want one.

## Notes

- Config defaults (JSON5) and Safari/Chrome/Firefox cookie selection are documented in `README.md` — keep that in sync for each release.
