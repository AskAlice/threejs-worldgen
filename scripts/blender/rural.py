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

def _baked_pbr_mat(name, base_lin, ao, rough_map, metal_map, normal_xyz, tile=(1.0, 1.0), coat=0.0, normal_strength=0.9):
    """Build a 1:1 glTF-exportable Principled BSDF material from numpy arrays cached to baked PNGs."""
    import hashlib
    import os
    import numpy as np
    import bake as BAKE
    import toon_kit as K

    if name in K._mats:
        cached = K._mats[name]
        try:
            if cached.name in bpy.data.materials:
                return cached
        except ReferenceError:
            pass
        K._mats.pop(name, None)

    h, w = base_lin.shape[:2]
    key = hashlib.sha256(f"rural35v2:{name}:{w}x{h}:{tile}:{coat:.2f}".encode("utf-8")).hexdigest()[:12]
    stem = f"{BAKE._slug(name)}_{key}"
    p_base = os.path.join(BAKE.BAKED_DIR, f"{stem}_basecolor.png")
    p_orm = os.path.join(BAKE.BAKED_DIR, f"{stem}_orm.png")
    p_norm = os.path.join(BAKE.BAKED_DIR, f"{stem}_normal.png")

    if not (os.path.exists(p_base) and os.path.exists(p_orm) and os.path.exists(p_norm)):
        base_srgb = BAKE._linear_to_srgb(np.clip(base_lin, 0.015, 0.92))
        BAKE._write_png_rgb(p_base, np.round(base_srgb * 255.0).astype(np.uint8))
        orm = np.stack([
            np.clip(ao, 0.0, 1.0),
            np.clip(rough_map, 0.02, 0.98),
            np.clip(metal_map, 0.0, 1.0),
        ], axis=-1)
        BAKE._write_png_rgb(p_orm, np.round(orm * 255.0).astype(np.uint8))
        n_enc = np.clip(normal_xyz * 0.5 + 0.5, 0.0, 1.0)
        BAKE._write_png_rgb(p_norm, np.round(n_enc * 255.0).astype(np.uint8))

    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1.0 / max(tile[0], 1e-3), 1.0 / max(tile[1], 1e-3), 1.0)
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])

    tex_col = nt.nodes.new("ShaderNodeTexImage")
    tex_col.name = "BaseColorTex"
    tex_col.image = K._load_baked_image(p_base, "sRGB")
    nt.links.new(mp.outputs["Vector"], tex_col.inputs["Vector"])
    nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])

    tex_orm = nt.nodes.new("ShaderNodeTexImage")
    tex_orm.name = "ORMTex"
    tex_orm.image = K._load_baked_image(p_orm, "Non-Color")
    nt.links.new(mp.outputs["Vector"], tex_orm.inputs["Vector"])
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    sep.mode = "RGB"
    nt.links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    gltf_out = nt.nodes.new("ShaderNodeGroup")
    gltf_out.node_tree = K._get_gltf_output_group()
    nt.links.new(sep.outputs["Red"], gltf_out.inputs["Occlusion"])

    tex_nor = nt.nodes.new("ShaderNodeTexImage")
    tex_nor.name = "NormalTex"
    tex_nor.image = K._load_baked_image(p_norm, "Non-Color")
    nt.links.new(mp.outputs["Vector"], tex_nor.inputs["Vector"])
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.space = "TANGENT"
    nmap.inputs["Strength"].default_value = normal_strength
    nt.links.new(tex_nor.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    if coat > 0.0:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.04
    bsdf.inputs["Emission Strength"].default_value = 0.0
    K._mats[name] = m
    return m


def _silo_concrete_mat():
    """Weathered precast concrete stave material with vertical mortar seams & rust stains beneath hoops."""
    import numpy as np
    import bake as BAKE
    import toon_kit as K

    name = "Silo Concrete Staves"
    if name in K._mats:
        try:
            if K._mats[name].name in bpy.data.materials:
                return K._mats[name]
        except ReferenceError:
            pass

    size = 512
    tile = (2.2, 2.2)
    u = (np.arange(size, dtype=np.float32) + 0.5) / size
    v = (np.arange(size, dtype=np.float32) + 0.5) / size
    U, V = np.meshgrid(u, v)

    # Vertical concrete staves (~0.275 m wide x 0.73 m tall, half-staggered)
    cols, rows = 8, 3
    ru = U * cols
    ix = np.floor(ru).astype(np.int32) % cols
    rv = V * rows + (ix % 2) * 0.5
    iy = np.floor(rv).astype(np.int32) % rows
    fu = ru - np.floor(ru)
    fv = rv - np.floor(rv)

    ju = np.clip((0.038 - np.minimum(fu, 1.0 - fu)) / 0.018, 0.0, 1.0)
    jv = np.clip((0.022 - np.minimum(fv, 1.0 - fv)) / 0.010, 0.0, 1.0)
    joint = np.maximum(ju, jv)

    stave_var = BAKE._cell_hash(ix, iy, 107)
    fine = BAKE._tileable_fbm(size, base_freq=18, octaves=3, seed=113)
    streak = BAKE._tileable_fbm(size, base_freq=6, octaves=3, seed=127, stretch=(2.5, 0.35))
    # Subtle rust drip streaks beneath horizontal hoop intervals
    hoop_v = (V * 2.0) % 1.0
    drip = np.exp(-hoop_v * 5.0) * np.clip((streak - 0.38) * 1.9, 0.0, 1.0) * 0.42

    base = np.array([0.50, 0.48, 0.44], dtype=np.float32).reshape(1, 1, 3)
    rust = np.array([0.24, 0.12, 0.06], dtype=np.float32).reshape(1, 1, 3)
    mortar = np.array([0.34, 0.33, 0.30], dtype=np.float32).reshape(1, 1, 3)

    tone = (0.91 + stave_var * 0.14) * (0.93 + fine * 0.14) * (0.94 + streak * 0.10)
    col = base * tone[:, :, None]
    col = col * (1.0 - drip[:, :, None]) + rust * drip[:, :, None]
    col = col * (1.0 - joint[:, :, None] * 0.72) + mortar * (joint[:, :, None] * 0.72)

    ao = np.clip(1.0 - joint * 0.42 - drip * 0.15, 0.35, 1.0)
    col = np.clip(col * (0.76 + 0.24 * ao[:, :, None]), 0.035, 0.84)
    rough = np.clip(0.84 + (fine - 0.5) * 0.12 + joint * 0.10 + drip * 0.08, 0.65, 0.96)
    metal = np.zeros((size, size), dtype=np.float32)
    height = (1.0 - joint) * 0.005 + fine * 0.0012
    normal = BAKE._height_to_normal(height, tile[0], tile[1], strength=1.1)
    return _baked_pbr_mat(name, col, ao, rough, metal, normal, tile=tile, coat=0.0, normal_strength=0.95)


def _silo_harvestore_mat():
    """Deep cobalt-navy glass-fused-to-steel bolted silo panels with subtle seam & bolt relief."""
    import numpy as np
    import bake as BAKE
    import toon_kit as K

    name = "Silo Harvestore Panels"
    if name in K._mats:
        try:
            if K._mats[name].name in bpy.data.materials:
                return K._mats[name]
        except ReferenceError:
            pass

    size = 512
    tile = (2.4, 1.45)
    u = (np.arange(size, dtype=np.float32) + 0.5) / size
    v = (np.arange(size, dtype=np.float32) + 0.5) / size
    U, V = np.meshgrid(u, v)

    # Bolted rectangular glass-enamel sheets (2 panels across x 1 course tall per tile)
    cols = 2
    ru = U * cols
    ix = np.floor(ru).astype(np.int32) % cols
    fu = ru - np.floor(ru)
    fv = V
    su = np.clip((0.014 - np.minimum(fu, 1.0 - fu)) / 0.007, 0.0, 1.0)
    sv = np.clip((0.022 - np.minimum(fv, 1.0 - fv)) / 0.010, 0.0, 1.0)
    seam = np.maximum(su, sv)

    # Bolt heads spaced along horizontal & vertical overlap seams
    nb_u, nb_v = 16, 10
    bu = ((U * nb_u) % 1.0) - 0.5
    bv_h = ((V - 0.032) * nb_v)
    bv_h2 = ((V - 0.968) * nb_v)
    bolt_h = np.exp(-((bu / 0.14) ** 2 + (bv_h / 0.16) ** 2)) + np.exp(-((bu / 0.14) ** 2 + (bv_h2 / 0.16) ** 2))
    bv = ((V * nb_v) % 1.0) - 0.5
    bu_v = ((fu - 0.032) * nb_u / cols)
    bu_v2 = ((fu - 0.968) * nb_u / cols)
    bolt_v = np.exp(-((bu_v / 0.14) ** 2 + (bv / 0.16) ** 2)) + np.exp(-((bu_v2 / 0.14) ** 2 + (bv / 0.16) ** 2))
    bolts = np.clip(bolt_h + bolt_v, 0.0, 1.0)

    wav = BAKE._tileable_fbm(size, base_freq=3, octaves=2, seed=211)
    panel_var = BAKE._cell_hash(ix, np.zeros_like(ix), 223)
    base = np.array([0.032, 0.088, 0.245], dtype=np.float32).reshape(1, 1, 3)
    bolt_col = np.array([0.28, 0.30, 0.33], dtype=np.float32).reshape(1, 1, 3)
    col = base * (0.94 + panel_var[:, :, None] * 0.10 + (wav[:, :, None] - 0.5) * 0.06)
    col = col * (1.0 - seam[:, :, None] * 0.38)
    col = col * (1.0 - bolts[:, :, None] * 0.55) + bolt_col * (bolts[:, :, None] * 0.55)

    ao = np.clip(1.0 - seam * 0.35, 0.50, 1.0)
    rough = np.clip(0.22 + (wav - 0.5) * 0.06 + seam * 0.18 + bolts * 0.12, 0.14, 0.55)
    metal = np.clip(0.42 + bolts * 0.40, 0.0, 0.90)
    height = (1.0 - seam) * 0.002 + bolts * 0.0035 + wav * 0.0004
    normal = BAKE._height_to_normal(height, tile[0], tile[1], strength=1.0)
    return _baked_pbr_mat(name, col, ao, rough, metal, normal, tile=tile, coat=0.88, normal_strength=0.85)


def _hay_bale_mats():
    """Return (side_mat, end_mat) baked GLB-safe PBR hay textures (circumferential fibers & spiral windrow ends)."""
    import numpy as np
    import bake as BAKE
    import toon_kit as K

    side_name, end_name = "Hay Bale Side", "Hay Bale End"
    cached_ok = True
    for nm in (side_name, end_name):
        if nm not in K._mats:
            cached_ok = False
        else:
            try:
                if K._mats[nm].name not in bpy.data.materials:
                    cached_ok = False
            except ReferenceError:
                cached_ok = False
    if cached_ok:
        return K._mats[side_name], K._mats[end_name]

    size = 512
    u = (np.arange(size, dtype=np.float32) + 0.5) / size
    v = (np.arange(size, dtype=np.float32) + 0.5) / size
    U, V = np.meshgrid(u, v)

    # 1) Circumferential wrapped straw fibers (running horizontally along U)
    tile_s = (1.25, 1.25)
    warp = BAKE._tileable_fbm(size, base_freq=4, octaves=2, seed=307) * 0.045
    fib_coarse = BAKE._tileable_fbm(size, base_freq=6, octaves=3, seed=311, stretch=(0.18, 3.6))
    fib_fine = BAKE._tileable_fbm(size, base_freq=18, octaves=3, seed=317, stretch=(0.14, 5.2))
    straw_band = 0.5 + 0.5 * np.sin((V + warp) * 140.0 * math.pi + fib_coarse * 5.0)
    straw_h = 0.45 * fib_coarse + 0.35 * fib_fine + 0.20 * straw_band
    # Draw crisp layered golden/olive/sun-bleached stalks for unmistakable hay texture
    rng = np.random.default_rng(353)
    stalk_h = straw_h.copy()
    stalk_hue = BAKE._tileable_fbm(size, base_freq=5, octaves=3, seed=331, stretch=(0.35, 2.0))
    for _ in range(420):
        y0 = int(rng.integers(0, size))
        x0 = int(rng.integers(0, size))
        length = int(rng.integers(55, 190))
        slope = float(rng.uniform(-0.07, 0.07))
        val = float(rng.uniform(0.55, 1.0))
        thick = int(rng.integers(1, 3))
        xs = (x0 + np.arange(length)) % size
        ys = (np.round(y0 + np.arange(length) * slope).astype(np.int32)) % size
        for dt in range(thick):
            stalk_h[(ys + dt) % size, xs] = np.maximum(stalk_h[(ys + dt) % size, xs], val)

    gold = np.array([0.48, 0.37, 0.15], dtype=np.float32).reshape(1, 1, 3)
    bleached = np.array([0.58, 0.48, 0.24], dtype=np.float32).reshape(1, 1, 3)
    olive = np.array([0.33, 0.29, 0.13], dtype=np.float32).reshape(1, 1, 3)
    shadow = np.array([0.16, 0.12, 0.055], dtype=np.float32).reshape(1, 1, 3)

    t_olive = np.clip((stalk_hue - 0.52) * 2.2, 0.0, 0.55)[:, :, None]
    t_bleach = np.clip((0.46 - stalk_hue) * 2.0, 0.0, 0.45)[:, :, None]
    col_s = gold * (1.0 - t_olive - t_bleach) + olive * t_olive + bleached * t_bleach
    crevice = np.clip((0.48 - stalk_h) * 2.2, 0.0, 0.72)[:, :, None]
    col_s = col_s * (0.72 + 0.46 * stalk_h[:, :, None]) * (1.0 - crevice) + shadow * crevice
    ao_s = np.clip(0.45 + 0.55 * stalk_h, 0.30, 1.0)
    col_s = np.clip(col_s, 0.04, 0.72)
    rough_s = np.clip(0.92 - stalk_h * 0.07, 0.80, 0.97)
    metal_s = np.zeros((size, size), dtype=np.float32)
    norm_s = BAKE._height_to_normal(stalk_h * 0.014, tile_s[0], tile_s[1], strength=1.25)
    side_mat = _baked_pbr_mat(side_name, col_s, ao_s, rough_s, metal_s, norm_s, tile=tile_s, normal_strength=1.0)

    # 2) Spiral windrow end face (mapped [0,1]x[0,1] onto circular end)
    dx = (U - 0.5) * 2.0
    dy = (V - 0.5) * 2.0
    rad = np.sqrt(dx * dx + dy * dy)
    ang = np.arctan2(dy, dx)
    # Archimedean spiral (~7.5 tight windrow turns) broken up organically by overlapping straw stalks
    noise_e = BAKE._tileable_fbm(size, base_freq=8, octaves=3, seed=367)
    noise_f = BAKE._tileable_fbm(size, base_freq=24, octaves=3, seed=373)
    turns = 7.2
    sp_phase = rad * turns - ang / math.tau + (noise_e - 0.5) * 0.58 + (noise_f - 0.5) * 0.18
    sp_frac = sp_phase - np.floor(sp_phase)
    # Organic compressed crevice between adjacent spiral windrow layers (modulated so it never looks like a clean pastry)
    seam_mod = np.clip(0.55 + 0.75 * noise_e, 0.25, 1.0)
    sp_seam = np.exp(-((np.minimum(sp_frac, 1.0 - sp_frac)) / 0.11) ** 2) * seam_mod
    swirl = 0.5 + 0.5 * np.sin(sp_phase * 14.0 * math.pi + noise_f * 5.0)
    end_h = np.clip((1.0 - sp_seam * 0.54) * (0.50 + 0.26 * swirl + 0.28 * noise_f), 0.0, 1.0)
    # Scatter 650 tangential & semi-radial cut straw stalks across the end face to break up the spiral organically
    rng_e = np.random.default_rng(389)
    half_s = size * 0.5
    for _ in range(650):
        rr = float(rng_e.uniform(0.04, 0.98))
        aa = float(rng_e.uniform(0.0, math.tau))
        cx = half_s + rr * half_s * math.cos(aa)
        cy = half_s + rr * half_s * math.sin(aa)
        tang_a = aa + math.pi * 0.5 + float(rng_e.uniform(-0.38, 0.38))
        slen = int(rng_e.integers(18, 68))
        val = float(rng_e.uniform(0.58, 1.0))
        ts = np.linspace(-0.5, 0.5, slen) * slen
        xs = np.clip(np.round(cx + ts * math.cos(tang_a)).astype(np.int32), 0, size - 1)
        ys = np.clip(np.round(cy + ts * math.sin(tang_a)).astype(np.int32), 0, size - 1)
        end_h[ys, xs] = np.maximum(end_h[ys, xs], val)
    core_dim = 1.0 - 0.18 * np.exp(-(rad / 0.18) ** 2)

    t_oe = np.clip((noise_e - 0.46) * 1.9, 0.0, 0.52)[:, :, None]
    col_e = gold * (1.0 - t_oe) + olive * t_oe
    col_e = col_e * (0.64 + 0.54 * end_h[:, :, None]) * core_dim[:, :, None]
    col_e = col_e * (1.0 - sp_seam[:, :, None] * 0.38) + shadow * (sp_seam[:, :, None] * 0.38)
    ao_e = np.clip(0.42 + 0.58 * end_h, 0.28, 1.0)
    col_e = np.clip(col_e, 0.04, 0.72)
    rough_e = np.clip(0.93 - end_h * 0.06, 0.82, 0.98)
    norm_e = BAKE._height_to_normal(end_h * 0.018, 1.5, 1.5, strength=1.25)
    end_mat = _baked_pbr_mat(end_name, col_e, ao_e, rough_e, metal_s, norm_e, tile=(1.0, 1.0), normal_strength=1.0)
    return side_mat, end_mat


def _add_tube_path(bm, uv_layer, mi, pts, radius, seg=8, closed=False, cap=True):
    """Sweep a smooth circular tube of `radius` along 3D polyline `pts` directly into `bm`."""
    from mathutils import Vector

    n_pts = len(pts)
    if n_pts < 2:
        return
    rings = []
    cum_len = [0.0]
    for i in range(1, n_pts):
        cum_len.append(cum_len[-1] + (Vector(pts[i]) - Vector(pts[i - 1])).length)

    prev_n = None
    for i in range(n_pts):
        p = Vector(pts[i])
        if closed:
            t = (Vector(pts[(i + 1) % n_pts]) - Vector(pts[(i - 1) % n_pts])).normalized()
        elif i == 0:
            t = (Vector(pts[1]) - p).normalized()
        elif i == n_pts - 1:
            t = (p - Vector(pts[i - 1])).normalized()
        else:
            t = (Vector(pts[i + 1]) - Vector(pts[i - 1])).normalized()
        if t.length < 1e-6:
            t = Vector((0.0, 0.0, 1.0))
        if prev_n is None:
            ref = Vector((0.0, 0.0, 1.0)) if abs(t.z) < 0.9 else Vector((1.0, 0.0, 0.0))
            n = t.cross(ref).normalized()
        else:
            n = prev_n - t * prev_n.dot(t)
            if n.length < 1e-5:
                ref = Vector((0.0, 0.0, 1.0)) if abs(t.z) < 0.9 else Vector((1.0, 0.0, 0.0))
                n = t.cross(ref).normalized()
            else:
                n.normalize()
        b = t.cross(n).normalized()
        prev_n = n
        ring = []
        for s in range(seg):
            a = s * math.tau / seg
            v_pos = p + (n * math.cos(a) + b * math.sin(a)) * radius
            ring.append(bm.verts.new(v_pos))
        rings.append(ring)

    n_spans = n_pts if closed else (n_pts - 1)
    for i in range(n_spans):
        r0 = rings[i]
        r1 = rings[(i + 1) % n_pts]
        v0 = cum_len[i]
        v1 = cum_len[(i + 1) % n_pts] if not closed else (cum_len[i] + (Vector(pts[(i + 1) % n_pts]) - Vector(pts[i])).length)
        for s in range(seg):
            sn = (s + 1) % seg
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.material_index = mi
            f.smooth = True
            u0 = s * (math.tau * radius / seg)
            u1 = (s + 1) * (math.tau * radius / seg)
            uvs = ((u0, v0), (u1, v0), (u1, v1), (u0, v1))
            for loop, uv in zip(f.loops, uvs):
                loop[uv_layer].uv = uv
    if not closed and cap:
        for ring, flip in ((rings[0], True), (rings[-1], False)):
            f = bm.faces.new(ring[::-1] if flip else ring)
            f.material_index = mi
            f.smooth = False
            for loop in f.loops:
                loop[uv_layer].uv = (loop.vert.co.x, loop.vert.co.y)


def _add_rect_arc(bm, uv_layer, mi, pts, width, height):
    """Sweep a flat rectangular bar (width radial/in-plane, height Z) along horizontal 3D polyline `pts`."""
    from mathutils import Vector

    n_pts = len(pts)
    if n_pts < 2:
        return
    rings = []
    cum_len = [0.0]
    for i in range(1, n_pts):
        cum_len.append(cum_len[-1] + (Vector(pts[i]) - Vector(pts[i - 1])).length)
    up = Vector((0.0, 0.0, 1.0))
    hw, hh = width * 0.5, height * 0.5
    for i in range(n_pts):
        p = Vector(pts[i])
        if i == 0:
            t = (Vector(pts[1]) - p).normalized()
        elif i == n_pts - 1:
            t = (p - Vector(pts[i - 1])).normalized()
        else:
            t = (Vector(pts[i + 1]) - Vector(pts[i - 1])).normalized()
        rad = t.cross(up)
        if rad.length < 1e-5:
            rad = Vector((1.0, 0.0, 0.0))
        else:
            rad.normalize()
        ring = [
            bm.verts.new(p - rad * hw - up * hh),
            bm.verts.new(p + rad * hw - up * hh),
            bm.verts.new(p + rad * hw + up * hh),
            bm.verts.new(p - rad * hw + up * hh),
        ]
        rings.append(ring)

    faces = []
    for i in range(n_pts - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(4):
            sn = (s + 1) % 4
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.material_index = mi
            f.smooth = False
            faces.append(f)
            for loop in f.loops:
                loop[uv_layer].uv = (cum_len[i], loop.vert.co.z)
    for ring, flip in ((rings[0], True), (rings[-1], False)):
        f = bm.faces.new(ring[::-1] if flip else ring)
        f.material_index = mi
        f.smooth = False
        faces.append(f)
        for loop in f.loops:
            loop[uv_layer].uv = (loop.vert.co.x, loop.vert.co.y)
    import bmesh
    bmesh.ops.recalc_face_normals(bm, faces=faces)


def _add_box_direct(bm, uv_layer, mi, lo, hi):
    """Add an axis-aligned sharp-edged box with metric box UVs directly into `bm`."""
    import bmesh

    verts = bmesh.ops.create_cube(bm, size=1.0)["verts"]
    size = [max(h - l, 1e-4) for l, h in zip(lo, hi)]
    from mathutils import Matrix
    bmesh.ops.scale(bm, vec=size, verts=verts)
    bmesh.ops.translate(bm, vec=[(l + h) * 0.5 for l, h in zip(lo, hi)], verts=verts)
    faces = {f for v in verts for f in v.link_faces}
    for f in faces:
        f.material_index = mi
        f.smooth = False
        f.normal_update()
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x, co.y)
            elif ay >= ax:
                loop[uv_layer].uv = (co.x, co.z)
            else:
                loop[uv_layer].uv = (co.y, co.z)


def _add_lathe(bm, uv_layer, mi, profile_rz, seg=36, smooth_z=True, cap_bottom=False, cap_top=False):
    """Build a revolved surface around Z from `profile_rz = [(r, z), ...]` with seamless cylindrical metric UVs."""
    rings = []
    v_acc = [0.0]
    for i in range(1, len(profile_rz)):
        dr = profile_rz[i][0] - profile_rz[i - 1][0]
        dz = profile_rz[i][1] - profile_rz[i - 1][1]
        v_acc.append(v_acc[-1] + math.hypot(dr, dz))

    for r, z in profile_rz:
        if r <= 1e-5:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            ring = []
            for s in range(seg):
                a = s * math.tau / seg
                ring.append(bm.verts.new((r * math.cos(a), r * math.sin(a), z)))
            rings.append(ring)

    r_ref = max(max(r for r, _ in profile_rz), 0.1)
    for i in range(len(profile_rz) - 1):
        r0, r1 = rings[i], rings[i + 1]
        v0, v1 = v_acc[i], v_acc[i + 1]
        if len(r0) == 1 and len(r1) == seg:
            for s in range(seg):
                sn = (s + 1) % seg
                f = bm.faces.new((r0[0], r1[s], r1[sn]))
                f.material_index = mi
                f.smooth = smooth_z
                for loop, uv in zip(f.loops, ((s * math.tau * r_ref / seg, v0), (s * math.tau * r_ref / seg, v1), ((s + 1) * math.tau * r_ref / seg, v1))):
                    loop[uv_layer].uv = uv
        elif len(r1) == 1 and len(r0) == seg:
            for s in range(seg):
                sn = (s + 1) % seg
                f = bm.faces.new((r0[s], r0[sn], r1[0]))
                f.material_index = mi
                f.smooth = smooth_z
                for loop, uv in zip(f.loops, ((s * math.tau * r_ref / seg, v0), ((s + 1) * math.tau * r_ref / seg, v0), (s * math.tau * r_ref / seg, v1))):
                    loop[uv_layer].uv = uv
        elif len(r0) == seg and len(r1) == seg:
            for s in range(seg):
                sn = (s + 1) % seg
                f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
                f.material_index = mi
                f.smooth = smooth_z
                u0 = s * math.tau * r_ref / seg
                u1 = (s + 1) * math.tau * r_ref / seg
                for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                    loop[uv_layer].uv = uv

    if cap_bottom and len(rings[0]) == seg:
        f = bm.faces.new(rings[0][::-1])
        f.material_index = mi
        f.smooth = False
        for loop in f.loops:
            loop[uv_layer].uv = (loop.vert.co.x, loop.vert.co.y)
    if cap_top and len(rings[-1]) == seg:
        f = bm.faces.new(rings[-1])
        f.material_index = mi
        f.smooth = False
        for loop in f.loops:
            loop[uv_layer].uv = (loop.vert.co.x, loop.vert.co.y)


def silo(P, coll, name, blue):
    """Photorealistic farm silo (concrete stave or Harvestore): foundation pad, smooth flanged dome, hollow ladder cage,
    sheet-metal unloader discharge chute, and curved galvanized forage blower pipe."""
    import bmesh
    from mathutils import Matrix

    wall_m = _silo_harvestore_mat() if blue else _silo_concrete_mat()
    base_m = mat("Silo Foundation", (0.46, 0.44, 0.40), rough=0.88, archetype="concrete", weathering=0.50)
    galv_m = mat("Silo Galvanized", (0.56, 0.58, 0.60), rough=0.38, metal=0.84, archetype="metal", weathering=0.45)
    chute_m = mat("Silo Chute Sheet", (0.50, 0.52, 0.54), rough=0.42, metal=0.80, archetype="corrugated_metal", weathering=0.45)
    band_m = mat("Silo Band", (0.28, 0.28, 0.30), rough=0.48, metal=0.80, archetype="metal", weathering=0.55)
    dome_m = mat("Silo Dome White", (0.68, 0.67, 0.65), rough=0.34, metal=0.25, coat=0.55, archetype="metal", weathering=0.22) if blue else \
        mat("Silo Dome", (0.60, 0.62, 0.64), rough=0.34, metal=0.84, archetype="metal", weathering=0.40)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    mats = []

    def mi(m):
        if m not in mats:
            mats.append(m)
        return mats.index(m)

    seg = 36
    R = 2.80
    H = 14.00

    # 1. Chamfered poured-concrete foundation base pad (z = 0..0.52 m)
    _add_lathe(bm, uv_layer, mi(base_m), [(3.06, 0.0), (3.06, 0.42), (2.94, 0.52), (2.78, 0.52)], seg=seg, smooth_z=True, cap_bottom=True)

    # 2. Main silo cylinder (exact 36-vertex ring shared with dome!)
    if blue:
        _add_lathe(bm, uv_layer, mi(wall_m), [(R, 0.48), (R, 13.45)], seg=seg, smooth_z=True)
        # Iconic Harvestore white upper breather collar band
        _add_lathe(bm, uv_layer, mi(dome_m), [(R + 0.015, 13.45), (R + 0.015, H)], seg=seg, smooth_z=True)
        # 9 bolted panel seam flange rings
        for i in range(9):
            zh = 1.45 + i * 1.45
            if zh < 13.4:
                _add_lathe(bm, uv_layer, mi(band_m), [(R, zh - 0.02), (R + 0.025, zh - 0.02), (R + 0.025, zh + 0.02), (R, zh + 0.02)], seg=seg, smooth_z=False)
    else:
        _add_lathe(bm, uv_layer, mi(wall_m), [(R, 0.48), (R, H)], seg=seg, smooth_z=True)
        # 16 tension hoops (tighter spacing near bottom where silage pressure is highest)
        hoop_zs = [0.75, 1.25, 1.80, 2.40, 3.05, 3.75, 4.50, 5.30, 6.15, 7.05, 8.00, 9.00, 10.05, 11.15, 12.30, 13.45]
        for zh in hoop_zs:
            _add_lathe(bm, uv_layer, mi(band_m), [(R, zh - 0.025), (R + 0.036, zh - 0.025), (R + 0.036, zh + 0.025), (R, zh + 0.025)], seg=seg, smooth_z=False)
            # Tension turnbuckle lug on front-right side
            _add_box_direct(bm, uv_layer, mi(band_m), (R - 0.02, -0.08, zh - 0.055), (R + 0.09, 0.08, zh + 0.055))

    # 3. Flanged eave overhang drip lip + smooth 36-segment UV lathe dome (zero scalloped seam!)
    _add_lathe(
        bm, uv_layer, mi(galv_m),
        [(R, H - 0.06), (R + 0.14, H - 0.04), (R + 0.14, H + 0.05), (R + 0.08, H + 0.05)],
        seg=seg, smooth_z=False,
    )
    dome_prof = []
    n_lat = 10
    r_dome, h_dome = R + 0.09, 1.62
    for i in range(n_lat + 1):
        phi = (math.pi * 0.44) * (i / n_lat)
        dome_prof.append((r_dome * math.cos(phi), H + 0.04 + h_dome * math.sin(phi)))
    _add_lathe(bm, uv_layer, mi(dome_m), dome_prof, seg=seg, smooth_z=True, cap_top=True)

    # 18 radial standing-seam ribs sweeping smoothly up the dome
    for k in range(18):
        ang = k * math.tau / 18.0
        ca, sa = math.cos(ang), math.sin(ang)
        rib_pts = [
            ((r_dome + 0.015) * math.cos(phi) * ca, (r_dome + 0.015) * math.cos(phi) * sa, H + 0.04 + (h_dome + 0.015) * math.sin(phi))
            for phi in [(math.pi * 0.43) * (j / 8.0) for j in range(9)]
        ]
        _add_tube_path(bm, uv_layer, mi(galv_m), rib_pts, 0.016, seg=5, cap=True)

    # Top central distributor collar + conical breather cap + side roof inspection hatch
    _add_lathe(
        bm, uv_layer, mi(galv_m),
        [(0.46, H + h_dome - 0.06), (0.46, H + h_dome + 0.34), (0.60, H + h_dome + 0.34), (0.0, H + h_dome + 0.56)],
        seg=18, smooth_z=False,
    )
    # Dormer-style roof access hatch near ladder top (-Y dome slope)
    _add_box_direct(bm, uv_layer, mi(galv_m), (-0.34, -1.75, H + 1.05), (0.34, -1.05, H + 1.48))
    _add_box_direct(bm, uv_layer, mi(band_m), (-0.38, -1.79, H + 1.46), (0.38, -1.01, H + 1.52))

    # 4. Climbable vertical ladder + HOLLOW open semicircular safety cage on -Y face
    ly = -(R + 0.16)
    for sx in (-0.22, 0.22):
        _add_tube_path(bm, uv_layer, mi(band_m), [(sx, ly, 0.48), (sx, ly, H + 0.20), (sx, ly + 0.42, H + 0.72)], 0.022, seg=6)
        # Wall standoff anchor brackets every 1.8 m
        for bz in [1.0 + j * 1.8 for j in range(8)]:
            _add_box_direct(bm, uv_layer, mi(band_m), (sx - 0.02, ly, bz - 0.025), (sx + 0.02, -R + 0.04, bz + 0.025))
    # Ladder rungs
    for i in range(45):
        rz = 0.65 + i * 0.30
        if rz <= H + 0.08:
            _add_tube_path(bm, uv_layer, mi(band_m), [(-0.22, ly, rz), (0.22, ly, rz)], 0.014, seg=6, cap=False)
    # 11 hollow semicircular safety hoops (z = 2.6..14.0 m) + 5 vertical cage flat-bar straps
    hoop_cage_zs = [2.60 + i * 1.14 for i in range(11)]
    cage_cy = ly - 0.08
    for idx_h, hz in enumerate(hoop_cage_zs):
        rc = 0.45 if idx_h == 0 else 0.39  # bottom entry hoop flared slightly like real OSHA cages
        arc_pts = [
            (-0.22, ly, hz),
            *[
                (rc * math.cos(a), cage_cy + rc * math.sin(a), hz)
                for a in [math.pi + (math.pi * j / 12.0) for j in range(13)]
            ],
            (0.22, ly, hz),
        ]
        _add_rect_arc(bm, uv_layer, mi(band_m), arc_pts, width=0.016, height=0.048)
    for a_deg in (-150.0, -120.0, -90.0, -60.0, -30.0):
        a = math.radians(a_deg)
        vx = 0.39 * math.cos(a)
        vy = cage_cy + 0.39 * math.sin(a)
        _add_tube_path(bm, uv_layer, mi(band_m), [(vx, vy, 2.60), (vx, vy, 14.00)], 0.015, seg=5)

    # 5. Full-height arched sheet-metal unloader discharge chute (at angle = -126 deg, front-left flank)
    ch_ang = math.radians(-126.0)
    ch_ca, ch_sa = math.cos(ch_ang), math.sin(ch_ang)
    # Local basis: out = (ch_ca, ch_sa), tang = (-ch_sa, ch_ca)
    ch_r = 0.46
    ch_z0, ch_z1 = 2.35, H - 0.06
    ch_segs = 10
    ch_rings = []
    for cz in (ch_z0, ch_z1):
        ring = []
        for j in range(ch_segs + 1):
            a = -math.pi * 0.5 + math.pi * (j / ch_segs)
            # Arched semi-cylindrical sheet projecting out from silo wall R - 0.05 to R + 0.78
            r_out = (R - 0.05) + 0.36 + ch_r * math.cos(a)
            t_off = ch_r * math.sin(a)
            ring.append(bm.verts.new((r_out * ch_ca - t_off * ch_sa, r_out * ch_sa + t_off * ch_ca, cz)))
        ch_rings.append(ring)
    for j in range(ch_segs):
        f = bm.faces.new((ch_rings[0][j], ch_rings[0][j + 1], ch_rings[1][j + 1], ch_rings[1][j]))
        f.material_index = mi(chute_m)
        f.smooth = True
        u0, u1 = j * 0.14, (j + 1) * 0.14
        for loop, uv in zip(f.loops, ((u0, ch_z0), (u1, ch_z0), (u1, ch_z1), (u0, ch_z1))):
            loop[uv_layer].uv = uv
    # Top & bottom chute end caps + angled bottom discharge hopper hood
    for ring, flip in ((ch_rings[0], True), (ch_rings[1], False)):
        f = bm.faces.new(ring[::-1] if flip else ring)
        f.material_index = mi(galv_m)
        f.smooth = False
        for loop in f.loops:
            loop[uv_layer].uv = (loop.vert.co.x, loop.vert.co.y)
    # Horizontal reinforcing flange ribs along the unloader chute
    for rz in [2.4 + i * 1.45 for i in range(9)]:
        if rz < ch_z1:
            rib_pts = []
            for j in range(ch_segs + 1):
                a = -math.pi * 0.5 + math.pi * (j / ch_segs)
                r_out = (R - 0.04) + 0.36 + (ch_r + 0.025) * math.cos(a)
                t_off = (ch_r + 0.025) * math.sin(a)
                rib_pts.append((r_out * ch_ca - t_off * ch_sa, r_out * ch_sa + t_off * ch_ca, rz))
            _add_rect_arc(bm, uv_layer, mi(galv_m), rib_pts, width=0.032, height=0.045)
    # Bottom tapered discharge spout/hopper hanging below chute (z = 1.65..2.35 m)
    hop_top = []
    hop_bot = []
    for j in range(ch_segs + 1):
        a = -math.pi * 0.5 + math.pi * (j / ch_segs)
        r_t = (R - 0.04) + 0.36 + ch_r * math.cos(a)
        t_t = ch_r * math.sin(a)
        r_b = (R + 0.18) + 0.24 * math.cos(a)
        t_b = 0.24 * math.sin(a)
        hop_top.append(bm.verts.new((r_t * ch_ca - t_t * ch_sa, r_t * ch_sa + t_t * ch_ca, ch_z0)))
        hop_bot.append(bm.verts.new((r_b * ch_ca - t_b * ch_sa, r_b * ch_sa + t_b * ch_ca, 1.68)))
    for j in range(ch_segs):
        f = bm.faces.new((hop_bot[j], hop_bot[j + 1], hop_top[j + 1], hop_top[j]))
        f.material_index = mi(galv_m)
        f.smooth = True
        for loop in f.loops:
            loop[uv_layer].uv = (loop.vert.co.x, loop.vert.co.z)

    # 6. Curved 0.22 m galvanized forage blower filler pipe sweeping smoothly over the dome into the apex cap
    p_ang = math.radians(-162.0)
    p_ca, p_sa = math.cos(p_ang), math.sin(p_ang)
    pipe_r = 0.11  # 0.22 m diameter
    r_pipe = R + 0.22
    pipe_pts = [(r_pipe * p_ca, r_pipe * p_sa, 0.55), (r_pipe * p_ca, r_pipe * p_sa, H - 0.05)]
    # Smooth gooseneck sweep curving up over the dome drip lip and into the central apex hood
    arc_steps = 12
    for i in range(1, arc_steps + 1):
        t = i / arc_steps
        rad_cur = r_pipe * (1.0 - t) ** 1.15 + 0.18 * t
        z_cur = (H - 0.05) + (h_dome + 0.32) * math.sin(t * math.pi * 0.5) + 0.42 * math.sin(t * math.pi) * (1.0 - 0.35 * t)
        pipe_pts.append((rad_cur * p_ca, rad_cur * p_sa, z_cur))
    _add_tube_path(bm, uv_layer, mi(galv_m), pipe_pts, pipe_r, seg=12, cap=True)
    # Pipe wall clamp brackets + bottom blower inlet elbow flange
    for bz in [1.6 + j * 2.1 for j in range(6)]:
        _add_tube_path(
            bm, uv_layer, mi(band_m),
            [((R - 0.02) * p_ca, (R - 0.02) * p_sa, bz), ((r_pipe + 0.04) * p_ca, (r_pipe + 0.04) * p_sa, bz)],
            0.032, seg=6, cap=True,
        )
    # Bottom blower inlet elbow grounded solidly onto a steel foot flange at z = 0.0
    _add_tube_path(
        bm, uv_layer, mi(galv_m),
        [(r_pipe * p_ca, r_pipe * p_sa, 0.65), ((r_pipe + 0.24) * p_ca, (r_pipe + 0.24) * p_sa, 0.36),
         ((r_pipe + 0.24) * p_ca, (r_pipe + 0.24) * p_sa, 0.0)],
        pipe_r * 1.12, seg=12, cap=True,
    )

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    return ob


def _stadium_pts(half_len, radius, n_arc=16):
    """CCW closed perimeter points (x, y) of an oval-ended stadium shape."""
    pts = []
    for i in range(n_arc + 1):
        a = -math.pi * 0.5 + math.pi * (i / n_arc)
        pts.append((half_len + radius * math.cos(a), radius * math.sin(a)))
    for i in range(n_arc + 1):
        a = math.pi * 0.5 + math.pi * (i / n_arc)
        pts.append((-half_len + radius * math.cos(a), radius * math.sin(a)))
    return pts


def trough(coll):
    """Hollow corrugated galvanized oval stock watering trough with rolled tubular rim, float-valve hood,
    interior mineral waterline, and rippled transmissive water surface."""
    import bmesh
    from mathutils import Vector

    galv_out = mat("Trough Steel", (0.54, 0.56, 0.58), rough=0.40, metal=0.84, archetype="metal", weathering=0.48)
    galv_in = mat("Trough Interior", (0.32, 0.34, 0.33), rough=0.58, metal=0.72, archetype="metal", weathering=0.65)
    algae_band = mat("Trough Waterline", (0.19, 0.23, 0.16), rough=0.82, metal=0.18, archetype="concrete", weathering=0.70)
    water_m = mat("Trough Water", (0.14, 0.27, 0.25), rough=0.03, coat=0.45, archetype="glass", transmission=0.90, ior=1.333)
    brass_m = mat("Trough Valve Brass", (0.56, 0.42, 0.18), rough=0.35, metal=0.88, archetype="metal", weathering=0.30)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    mats = []

    def mi(m):
        if m not in mats:
            mats.append(m)
        return mats.index(m)

    half_len = 0.77
    rad = 0.42
    wall_t = 0.022
    h_tot = 0.59
    base_pts = _stadium_pts(half_len, rad, n_arc=16)
    n_p = len(base_pts)

    # Compute outward unit normals + arc-length U coordinate around the stadium perimeter
    normals = []
    u_arc = [0.0]
    for i in range(n_p):
        p_prev = Vector((*base_pts[(i - 1) % n_p], 0.0))
        p_next = Vector((*base_pts[(i + 1) % n_p], 0.0))
        tang = (p_next - p_prev).normalized()
        normals.append(Vector((tang.y, -tang.x, 0.0)).normalized())
        if i > 0:
            u_arc.append(u_arc[-1] + (Vector((*base_pts[i], 0.0)) - Vector((*base_pts[i - 1], 0.0))).length)

    # 1. Outer corrugated wall (24 vertical rings with 4 horizontal swaged stiffening ribs)
    n_z = 24
    out_rings = []
    in_rings = []
    zs = [h_tot * (k / n_z) for k in range(n_z + 1)]
    for z in zs:
        # 4 smooth horizontal corrugation beads at z = 0.11, 0.23, 0.35, 0.47 m
        corr = 0.0
        for zc in (0.11, 0.23, 0.35, 0.47):
            corr += 0.011 * math.exp(-((z - zc) / 0.024) ** 2)
        if z < 0.03:
            corr += 0.008 * (1.0 - z / 0.03)  # bottom rolled chime lip
        # Subtle outward draft taper (real stock tanks flare ~2 cm from base to rim)
        flare = 0.022 * (z / h_tot)
        ro_ring, ri_ring = [], []
        for i, (px, py) in enumerate(base_pts):
            nx, ny = normals[i].x, normals[i].y
            off_o = flare + corr
            off_i = flare + corr * 0.55 - wall_t
            ro_ring.append(bm.verts.new((px + nx * off_o, py + ny * off_o, z)))
            if z >= 0.028:
                ri_ring.append(bm.verts.new((px + nx * off_i, py + ny * off_i, z)))
        out_rings.append(ro_ring)
        if z >= 0.028:
            in_rings.append((z, ri_ring))

    m_out = mi(galv_out)
    for k in range(n_z):
        r0, r1 = out_rings[k], out_rings[k + 1]
        z0, z1 = zs[k], zs[k + 1]
        for i in range(n_p):
            inext = (i + 1) % n_p
            f = bm.faces.new((r0[i], r0[inext], r1[inext], r1[i]))
            f.material_index = m_out
            f.smooth = True
            u0 = u_arc[i]
            u1 = u_arc[inext] if inext > 0 else (u_arc[-1] + 0.05)
            for loop, uv in zip(f.loops, ((u0, z0), (u1, z0), (u1, z1), (u0, z1))):
                loop[uv_layer].uv = uv

    # 2. Inner corrugated basin wall (with mineral/algae waterline ring around z = 0.43..0.50 m)
    m_in = mi(galv_in)
    m_alg = mi(algae_band)
    for k in range(len(in_rings) - 1):
        z0, r0 = in_rings[k]
        z1, r1 = in_rings[k + 1]
        zmid = (z0 + z1) * 0.5
        mat_i = m_alg if 0.42 <= zmid <= 0.50 else (m_in if zmid < 0.48 else m_out)
        for i in range(n_p):
            inext = (i + 1) % n_p
            f = bm.faces.new((r0[inext], r0[i], r1[i], r1[inext]))
            f.material_index = mat_i
            f.smooth = True
            u0 = u_arc[i]
            u1 = u_arc[inext] if inext > 0 else (u_arc[-1] + 0.05)
            for loop, uv in zip(f.loops, ((u1, z0), (u0, z0), (u0, z1), (u1, z1))):
                loop[uv_layer].uv = uv

    # 3. Bottom floor (outer bottom & recessed inner basin floor)
    f_bot_out = bm.faces.new(out_rings[0][::-1])
    f_bot_out.material_index = m_out
    f_bot_out.smooth = False
    for loop in f_bot_out.loops:
        loop[uv_layer].uv = (loop.vert.co.x, loop.vert.co.y)
    f_bot_in = bm.faces.new(in_rings[0][1])
    f_bot_in.material_index = m_in
    f_bot_in.smooth = False
    for loop in f_bot_in.loops:
        loop[uv_layer].uv = (loop.vert.co.x, loop.vert.co.y)

    # 4. Tubular rolled top rim swept cleanly around the stadium lip at z = 0.595 m
    rim_pts = [
        (base_pts[i][0] + normals[i].x * (0.022 - wall_t * 0.45),
         base_pts[i][1] + normals[i].y * (0.022 - wall_t * 0.45),
         h_tot + 0.008)
        for i in range(n_p)
    ]
    _add_tube_path(bm, uv_layer, m_out, rim_pts, radius=0.023, seg=10, closed=True)

    # 5. Galvanized float-valve guard box & brass supply elbow clamped onto one end (+X)
    _add_box_direct(bm, uv_layer, m_out, (0.94, -0.13, 0.44), (1.17, 0.13, 0.655))
    _add_box_direct(bm, uv_layer, m_out, (0.92, -0.145, 0.645), (1.20, 0.145, 0.668))
    _add_tube_path(bm, uv_layer, mi(brass_m), [(1.17, 0.0, 0.56), (1.27, 0.0, 0.56), (1.27, 0.0, 0.0)], 0.018, seg=8)

    # 6. Rippled transmissive water surface visibly recessed inside the open basin (z = 0.47 m)
    z_water = 0.47
    m_wat = mi(water_m)
    w_rings = []
    n_wr = 6
    for r_idx in range(1, n_wr + 1):
        frac = r_idx / n_wr
        ring = []
        for i, (px, py) in enumerate(base_pts):
            # Shrink inward from inner wall radius at z=0.47
            wx = (px + normals[i].x * (0.016 - wall_t)) * frac
            wy = (py + normals[i].y * (0.016 - wall_t)) * frac
            # Gentle organic micro-ripple wave (damped to 0 right at the basin wall)
            damp = math.sin(frac * math.pi)
            dz = damp * (
                0.0044 * math.sin(wx * 12.0 + wy * 8.0)
                + 0.0028 * math.cos(wx * 19.0 - wy * 14.0)
            )
            ring.append(bm.verts.new((wx, wy, z_water + dz)))
        w_rings.append(ring)
    w_center = bm.verts.new((0.0, 0.0, z_water + 0.0015))
    for i in range(n_p):
        inext = (i + 1) % n_p
        f = bm.faces.new((w_center, w_rings[0][i], w_rings[0][inext]))
        f.material_index = m_wat
        f.smooth = True
        for loop in f.loops:
            loop[uv_layer].uv = (loop.vert.co.x, loop.vert.co.y)
    for r_idx in range(n_wr - 1):
        r0, r1 = w_rings[r_idx], w_rings[r_idx + 1]
        for i in range(n_p):
            inext = (i + 1) % n_p
            f = bm.faces.new((r0[i], r1[i], r1[inext], r0[inext]))
            f.material_index = m_wat
            f.smooth = True
            for loop in f.loops:
                loop[uv_layer].uv = (loop.vert.co.x, loop.vert.co.y)

    bm.normal_update()
    me = bpy.data.meshes.new("Water Trough")
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new("Water Trough", me)
    coll.objects.link(ob)
    return ob


def hay_bale(coll):
    """Organic slumped round hay bale with baked circumferential straw fibers, spiral windrow end faces,
    sisal baling twine wraps, and subtle stray straw wisps."""
    import bmesh

    side_m, end_m = _hay_bale_mats()
    twine_m = mat("Bale Twine", (0.20, 0.14, 0.075), rough=0.92, archetype="wood", weathering=0.55)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    mats = [side_m, end_m, twine_m]
    m_side, m_end, m_twine = 0, 1, 2

    seg = 40
    n_ax = 14
    R = 0.75
    L = 1.25
    zc = 0.715  # slightly settled center height so bottom contact patch rests flat on z = 0

    def bale_pt(theta, y_norm, r_extra=0.0):
        """Point on the slumped organic round bale (axis along Y, resting flat on z=0)."""
        # Organic multi-harmonic irregularity
        irreg = (
            0.014 * math.sin(3.0 * theta + y_norm * 2.1)
            + 0.009 * math.cos(5.0 * theta - y_norm * 3.4)
            + 0.007 * math.sin(2.0 * theta + y_norm * 4.7)
        )
        # Pillowed shoulder rounding near axial ends |y_norm| -> 1
        ay = abs(y_norm)
        shoulder = 1.0 - 0.075 * max(0.0, (ay - 0.74) / 0.26) ** 1.8
        # Slight side haunch bulge near lower sides
        haunch = 1.0 + 0.045 * math.exp(-((math.sin(theta) + 0.45) / 0.45) ** 2) * (math.cos(theta) ** 2)
        rad = (R * haunch + irreg) * shoulder + r_extra
        x = rad * math.cos(theta)
        z = zc + rad * math.sin(theta)
        # Soft bottom ground-contact flattening onto z = 0
        if z < 0.07:
            t_flat = max(0.0, (0.07 - z) / 0.14)
            z = max(0.0, z * (1.0 - t_flat * 0.75))
        y = y_norm * (L * 0.5)
        return (x, y, z)

    # 1. Circumferential barrel rings with cylindrical straw UVs
    ax_rings = []
    ys_norm = [-1.0 + 2.0 * (i / n_ax) for i in range(n_ax + 1)]
    for yn in ys_norm:
        ring = [bm.verts.new(bale_pt(s * math.tau / seg, yn)) for s in range(seg)]
        ax_rings.append(ring)

    circum = math.tau * R
    for i in range(n_ax):
        r0, r1 = ax_rings[i], ax_rings[i + 1]
        v0 = (ys_norm[i] + 1.0) * 0.5 * L
        v1 = (ys_norm[i + 1] + 1.0) * 0.5 * L
        for s in range(seg):
            sn = (s + 1) % seg
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.material_index = m_side
            f.smooth = True
            u0 = s * circum / seg
            u1 = (s + 1) * circum / seg
            for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                loop[uv_layer].uv = uv

    # 2. Concentric spiral-relief end faces on both ends (y = -L/2 and y = +L/2)
    n_er = 7
    for end_sign, outer_ring in ((-1.0, ax_rings[0]), (1.0, ax_rings[-1])):
        y_base = end_sign * (L * 0.5)
        end_rings = []
        for rk in range(1, n_er):
            frac = rk / n_er
            ring = []
            for s in range(seg):
                theta = s * math.tau / seg
                ox, _, oz = bale_pt(theta, end_sign)
                ex = ox * frac
                ez = zc + (oz - zc) * frac
                if ez < 0.005:
                    ez = 0.005
                # Subtle 3D Archimedean spiral windrow relief on the flat ends
                sp = math.sin((frac * 7.5 - theta / math.tau) * math.tau)
                bulge = (1.0 - frac * frac) * 0.022 + sp * 0.008 * frac
                ey = y_base + end_sign * bulge
                ring.append(bm.verts.new((ex, ey, ez)))
            end_rings.append(ring)
        end_rings.append(outer_ring)
        center_v = bm.verts.new((0.0, y_base - end_sign * 0.012, zc))

        def end_uv(co):
            return (0.5 + 0.47 * co.x / (R * 1.04), 0.5 + 0.47 * (co.z - zc) / (R * 1.04))

        # Center fan
        r_in = end_rings[0]
        for s in range(seg):
            sn = (s + 1) % seg
            verts_f = (center_v, r_in[sn], r_in[s]) if end_sign < 0 else (center_v, r_in[s], r_in[sn])
            f = bm.faces.new(verts_f)
            f.material_index = m_end
            f.smooth = True
            for loop in f.loops:
                loop[uv_layer].uv = end_uv(loop.vert.co)
        # Concentric rings
        for rk in range(len(end_rings) - 1):
            r0, r1 = end_rings[rk], end_rings[rk + 1]
            for s in range(seg):
                sn = (s + 1) % seg
                verts_f = (r0[s], r0[sn], r1[sn], r1[s]) if end_sign < 0 else (r0[sn], r0[s], r1[s], r1[sn])
                f = bm.faces.new(verts_f)
                f.material_index = m_end
                f.smooth = True
                for loop in f.loops:
                    loop[uv_layer].uv = end_uv(loop.vert.co)

    # 3. Six taut sisal baling twine strands wrapped around the slumped circumference
    for yn in (-0.76, -0.46, -0.15, 0.15, 0.46, 0.76):
        t_pts = [bale_pt(s * math.tau / seg, yn, r_extra=0.006) for s in range(seg)]
        _add_tube_path(bm, uv_layer, m_twine, t_pts, radius=0.0085, seg=6, closed=True)

    # 4. Subtle stray straw wisps breaking up the rigid cylinder silhouette around shoulders & sides
    rng = random.Random(6101)
    for _ in range(32):
        theta = rng.uniform(0.0, math.tau)
        yn = rng.uniform(-0.92, 0.92)
        px, py, pz = bale_pt(theta, yn, r_extra=-0.01)
        if pz < 0.04:
            continue
        nx, nz = math.cos(theta), math.sin(theta)
        tx, tz = -nz, nx
        wlen = rng.uniform(0.06, 0.14)
        ang_w = rng.uniform(-0.5, 0.5)
        dx = (nx * 0.45 + tx * math.cos(ang_w)) * wlen
        dy = math.sin(ang_w) * wlen * 0.8
        dz = (nz * 0.45 + tz * math.cos(ang_w)) * wlen
        w_w = 0.006
        v0 = bm.verts.new((px - tx * w_w, py - w_w, pz - tz * w_w))
        v1 = bm.verts.new((px + tx * w_w, py + w_w, pz + tz * w_w))
        v2 = bm.verts.new((px + dx, py + dy, max(0.005, pz + dz)))
        f = bm.faces.new((v0, v1, v2))
        f.material_index = m_side
        f.smooth = False
        for loop in f.loops:
            loop[uv_layer].uv = (0.3, 0.3)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    me = bpy.data.meshes.new("Round Bale")
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new("Round Bale", me)
    coll.objects.link(ob)
    return ob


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
