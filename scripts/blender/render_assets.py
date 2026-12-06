"""Isolated asset showcase renderer for photorealism review.

Builds every procedural asset in isolation on a neutral ground plane under the
same lighting/colour-management setup as city_street.setup_scene(), renders a
well-framed three-quarter EEVEE view (1280x960) to `<out>/<category>-<name>.png`,
and also renders representative overview shots from world.py.

Usage:
    blender -b --factory-startup --python scripts/blender/render_assets.py -- --out /tmp/gdshots/assets
    blender -b --factory-startup --python scripts/blender/render_assets.py -- --out /tmp/gdshots/assets --only brownstone
"""

import argparse
import math
import os
import re
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import building_types as B  # noqa: E402
import city_street as C  # noqa: E402
import gd_building as G  # noqa: E402
import roads as ROADS  # noqa: E402
import rural  # noqa: E402
import rural_types as R  # noqa: E402
import suburban_types as S  # noqa: E402
import suburbs  # noqa: E402
import toon_kit as K  # noqa: E402
import ts_assets as TS  # noqa: E402
import world as W  # noqa: E402

RES_X = 1280
RES_Y = 960
DEFAULT_SEED = 7

# Representative (nx, ny, nz) sizes per building type.
REPRESENTATIVE_SIZES = {
    # City (10)
    "Brownstone": (3, 3, 4),
    "Diner": (5, 3, 1),
    "Bakery": (3, 3, 3),
    "Fire Station": (3, 4, 2),
    "Library": (5, 5, 3),
    "Office Tower": (5, 5, 11),
    "Apartments": (5, 5, 6),
    "Town Hall": (5, 4, 3),
    "Cinema": (5, 5, 2),
    "School": (5, 4, 2),
    # Suburban (8)
    "Ranch House": (5, 3, 1),
    "Colonial": (5, 3, 2),
    "Craftsman": (4, 3, 1),
    "Cape Cod": (3, 3, 1),
    "Modern Farmhouse": (4, 3, 2),
    "Mid-Century": (5, 3, 1),
    "Supermarket": (10, 8, 1),
    "RV Park Office": (3, 2, 1),
    # Rural (4)
    "Farmhouse": (3, 3, 2),
    "Barn": (3, 4, 2),
    "Machine Shed": (3, 3, 1),
    "Chicken Coop": (3, 2, 1),
}

# World overview shots to render from world.py (seed 3).
WORLD_OVERVIEW_SHOTS = (
    ("overview", "world-overview"),
    ("street", "world-downtown-street"),
    ("farm-aerial", "world-farm-aerial"),
)


def slugify(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def reset_scene():
    """Clear all scene objects, orphan data blocks, and module material caches."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    K._mats.clear()
    TS._mats.clear()


def make_collection(name, parent=None, hidden=False):
    c = bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(c)
    c.hide_render = c.hide_viewport = hidden
    return c


def clear_collection(coll):
    for ob in list(coll.objects):
        data = ob.data
        bpy.data.objects.remove(ob, do_unlink=True)
        if data is not None and data.users == 0:
            if isinstance(data, bpy.types.Mesh):
                bpy.data.meshes.remove(data)
            elif isinstance(data, bpy.types.Curve):
                bpy.data.curves.remove(data)


def make_ground(coll):
    m = bpy.data.materials.new("Neutral Studio Ground")
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.36, 0.36, 0.36, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.94
    bsdf.inputs["Specular IOR Level"].default_value = 0.25

    p = K.Part()
    p.box((-400.0, -400.0, -0.5), (400.0, 400.0, 0.0), m, bevel=False)
    ob = p.obj("Neutral Ground", coll, bevel=0.0, segments=1)
    ob.location.z = -0.002
    return ob


def make_label(text, location, size, coll, mat_label):
    cu = bpy.data.curves.new(f"Label {text}", "FONT")
    cu.body = text
    cu.size = size
    cu.extrude = 0.004
    cu.align_x = "CENTER"
    cu.align_y = "TOP"
    cu.materials.append(mat_label)
    ob = bpy.data.objects.new(f"Label {text}", cu)
    ob.location = location
    coll.objects.link(ob)
    return ob


def evaluated_world_bounds(target_objs):
    """Compute tight world-space AABB across meshes and Geometry Nodes instances."""
    dg = bpy.context.evaluated_depsgraph_get()
    targets = {o.original for o in target_objs}
    mins = Vector((float("inf"), float("inf"), float("inf")))
    maxs = Vector((float("-inf"), float("-inf"), float("-inf")))
    found = False

    def expand(ob_eval, mtx):
        nonlocal found
        if ob_eval.type not in ("MESH", "CURVE", "FONT", "SURFACE"):
            return
        if ob_eval.type == "MESH" and len(ob_eval.data.vertices) == 0:
            return
        for corner in ob_eval.bound_box:
            w = mtx @ Vector(corner)
            mins.x = min(mins.x, w.x)
            mins.y = min(mins.y, w.y)
            mins.z = min(mins.z, w.z)
            maxs.x = max(maxs.x, w.x)
            maxs.y = max(maxs.y, w.y)
            maxs.z = max(maxs.z, w.z)
            found = True

    for inst in dg.object_instances:
        if inst.is_instance:
            if inst.parent is not None and inst.parent.original in targets:
                expand(inst.object, inst.matrix_world)
        else:
            if inst.object.original in targets:
                expand(inst.object, inst.matrix_world)

    if not found:
        return Vector((-1, -1, 0)), Vector((1, 1, 2))
    return mins, maxs


def frame_camera(cam, mins, maxs, az_deg=-34.0, el_deg=22.0, lens=50.0, fill=0.76):
    """Place camera at a three-quarter angle so the AABB fills `fill` of the frame."""
    center = (mins + maxs) * 0.5
    az = math.radians(az_deg)
    el = math.radians(el_deg)
    # Direction from target to camera: az=0 looks from -Y toward +Y; negative az moves toward -X.
    fwd = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el))).normalized()
    right = Vector((0.0, 0.0, 1.0)).cross(fwd)
    if right.length < 1e-5:
        right = Vector((1.0, 0.0, 0.0))
    else:
        right.normalize()
    up = fwd.cross(right).normalized()

    cam.data.lens = lens
    cam.data.sensor_fit = "HORIZONTAL"
    sensor_w = cam.data.sensor_width
    aspect = RES_X / RES_Y
    tan_h = (sensor_w * 0.5) / lens
    tan_v = tan_h / aspect

    # Project all 8 AABB corners onto camera basis to solve exact required distance.
    corners = [
        Vector((x, y, z)) - center
        for x in (mins.x, maxs.x)
        for y in (mins.y, maxs.y)
        for z in (mins.z, maxs.z)
    ]
    dist = 0.5
    for c in corners:
        depth = c.dot(fwd)  # positive means closer to camera than center
        px = abs(c.dot(right))
        py = abs(c.dot(up))
        req_x = depth + px / (tan_h * fill)
        req_y = depth + py / (tan_v * fill)
        dist = max(dist, req_x, req_y)

    eye = center + fwd * dist
    C.look_at(cam, eye, center)
    cam.data.clip_start = max(0.02, dist * 0.01)
    cam.data.clip_end = max(500.0, dist * 10.0)


def render_stage(cam, stage_objs, filepath, az_deg=-34.0, el_deg=22.0, lens=50.0, fill=0.76):
    bpy.context.view_layer.update()
    mins, maxs = evaluated_world_bounds(stage_objs)
    frame_camera(cam, mins, maxs, az_deg=az_deg, el_deg=el_deg, lens=lens, fill=fill)
    sc = bpy.context.scene
    sc.render.resolution_x = RES_X
    sc.render.resolution_y = RES_Y
    sc.render.filepath = filepath
    bpy.ops.render.render(write_still=True)


def clone_to_stage(src, stage, loc=(0, 0, 0), rot_z=0.0, scale=(1, 1, 1)):
    ob = src.copy()
    ob.location = loc
    ob.rotation_euler = (0.0, 0.0, rot_z)
    ob.scale = scale
    stage.objects.link(ob)
    return ob


def mesh_is_nonempty(ob):
    return ob.type == "MESH" and len(ob.data.vertices) > 0


def build_module_sheet(kind, mods, stage, label_mat):
    """Lay out every distinct, non-empty module of a building type side by side."""
    w, h = kind["cell"]
    seen_meshes = set()
    items = []
    for slot in B.SLOTS:
        ob = mods[slot]
        if not mesh_is_nonempty(ob):
            continue
        # Deduplicate fallback slots that reuse the same object/mesh (e.g. wall_alt -> wall).
        if ob.data in seen_meshes:
            continue
        seen_meshes.add(ob.data)
        items.append((slot, ob))

    # Arrange in 1 row if <= 6 modules, otherwise 2 tidy rows.
    per_row = len(items) if len(items) <= 6 else math.ceil(len(items) / 2)
    step_x = max(w * 1.5, 3.4)
    step_y = max(w * 2.5, 6.2)
    # Suburban house entrance/garage have long driveways; give extra row gap.
    if kind["name"] in {t["name"] for t in S.HOUSES + [S.RV_OFFICE]}:
        step_y = max(step_y, w * 4.2)

    placed = []
    for idx, (slot, src) in enumerate(items):
        row = idx // per_row
        col = idx % per_row
        row_count = min(per_row, len(items) - row * per_row)
        x = (col - (row_count - 1) * 0.5) * step_x
        y = row * step_y

        # Compute local Z bounds after scaling so floating roof/cornice/landmark modules rest on z=0.
        zs = [v.co.z * h for v in src.data.vertices]
        min_z = min(zs) if zs else 0.0
        z_shift = -min_z if min_z > 0.1 else 0.0

        ob = clone_to_stage(src, stage, loc=(x, y, z_shift), scale=(w, w, h))
        placed.append(ob)

        # Place label in front of the module (clear of short porches).
        ys = [v.co.y * w for v in src.data.vertices]
        front_y = min(ys) if ys else -0.5 * w
        lbl_y = y + max(front_y, -1.6 * w) - 0.55
        lbl = make_label(slot.upper().replace("_", " "), (x, lbl_y, 0.015), max(0.28, w * 0.11), stage, label_mat)
        placed.append(lbl)
    return placed


def render_isolated_assets(out_dir, only_filter):
    reset_scene()
    cam = C.setup_scene()
    P = K.palette()

    lib = make_collection("Asset Showcase Library", hidden=True)
    stage = make_collection("Stage", hidden=False)
    ground_coll = make_collection("Studio Ground", hidden=False)
    ground = make_ground(ground_coll)

    label_mat = bpy.data.materials.new("Sheet Label Dark")
    label_mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.05, 0.05, 0.06, 1.0)
    label_mat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.7

    # Build shared module libraries and geometry node groups once.
    G.build_group()
    clutter = make_collection("Rooftop Clutter", lib, hidden=True)
    C.build_clutter(P, clutter)
    no_clutter = make_collection("Empty Clutter", lib, hidden=True)

    city_mods = B.build_modules(P, make_collection("City Modules", lib, hidden=True), types=B.TYPES)
    suburban_mods = B.build_modules(P, make_collection("Suburban Modules", lib, hidden=True), types=S.ALL)
    rural_mods = B.build_modules(P, make_collection("Rural Modules", lib, hidden=True), types=R.TYPES)

    trees_coll = make_collection("TS Trees", lib, hidden=True)
    cars_coll = make_collection("TS Cars", lib, hidden=True)
    tractors_coll = make_collection("TS Tractors", lib, hidden=True)
    props_coll = make_collection("TS Props", lib, hidden=True)
    ts_trees = TS.load_trees(trees_coll)
    ts_cars = TS.load_cars(cars_coll)
    ts_tractors = TS.load_tractors(tractors_coll)
    ts_props = TS.load_props(props_coll)

    misc_coll = make_collection("Misc Models", lib, hidden=True)
    rv_objs = suburbs.rv_models(P, misc_coll)
    picnic_ob = suburbs.picnic_table(P, misc_coll)
    corral_ob = suburbs.cart_corral(P, misc_coll)

    livestock_objs = [
        rural.cow(P, misc_coll, "Cow Holstein", True, DEFAULT_SEED + 1),
        rural.cow(P, misc_coll, "Cow Brown", False, DEFAULT_SEED + 3),
        rural.sheep(P, misc_coll, "Sheep", DEFAULT_SEED + 4),
        rural.pig(P, misc_coll, "Pig"),
        rural.chicken(P, misc_coll, "White", (0.92, 0.9, 0.85)),
        rural.chicken(P, misc_coll, "Brown", (0.55, 0.28, 0.12)),
    ]
    corn_ob = rural.corn_stalk(misc_coll, "Corn Stalk", 2.4, DEFAULT_SEED)
    wheat_ob = rural.wheat_tuft(misc_coll, "Wheat Tuft", DEFAULT_SEED + 10)
    silo_objs = [
        rural.silo(P, misc_coll, "Silo Concrete", False),
        rural.silo(P, misc_coll, "Silo Harvestore", True),
    ]
    trough_ob = rural.trough(misc_coll)
    bale_ob = rural.hay_bale(misc_coll)

    road_mats = W.road_materials()
    ROADS.build_group(road_mats)

    # Assemble job list: (filename_stem, build_stage_fn, cam_kwargs, ground_z)
    jobs = []

    def add_job(stem, fn, cam_kw=None, ground_z=-0.002):
        if only_filter and only_filter.lower() not in stem.lower():
            return
        jobs.append((stem, fn, cam_kw or {}, ground_z))

    # 1. Buildings + module sheets (10 city, 8 suburban, 4 rural)
    building_groups = [
        ("city", B.TYPES, city_mods, clutter),
        ("suburban", S.ALL, suburban_mods, clutter),
        ("rural", R.TYPES, rural_mods, no_clutter),
    ]
    for cat, types_list, mods_map, clut in building_groups:
        for idx, kind in enumerate(types_list):
            slug = slugify(kind["name"])
            size = REPRESENTATIVE_SIZES[kind["name"]]
            bseed = DEFAULT_SEED + idx * 17

            def _make_b(k=kind, m=mods_map[kind["name"]], cl=clut, sz=size, sd=bseed):
                ob = G.make_building(k["name"], k, m, cl, sd, sz, stage)
                return [ob]

            el = 15.0 if size[2] >= 6 else 18.0
            add_job(f"{cat}-{slug}", _make_b, dict(az_deg=-35.0, el_deg=el, lens=45.0, fill=0.84),
                    ground_z=-0.025 if cat == "suburban" else -0.002)

            def _make_sheet(k=kind, m=mods_map[kind["name"]]):
                return build_module_sheet(k, m, stage, label_mat)

            add_job(f"{cat}-{slug}-modules", _make_sheet, dict(az_deg=-15.0, el_deg=24.0, lens=45.0, fill=0.88),
                    ground_z=-0.025 if cat == "suburban" else -0.002)

    # 2. TS Trees (6)
    for ob in ts_trees:
        stem = f"tree-{slugify(ob.name.removeprefix('Tree '))}"
        add_job(stem, lambda o=ob: [clone_to_stage(o, stage)], dict(az_deg=-32.0, el_deg=18.0, lens=50.0, fill=0.78))

    # 3. TS Cars (8) — cars face +X; rotate -90 deg so front faces -Y toward sun & camera
    for ob in ts_cars:
        stem = f"car-{slugify(ob.name.removeprefix('Car '))}"
        add_job(stem, lambda o=ob: [clone_to_stage(o, stage, rot_z=-math.pi / 2)],
                dict(az_deg=-38.0, el_deg=18.0, lens=55.0, fill=0.76))

    # 4. TS Tractors (3) — face +X; rotate -90 deg so front faces -Y
    for ob in ts_tractors:
        stem = f"tractor-{slugify(ob.name.removeprefix('Tractor '))}"
        add_job(stem, lambda o=ob: [clone_to_stage(o, stage, rot_z=-math.pi / 2)],
                dict(az_deg=-38.0, el_deg=20.0, lens=55.0, fill=0.76))

    # 5. TS Street Props (11) — props already face -Y
    for name, ob in ts_props.items():
        stem = f"prop-{slugify(name)}"
        az = -32.0
        el = 18.0
        if "Lamp" in name or "Traffic Light" in name:
            el = 16.0
        add_job(stem, lambda o=ob: [clone_to_stage(o, stage)], dict(az_deg=az, el_deg=el, lens=50.0, fill=0.76))

    # 6. Rooftop clutter sheet
    def _make_clutter_sheet():
        objs = sorted(clutter.objects, key=lambda o: o.name)
        out = []
        step = 2.0
        for i, src in enumerate(objs):
            x = (i - (len(objs) - 1) * 0.5) * step
            out.append(clone_to_stage(src, stage, loc=(x, 0.0, 0.0)))
            out.append(make_label(src.name.replace("Clutter ", "").upper(), (x, -0.95, 0.015), 0.18, stage, label_mat))
        return out

    add_job("prop-rooftop-clutter", _make_clutter_sheet, dict(az_deg=-24.0, el_deg=24.0, lens=50.0, fill=0.78))

    # 7. RVs (4) & Suburban props (2) — RVs face +X, door on -Y -> rotate -90 deg so front is -Y and door is -X
    for ob in rv_objs:
        stem = f"rv-{slugify(ob.name.removeprefix('RV '))}"
        add_job(stem, lambda o=ob: [clone_to_stage(o, stage, rot_z=-math.pi / 2)],
                dict(az_deg=-42.0, el_deg=18.0, lens=50.0, fill=0.78))

    add_job("prop-picnic-table", lambda: [clone_to_stage(picnic_ob, stage)],
            dict(az_deg=-35.0, el_deg=24.0, lens=50.0, fill=0.74))
    add_job("prop-cart-corral", lambda: [clone_to_stage(corral_ob, stage, rot_z=-math.pi / 2)],
            dict(az_deg=-38.0, el_deg=24.0, lens=50.0, fill=0.76))

    # 8. Livestock (6) — face +X -> rotate -90 deg
    for ob in livestock_objs:
        stem = f"livestock-{slugify(ob.name)}"
        add_job(stem, lambda o=ob: [clone_to_stage(o, stage, rot_z=-math.pi / 2)],
                dict(az_deg=-42.0, el_deg=18.0, lens=55.0, fill=0.74))

    # 9. Crops (2) & Farm structures (4)
    add_job("crop-corn-stalk", lambda: [clone_to_stage(corn_ob, stage)],
            dict(az_deg=-30.0, el_deg=18.0, lens=50.0, fill=0.76))
    add_job("crop-wheat-tuft", lambda: [clone_to_stage(wheat_ob, stage)],
            dict(az_deg=-30.0, el_deg=22.0, lens=50.0, fill=0.74))
    for ob in silo_objs:
        stem = f"farm-{slugify(ob.name)}"
        add_job(stem, lambda o=ob: [clone_to_stage(o, stage)],
                dict(az_deg=-32.0, el_deg=18.0, lens=50.0, fill=0.78))
    add_job("farm-water-trough", lambda: [clone_to_stage(trough_ob, stage)],
            dict(az_deg=-35.0, el_deg=25.0, lens=50.0, fill=0.74))
    add_job("farm-round-bale", lambda: [clone_to_stage(bale_ob, stage)],
            dict(az_deg=-35.0, el_deg=22.0, lens=50.0, fill=0.74))

    # 10. Roads (3): avenue, residential street with cul-de-sac, country road
    def _road_avenue():
        pl = ROADS.smooth([(-25.0, 0.0), (0.0, 2.0), (25.0, 0.0)], 2.0)
        ob = ROADS.make_road("Road Avenue", pl, stage, road_mats, **{
            "Width": 18.0, "Lanes Per Side": 2, "Median Width": 4.0,
            "Sidewalk Width": 0.0, "Edge Lines": True,
        })
        return [ob]

    def _road_residential_culdesac():
        pl = ROADS.smooth([(-24.0, -4.0), (-8.0, 2.0), (8.0, 0.0)], 2.0)
        ob = ROADS.make_road("Road Residential Cul-de-Sac", pl, stage, road_mats, **{
            "Width": 7.6, "Sidewalk Width": 1.5, "Curb Height": 0.15,
            "Left Sidewalk": True, "Right Sidewalk": True, "Trim End": 11.0,
            "Bulb Radius": 11.0, "Centre Line": 0, "Lane Dashes": False,
        })
        return [ob]

    def _road_country():
        pl = ROADS.smooth([(-25.0, -3.0), (0.0, 3.0), (25.0, -1.0)], 2.0)
        ob = ROADS.make_road("Road Country", pl, stage, road_mats, **{
            "Width": 7.2, "Sidewalk Width": 0.0, "Shoulder Width": 1.6,
            "Edge Lines": True, "Centre Line": 1,
        })
        return [ob]

    add_job("road-avenue", _road_avenue, dict(az_deg=-32.0, el_deg=30.0, lens=40.0, fill=0.82), ground_z=-0.03)
    add_job("road-residential-culdesac", _road_residential_culdesac,
            dict(az_deg=-32.0, el_deg=34.0, lens=40.0, fill=0.82), ground_z=-0.03)
    add_job("road-country", _road_country, dict(az_deg=-32.0, el_deg=30.0, lens=40.0, fill=0.82), ground_z=-0.03)

    rendered = []
    total = len(jobs)
    for i, (stem, build_fn, cam_kw, gz) in enumerate(jobs, 1):
        clear_collection(stage)
        ground.location.z = gz
        objs = build_fn()
        path = os.path.join(out_dir, f"{stem}.png")
        print(f"[{i}/{total}] Rendering {stem} -> {path}", flush=True)
        render_stage(cam, objs, path, **cam_kw)
        rendered.append(path)
    clear_collection(stage)
    return rendered


def render_world_overviews(out_dir, only_filter):
    selected = [
        (shot_key, stem)
        for shot_key, stem in WORLD_OVERVIEW_SHOTS
        if not only_filter or only_filter.lower() in stem.lower()
    ]
    if not selected:
        return []

    print(f"Building world (seed=3) for {len(selected)} overview shot(s)...", flush=True)
    reset_scene()
    W.build_world(3, with_rural=True)
    cam = C.setup_scene()
    shots = {**C.SHOTS, **W.SHOTS, **rural.RURAL_SHOTS}

    sc = bpy.context.scene
    sc.render.resolution_x = RES_X
    sc.render.resolution_y = RES_Y
    rendered = []
    for shot_key, stem in selected:
        shot = shots[shot_key]
        C.look_at(cam, shot["eye"], shot["target"])
        cam.data.lens = shot["lens"]
        cam.data.clip_end = 3000.0
        path = os.path.join(out_dir, f"{stem}.png")
        print(f"Rendering world shot {stem} ({shot_key}) -> {path}", flush=True)
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        rendered.append(path)
    return rendered


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser(description="Render isolated Blender assets and world overviews.")
    ap.add_argument("--out", default="/tmp/gdshots/assets", help="Output directory for PNG renders.")
    ap.add_argument("--only", default="", help="Only render outputs whose filename contains this substring.")
    args = ap.parse_args(argv)

    os.makedirs(args.out, exist_ok=True)
    rendered = []
    rendered.extend(render_isolated_assets(args.out, args.only))
    rendered.extend(render_world_overviews(args.out, args.only))
    print(f"Done. Rendered {len(rendered)} image(s) to {args.out}.", flush=True)


if __name__ == "__main__":
    main()
