"""The whole world, from the city centre outward: downtown street (city_street.py), a four-lane avenue east through
the suburbs (subdivisions with cul-de-sacs, supermarkets, an RV park; suburbs.py), then a country road through farms
(rural.py).

    blender -b --python scripts/blender/world.py -- --seed 3 --check --render /tmp/world --save /tmp/world.blend
"""

import argparse
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import city_street as C  # noqa: E402
import roads as R  # noqa: E402
import rural  # noqa: E402
import suburbs  # noqa: E402
import toon_kit as K  # noqa: E402
from toon_kit import Part, mat  # noqa: E402

AVENUE_END, RURAL_END = 900.0, 1500.0

SHOTS = {
    "overview": dict(eye=(150, -560, 420), target=(620, 40, 0), lens=26),
    "cul-de-sac": dict(eye=(200, 120, 70), target=(160, 175, 0), lens=30),
    "subdivision": dict(eye=(110, 30, 14), target=(160, 90, 4), lens=26),
    "avenue": dict(eye=(560, -16, 7), target=(650, 30, 6), lens=26),
    "rv-park": dict(eye=(730, -30, 45), target=(815, 70, 0), lens=28),
}


def road_materials():
    return {"asphalt": mat("Asphalt", (0.17, 0.18, 0.21), rough=0.85),
            "sidewalk": mat("Sidewalk", (0.78, 0.76, 0.72), rough=0.8, paving=((0.62, 0.6, 0.57), 0.6)),
            "median": mat("Median Grass", (0.3, 0.5, 0.2), rough=0.9),
            "shoulder": mat("Road Shoulder Gravel", (0.5, 0.47, 0.42), rough=0.95),
            "white": mat("Paint White", (0.95, 0.95, 0.92), rough=0.6), "yellow": mat("Paint Yellow", (0.98, 0.78, 0.15), rough=0.6)}


def build_world(seed, with_rural=True):
    street, buildings = C.build_city(seed)
    P = K.palette()
    lib = bpy.data.collections["Toy Town Library"]
    # One ground for the whole world.
    bpy.data.objects.remove(bpy.data.objects["Ground"])
    p = Part()
    p.box((-500, -700, -0.4), (RURAL_END + 200, 700, -0.03), mat("Lawn", (0.42, 0.62, 0.3), rough=0.9), bevel=False)
    ground = bpy.data.objects.new("Ground", bpy.data.meshes.new("Ground"))
    p.bm.to_mesh(ground.data)
    ground.data.materials.append(p.mats[0])
    bpy.context.scene.collection.objects.link(ground)

    mats = road_materials()
    roads = bpy.data.collections.new("Arterials")
    bpy.context.scene.collection.children.link(roads)
    R.make_road("Avenue", [(85.0, 0.0), (AVENUE_END, 0.0)], roads, mats, **{
        "Width": 18.0, "Lanes Per Side": 2, "Median Width": 4.0, "Sidewalk Width": 0.0, "Edge Lines": True})
    R.make_road("Country Road", R.smooth([(AVENUE_END - 5, 0.0), (AVENUE_END + 200, 0.0), (RURAL_END + 150, 0.0)], 4.0), roads, mats, **{
        "Width": 7.2, "Sidewalk Width": 0.0, "Shoulder Width": 1.6, "Edge Lines": True, "Centre Line": 1})
    sub_counts, house_types = suburbs.build_suburbs(P, seed, mats, lib)
    rural_counts = rural.build_rural(P, (AVENUE_END + 20, RURAL_END, -260.0, 260.0), seed) if with_rural else None
    return street, buildings, sub_counts, house_types, rural_counts


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=3)
    ap.add_argument("--save")
    ap.add_argument("--render", help="output prefix; writes <prefix>-<shot>.png")
    ap.add_argument("--shots", default="overview,cul-de-sac,subdivision,avenue,rv-park,farm-aerial,farmyard,corn")
    ap.add_argument("--no-rural", action="store_true")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob)
    street, buildings, sub_counts, house_types, rural_counts = build_world(a.seed, not a.no_rural)
    cam = C.setup_scene()
    if a.check:
        C.check(street, buildings)
        suburbs.check_suburbs(sub_counts, house_types)
        if rural_counts is not None:
            rural.check_rural(rural_counts)
            print("rural:", rural_counts)
    if a.render:
        shots = {**C.SHOTS, **SHOTS, **rural.RURAL_SHOTS}
        C.render(cam, a.render, {k: shots[k] for k in a.shots.split(",") if k in shots})
    if a.save:
        bpy.ops.wm.save_as_mainfile(filepath=a.save)


if __name__ == "__main__":
    main()
