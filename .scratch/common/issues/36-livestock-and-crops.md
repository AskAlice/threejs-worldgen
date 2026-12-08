# 36: Livestock and crops with real anatomy

**What to build:** Replace the box livestock with organic meshes we design ourselves (no third-party scans or models; decided 2026-12-08) with hide, wool and skin textures, at real scale. Upgrade the crop meshes.

**GLB constraint:** only changes that survive a glTF/GLB export of the asset: mesh geometry, normals, UVs, vertex colours and glTF PBR materials (base colour, metallic-roughness, normal, occlusion and emissive image textures; KHR transmission, IOR, clearcoat, sheen, specular, emissive_strength). Procedural shader nodes must be baked to image textures. No render, lighting, world, layout or camera changes. The source review is ticket 28 (common).

**Files:** the animal and crop builders in `scripts/blender/rural.py`

**Blocked by:** 35 (landed 2026-12-06)

**Status:** ready-for-agent

## Acceptance

- [ ] R53 Cows (Holstein and brown; real anatomy, hide texture)
- [ ] R54 Sheep (fleece mesh and texture)
- [ ] R55 Pigs (connected tail, skin texture)
- [ ] R56 Chickens at about 0.35 m, with wings, tail and feet
- [x] R57 Corn stalk geometry and leaf texture with alpha
- [x] R58 Wheat: heads attached, awns, denser tufts
- [x] R11 (rural scale part)
- [x] Re-rendered with `scripts/blender/render_assets.py --only <asset>`, and the before/after images are linked in Comments
- [x] A GLB export round trip (export, re-import into an empty scene) shows the same look

## Comments

- 2026-12-06: Split from ticket 28 (common) on request: one ticket per area, GLB-retainable changes only.
- 2026-12-06: Replaced all box/primitive livestock and sparse crops in `scripts/blender/rural.py` (`leaf`, `corn_stalk`, `wheat_tuft`, `cow`, `sheep`, `pig`, `chicken`, `crop_group` plus new private organic sculpting & GLB-safe baking helpers `_write_png_rgba`, `_baked_organic_mat`, `_catmull_clark_bm`, `_add_organic_loft`, `_add_tapered_limb`, `_add_sculpted_ear`, `_add_cloven_hoof`, `_add_uv_ellipsoid` and per-species baked PBR texture generators; zero edits outside owned functions). All geometry is procedural in Python (no external scans) and 100% GLB-safe (canonical `KHR_materials_sheen` via `Sheen Weight=1.0` + `Sheen Tint=(s,s,s,1)`, `KHR_materials_clearcoat`, `KHR_materials_transmission`, and RGBA `alphaMode: MASK` with `doubleSided: true`):
  - **R53 Cows (`Cow Holstein`, `Cow Brown`):** Built Catmull-Clark subdivided organic bovine anatomy (`2.52 m` long × `0.78 m` wide, `~1.45 m` at withers, `1.53–1.58 m` to horn tips, `z = 0.0` hooves) with prominent withers, deep brisket/dewlap, broad rectangular-wedge skull & blunt moist pebbled muzzle with nostrils, cupped ears, curved keratin horns, glossy eyes, seamlessly tucked articulated front/hind legs (knees, prominent hocks, fetlocks, pasterns, split cloven hooves), udder with 4 teats, and hanging tail with hairy switch tuft. Baked 512×512 seamless directional-hair PBR hides (domain-warped hair-feathered Holstein piebald patches per seed variant, and Hereford chestnut-bay with cream face) + pasture-dust belly/lower-leg weathering.
  - **R54 Sheep (`Sheep`):** Replaced bubble-cloud spheres with a unified Catmull-Clark smoothed plump fleece torso (`1.27 m × 0.62 m × 0.91 m`) with multi-harmonic organic fleece lock displacement, docked woolly tail, woolly crown topknot, sculpted dark velvety Suffolk head with drooping ears & glossy eyes, and thin articulated dark legs with cloven hooves. Baked 512×512 domain-warped cellular curly-wool fleece texture with crevice AO, crisp normal relief, and `KHR_materials_sheen`.
  - **R55 Pigs (`Pig`):** Replaced balloon pig with a stocky sculpted farm hog (`1.63 m × 0.55 m × 0.80 m`) with arched back, heavy jowls, dished brow, broad flat-rimmed cartilaginous snout disc with nostrils, floppy forward-folded ears, seamlessly tucked legs ending in dark split trotters, and a continuous connected 1.25-turn corkscrew curly tail emerging cleanly behind the upper rump. Baked 512×512 dusty pinkish-ochre pig skin texture with pores, sparse bristles, and dried pen-mud spatter along belly/flanks/lower legs.
  - **R56 Chickens (`Chicken White`, `Chicken Brown`):** Rescaled to real hen height **`0.344 m`** (`0.375 m × 0.172 m × 0.344 m`, down from `0.58 m`), sculpted organic avian body + S-curved neck + head, contoured folded side wings hugging both flanks, 9-feather fanned poultry tail (no box paddle), serrated fleshy red comb & paired wattles, curved two-part beak, feathered drumsticks, scaly yellow-ochre tarsi, and 4-toed splayed feet with claws resting on `z = 0.0`. Baked 512×512 imbricated overlapping feather plumage textures (warm ivory white & russet-mahogany brown).
  - **R57 Corn (`Corn Stalk`) & `crop_group`:** Segmented cane stalk with node rings & brace roots, 13 arching 3D-spiral V-creased leaves using a baked 512×512 RGBA botanical corn-leaf texture (wavy ruffled margins, pale central midrib, parallel venation, subtle `KHR_materials_transmission` backlighting, `alphaMode: MASK`, `doubleSided: true`), 2 angled ribbed husk ears with drooping silk tufts, and a 6-branch alpha-masked pollen tassel (`500` tris/plant). Tightened effective in-row planting spacing in `crop_group()` (`0.60 m → 0.27 m`) and added raised tilled cosine furrow ridges with metric UVs to the field soil bed.
  - **R58 Wheat (`Wheat Tuft`) & `crop_group`:** Dense 30-stem clump (`1.125 m` tall, `1,020` tris) with 3D 3-sided tubular curved stems (never vanishing edge-on), braided golden grain heads directly attached along exact terminal stem tangents (`1.2 cm` overlap, zero floating heads), baked 512×512 RGBA bearded spikelet + delicate golden awn texture (`alphaMode: MASK`, `doubleSided: true`), and 15 curling golden flag leaves. Tightened effective tuft spacing in `crop_group()` (`0.50 m → 0.34 m`) with organic jitter and sinusoidal wind-wave lean.
  - **R11 (rural scale):** Corrected chicken height to `0.344 m`, cattle to `~1.45 m` withers / `~2.5 m` length, sheep to `0.91 m`, pigs to `0.80 m`, and tightened corn/wheat planting densities in `crop_group()`.
  - **Verification:**
    - Full world check (`blender -b --factory-startup --python scripts/blender/world.py -- --seed 3 --check`):
      - Before: exited 0, `check: ok`, `real 0m33.326s`.
      - After: exited 0, `check: ok`, zero warnings, `real 0m36.059s` (`rural: {'farmhouse': 3, 'barn': 3, 'machine shed': 3, 'chicken coop': 3, 'silos': 6, 'fence segments': 725, 'cows': 21, 'sheep': 41, 'pigs': 15, 'chickens': 42, 'corn fields': 5, 'corn plants': 130338, 'wheat fields': 3, 'wheat plants': 36663, 'tractors': 6, 'trees': 45}`). Note: `Farmer.field` count reporting still reflects the input spacing passed by `Farmer` (since `Farmer` is outside ticket 36's edited functions), while `crop_group()` instances at the tightened `0.27 m` corn / `0.34 m` wheat spacing.
    - GLB export round trip (export -> empty scene re-import -> render, all 6 visually identical to direct renders, leaf & wheat awn `alphaMode: MASK` confirmed preserved):
      - `cow-holstein`: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/glb/cow-holstein.glb` (1,038.7 KB, 5,240 tris, 6 materials, `KHR_materials_sheen`, `KHR_materials_clearcoat`, `KHR_materials_specular`, `KHR_materials_ior`) → `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/glb/cow-holstein-roundtrip.png`
      - `sheep`: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/glb/sheep.glb` (1,500.3 KB, 3,344 tris, 4 materials, `KHR_materials_sheen`, `KHR_materials_clearcoat`, `KHR_materials_specular`, `KHR_materials_ior`) → `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/glb/sheep-roundtrip.png`
      - `pig`: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/glb/pig.glb` (1,035.1 KB, 3,260 tris, 4 materials, `KHR_materials_sheen`, `KHR_materials_clearcoat`, `KHR_materials_specular`, `KHR_materials_ior`) → `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/glb/pig-roundtrip.png`
      - `chicken-white`: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/glb/chicken-white.glb` (926.6 KB, 2,775 tris, 6 materials, `KHR_materials_sheen`, `KHR_materials_clearcoat`, `KHR_materials_specular`, `KHR_materials_ior`) → `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/glb/chicken-white-roundtrip.png`
      - `corn-stalk`: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/glb/corn-stalk.glb` (961.3 KB, 500 tris, 4 materials: `Corn Leaf Alpha: MASK`, `Corn Tassel Alpha: MASK`, `KHR_materials_transmission`, `KHR_materials_sheen`, `KHR_materials_specular`, `KHR_materials_ior`) → `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/glb/corn-stalk-roundtrip.png`
      - `wheat-tuft`: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/glb/wheat-tuft.glb` (673.9 KB, 1,020 tris, 2 materials: `Wheat Head Awns Alpha: MASK`, `KHR_materials_sheen`) → `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/glb/wheat-tuft-roundtrip.png`
    - Side-by-side contact sheets & close-ups:
      - Quadrupeds before/after: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/sheets/compare-livestock-quadrupeds.png`
      - Poultry & crops before/after: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/sheets/compare-poultry-crops.png`
      - ~2 m close-ups grid (all animals + pig rear curly tail + crops): `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/sheets/closeups-grid.png`
      - Direct vs GLB round-trip sheet: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/sheets/compare-glb-roundtrip.png`
    - Individual before/after renders (under `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/36/{before,after}/`):
      - `livestock-cow-holstein.png`, `livestock-cow-brown.png`, `livestock-sheep.png`, `livestock-pig.png`, `livestock-chicken-white.png`, `livestock-chicken-brown.png`, `crop-corn-stalk.png`, `crop-wheat-tuft.png`
- 2026-12-06: Coordinator review (`renders/36/sheets/closeups-grid.png` in the coordinator scratchpad).
  - Crops accepted: corn with alpha leaves, tassel and ears; wheat with attached heads and awns; the build takes
    33 s → 36 s.
  - Livestock reopened (R53–R56). They are much better than boxes, but still read as clay toys, not photos:
    - cows have sausage bodies on tube legs, no musculature, Holstein patches as smooth bands, and a white cartoon
      head on the brown cow;
    - the pig has a balloon body;
    - the chicken's comb and eye are oversized.
  - Code-sculpted primitives are unlikely to reach the MSFS/photo bar. Next pass should start from scanned or
    professionally modelled animals (CC0 preferred). Asked Alice whether CC-BY (with attribution) is acceptable if no
    CC0 scans exist, hence `needs-info`. Committed as progress, since it is strictly better than the boxes.
  - The agent's note about `toon_kit.mat()` sheen round-trip parity went to 52; the `Farmer.field` plant-count report
    went to 51.
- **2026-12-08** — Reconciled against working tree: the CC-BY question from the coordinator review is not answered in this ticket or anywhere else in `.scratch`. The livestock builders are unchanged since 94f4f88: `scripts/blender/rural.py:1640` cow, `:1786` sheep, `:1903` pig and `:1993` chicken. Later commits 50b3caf and 68d0958 only touched the silo, hay bale, crop counts and kit materials. R57/R58/R11 stay done; R53–R56 still wait on the licence answer and scanned or professionally modelled animals.
- **2026-12-08** — Licence question answered by Alice: **design our own models** — no CC0 or CC-BY third-party scans. Next pass on R53–R56 must reach real anatomy (musculature, correct proportions, believable hide/fleece/skin) through our own sculpting in `scripts/blender/rural.py` (e.g. higher-res anatomical lofts or skinned base meshes plus baked hair/skin maps). Status back to `ready-for-agent`.
