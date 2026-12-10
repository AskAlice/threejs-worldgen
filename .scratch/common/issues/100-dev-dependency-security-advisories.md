# 100: Dev dependency security advisories

**What to build:** `npm audit` on `main` (2026-12-06) reports six advisories, all in build and dev tooling:

| Severity | Package | Affected | Pulled in by | Fix |
|---|---|---|---|---|
| critical | cross-spawn | 7.0.0 – 7.1.0 | transitive | `npm audit fix` |
| high | vite | 8.3.0 – 8.3.2 | direct (dev server, demo build) | `npm audit fix` |
| high | markdown-it | ≤ 14.3.2 | typedoc | `npm audit fix` |
| moderate | typedoc | 0.23.26 – 0.28.20 | direct | audit suggests a downgrade; check for a newer release instead |
| moderate | minimatch | 7.0.0 – 11.0.7 | typedoc | follows typedoc |
| low | esbuild | 0.27.3 – 0.28.0 | tsup | Dependabot PR #92 (0.28.2) |

The published packages aren't affected unless one of these is a runtime dependency; confirm that. esbuild's advisory
(GHSA-g7r4-m6w7-qqqr) only affects its dev server on Windows.

Dependabot PR #92 (branch `dependabot/npm_and_yarn/npm_and_yarn-fa0e04ea13`, 2026-10-21) also raises `tsup` from `^8.5.1`
to `^9.0.0`, a major version, and its lockfile is based on a `main` from October. Regenerate it (`@dependabot rebase`, or
make the same bump by hand), then check that every package still builds before merging.

**Blocked by:** None (can start immediately).

**Status:** open

**Type:** bug

- [ ] No published package has one of these as a runtime dependency (`npm ls --omit=dev`)
- [ ] `npm audit` reports no high or critical advisories
- [ ] PR #92 is rebased and merged, or closed with the bump done here; every package builds with the tsup version chosen
- [ ] Typecheck, `npm test` and `npm run build:site` pass

## Comments

- **2026-12-06** — Found while auditing unmerged branches.
- **2026-12-10** — Filed on alice-mac as common 29 in a commit that never left that machine (`d335a5f`). Renumbered to 100 when it was merged, because `main` already had tickets numbered 29. The advisory list is from 2026-12-06; re-run `npm audit` before acting on it.
