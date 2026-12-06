"""Rural zone: farms along a country road, beyond the suburbs.

    build_rural(P, area, seed, road_y=0.0) -> counts   area = (x0, x1, y_min, y_max), metres; the road strip
                                                       |y - road_y| < 9 stays clear (world.py builds the road)

Each 150 m stretch of road gets a farmstead on one side (farmhouse, barn, machine shed, chicken coop, silo, gravel
drive and yard, cow and sheep pastures, a pig pen and a chicken yard, a corn field, a wheat field, a tractor in the yard
and one on the headland, a windbreak) and a big field on the other. Farm buildings are gradient-descent buildings
(rural_types.py); corn and wheat are instanced by the "GD Crop Rows" node group; animals, fences, trees and tractors
are linked copies sharing one mesh each.
"""

import math
import random

import bpy

import building_types as B
import gd_building as G
import rural_types as R
import ts_assets as TS
from toon_kit import Part, mat

FARM_WIDTH = 150.0
ROAD_CLEAR = 9.0


# ---- plants ----------------------------------------------------------------------------------------------------------

def leaf(p, m, base, azimuth, length, width, rise=0.45, droop=0.55, segs=6):
    """A long curved blade from `base`: rises, then droops, tapering to the tip."""
    ca, sa = math.cos(azimuth), math.sin(azimuth)
    left, right = [], []
    for i in range(segs + 1):
        t = i / segs
        r, z = length * 0.85 * t, base[2] + length * (rise * t - droop * t * t)
        w = width * math.sin(math.pi * (0.12 + 0.88 * t)) * (1 - t) + width * 0.05
        cx, cy = base[0] + ca * r, base[1] + sa * r
        left.append(p.bm.verts.new((cx - sa * w / 2, cy + ca * w / 2, z)))
        right.append(p.bm.verts.new((cx + sa * w / 2, cy - ca * w / 2, z)))
    for i in range(segs):
        p.bm.faces.new((left[i], right[i], right[i + 1], left[i + 1]))
    p._finish(left + right, m, False)


def corn_stalk(coll, name, height, seed):
    rng = random.Random(seed)
    stalk = mat("Corn Stalk", (0.3, 0.42, 0.13), rough=0.7)
    blade = mat("Corn Leaf", (0.27, 0.45, 0.12), rough=0.65)
    tassel = mat("Corn Tassel", (0.75, 0.62, 0.33), rough=0.8)
    husk = mat("Corn Husk", (0.5, 0.58, 0.22), rough=0.7)
    p = Part()
    p.cyl((0, 0, 0), 0.02, height, stalk, seg=6, r2=0.01, bevel=False)
    az = rng.uniform(0, math.tau)
    for i in range(7):
        h = height * (0.18 + 0.1 * i)
        az += math.pi + rng.uniform(-0.4, 0.4)  # leaves alternate sides
        leaf(p, blade, (0, 0, h), az, rng.uniform(0.7, 0.95) * (1.1 - i * 0.06), 0.12)
    for k in range(5):  # tassel spikes
        leaf(p, tassel, (0, 0, height - 0.02), k * math.tau / 5 + az, 0.25, 0.02, rise=1.3, droop=0.5, segs=3)
    ear_h = height * 0.45
    p.sphere((0.05, 0, ear_h), 0.04, husk, sub=1, scale=(1, 1, 3.2))
    p.sphere((0.06, 0, ear_h + 0.14), 0.02, tassel, sub=1)
    return p.obj(name, coll, bevel=0.0, segments=1)


def wheat_tuft(coll, name, seed):
    rng = random.Random(seed)
    stem = mat("Wheat Stem", (0.78, 0.66, 0.32), rough=0.8)
    head = mat("Wheat Head", (0.88, 0.72, 0.36), rough=0.75)
    p = Part()
    for _ in range(12):
        x, y = rng.uniform(-0.12, 0.12), rng.uniform(-0.12, 0.12)
        h = rng.uniform(0.8, 1.0)
        a = rng.uniform(0, math.tau)
        leaf(p, stem, (x, y, 0), a, h * 0.25, 0.012, rise=3.6, droop=0.2, segs=2)
        tip = (x + math.cos(a) * h * 0.18, y + math.sin(a) * h * 0.18, h * 0.86)
        p.sphere(tip, 0.016, head, sub=1, scale=(1, 1, 3.5))
    return p.obj(name, coll, bevel=0.0, segments=1)


# ---- livestock (metres, facing +X) -----------------------------------------------------------------------------------

def cow(P, coll, name, holstein, seed):
    rng = random.Random(seed)
    hide = mat("Cow White", (0.92, 0.9, 0.86), rough=0.7) if holstein else mat("Cow Brown", (0.42, 0.22, 0.1), rough=0.7)
    black, pink = mat("Cow Black", (0.04, 0.04, 0.04), rough=0.6), mat("Cow Pink", (0.9, 0.6, 0.58), rough=0.6)
    p = Part()
    p.box((-0.78, -0.33, 0.72), (0.72, 0.33, 1.38), hide)
    for x in (-0.6, 0.55):
        for y in (-0.21, 0.21):
            p.cyl((x, y, 0.08), 0.075, 0.68, hide, seg=10, r2=0.065)
            p.cyl((x, y, 0.0), 0.08, 0.09, black, seg=10)
    p.box((0.68, -0.17, 1.08), (1.08, 0.17, 1.48), hide if holstein else mat("Cow Face White", (0.92, 0.9, 0.86)))
    p.box((1.03, -0.15, 1.04), (1.2, 0.15, 1.22), pink)
    for s in (-1, 1):
        p.box((0.8, s * 0.17, 1.36), (0.92, s * 0.31, 1.42), hide)  # ears
        p.cyl((0.82, s * 0.12, 1.47), 0.025, 0.1, P["cream"], seg=6, r2=0.008)  # horns
        p.sphere((1.04, s * 0.16, 1.36), 0.03, black, sub=1)
        p.sphere((1.2, s * 0.06, 1.13), 0.018, black, sub=1)
    p.cyl((-0.8, 0, 0.62), 0.02, 0.72, hide, seg=6)
    p.sphere((-0.8, 0, 0.6), 0.05, black, sub=1, scale=(1, 1, 1.6))
    p.sphere((-0.45, 0, 0.7), 0.14, pink, sub=2, scale=(1.2, 1, 0.7))
    if holstein:
        for _ in range(9):
            x, side = rng.uniform(-0.65, 0.6), rng.choice((-1, 1, 0))
            if side:
                p.sphere((x, side * 0.33, rng.uniform(0.85, 1.25)), 0.2, black, sub=2, scale=(rng.uniform(0.9, 1.5), 0.08, 0.8))
            else:
                p.sphere((x, rng.uniform(-0.2, 0.2), 1.38), 0.18, black, sub=2, scale=(rng.uniform(1, 1.4), 1.0, 0.07))
    return p.obj(name, coll, bevel=0.07, segments=3)


def sheep(P, coll, name, seed):
    rng = random.Random(seed)
    wool, face = mat("Wool", (0.9, 0.87, 0.78), rough=0.95), mat("Sheep Face", (0.08, 0.07, 0.07), rough=0.7)
    p = Part()
    for i in range(9):
        p.sphere((rng.uniform(-0.38, 0.38), rng.uniform(-0.12, 0.12), rng.uniform(0.6, 0.85)), rng.uniform(0.2, 0.26), wool, sub=2)
    for x in (-0.3, 0.3):
        for y in (-0.12, 0.12):
            p.cyl((x, y, 0.0), 0.03, 0.55, face, seg=8)
    p.sphere((0.5, 0, 0.88), 0.12, face, sub=2, scale=(1.4, 0.85, 1))
    for s in (-1, 1):
        p.sphere((0.45, s * 0.12, 0.95), 0.05, face, sub=1, scale=(0.6, 1.4, 0.4))
    p.sphere((0.42, 0, 0.98), 0.1, wool, sub=1)
    return p.obj(name, coll, bevel=0.02)


def pig(P, coll, name):
    pink, snout = mat("Pig Pink", (0.95, 0.66, 0.66), rough=0.6), mat("Pig Snout", (0.88, 0.5, 0.52), rough=0.6)
    p = Part()
    p.sphere((0, 0, 0.5), 0.36, pink, sub=3, scale=(1.9, 1.05, 1.0))
    p.sphere((0.66, 0, 0.56), 0.22, pink, sub=2)
    p.cyl((0.82, 0, 0.53), 0.09, 0.08, snout, seg=14, axis="X")
    for s in (-1, 1):
        p.sphere((0.91, s * 0.035, 0.54), 0.018, P["charcoal"], sub=1)
        p.sphere((0.8, s * 0.09, 0.64), 0.02, P["charcoal"], sub=1)
        p.prism([(0.64, s * 0.1), (0.76, s * 0.1), (0.7, s * 0.2)], 0.72, 0.76, pink, plane="XY")  # ears
    for x in (-0.38, 0.38):
        for y in (-0.15, 0.15):
            p.cyl((x, y, 0.0), 0.06, 0.25, pink, seg=8)
    for i in range(4):  # curly tail
        a = i * 1.6
        p.sphere((-0.72 - 0.03 * math.cos(a), 0.03 * math.sin(a), 0.62 + i * 0.02), 0.022, pink, sub=1)
    return p.obj(name, coll, bevel=0.02)


def chicken(P, coll, name, feather):
    body = mat(f"Chicken {name}", feather, rough=0.8)
    red, yellow = mat("Comb Red", (0.85, 0.1, 0.08)), mat("Beak Yellow", (0.95, 0.7, 0.15))
    p = Part()
    p.sphere((0, 0, 0.3), 0.16, body, sub=2, scale=(1.25, 0.9, 1))
    p.sphere((0.16, 0, 0.48), 0.08, body, sub=2)
    for i in range(3):
        p.sphere((0.14 + i * 0.03, 0, 0.56 + 0.01 * (i % 2)), 0.025, red, sub=1)
    p.sphere((0.22, 0, 0.42), 0.02, red, sub=1, scale=(1, 0.6, 1.5))
    p.cyl((0.22, 0, 0.47), 0.022, 0.07, yellow, seg=6, axis="X", r2=0.0)
    for s in (-1, 1):
        p.sphere((0.2, s * 0.05, 0.5), 0.01, P["charcoal"], sub=1)
        p.cyl((0, s * 0.05, 0.0), 0.008, 0.2, yellow, seg=5)
    p.prism([(-0.15, 0.32), (-0.3, 0.52), (-0.24, 0.54), (-0.12, 0.4)], -0.05, 0.05, body)  # tail
    return p.obj(f"Chicken {name}", coll, bevel=0.01)


# ---- farm structures -------------------------------------------------------------------------------------------------

def silo(P, coll, name, blue):
    wall = mat("Silo Blue", (0.1, 0.18, 0.35), rough=0.35, metal=0.4) if blue else \
        mat("Silo Concrete", (0.72, 0.7, 0.66), rough=0.85, ashlar=((0.6, 0.58, 0.55), 1.3))
    band, top = mat("Silo Band", (0.3, 0.3, 0.32), rough=0.4, metal=0.8), mat("Silo Dome", (0.85, 0.86, 0.88), rough=0.3, metal=0.8)
    p = Part()
    p.cyl((0, 0, 0), 2.8, 14.0, wall, seg=28)
    for i in range(7):
        p.cyl((0, 0, 1.0 + i * 2.0), 2.84, 0.1, band, seg=28)
    p.sphere((0, 0, 14.0), 2.8, top, sub=3, scale=(1, 1, 0.55))
    p.cyl((0, 0, 15.4), 0.4, 0.4, top, seg=12)
    for x in (-0.25, 0.25):  # ladder rails and cage
        p.box((x - 0.03, -2.95, 0.5), (x + 0.03, -2.85, 15.0), band)
    for i in range(48):
        z = 0.7 + i * 0.3
        p.box((-0.25, -2.92, z), (0.25, -2.88, z + 0.03), band, bevel=False)
    for i in range(10):
        z = 3.0 + i * 1.2
        p.box((-0.45, -3.4, z), (0.45, -2.9, z + 0.05), band, bevel=False)
    return p.obj(name, coll, bevel=0.03)


def trough(coll):
    p = Part()
    steel = mat("Trough Steel", (0.6, 0.62, 0.64), rough=0.4, metal=0.8)
    p.box((-1.2, -0.35, 0.0), (1.2, 0.35, 0.55), steel)
    p.box((-1.12, -0.28, 0.4), (1.12, 0.28, 0.52), mat("Trough Water", (0.15, 0.3, 0.35), rough=0.05, coat=0.5), bevel=False)
    return p.obj("Water Trough", coll, bevel=0.03)


def hay_bale(coll):
    p = Part()
    hay = mat("Hay Bale", (0.82, 0.68, 0.34), rough=0.95)
    p.cyl((0, -0.6, 0.75), 0.75, 1.2, hay, seg=20, axis="Y")
    return p.obj("Round Bale", coll, bevel=0.06)


# ---- crop rows node group --------------------------------------------------------------------------------------------

def crop_group():
    ng = bpy.data.node_groups.get("GD Crop Rows") or bpy.data.node_groups.new("GD Crop Rows", "GeometryNodeTree")
    ng.nodes.clear()
    ng.interface.clear()
    t = G.Tree(ng)
    F, I = "NodeSocketFloat", "NodeSocketInt"
    G.add_inputs(ng, [("Size X", F, 60.0, 1.0, 1000.0), ("Size Y", F, 80.0, 1.0, 1000.0),
                      ("Row Spacing", F, 0.76, 0.1, 10.0), ("Plant Spacing", F, 0.6, 0.05, 10.0),
                      ("Jitter", F, 0.25, 0.0, 1.0), ("Height Min", F, 0.85, 0.1, 2.0), ("Height Max", F, 1.12, 0.1, 2.0),
                      ("Seed", I, 1, 0, 100000), ("Plants", "NodeSocketCollection"), ("Soil", "NodeSocketMaterial")])
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    g = t.node("NodeGroupInput").outputs
    nx = t.add(t.math("FLOOR", t.math("DIVIDE", g["Size X"], g["Plant Spacing"])), 1)
    ny = t.add(t.math("FLOOR", t.math("DIVIDE", g["Size Y"], g["Row Spacing"])), 1)
    grid = t.node("GeometryNodeMeshGrid", {"Size X": g["Size X"], "Size Y": g["Size Y"], "Vertices X": nx, "Vertices Y": ny}).outputs[0]
    pts = t.node("GeometryNodeMeshToPoints", {"Mesh": grid}).outputs[0]
    jx = t.mul(t.sub(t.rand(g["Seed"]), 0.5), t.mul(g["Jitter"], g["Plant Spacing"]))
    jy = t.mul(t.sub(t.rand(t.add(g["Seed"], 1)), 0.5), 0.06)
    pts = t.node("GeometryNodeSetPosition", {"Geometry": pts, "Offset": t.xyz(jx, jy)}).outputs[0]
    kit = t.node("GeometryNodeCollectionInfo", {"Collection": g["Plants"], "Separate Children": True, "Reset Children": True}).outputs[0]
    h = t.fma(t.rand(t.add(g["Seed"], 2)), t.sub(g["Height Max"], g["Height Min"]), g["Height Min"])
    plants = t.node("GeometryNodeInstanceOnPoints", {
        "Points": pts, "Instance": kit, "Pick Instance": True,
        "Instance Index": t.rand(t.add(g["Seed"], 3), kind="INT", lo=0, hi=1000),
        "Rotation": t.xyz(z=t.mul(t.rand(t.add(g["Seed"], 4)), math.tau)),
        "Scale": t.xyz(t.fma(h, 0.3, 0.7), t.fma(h, 0.3, 0.7), h)}).outputs[0]
    soil = t.node("GeometryNodeMeshGrid", {"Size X": g["Size X"], "Size Y": g["Size Y"], "Vertices X": 2, "Vertices Y": 2}).outputs[0]
    soil = t.node("GeometryNodeTransform", {"Geometry": soil, "Translation": (0, 0, 0.02)}).outputs[0]
    soil = t.node("GeometryNodeSetMaterial", {"Geometry": soil, "Material": g["Soil"]}).outputs[0]
    join = t.node("GeometryNodeJoinGeometry")
    for geo in (plants, soil):
        t.links.new(geo, join.inputs[0])
    t.links.new(join.outputs[0], t.node("NodeGroupOutput").inputs["Geometry"])
    G.layout(ng)
    return ng


# ---- layout ----------------------------------------------------------------------------------------------------------

class Farmer:
    """Places everything for build_rural; keeps counts and the shared templates."""

    def __init__(self, P, seed, road_y):
        self.P, self.rng, self.road_y = P, random.Random(seed), road_y
        self.coll = bpy.data.collections.get("Rural") or bpy.data.collections.new("Rural")
        if self.coll.name not in bpy.context.scene.collection.children:
            bpy.context.scene.collection.children.link(self.coll)
        self.lib = self._hidden("Rural Library", bpy.context.scene.collection)
        self.counts = {}
        self.modules = B.build_modules(P, self._hidden("Farm Modules", self.lib), types=R.TYPES)
        self.kinds = {t["name"]: t for t in R.TYPES}
        self.no_clutter = self._hidden("Farm Clutter (none)", self.lib)
        self.corn = self._hidden("Corn Plants", self.lib)
        for i, h in enumerate((2.3, 2.5, 2.2)):
            corn_stalk(self.corn, f"Corn Stalk {i}", h, seed + i)
        self.wheat = self._hidden("Wheat Plants", self.lib)
        for i in range(2):
            wheat_tuft(self.wheat, f"Wheat Tuft {i}", seed + 10 + i)
        animals = self._hidden("Livestock", self.lib)
        self.cows = [cow(P, animals, "Cow Holstein", True, seed + 1), cow(P, animals, "Cow Holstein B", True, seed + 2),
                     cow(P, animals, "Cow Brown", False, seed + 3)]
        self.sheep = [sheep(P, animals, "Sheep", seed + 4), sheep(P, animals, "Sheep B", seed + 5)]
        self.pigs = [pig(P, animals, "Pig")]
        self.chickens = [chicken(P, animals, "White", (0.92, 0.9, 0.85)), chicken(P, animals, "Brown", (0.55, 0.28, 0.12))]
        structures = self._hidden("Farm Structures", self.lib)
        self.silos = [silo(P, structures, "Silo Concrete", False), silo(P, structures, "Silo Harvestore", True)]
        self.trough, self.bale = trough(structures), hay_bale(structures)
        ts = self._hidden("Farm TS Assets", self.lib)
        self.tractors = TS.load_tractors(ts)
        props = {p["name"]: p for p in TS.data()["props"]}
        self.fence_rail = TS._mesh_object(props["Fence Rail"], ts)
        self.fence_picket = TS._mesh_object(props["Fence Picket"], ts)
        trees = bpy.data.collections.get("Trees")
        self.trees = [o for o in trees.objects] if trees and len(trees.objects) else TS.load_trees(ts)
        self.gravel = mat("Farm Gravel", (0.55, 0.52, 0.47), rough=0.95)
        self.mud = mat("Pen Mud", (0.3, 0.22, 0.15), rough=0.9)
        self.dirt = mat("Coop Dirt", (0.5, 0.4, 0.28), rough=0.95)
        self.soil = mat("Field Soil", (0.32, 0.24, 0.16), rough=0.95)
        self.stubble = mat("Wheat Stubble", (0.6, 0.5, 0.28), rough=0.95)
        self.crop_ng = crop_group()

    @staticmethod
    def _hidden(name, parent):
        c = bpy.data.collections.new(name)
        parent.children.link(c)
        c.hide_render = c.hide_viewport = True
        return c

    def count(self, kind, n=1):
        self.counts[kind] = self.counts.get(kind, 0) + n

    def copy(self, src, loc, rot=0.0, scale=1.0, kind=None):
        """Linked duplicate: a new object sharing the template's mesh."""
        ob = src.copy()
        ob.location, ob.rotation_euler, ob.scale = loc, (0, 0, rot), (scale, scale, scale)
        self.coll.objects.link(ob)
        if kind:
            self.count(kind)
        return ob

    def slab(self, name, x0, x1, y0, y1, m, z=0.03):
        p = Part()
        p.box((min(x0, x1), min(y0, y1), -0.05), (max(x0, x1), max(y0, y1), z), m, bevel=False)
        return p.obj(name, self.coll, bevel=0.0, segments=1)

    def fence(self, x0, y0, x1, y1, picket=False, gate=None):
        """Fence segments around a rectangle; `gate` = edge index (0 = the road side) left open in the middle."""
        corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        src = self.fence_picket if picket else self.fence_rail
        for e in range(4):
            (ax, ay), (bx, by) = corners[e], corners[(e + 1) % 4]
            length = math.hypot(bx - ax, by - ay)
            n = max(1, round(length / 3.0))
            rot = math.atan2(by - ay, bx - ax)
            for i in range(n):
                if gate == e and i == n // 2:
                    continue
                t = (i + 0.5) / n
                self.copy(src, (ax + (bx - ax) * t, ay + (by - ay) * t, 0.0), rot, kind="fence segments")

    def field(self, name, cx, cy, sx, sy, crop):
        ob = bpy.data.objects.new(name, bpy.data.meshes.new(name))
        ob.location = (cx, cy, 0.0)
        self.coll.objects.link(ob)
        mod = ob.modifiers.new("Crop Rows", "NODES")
        mod.node_group = self.crop_ng
        corn = crop == "corn"
        spacing = (0.76, 0.6) if corn else (0.5, 0.5)
        values = {"Size X": sx, "Size Y": sy, "Row Spacing": spacing[0], "Plant Spacing": spacing[1],
                  "Seed": self.rng.randint(0, 9999), "Plants": self.corn if corn else self.wheat,
                  "Soil": self.soil if corn else self.stubble, "Height Min": 0.85 if corn else 0.8, "Height Max": 1.12 if corn else 1.1}
        for k, v in values.items():
            G.set_input(ob, mod, k, v)
        self.count(f"{crop} fields")
        self.count(f"{crop} plants", (int(sx / spacing[1]) + 1) * (int(sy / spacing[0]) + 1))
        return ob

    def scatter(self, templates, kind, n, x0, x1, y0, y1, margin=1.5):
        for _ in range(n):
            self.copy(self.rng.choice(templates), (self.rng.uniform(x0 + margin, x1 - margin),
                                                   self.rng.uniform(y0 + margin, y1 - margin), 0.0),
                      self.rng.uniform(0, math.tau), self.rng.uniform(0.92, 1.08), kind=kind)

    def building(self, kind_name, x, v, side, index):
        kind = self.kinds[kind_name]
        size = tuple(self.rng.randint(*kind[k]) for k in ("nx", "ny", "nz"))
        ob = G.make_building(f"Farm {index} {kind_name}", kind, self.modules[kind_name], self.no_clutter,
                             self.rng.randint(0, 99999), size, self.coll)
        ob.location = (x, self.road_y + side * v, 0.0)
        ob.rotation_euler.z = 0.0 if side > 0 else math.pi  # buildings front onto the road
        self.count(kind_name.lower())
        return ob


def build_rural(P, area, seed, road_y=0.0):
    """Farms along the country road in `area` = (x0, x1, y_min, y_max). Returns counts per kind."""
    x_min, x_max, y_min, y_max = area
    f = Farmer(P, seed, road_y)
    depth = min(y_max - road_y, road_y - y_min)
    n = max(1, int((x_max - x_min) // FARM_WIDTH))
    opposite = ("corn", "cows", "wheat", "corn", "sheep")
    for k in range(n):
        s = 1 if k % 2 == 0 else -1
        X = x_min + k * FARM_WIDTH

        def at(u, v, side=s):
            return X + u, road_y + side * v

        def rect(u0, u1, v0, v1, side=s):
            (ax, ay), (bx, by) = at(u0, v0, side), at(u1, v1, side)
            return min(ax, bx), max(ax, bx), min(ay, by), max(ay, by)

        # farmstead: buildings face the road
        f.building("Farmhouse", X + 18, 16, s, k)
        f.building("Barn", X + 60, 40, s, k)
        f.building("Machine Shed", X + 98, 40, s, k)
        f.building("Chicken Coop", X + 128, 30, s, k)
        f.copy(f.silos[k % 2], (*at(80, 54), 0.0), 0.0, kind="silos")
        f.copy(f.silos[(k + 1) % 2], (*at(80, 62), 0.0), 0.0, 0.8, kind="silos")
        f.slab(f"Farm {k} Drive", *rect(32, 36, ROAD_CLEAR - 1, 38), f.gravel)
        f.slab(f"Farm {k} Yard", *rect(30, 112, 36, 64), f.gravel, z=0.025)
        # animals
        x0, x1, y0, y1 = rect(5, 55, 70, 128)
        f.fence(x0, y0, x1, y1, gate=0)
        f.scatter(f.cows, "cows", 7, x0, x1, y0, y1, margin=3)
        f.copy(f.trough, (x0 + 6, (y0 + y1) / 2, 0.0), math.pi / 2)
        f.copy(f.bale, (x1 - 5, (y0 + y1) / 2 + 4, 0.0), 0.3)
        x0, x1, y0, y1 = rect(60, 108, 70, 100)
        f.fence(x0, y0, x1, y1, gate=0)
        f.scatter(f.sheep, "sheep", 9, x0, x1, y0, y1, margin=2)
        x0, x1, y0, y1 = rect(116, 142, 48, 64)
        f.slab(f"Farm {k} Pig Pen", x0, x1, y0, y1, f.mud)
        f.fence(x0, y0, x1, y1)
        f.scatter(f.pigs, "pigs", 5, x0, x1, y0, y1)
        f.copy(f.trough, ((x0 + x1) / 2, y0 + 2, 0.0), 0.0)
        x0, x1, y0, y1 = rect(116, 142, 24, 44)
        f.slab(f"Farm {k} Chicken Yard", x0, x1, y0, y1, f.dirt)
        f.fence(x0, y0, x1, y1, picket=True, gate=0)
        f.scatter(f.chickens, "chickens", 14, x0, x1, y0, y1, margin=1.0)
        # fields, machines and a windbreak
        x0, x1, y0, y1 = rect(60, 145, 110, 196)
        f.field(f"Farm {k} Corn", (x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0, "corn")
        x0, x1, y0, y1 = rect(5, 55, 136, 196)
        f.field(f"Farm {k} Wheat", (x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0, "wheat")
        f.copy(f.tractors[0], (*at(88, 58), 0.0), 0.0, kind="tractors")
        f.copy(f.tractors[1 + k % 2], (*at(70, 104), 0.0), 0.0, kind="tractors")
        for i in range(15):
            f.copy(f.rng.choice(f.trees), (*at(5 + i * 10 + f.rng.uniform(-1.5, 1.5), min(208, depth - 6)), 0.0),
                   f.rng.uniform(0, math.tau), f.rng.uniform(0.9, 1.25), kind="trees")
        # the other side of the road: one big field or pasture
        use = opposite[(k + seed) % len(opposite)]
        x0, x1, y0, y1 = rect(6, 144, 16, min(150, depth - 10), -s)
        if use in ("corn", "wheat"):
            f.field(f"Farm {k} Far {use.title()}", (x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0, use)
        else:
            f.fence(x0, y0, x1, y1)
            f.scatter(f.cows if use == "cows" else f.sheep, use, 14, x0, x1, y0, y1, margin=3)
            f.copy(f.trough, ((x0 + x1) / 2, (y0 + y1) / 2, 0.0), 0.0)
    return f.counts


REQUIRED = ("farmhouse", "barn", "machine shed", "chicken coop", "silos", "corn fields", "corn plants", "wheat fields",
            "cows", "sheep", "pigs", "chickens", "tractors", "fence segments", "trees")


def check_rural(result):
    missing = [k for k in REQUIRED if result.get(k, 0) <= 0]
    assert not missing, f"rural zone is missing {missing}: {result}"
    print("rural:", result)


# Cameras for the default area (900, 1500, -260, 260) with the road on y = 0. Farm 0 sits north of the road at x 900.
RURAL_SHOTS = {
    "farm-aerial": dict(eye=(870, -60, 75), target=(975, 90, 0), lens=30),
    "farmyard": dict(eye=(925, 12, 3.2), target=(965, 55, 6), lens=26),
    "pasture": dict(eye=(902, 60, 4.0), target=(935, 110, 0.5), lens=32),
    "corn": dict(eye=(956, 103, 2.4), target=(985, 135, 1.0), lens=28),
    "coop": dict(eye=(1012, 14, 3.0), target=(1030, 40, 0.3), lens=30),
}
