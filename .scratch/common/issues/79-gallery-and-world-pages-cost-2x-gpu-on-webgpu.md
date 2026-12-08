# 79: Gallery and world pages cost ~2× the GPU time on WebGPU that they cost on WebGL

**Status:** needs-triage
**Blocked by:** None (can start immediately).

Found by the forest baseline (common 65, [`research/forest-baseline.md`](../research/forest-baseline.md) §2.2–2.3).
`worldgen/vanilla/gallery.html` and `world.html` spend about twice the GPU time per frame on WebGPU as on `?webgl`, for
the same scene. Tree instances, triangles and draws match across the backends. The createDemoWorld pages do not show
the gap.

GPU ms per frame are three's timestamp queries, summed over all render passes. The RTX 3070 was shared with other
agents, and each value is the median of 3 runs.

| view | WebGPU GPU ms | WebGL GPU ms | capped fps WebGPU / WebGL |
|---|---|---|---|
| gallery overview | 27.4 (19.4, 31.7, 27.4) | 15.1 (14.5, 15.1, 16.6) | 26 / 59.5 |
| gallery overview `?impostors` | 25.8 (37.3, 25.8, 23.0) | 12.4 (13.8, 12.4, 10.5) | 20 / 59.5 |
| world forest valley | 38.2 (37.8, 54.1, 38.2) | 15.8 (15.8, 15.3, 16.5) | 21 / 56 |
| world forest valley `?impostors` | 28.3 (28.1, 28.3, 29.1) | 15.2 (15.0, 15.2, 15.2) | 34 / 59.6 |
| control: heightfield ground `?impostors` (createDemoWorld) | 11.2 | 10.9 | 59.5 / 59.5 |
| control: planet at 1 km / 10 km (createDemoWorld) | 11.4 / 11.5 | 11.6 / 11.5 | 59.5 / 59.5 |

Trees are not the cause. The forest view with impostors draws 7.7M triangles and still pays ~13 ms more on WebGPU. The
per-tier toggle (§4 of the research doc) puts all of today's trees on those views at a few ms. The cost is in something
the gallery and world pages draw and createDemoWorld does not. Candidates to bisect: the world page's water, clouds and
atmosphere, and the gallery's post-processing or sky.

The WebGL timer runs high under load (research doc §4). The real gap is therefore at least what the table shows.

Reproduce with the baseline harness (`.scratch/common/research/forest-baseline/`):

```sh
npx vite example --port 8479 --strictPort --host 127.0.0.1
R=.scratch/common/research/forest-baseline
node $R/forest-shot.mjs --jobs $R/sheet-uncapped.json --only gallery,world-forest,heightfield-imp --runs 3 --uncapped --gputime --out /tmp/g.jsonl
node $R/forest-shot.mjs --jobs $R/sheet-uncapped.json --only gallery,world-forest,heightfield-imp --runs 3 --uncapped --gputime --webgl --out /tmp/g.jsonl
python3 $R/doc_tables.py uncapped /tmp/g.jsonl
```

- [ ] Find which pass or material makes the gallery and world pages ~2× more expensive on WebGPU (per-pass GPU timestamps, or bisect by hiding scene parts)
- [ ] Fix it, or record why it is inherent to the WebGPU backend
- [ ] Re-measure: gallery overview and world forest valley GPU ms within ~20 % of `?webgl`, capped WebGPU at 60 fps on the 3070

## Comments

- **2026-12-08** — Filed by the forest baseline agent (common 65). The measurements ran on a loaded machine (CPU load
  average median 35–42); re-measure on a quiet one before bisecting.
