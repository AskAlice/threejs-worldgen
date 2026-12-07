---
name: photoreal-review
description: >-
  Screenshot any threejs-worldgen package OR demo URL, run a dual-model 50-point quantitative
  photorealism survey on both Gemini 4 Neon and Claude Fable 5.2, persist scores and codebase
  suggestions in a per-package & per-screenshot store, aggregate and group top suggestions by
  modified files, and dispatch parallel agents to implement improvements across geometry, shaders,
  textures/materials, lighting, physics/logic, and scene detail. Use when asked to review, score,
  or improve the photorealism of any package or demo page in this repository.
---

# Photorealism Visual Review & Parallel Improvement Pipeline

Works in both **Antigravity** and **Claude Code**.

## Inputs

Accepts either:
- **A package name**: e.g. `city`, `threejs-city`, `grass`, `wave-function-collapse`, `wfc`, `water`, `particles`, `worldgen`, or `all`.
- **A demo page URL or path**: e.g. `http://localhost:8460/demo/city/vanilla/city.html`, `/demo/water/vanilla/water.html?preset=storm`, `wave-function-collapse/vanilla/volume-editor.html`, or a published URL.

## Procedure

### 1. Ensure Dev Server & Capture Screenshots

Verify the dev server is responding (`http://localhost:8460/demo/demos.html`); start `npm run dev` in the background if it is down.

Pick the next round ID for the resolved package (check `.scratch/photorealism/packages/<pkg>/history.json` — e.g. `round-001`, `round-002`, ...) and run:

```bash
node scripts/photorealism/capture.mjs --target "<package-or-url>" --round <roundId> --concurrency 4
```

Output:
- Clean viewport PNGs under `.scratch/photorealism/packages/<pkg>/rounds/<roundId>/shots/<shot>.png`
- Capture manifest at `.scratch/photorealism/runs/<roundId>/capture-manifest.json`

Verify every target shot succeeded with zero fatal runtime/shader errors before reviewing.

### 2. Dual-Model 50-Point Photorealism Survey (`gemini-4-neon` + `claude-fable-5-2`)

> Keep PNG image reads inside delegated review workers only (never load bulk screenshots into the coordinator context).

Generate the standardized 10-question / **50-point** prompt + schema reference:

```bash
node scripts/photorealism/rubric.mjs --manifest .scratch/photorealism/runs/<roundId>/capture-manifest.json
```

See [references/rubric.md](references/rubric.md) for the exact 10 questions (`0–5` each = **out of 50**) plus shot-specific diagnostic questions.

Dispatch **both** models in parallel against the captured screenshots and each shot's relevant `sourceFiles`:

1. **Gemini 4 Neon** (`gemini-4-neon`):
   - **Via T3 Code MCP (`delegate_task`):** `target: { providerInstanceId: "antigravity_2", driverKind: "antigravity", model: "gemini-4-neon", options: { thought_level: "high" } }`
   - **Fallback in Antigravity workflow / CLI:** `run_workflow` `agent(model="pro")` OR `gemini -m gemini-4-neon -p ... -o json`
2. **Claude Fable 5.2** (`claude-fable-5-2`):
   - **Via T3 Code MCP (`delegate_task`):** `target: { providerInstanceId: "claudeAgent", driverKind: "claudeAgent", model: "claude-fable-5-2", options: { effort: "medium" } }`
   - **Fallback in Claude Code / CLI:** subagent or `claude -p --model claude-fable-5-2 ...`

Each reviewer must inspect the screenshot image(s), inspect the relevant codebase source files, score all 10 core questions (`0–5`), answer 2–3 shot-specific questions, and return structured JSON `{ reviews: [...] }` proposing concrete codebase improvements (geometry, TSL shaders, materials/textures, lighting/shadows/atmosphere, physics/simulation logic, or secondary scene detail) with exact `targetFiles`.

Persist **both** models' JSON outputs into the package's permanent multi-round store:

```bash
node scripts/photorealism/store.mjs ingest --round <roundId> --model gemini-4-neon --input <gemini-reviews.json> --manifest .scratch/photorealism/runs/<roundId>/capture-manifest.json
node scripts/photorealism/store.mjs ingest --round <roundId> --model claude-fable-5-2 --input <claude-reviews.json> --manifest .scratch/photorealism/runs/<roundId>/capture-manifest.json
```

Records are written to:
- `.scratch/photorealism/packages/<pkg>/screenshots/<shotSlug>.json` (append-only round history + persistent deduplicated suggestions keyed to that exact screenshot)
- `.scratch/photorealism/packages/<pkg>/history.json` (round score progression per model)

### 3. Aggregate, Rank & Group by Modified File

```bash
node scripts/photorealism/aggregate.mjs --package <pkg> --round <roundId> --top 15
```

Optionally pass an LLM ranker's consolidated JSON ordering via `--apply-ranking <ranking.json>`. Every suggestion `#1..#N` has its rank stored permanently inside its screenshot JSON file (so suggestions outside the top cut stay organized with their screenshot for subsequent rounds).

`aggregate.mjs` uses union-find over `targetFiles` to partition the top suggestions into **disjoint file-owner groups** (`dispatch-plan.json`), ensuring parallel implementation agents never edit conflicting files.

### 4. Dispatch Parallel Implementation Agents

For each group in `.scratch/photorealism/packages/<pkg>/rounds/<roundId>/dispatch-plan.json` (or global `.scratch/photorealism/dispatch-plan.json`), launch a parallel worker (`t3-code` `delegate_task` with `isolation: "worktree"`, Antigravity `run_workflow` `workspace="branch"`, or Claude Code worktree `Agent`) owning strictly `group.targetFiles`:
- Respect repo invariants: parametric JSON options, deterministic seeds, plain three.js first + R3F parity where applicable, JSDoc on any new exports (for TypeDoc), NEVER break public package exports or edit `.prove-it/snapshots/*/exports.txt`.
- Run `npm run typecheck` and relevant package tests in the worker branch/worktree.

### 5. Integrate, Mark Done & Verify Next Round

1. Apply/merge all worker patches into the working branch and resolve any minor integration edge cases.
2. Mark implemented suggestion IDs `done` in the store:
   ```bash
   node scripts/photorealism/store.mjs mark-done --package <pkg> --ids <id1,id2,...> --commit <sha> --round <roundId>
   ```
3. Verify: `npm run typecheck`, affected `node --conditions=worldgen-source --test ...`, `npm run check:options`, `npm run check:manifests`, and scoped `npx biome check --write <touched-files>`.
4. Re-run Step 1 & Step 2 with `<nextRoundId>` (e.g. `round-002`) — the store appends the new screenshots, `/50` scores, and any follow-up suggestions right alongside the previous round for that package.
