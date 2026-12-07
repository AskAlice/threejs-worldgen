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


# ---- organic baked PBR & sculpting helpers (ticket 36) ---------------------------------------------------------------

def _write_png_rgba(path, arr_u8):
    """Write an (H, W, 4) uint8 RGBA array to an exact PNG file (no Blender color-space conversion)."""
    import os
    import struct
    import zlib

    h, w, c = arr_u8.shape
    assert c == 4
    raw = b"".join(b"\x00" + arr_u8[y].tobytes() for y in range(h))

    def chunk(tag, data):
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, level=6)) + chunk(b"IEND", b"")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "wb") as f:
        f.write(png)
    os.replace(tmp, path)


def _baked_organic_mat(
    name,
    base_lin,
    ao,
    rough_map,
    metal_map,
    normal_xyz,
    *,
    tile=(1.0, 1.0),
    coat=0.0,
    coat_rough=0.06,
    sheen=0.0,
    sheen_rough=0.55,
    spec_level=0.5,
    normal_strength=0.85,
    alpha_map=None,
    alpha_cutoff=0.45,
    double_sided=False,
    transmission=0.0,
    ior=1.45,
    tag="rural36v2",
):
    """Build a 1:1 glTF-exportable Principled BSDF material with optional RGBA alpha MASK, sheen, and transmission."""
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
    has_alpha = alpha_map is not None
    key = hashlib.sha256(
        f"{tag}:{name}:{w}x{h}:{tile}:{coat:.2f}:{sheen:.2f}:{transmission:.2f}:{has_alpha}:{alpha_cutoff:.2f}".encode("utf-8")
    ).hexdigest()[:12]
    stem = f"{BAKE._slug(name)}_{key}"
    p_base = os.path.join(BAKE.BAKED_DIR, f"{stem}_basecolor.png")
    p_orm = os.path.join(BAKE.BAKED_DIR, f"{stem}_orm.png")
    p_norm = os.path.join(BAKE.BAKED_DIR, f"{stem}_normal.png")

    if not (os.path.exists(p_base) and os.path.exists(p_orm) and os.path.exists(p_norm)):
        base_srgb = BAKE._linear_to_srgb(np.clip(base_lin, 0.015, 0.90))
        if has_alpha:
            rgba = np.concatenate([base_srgb, np.clip(alpha_map, 0.0, 1.0)[:, :, None]], axis=-1)
            _write_png_rgba(p_base, np.round(rgba * 255.0).astype(np.uint8))
        else:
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

    use_map = abs(tile[0] - 1.0) > 1e-4 or abs(tile[1] - 1.0) > 1e-4
    tc = nt.nodes.new("ShaderNodeTexCoord")
    uv_out = tc.outputs["UV"]
    if use_map:
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (1.0 / max(tile[0], 1e-3), 1.0 / max(tile[1], 1e-3), 1.0)
        nt.links.new(uv_out, mp.inputs["Vector"])
        uv_out = mp.outputs["Vector"]

    tex_col = nt.nodes.new("ShaderNodeTexImage")
    tex_col.name = "BaseColorTex"
    tex_col.image = K._load_baked_image(p_base, "sRGB")
    nt.links.new(uv_out, tex_col.inputs["Vector"])
    nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])

    if has_alpha:
        clip = nt.nodes.new("ShaderNodeMath")
        clip.operation = "GREATER_THAN"
        clip.inputs[1].default_value = float(alpha_cutoff)
        nt.links.new(tex_col.outputs["Alpha"], clip.inputs[0])
        nt.links.new(clip.outputs[0], bsdf.inputs["Alpha"])
        if hasattr(m, "surface_render_method"):
            m.surface_render_method = "DITHERED"
        if hasattr(m, "use_transparent_shadow"):
            m.use_transparent_shadow = True
        m.use_backface_culling = False
    else:
        m.use_backface_culling = not double_sided

    tex_orm = nt.nodes.new("ShaderNodeTexImage")
    tex_orm.name = "ORMTex"
    tex_orm.image = K._load_baked_image(p_orm, "Non-Color")
    nt.links.new(uv_out, tex_orm.inputs["Vector"])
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
    nt.links.new(uv_out, tex_nor.inputs["Vector"])
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.space = "TANGENT"
    nmap.inputs["Strength"].default_value = normal_strength
    nt.links.new(tex_nor.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["IOR"].default_value = float(ior)
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = float(spec_level)
    if coat > 0.0:
        bsdf.inputs["Coat Weight"].default_value = float(coat)
        bsdf.inputs["Coat Roughness"].default_value = float(coat_rough)
    if sheen > 0.0 and "Sheen Weight" in bsdf.inputs:
        # Canonical glTF KHR_materials_sheen representation: Weight=1.0 with Sheen Tint=(s, s, s, 1.0)
        # so Blender's glTF exporter/importer round-trips sheen with 100% identical appearance.
        if "Sheen Tint" in bsdf.inputs:
            bsdf.inputs["Sheen Weight"].default_value = 1.0
            bsdf.inputs["Sheen Tint"].default_value = (float(sheen), float(sheen), float(sheen), 1.0)
        else:
            bsdf.inputs["Sheen Weight"].default_value = float(sheen)
        if "Sheen Roughness" in bsdf.inputs:
            bsdf.inputs["Sheen Roughness"].default_value = float(sheen_rough)
    if transmission > 0.0:
        bsdf.inputs["Transmission Weight"].default_value = float(transmission)
        if hasattr(m, "use_raytrace_refraction"):
            m.use_raytrace_refraction = True
    bsdf.inputs["Emission Strength"].default_value = 0.0
    K._mats[name] = m
    return m


def _cached_mat(name):
    import toon_kit as K
    if name in K._mats:
        try:
            if K._mats[name].name in bpy.data.materials:
                return K._mats[name]
        except ReferenceError:
            pass
    return None


def _catmull_clark_bm(bm, uv_layer, levels=1):
    """Pure-bmesh Catmull-Clark subdivision preserving material slots, smooth flags, and UV islands."""
    import bmesh
    from mathutils import Vector

    for _ in range(levels):
        bm.verts.ensure_lookup_table()
        bm.edges.ensure_lookup_table()
        bm.faces.ensure_lookup_table()

        face_pts = {}
        for f in bm.faces:
            c = Vector((0.0, 0.0, 0.0))
            for v in f.verts:
                c += v.co
            face_pts[f] = c / len(f.verts)

        edge_pts = {}
        edge_mids = {}
        for e in bm.edges:
            mid = (e.verts[0].co + e.verts[1].co) * 0.5
            edge_mids[e] = mid
            if len(e.link_faces) == 2:
                edge_pts[e] = (e.verts[0].co + e.verts[1].co + face_pts[e.link_faces[0]] + face_pts[e.link_faces[1]]) * 0.25
            else:
                edge_pts[e] = mid.copy()

        vert_pts = {}
        for v in bm.verts:
            if v.is_boundary or len(v.link_faces) < 2:
                b_edges = [e for e in v.link_edges if len(e.link_faces) < 2]
                if len(b_edges) == 2:
                    o0 = b_edges[0].other_vert(v).co
                    o1 = b_edges[1].other_vert(v).co
                    vert_pts[v] = (v.co * 6.0 + o0 + o1) * 0.125
                else:
                    vert_pts[v] = v.co.copy()
            else:
                n = len(v.link_edges)
                avg_f = Vector((0.0, 0.0, 0.0))
                for f in v.link_faces:
                    avg_f += face_pts[f]
                avg_f /= len(v.link_faces)
                avg_m = Vector((0.0, 0.0, 0.0))
                for e in v.link_edges:
                    avg_m += edge_mids[e]
                avg_m /= n
                vert_pts[v] = (avg_f + avg_m * 2.0 + v.co * (n - 3.0)) / n

        nbm = bmesh.new()
        nuv = nbm.loops.layers.uv.new("UVMap")
        v_map = {v: nbm.verts.new(vert_pts[v]) for v in bm.verts}
        e_map = {e: nbm.verts.new(edge_pts[e]) for e in bm.edges}
        f_map = {f: nbm.verts.new(face_pts[f]) for f in bm.faces}

        for f in bm.faces:
            loops = list(f.loops)
            k = len(loops)
            uvs = [Vector((lp[uv_layer].uv[0], lp[uv_layer].uv[1])) for lp in loops]
            f_uv = Vector((0.0, 0.0))
            for u in uvs:
                f_uv += u
            f_uv /= k
            fv = f_map[f]
            mi = f.material_index
            sm = f.smooth
            for i in range(k):
                lp_cur = loops[i]
                lp_prev = loops[(i - 1) % k]
                e_next = lp_cur.edge
                e_prev = lp_prev.edge
                v_cur = v_map[lp_cur.vert]
                v_en = e_map[e_next]
                v_ep = e_map[e_prev]
                uv_cur = uvs[i]
                uv_en = (uvs[i] + uvs[(i + 1) % k]) * 0.5
                uv_ep = (uvs[i] + uvs[(i - 1) % k]) * 0.5
                try:
                    nf = nbm.faces.new((v_cur, v_en, fv, v_ep))
                except ValueError:
                    continue
                nf.material_index = mi
                nf.smooth = sm
                for nlp, uv in zip(nf.loops, (uv_cur, uv_en, f_uv, uv_ep)):
                    nlp[nuv].uv = (uv.x, uv.y)

        bm.free()
        bm = nbm
        uv_layer = nuv

    return bm, uv_layer


def _add_organic_loft(
    bm,
    uv_layer,
    mi,
    rings_spec,
    seg=16,
    cap_start=True,
    cap_end=True,
    uv_u_range=(0.0, 1.0),
    uv_v_range=(0.0, 1.0),
    profile_fn=None,
    smooth=True,
    end_bulge=(0.03, 0.03),
):
    """Loft a smooth anatomical surface through cross-sections `(cx, cy, cz, ry, rz_top, rz_bot, pitch, shape)`.

    Cross-section angle `a = 0` is dorsal spine (+Z), `a = pi/2` is +Y (left flank), `a = pi` is ventral belly (-Z),
    `a = 3pi/2` is -Y (right flank). UVs map u along longitudinal arc length and v around circumference (0=spine, 0.5=belly).
    """
    import bmesh
    from mathutils import Vector

    n_r = len(rings_spec)
    centers = [Vector((r[0], r[1], r[2])) for r in rings_spec]
    arc = [0.0]
    for i in range(1, n_r):
        arc.append(arc[-1] + (centers[i] - centers[i - 1]).length)
    tot_arc = max(arc[-1], 1e-5)

    rings = []
    for idx, spec in enumerate(rings_spec):
        cx, cy, cz, ry, rz_top, rz_bot, pitch = spec[:7]
        shape = spec[7] if len(spec) > 7 else (0.0, 0.0, 0.0)
        back_ridge, belly_flat, pinch_low = shape
        cp, sp = math.cos(pitch), math.sin(pitch)
        t_long = arc[idx] / tot_arc
        ring = []
        for s in range(seg):
            a = s * math.tau / seg  # 0 = top (+Z), pi/2 = +Y, pi = bottom (-Z), 3pi/2 = -Y
            ca = math.cos(a)  # +1 dorsal, -1 ventral
            sa = math.sin(a)  # +1 left (+Y), -1 right (-Y)
            w_mod = 1.0 - pinch_low * (max(0.0, -ca) ** 1.5) - back_ridge * 0.18 * (max(0.0, ca) ** 2.0)
            y_loc = ry * sa * max(0.2, w_mod)
            if ca >= 0.0:
                z_loc = rz_top * ca * (1.0 + back_ridge * 0.14 * (ca ** 3.0))
            else:
                z_loc = rz_bot * ca * (1.0 - belly_flat * 0.16 * ((-ca) ** 2.0))
            x_extra = 0.0
            if profile_fn is not None:
                x_extra, y_loc, z_loc = profile_fn(idx, t_long, a, x_extra, y_loc, z_loc)
            dx = x_extra + z_loc * sp
            dz = z_loc * cp
            ring.append(bm.verts.new((cx + dx, cy + y_loc, cz + dz)))
        rings.append(ring)

    faces = []
    u0_r, u1_r = uv_u_range
    v0_r, v1_r = uv_v_range
    for i in range(n_r - 1):
        r0, r1 = rings[i], rings[i + 1]
        u0 = u0_r + (u1_r - u0_r) * (arc[i] / tot_arc)
        u1 = u0_r + (u1_r - u0_r) * (arc[i + 1] / tot_arc)
        for s in range(seg):
            sn = (s + 1) % seg
            v0 = v0_r + (v1_r - v0_r) * (s / seg)
            v1 = v0_r + (v1_r - v0_r) * ((s + 1) / seg)
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.material_index = mi
            f.smooth = smooth
            faces.append(f)
            for lp, uv in zip(f.loops, ((u0, v0), (u0, v1), (u1, v1), (u1, v0))):
                lp[uv_layer].uv = uv

    if cap_start:
        t_dir = (centers[0] - centers[1]).normalized() if n_r > 1 else Vector((-1.0, 0.0, 0.0))
        c_v = bm.verts.new(centers[0] + t_dir * end_bulge[0])
        r0 = rings[0]
        for s in range(seg):
            sn = (s + 1) % seg
            v0 = v0_r + (v1_r - v0_r) * (s / seg)
            v1 = v0_r + (v1_r - v0_r) * ((s + 1) / seg)
            f = bm.faces.new((c_v, r0[sn], r0[s]))
            f.material_index = mi
            f.smooth = smooth
            faces.append(f)
            for lp, uv in zip(f.loops, ((u0_r, (v0 + v1) * 0.5), (u0_r, v1), (u0_r, v0))):
                lp[uv_layer].uv = uv

    if cap_end:
        t_dir = (centers[-1] - centers[-2]).normalized() if n_r > 1 else Vector((1.0, 0.0, 0.0))
        c_v = bm.verts.new(centers[-1] + t_dir * end_bulge[1])
        rl = rings[-1]
        for s in range(seg):
            sn = (s + 1) % seg
            v0 = v0_r + (v1_r - v0_r) * (s / seg)
            v1 = v0_r + (v1_r - v0_r) * ((s + 1) / seg)
            f = bm.faces.new((c_v, rl[s], rl[sn]))
            f.material_index = mi
            f.smooth = smooth
            faces.append(f)
            for lp, uv in zip(f.loops, ((u1_r, (v0 + v1) * 0.5), (u1_r, v0), (u1_r, v1))):
                lp[uv_layer].uv = uv

    bmesh.ops.recalc_face_normals(bm, faces=faces)
    return rings


def _add_tapered_limb(
    bm,
    uv_layer,
    mi,
    joints,
    seg=10,
    cap_start=True,
    cap_end=True,
    uv_u_range=(0.0, 1.0),
    uv_v_range=(0.0, 1.0),
    smooth=True,
):
    """Sweep a smooth elliptical tapered limb/tail/horn along `joints = [(pos, rx_fore, ry_lat), ...]`."""
    import bmesh
    from mathutils import Vector

    n_pts = len(joints)
    if n_pts < 2:
        return
    pts = [Vector(j[0]) for j in joints]
    cum = [0.0]
    for i in range(1, n_pts):
        cum.append(cum[-1] + (pts[i] - pts[i - 1]).length)
    tot = max(cum[-1], 1e-5)

    rings = []
    prev_lat = Vector((0.0, 1.0, 0.0))
    for i, (pos, rx, ry) in enumerate(joints):
        p = pts[i]
        if i == 0:
            t = (pts[1] - p).normalized()
        elif i == n_pts - 1:
            t = (p - pts[i - 1]).normalized()
        else:
            t = (pts[i + 1] - pts[i - 1]).normalized()
        if t.length < 1e-6:
            t = Vector((0.0, 0.0, -1.0))
        lat = prev_lat - t * prev_lat.dot(t)
        if lat.length < 1e-4:
            ref = Vector((0.0, 1.0, 0.0)) if abs(t.y) < 0.85 else Vector((1.0, 0.0, 0.0))
            lat = ref - t * ref.dot(t)
        lat.normalize()
        fore = lat.cross(t).normalized()
        prev_lat = lat
        ring = []
        for s in range(seg):
            a = s * math.tau / seg
            v_pos = p + fore * (rx * math.cos(a)) + lat * (ry * math.sin(a))
            ring.append(bm.verts.new(v_pos))
        rings.append(ring)

    faces = []
    u0_r, u1_r = uv_u_range
    v0_r, v1_r = uv_v_range
    for i in range(n_pts - 1):
        r0, r1 = rings[i], rings[i + 1]
        u0 = u0_r + (u1_r - u0_r) * (cum[i] / tot)
        u1 = u0_r + (u1_r - u0_r) * (cum[i + 1] / tot)
        for s in range(seg):
            sn = (s + 1) % seg
            v0 = v0_r + (v1_r - v0_r) * (s / seg)
            v1 = v0_r + (v1_r - v0_r) * ((s + 1) / seg)
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.material_index = mi
            f.smooth = smooth
            faces.append(f)
            for lp, uv in zip(f.loops, ((u0, v0), (u0, v1), (u1, v1), (u1, v0))):
                lp[uv_layer].uv = uv

    if cap_start:
        f = bm.faces.new(rings[0][::-1])
        f.material_index = mi
        f.smooth = False
        faces.append(f)
        for lp in f.loops:
            lp[uv_layer].uv = (u0_r, 0.5)
    if cap_end:
        f = bm.faces.new(rings[-1])
        f.material_index = mi
        f.smooth = False
        faces.append(f)
        for lp in f.loops:
            lp[uv_layer].uv = (u1_r, 0.5)

    bmesh.ops.recalc_face_normals(bm, faces=faces)


def _add_sculpted_ear(bm, uv_layer, mi_out, mi_in, base, length, width, thickness, yaw, pitch, roll, cup=0.35, droop=0.12):
    """Add a smooth, cupped, leaf-shaped mammalian ear anchored at `base`."""
    import bmesh
    from mathutils import Euler, Vector

    rot = Euler((roll, pitch, yaw), "XYZ").to_matrix()
    b_v = Vector(base)
    n_l = 5
    n_w = 4
    grid_out = []
    grid_in = []
    for i in range(n_l + 1):
        u = i / n_l
        # Broad leaf silhouette tapering cleanly to base & rounded tip
        hw = width * 0.5 * math.sin(math.pi * (0.14 + 0.84 * u)) ** 0.72
        if u > 0.98:
            hw = 0.002
        row_o, row_i = [], []
        for j in range(n_w + 1):
            v = -1.0 + 2.0 * (j / n_w)  # -1..+1 across ear width
            lx = u * length
            ly = v * hw
            # Cupping along cross-section + slight longitudinal droop
            cup_z = cup * hw * (v * v - 0.5) - droop * length * (u * u)
            th = thickness * (1.0 - 0.65 * u) * max(0.25, 1.0 - 0.75 * v * v)
            p_o = b_v + rot @ Vector((lx, ly, cup_z - th * 0.5))
            p_i = b_v + rot @ Vector((lx, ly, cup_z + th * 0.5))
            row_o.append(bm.verts.new(p_o))
            row_i.append(bm.verts.new(p_i))
        grid_out.append(row_o)
        grid_in.append(row_i)

    faces = []
    for i in range(n_l):
        u0, u1 = i / n_l, (i + 1) / n_l
        for j in range(n_w):
            v0, v1 = j / n_w, (j + 1) / n_w
            fo = bm.faces.new((grid_out[i][j], grid_out[i + 1][j], grid_out[i + 1][j + 1], grid_out[i][j + 1]))
            fo.material_index = mi_out
            fo.smooth = True
            faces.append(fo)
            for lp, uv in zip(fo.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                lp[uv_layer].uv = uv
            fi = bm.faces.new((grid_in[i][j], grid_in[i][j + 1], grid_in[i + 1][j + 1], grid_in[i + 1][j]))
            fi.material_index = mi_in
            fi.smooth = True
            faces.append(fi)
            for lp, uv in zip(fi.loops, ((u0, v0), (u0, v1), (u1, v1), (u1, v0))):
                lp[uv_layer].uv = uv
    # Stitch rim edges cleanly
    for i in range(n_l):
        for edge_j, flip in ((0, False), (n_w, True)):
            quad = (
                (grid_out[i][edge_j], grid_in[i][edge_j], grid_in[i + 1][edge_j], grid_out[i + 1][edge_j])
                if not flip else
                (grid_out[i][edge_j], grid_out[i + 1][edge_j], grid_in[i + 1][edge_j], grid_in[i][edge_j])
            )
            fr = bm.faces.new(quad)
            fr.material_index = mi_out
            fr.smooth = True
            faces.append(fr)
            for lp in fr.loops:
                lp[uv_layer].uv = (i / n_l, 0.5)
    for j in range(n_w):
        for edge_i, flip in ((0, True), (n_l, False)):
            quad = (
                (grid_out[edge_i][j], grid_in[edge_i][j], grid_in[edge_i][j + 1], grid_out[edge_i][j + 1])
                if not flip else
                (grid_out[edge_i][j], grid_out[edge_i][j + 1], grid_in[edge_i][j + 1], grid_in[edge_i][j])
            )
            fr = bm.faces.new(quad)
            fr.material_index = mi_out
            fr.smooth = True
            faces.append(fr)
            for lp in fr.loops:
                lp[uv_layer].uv = (0.5, j / n_w)
    bmesh.ops.recalc_face_normals(bm, faces=faces)


def _add_cloven_hoof(bm, uv_layer, mi, cx, cy, z_top, rx, ry, yaw=0.0):
    """Build a realistic two-toed cloven hoof resting flat on z = 0.0."""
    import bmesh

    ca, sa = math.cos(yaw), math.sin(yaw)
    seg = 8
    for side in (-1.0, 1.0):
        # Each digit is offset laterally by +/- 0.48*ry with an inner flat interdigital face
        rings = []
        levels = [(0.0, 1.06, 0.52), (z_top * 0.45, 0.96, 0.48), (z_top, 0.80, 0.45)]
        for z, sx, sy in levels:
            ring = []
            for s in range(seg):
                a = s * math.tau / seg
                # Flatten the inner cleft side slightly
                ly_raw = math.sin(a)
                if side * ly_raw < 0.0:
                    ly_raw *= 0.62
                lx = rx * sx * (math.cos(a) + 0.14 * (1.0 - z / max(z_top, 1e-4)))
                ly = side * ry * 0.47 + ry * sy * ly_raw
                wx = cx + lx * ca - ly * sa
                wy = cy + lx * sa + ly * ca
                ring.append(bm.verts.new((wx, wy, z)))
            rings.append(ring)
        faces = []
        for k in range(len(rings) - 1):
            r0, r1 = rings[k], rings[k + 1]
            for s in range(seg):
                sn = (s + 1) % seg
                f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
                f.material_index = mi
                f.smooth = True
                faces.append(f)
                for lp, uv in zip(f.loops, ((s / seg, k * 0.5), ((s + 1) / seg, k * 0.5), ((s + 1) / seg, (k + 1) * 0.5), (s / seg, (k + 1) * 0.5))):
                    lp[uv_layer].uv = uv
        for ring, flip in ((rings[0], True), (rings[-1], False)):
            f = bm.faces.new(ring[::-1] if flip else ring)
            f.material_index = mi
            f.smooth = False
            faces.append(f)
            for lp in f.loops:
                lp[uv_layer].uv = (0.5, 0.5)
        bmesh.ops.recalc_face_normals(bm, faces=faces)


def _add_uv_ellipsoid(bm, uv_layer, mi, center, radii, rot_euler=(0.0, 0.0, 0.0), seg_u=12, seg_v=8, smooth=True):
    """Add a smooth UV-mapped ellipsoid (for glossy eyes, nostrils, udder lobes, switch tufts)."""
    import bmesh
    from mathutils import Euler, Vector

    c = Vector(center)
    rx, ry, rz = radii
    rot = Euler(rot_euler, "XYZ").to_matrix()
    rings = []
    for iv in range(1, seg_v):
        phi = -math.pi * 0.5 + math.pi * (iv / seg_v)
        cp, sp = math.cos(phi), math.sin(phi)
        ring = []
        for iu in range(seg_u):
            th = iu * math.tau / seg_u
            p = c + rot @ Vector((rx * cp * math.cos(th), ry * cp * math.sin(th), rz * sp))
            ring.append(bm.verts.new(p))
        rings.append(ring)
    v_bot = bm.verts.new(c + rot @ Vector((0.0, 0.0, -rz)))
    v_top = bm.verts.new(c + rot @ Vector((0.0, 0.0, rz)))
    faces = []
    for iu in range(seg_u):
        iun = (iu + 1) % seg_u
        u0, u1 = iu / seg_u, (iu + 1) / seg_u
        fb = bm.faces.new((v_bot, rings[0][iun], rings[0][iu]))
        fb.material_index = mi
        fb.smooth = smooth
        faces.append(fb)
        for lp, uv in zip(fb.loops, (((u0 + u1) * 0.5, 0.0), (u1, 1.0 / seg_v), (u0, 1.0 / seg_v))):
            lp[uv_layer].uv = uv
        ft = bm.faces.new((v_top, rings[-1][iu], rings[-1][iun]))
        ft.material_index = mi
        ft.smooth = smooth
        faces.append(ft)
        for lp, uv in zip(ft.loops, (((u0 + u1) * 0.5, 1.0), (u0, 1.0 - 1.0 / seg_v), (u1, 1.0 - 1.0 / seg_v))):
            lp[uv_layer].uv = uv
    for iv in range(len(rings) - 1):
        r0, r1 = rings[iv], rings[iv + 1]
        v0, v1 = (iv + 1) / seg_v, (iv + 2) / seg_v
        for iu in range(seg_u):
            iun = (iu + 1) % seg_u
            u0, u1 = iu / seg_u, (iu + 1) / seg_u
            fq = bm.faces.new((r0[iu], r0[iun], r1[iun], r1[iu]))
            fq.material_index = mi
            fq.smooth = smooth
            faces.append(fq)
            for lp, uv in zip(fq.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                lp[uv_layer].uv = uv
    bmesh.ops.recalc_face_normals(bm, faces=faces)


def _finalize_organic_bm(bm, mats, name, coll):
    bm.normal_update()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    return ob


# ---- baked livestock & crop materials (ticket 36) --------------------------------------------------------------------

def _animal_common_mats():
    """Shared small anatomical PBR materials (eyes, hooves, horns, skin details)."""
    import numpy as np
    import bake as BAKE

    out = {}

    # Glossy dark-brown animal eye
    m = _cached_mat("Animal Eye")
    if m is None:
        sz = 64
        col = np.full((sz, sz, 3), (0.022, 0.016, 0.012), dtype=np.float32)
        ao = np.ones((sz, sz), dtype=np.float32)
        rough = np.full((sz, sz), 0.05, dtype=np.float32)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = np.zeros((sz, sz, 3), dtype=np.float32)
        nrm[:, :, 2] = 1.0
        m = _baked_organic_mat("Animal Eye", col, ao, rough, metal, nrm, coat=0.95, coat_rough=0.02, spec_level=0.85, normal_strength=0.1)
    out["eye"] = m

    # Dark keratin hoof / trotter
    m = _cached_mat("Animal Hoof")
    if m is None:
        sz = 128
        fib = BAKE._tileable_fbm(sz, base_freq=10, octaves=3, seed=401, stretch=(3.5, 0.4))
        col = np.array([0.055, 0.048, 0.042], dtype=np.float32).reshape(1, 1, 3) * (0.78 + 0.42 * fib[:, :, None])
        ao = np.clip(0.70 + 0.30 * fib, 0.45, 1.0)
        rough = np.clip(0.50 + (1.0 - fib) * 0.16, 0.38, 0.72)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(fib * 0.0025, 0.25, 0.25, strength=0.8)
        m = _baked_organic_mat("Animal Hoof", col, ao, rough, metal, nrm, normal_strength=0.65)
    out["hoof"] = m

    # Bone / keratin horn
    m = _cached_mat("Animal Horn")
    if m is None:
        sz = 128
        u = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        v = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        U, V = np.meshgrid(u, v)
        rings = 0.5 + 0.5 * np.sin(U * 38.0 * math.pi + BAKE._tileable_fbm(sz, 6, 2, 409) * 3.0)
        tip = np.clip((U - 0.55) / 0.45, 0.0, 1.0)[:, :, None]
        bone = np.array([0.52, 0.45, 0.33], dtype=np.float32).reshape(1, 1, 3)
        dark = np.array([0.16, 0.13, 0.09], dtype=np.float32).reshape(1, 1, 3)
        col = (bone * (1.0 - tip * 0.65) + dark * (tip * 0.65)) * (0.90 + 0.18 * rings[:, :, None])
        ao = np.clip(0.75 + 0.25 * rings, 0.55, 1.0)
        rough = np.clip(0.46 + (1.0 - rings) * 0.14, 0.35, 0.68)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(rings * 0.002, 0.2, 0.2, strength=0.9)
        m = _baked_organic_mat("Animal Horn", col, ao, rough, metal, nrm, normal_strength=0.65)
    out["horn"] = m

    return out


def _cow_hide_mat(holstein, variant_seed):
    """Baked 512x512 GLB-safe bovine hide texture: Holstein black-and-white patches or Hereford chestnut brown."""
    import numpy as np
    import bake as BAKE

    v_id = int(variant_seed) % 3
    name = f"Cow Holstein Hide v{v_id}" if holstein else f"Cow Brown Hide v{v_id}"
    cached = _cached_mat(name)
    if cached is not None:
        return cached

    sz = 512
    u = (np.arange(sz, dtype=np.float32) + 0.5) / sz
    v = (np.arange(sz, dtype=np.float32) + 0.5) / sz
    U, V = np.meshgrid(u, v)

    # Short directional cow pelage hair streaks along body axis (U)
    hair_fine = BAKE._tileable_fbm(sz, base_freq=22, octaves=3, seed=503 + v_id * 17, stretch=(0.20, 4.8))
    hair_med = BAKE._tileable_fbm(sz, base_freq=8, octaves=2, seed=521 + v_id * 17, stretch=(0.35, 2.4))
    hair_h = 0.62 * hair_fine + 0.38 * hair_med

    # Subtle lower-belly/flank pasture dust (belly is near v = 0.5)
    belly_w = np.exp(-((V - 0.5) / 0.16) ** 2)
    dust_n = BAKE._tileable_fbm(sz, base_freq=6, octaves=3, seed=541 + v_id * 7)
    dust = np.clip((dust_n - 0.42) * 1.6, 0.0, 1.0) * belly_w * 0.32
    dust_col = np.array([0.24, 0.19, 0.13], dtype=np.float32).reshape(1, 1, 3)

    if holstein:
        # Large, crisp-yet-hair-feathered organic Holstein piebald patches via domain-warped periodic field
        wx = BAKE._tileable_fbm(sz, base_freq=2, octaves=2, seed=601 + v_id * 29) - 0.5
        wy = BAKE._tileable_fbm(sz, base_freq=2, octaves=2, seed=613 + v_id * 29) - 0.5
        base_field = BAKE._tileable_fbm(sz, base_freq=2, octaves=2, seed=631 + v_id * 37)
        # Advect base_field smoothly with periodic wrap
        iu = (np.round((U + wx * 0.24) * sz).astype(np.int32)) % sz
        iv = (np.round((V + wy * 0.24) * sz).astype(np.int32)) % sz
        warped = base_field[iv, iu]
        # Feather boundary with directional hair fibers so spots look like real hair, not crisp paint stickers
        edge_val = warped + (hair_fine - 0.5) * 0.065
        patch_mask = np.clip((edge_val - 0.48) / 0.055, 0.0, 1.0)
        # Keep broad white belly/legs accent while letting large black saddle/flank/shoulder patches wrap organically
        white_coat = np.array([0.65, 0.62, 0.57], dtype=np.float32).reshape(1, 1, 3)
        black_coat = np.array([0.032, 0.031, 0.034], dtype=np.float32).reshape(1, 1, 3)
        coat = white_coat * (1.0 - patch_mask[:, :, None]) + black_coat * patch_mask[:, :, None]
        coat = coat * (0.88 + 0.22 * hair_h[:, :, None])
        coat = coat * (1.0 - dust[:, :, None]) + dust_col * dust[:, :, None]
        rough = np.clip(0.76 - patch_mask * 0.08 + (1.0 - hair_h) * 0.10 + dust * 0.14, 0.58, 0.92)
    else:
        # Hereford / Red Angus rich chestnut-brown coat with darker dorsal back & warm buff lower flanks
        dorsal = np.exp(-((np.minimum(V, 1.0 - V)) / 0.22) ** 2)[:, :, None]
        macro = BAKE._tileable_fbm(sz, base_freq=3, octaves=2, seed=661 + v_id * 19)[:, :, None]
        bay = np.array([0.27, 0.125, 0.055], dtype=np.float32).reshape(1, 1, 3)
        dark_bay = np.array([0.17, 0.072, 0.034], dtype=np.float32).reshape(1, 1, 3)
        warm_tan = np.array([0.36, 0.195, 0.095], dtype=np.float32).reshape(1, 1, 3)
        coat = bay * (1.0 - dorsal * 0.42) + dark_bay * (dorsal * 0.42)
        coat = coat * (1.0 - belly_w[:, :, None] * 0.35) + warm_tan * (belly_w[:, :, None] * 0.35)
        coat = coat * (0.86 + 0.20 * hair_h[:, :, None] + (macro - 0.5) * 0.16)
        coat = coat * (1.0 - dust[:, :, None]) + dust_col * dust[:, :, None]
        rough = np.clip(0.74 + (1.0 - hair_h) * 0.10 + dust * 0.14, 0.58, 0.92)

    ao = np.clip(0.78 + 0.22 * hair_h - dust * 0.15, 0.50, 1.0)
    metal = np.zeros((sz, sz), dtype=np.float32)
    nrm = BAKE._height_to_normal(hair_h * 0.0022, 0.65, 0.65, strength=0.95)
    return _baked_organic_mat(
        name, coat, ao, rough, metal, nrm,
        tile=(1.0, 1.0), sheen=0.26, sheen_rough=0.58, spec_level=0.45, normal_strength=0.52,
    )


def _cow_accent_mats(holstein):
    """Muzzle, white Hereford face, udder, and inner ear materials for cows."""
    import numpy as np
    import bake as BAKE

    out = {}
    # Moist pebbled bovine nose pad (dark slate for Holstein, warm pinkish-buff for Hereford)
    m_name = "Cow Muzzle Dark" if holstein else "Cow Muzzle Pink"
    m = _cached_mat(m_name)
    if m is None:
        sz = 256
        peb = BAKE._tileable_fbm(sz, base_freq=26, octaves=3, seed=701 if holstein else 709)
        base = np.array([0.085, 0.078, 0.080] if holstein else [0.54, 0.36, 0.33], dtype=np.float32).reshape(1, 1, 3)
        col = base * (0.84 + 0.30 * peb[:, :, None])
        ao = np.clip(0.68 + 0.32 * peb, 0.45, 1.0)
        rough = np.clip(0.30 + (1.0 - peb) * 0.14, 0.22, 0.52)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(peb * 0.0022, 0.18, 0.18, strength=1.1)
        m = _baked_organic_mat(m_name, col, ao, rough, metal, nrm, coat=0.38, coat_rough=0.14, normal_strength=0.80)
    out["muzzle"] = m

    # Hereford cream-white face hair (also used for Holstein lower-leg socks / inner ear highlight)
    f_name = "Cow Cream Coat"
    m = _cached_mat(f_name)
    if m is None:
        sz = 256
        hair = BAKE._tileable_fbm(sz, base_freq=18, octaves=3, seed=719, stretch=(0.25, 4.0))
        col = np.array([0.66, 0.63, 0.57], dtype=np.float32).reshape(1, 1, 3) * (0.90 + 0.18 * hair[:, :, None])
        ao = np.clip(0.80 + 0.20 * hair, 0.60, 1.0)
        rough = np.clip(0.76 + (1.0 - hair) * 0.10, 0.64, 0.88)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(hair * 0.0018, 0.45, 0.45, strength=0.85)
        m = _baked_organic_mat(f_name, col, ao, rough, metal, nrm, sheen=0.24, normal_strength=0.45)
    out["cream"] = m

    # Soft udder / inner ear pink-cream skin
    u_name = "Cow Soft Skin"
    m = _cached_mat(u_name)
    if m is None:
        sz = 128
        pore = BAKE._tileable_fbm(sz, base_freq=14, octaves=2, seed=727)
        col = np.array([0.56, 0.40, 0.37], dtype=np.float32).reshape(1, 1, 3) * (0.90 + 0.18 * pore[:, :, None])
        ao = np.clip(0.82 + 0.18 * pore, 0.65, 1.0)
        rough = np.clip(0.64 + (1.0 - pore) * 0.12, 0.52, 0.78)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(pore * 0.0012, 0.25, 0.25, strength=0.6)
        m = _baked_organic_mat(u_name, col, ao, rough, metal, nrm, sheen=0.22, normal_strength=0.4)
    out["skin"] = m
    return out


def _sheep_mats(variant_seed):
    """Baked 512x512 curly wool fleece material (with KHR sheen) + velvety dark sheep face/leg material."""
    import numpy as np
    import bake as BAKE

    v_id = int(variant_seed) % 2
    wool_name = f"Sheep Fleece v{v_id}"
    face_name = "Sheep Face Hide"
    w_m, f_m = _cached_mat(wool_name), _cached_mat(face_name)

    if w_m is None:
        sz = 512
        u = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        v = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        U, V = np.meshgrid(u, v)

        # Jittered domain-warped periodic cellular grid for organic curly wool staples (zero grid alignment!)
        g = 13
        rng = np.random.default_rng(809 + v_id * 31)
        ox = rng.uniform(0.12, 0.88, (g, g)).astype(np.float32)
        oy = rng.uniform(0.12, 0.88, (g, g)).astype(np.float32)
        lock_tone = rng.uniform(0.86, 1.10, (g, g)).astype(np.float32)

        w_u = (BAKE._tileable_fbm(sz, base_freq=3, octaves=2, seed=811 + v_id * 13) - 0.5) * 0.16
        w_v = (BAKE._tileable_fbm(sz, base_freq=3, octaves=2, seed=817 + v_id * 13) - 0.5) * 0.16
        gu = ((U + w_u) % 1.0) * g
        gv = ((V + w_v) % 1.0) * g
        iu = np.floor(gu).astype(np.int32)
        iv = np.floor(gv).astype(np.int32)
        min_d2 = np.full((sz, sz), 10.0, dtype=np.float32)
        sec_d2 = np.full((sz, sz), 10.0, dtype=np.float32)
        cell_t = np.ones((sz, sz), dtype=np.float32)

        for du in (-1, 0, 1):
            for dv in (-1, 0, 1):
                cu = (iu + du) % g
                cv = (iv + dv) % g
                px = (iu + du) + ox[cv, cu]
                py = (iv + dv) + oy[cv, cu]
                d2 = (gu - px) ** 2 + (gv - py) ** 2
                closer = d2 < min_d2
                sec_d2 = np.where(closer, min_d2, np.minimum(sec_d2, d2))
                min_d2 = np.where(closer, d2, min_d2)
                cell_t = np.where(closer, lock_tone[cv, cu], cell_t)

        d1 = np.sqrt(min_d2)
        d2 = np.sqrt(sec_d2)
        # Smooth puffy dome per wool lock + crisp crevice between neighboring locks
        crevice = np.clip((d2 - d1) / 0.24, 0.0, 1.0)
        dome = np.clip(1.0 - (d1 / 0.72) ** 1.6, 0.0, 1.0) * (0.45 + 0.55 * crevice)
        crimp = BAKE._tileable_fbm(sz, base_freq=28, octaves=3, seed=821 + v_id * 17)
        swirl = BAKE._tileable_fbm(sz, base_freq=7, octaves=3, seed=829 + v_id * 17)
        wool_h = np.clip(0.58 * dome + 0.26 * crimp + 0.16 * swirl, 0.0, 1.0)

        # Warm lanolin-cream wool tips, dusty warm taupe in crevices + slight belly pasture tint
        belly = np.exp(-((V - 0.5) / 0.19) ** 2)[:, :, None]
        cream = np.array([0.62, 0.58, 0.50], dtype=np.float32).reshape(1, 1, 3)
        crev_c = np.array([0.28, 0.25, 0.20], dtype=np.float32).reshape(1, 1, 3)
        dirty = np.array([0.36, 0.31, 0.23], dtype=np.float32).reshape(1, 1, 3)
        col = cream * cell_t[:, :, None] * (0.85 + 0.24 * swirl[:, :, None])
        col = col * (1.0 - belly * 0.32) + dirty * (belly * 0.32)
        c_mix = np.clip((0.55 - wool_h) * 1.9, 0.0, 0.78)[:, :, None]
        col = col * (1.0 - c_mix) + crev_c * c_mix
        ao = np.clip(0.38 + 0.62 * wool_h, 0.32, 1.0)
        rough = np.clip(0.95 - wool_h * 0.06, 0.86, 0.98)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(wool_h * 0.016, 0.75, 0.75, strength=1.25)
        w_m = _baked_organic_mat(
            wool_name, col, ao, rough, metal, nrm,
            tile=(1.0, 1.0), sheen=0.78, sheen_rough=0.52, spec_level=0.22, normal_strength=1.0,
        )

    if f_m is None:
        sz = 256
        hair = BAKE._tileable_fbm(sz, base_freq=20, octaves=3, seed=853, stretch=(0.25, 4.0))
        col = np.array([0.052, 0.047, 0.044], dtype=np.float32).reshape(1, 1, 3) * (0.82 + 0.36 * hair[:, :, None])
        ao = np.clip(0.75 + 0.25 * hair, 0.55, 1.0)
        rough = np.clip(0.72 + (1.0 - hair) * 0.12, 0.58, 0.86)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(hair * 0.0018, 0.35, 0.35, strength=0.9)
        f_m = _baked_organic_mat(
            face_name, col, ao, rough, metal, nrm,
            sheen=0.28, sheen_rough=0.55, spec_level=0.38, normal_strength=0.55,
        )

    return w_m, f_m


def _pig_mats():
    """Baked 512x512 farm hog skin texture (pores, fine bristles, dried belly/flank mud) + moist snout."""
    import numpy as np
    import bake as BAKE

    s_name, sn_name = "Pig Skin", "Pig Snout"
    s_m, sn_m = _cached_mat(s_name), _cached_mat(sn_name)

    if s_m is None:
        sz = 512
        u = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        v = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        U, V = np.meshgrid(u, v)

        pores = BAKE._tileable_fbm(sz, base_freq=30, octaves=3, seed=907)
        bristle = BAKE._tileable_fbm(sz, base_freq=18, octaves=2, seed=911, stretch=(0.22, 4.2))
        mottle = BAKE._tileable_fbm(sz, base_freq=5, octaves=3, seed=919)
        # Subtle vertical skin creases near shoulder/neck
        crease = 0.5 + 0.5 * np.sin(U * 24.0 * math.pi + mottle * 3.5)

        skin_base = np.array([0.52, 0.34, 0.29], dtype=np.float32).reshape(1, 1, 3)
        skin_warm = np.array([0.46, 0.29, 0.24], dtype=np.float32).reshape(1, 1, 3)
        col = skin_base * (0.82 + 0.30 * mottle[:, :, None]) + (skin_warm - skin_base) * (0.28 * (1.0 - bristle[:, :, None]))

        # Dried pen-mud splatters along the lower belly & lower flanks (v around 0.5, softer natural edges)
        belly_w = np.exp(-((V - 0.5) / 0.14) ** 2)
        mud_noise = BAKE._tileable_fbm(sz, base_freq=5, octaves=3, seed=937)
        mud_speck = BAKE._tileable_fbm(sz, base_freq=18, octaves=2, seed=941)
        mud_mask = np.clip((mud_noise * 0.78 + mud_speck * 0.22 - 0.48) * 2.8, 0.0, 1.0) * np.clip(belly_w * 1.15, 0.0, 1.0)
        mud_col = np.array([0.16, 0.115, 0.078], dtype=np.float32).reshape(1, 1, 3) * (0.85 + 0.30 * mud_speck[:, :, None])
        col = col * (1.0 - mud_mask[:, :, None]) + mud_col * mud_mask[:, :, None]

        ao = np.clip(0.80 + 0.20 * pores - mud_mask * 0.18, 0.48, 1.0)
        rough = np.clip(0.64 + (1.0 - pores) * 0.10 + mud_mask * 0.28, 0.50, 0.96)
        metal = np.zeros((sz, sz), dtype=np.float32)
        h = pores * 0.0012 + bristle * 0.0009 + crease * 0.0005 + mud_mask * (0.0028 + mud_speck * 0.0018)
        nrm = BAKE._height_to_normal(h, 0.65, 0.65, strength=1.0)
        s_m = _baked_organic_mat(
            s_name, col, ao, rough, metal, nrm,
            sheen=0.18, sheen_rough=0.60, spec_level=0.48, normal_strength=0.68,
        )

    if sn_m is None:
        sz = 128
        peb = BAKE._tileable_fbm(sz, base_freq=20, octaves=3, seed=953)
        col = np.array([0.54, 0.30, 0.28], dtype=np.float32).reshape(1, 1, 3) * (0.88 + 0.24 * peb[:, :, None])
        ao = np.clip(0.75 + 0.25 * peb, 0.55, 1.0)
        rough = np.clip(0.36 + (1.0 - peb) * 0.12, 0.26, 0.55)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(peb * 0.0015, 0.15, 0.15, strength=0.9)
        sn_m = _baked_organic_mat(sn_name, col, ao, rough, metal, nrm, coat=0.28, coat_rough=0.18, normal_strength=0.65)

    return s_m, sn_m


def _chicken_mats(name, feather_rgb):
    """Baked 512x512 imbricated overlapping plumage texture + fleshy comb + scaly legs + beak."""
    import numpy as np
    import bake as BAKE

    f_name = f"Chicken Plumage {name}"
    c_name = "Chicken Comb Red"
    l_name = "Chicken Leg Scales"
    b_name = "Chicken Beak Horn"

    fm = _cached_mat(f_name)
    if fm is None:
        sz = 512
        u = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        v = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        U, V = np.meshgrid(u, v)

        # Overlapping scalloped feathers: U runs front-to-back along bird body
        rows_u, cols_v = 14, 14
        ru = U * rows_u
        iu = np.floor(ru).astype(np.int32)
        rv = V * cols_v + (iu % 2) * 0.5
        iv = np.floor(rv).astype(np.int32) % cols_v
        fu = ru - np.floor(ru)  # 0 at feather base, 1 at trailing rounded tip
        fv = rv - np.floor(rv)  # 0..1 across feather width

        dx = (fv - 0.5) * 2.0  # -1..+1
        # Rounded overlapping vane silhouette
        tip_curve = 1.0 - 0.55 * (dx * dx)
        inside = np.clip((tip_curve - fu) / 0.10, 0.0, 1.0)
        # Shadow cast underneath trailing feather tip onto next feather row
        overlap_sh = np.clip((0.18 - np.abs(tip_curve - fu)) / 0.18, 0.0, 1.0) * (fu > tip_curve - 0.18)
        # Central pale rachis shaft + fine diagonal chevron feather barbs
        quill = np.exp(-((dx / 0.09) ** 2)) * (1.0 - fu * 0.55)
        barbs = 0.5 + 0.5 * np.sin((fu * 18.0 - np.abs(dx) * 9.0) * math.pi)
        fh = BAKE._cell_hash(iu % rows_u, iv, 1009 if "white" in name.lower() else 1021)
        macro = BAKE._tileable_fbm(sz, base_freq=4, octaves=2, seed=1031)

        is_white = (feather_rgb[0] + feather_rgb[1] + feather_rgb[2]) > 2.0
        if is_white:
            base = np.array([0.65, 0.62, 0.56], dtype=np.float32).reshape(1, 1, 3)
            edge_c = np.array([0.52, 0.49, 0.43], dtype=np.float32).reshape(1, 1, 3)
        else:
            base = np.array([0.33, 0.145, 0.055], dtype=np.float32).reshape(1, 1, 3)
            edge_c = np.array([0.19, 0.075, 0.028], dtype=np.float32).reshape(1, 1, 3)

        col = base * (0.88 + 0.22 * fh[:, :, None] + (macro[:, :, None] - 0.5) * 0.14)
        col = col * (0.92 + 0.14 * barbs[:, :, None] + 0.10 * quill[:, :, None])
        col = col * (1.0 - overlap_sh[:, :, None] * 0.45) + edge_c * (overlap_sh[:, :, None] * 0.45)
        ao = np.clip(0.58 + 0.42 * inside - overlap_sh * 0.30, 0.38, 1.0)
        rough = np.clip(0.76 + overlap_sh * 0.12 - barbs * 0.06, 0.62, 0.92)
        metal = np.zeros((sz, sz), dtype=np.float32)
        h = inside * (0.0024 + 0.0006 * barbs + 0.0005 * quill)
        nrm = BAKE._height_to_normal(h, 0.35, 0.35, strength=1.15)
        fm = _baked_organic_mat(
            f_name, col, ao, rough, metal, nrm,
            sheen=0.40, sheen_rough=0.52, spec_level=0.38, normal_strength=0.85,
        )

    cm = _cached_mat(c_name)
    if cm is None:
        sz = 128
        peb = BAKE._tileable_fbm(sz, base_freq=22, octaves=3, seed=1039)
        col = np.array([0.42, 0.052, 0.046], dtype=np.float32).reshape(1, 1, 3) * (0.84 + 0.30 * peb[:, :, None])
        ao = np.clip(0.72 + 0.28 * peb, 0.50, 1.0)
        rough = np.clip(0.42 + (1.0 - peb) * 0.14, 0.30, 0.62)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(peb * 0.0016, 0.10, 0.10, strength=1.0)
        cm = _baked_organic_mat(c_name, col, ao, rough, metal, nrm, coat=0.22, coat_rough=0.18, normal_strength=0.70)

    lm = _cached_mat(l_name)
    if lm is None:
        sz = 128
        u = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        v = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        U, V = np.meshgrid(u, v)
        scales = 0.5 + 0.5 * np.sin(U * 34.0 * math.pi + np.sin(V * 6.0 * math.pi) * 0.8)
        col = np.array([0.55, 0.38, 0.12], dtype=np.float32).reshape(1, 1, 3) * (0.84 + 0.28 * scales[:, :, None])
        ao = np.clip(0.72 + 0.28 * scales, 0.52, 1.0)
        rough = np.clip(0.56 + (1.0 - scales) * 0.14, 0.44, 0.75)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(scales * 0.0012, 0.10, 0.10, strength=1.0)
        lm = _baked_organic_mat(l_name, col, ao, rough, metal, nrm, normal_strength=0.70)

    bm_m = _cached_mat(b_name)
    if bm_m is None:
        sz = 64
        col = np.full((sz, sz, 3), (0.56, 0.40, 0.13), dtype=np.float32)
        ao = np.ones((sz, sz), dtype=np.float32)
        rough = np.full((sz, sz), 0.42, dtype=np.float32)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = np.zeros((sz, sz, 3), dtype=np.float32)
        nrm[:, :, 2] = 1.0
        bm_m = _baked_organic_mat(b_name, col, ao, rough, metal, nrm, coat=0.18, coat_rough=0.16, normal_strength=0.15)

    return fm, cm, lm, bm_m


def _corn_mats():
    """Baked GLB-safe corn materials: cane stalk, alpha-masked veined leaf, ribbed husk, alpha-masked tassel."""
    import numpy as np
    import bake as BAKE

    st_m = _cached_mat("Corn Stalk PBR")
    lf_m = _cached_mat("Corn Leaf Alpha")
    hk_m = _cached_mat("Corn Husk PBR")
    ts_m = _cached_mat("Corn Tassel Alpha")

    if st_m is None:
        sz = 256
        u = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        v = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        U, V = np.meshgrid(u, v)
        fib = BAKE._tileable_fbm(sz, base_freq=18, octaves=3, seed=1103, stretch=(3.5, 0.25))
        node_band = np.exp(-((((V * 4.0) % 1.0) - 0.5) / 0.06) ** 2)
        base = np.array([0.13, 0.22, 0.062], dtype=np.float32).reshape(1, 1, 3)
        node_c = np.array([0.24, 0.28, 0.10], dtype=np.float32).reshape(1, 1, 3)
        col = (base * (1.0 - node_band[:, :, None] * 0.55) + node_c * (node_band[:, :, None] * 0.55)) * (0.86 + 0.26 * fib[:, :, None])
        ao = np.clip(0.75 + 0.25 * fib - node_band * 0.12, 0.50, 1.0)
        rough = np.clip(0.56 + (1.0 - fib) * 0.16, 0.42, 0.78)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(fib * 0.0016 + node_band * 0.0022, 0.3, 0.6, strength=0.9)
        st_m = _baked_organic_mat("Corn Stalk PBR", col, ao, rough, metal, nrm, normal_strength=0.65)

    if lf_m is None:
        sz = 512
        u = (np.arange(sz, dtype=np.float32) + 0.5) / sz  # 0..1 across width
        v = 1.0 - (np.arange(sz, dtype=np.float32) + 0.5) / sz  # 0 at base (bottom), 1 at tip (top)
        U, V = np.meshgrid(u, v)

        # Botanical corn blade silhouette with wavy ruffled margins & long acuminate tip
        du = np.abs(U - 0.5)
        wavy = 0.022 * np.sin(V * 24.0 * math.pi + 0.5) * np.sin(V * math.pi)
        sin_v = np.maximum(1e-6, np.sin(math.pi * (0.08 + 0.88 * V)))
        half_w = 0.45 * (sin_v ** 0.58) * (1.0 - 0.82 * (V ** 2.3)) + 0.02 + wavy
        half_w = np.clip(half_w, 0.0, 0.48)
        edge_dist = half_w - du
        # Soft anti-aliased alpha around 0.5 so glTF MASK cutoff=0.45 gives crisp botanical blade edges
        alpha = np.clip(0.5 + edge_dist / 0.024, 0.0, 1.0)
        alpha = np.where((V < 0.01) | (V > 0.992), 0.0, alpha)

        # Pale central midrib + parallel longitudinal venation + subtle tip yellowing
        midrib_w = 0.052 * (1.0 - 0.65 * V) + 0.008
        midrib = np.exp(-((du / np.maximum(midrib_w, 0.005)) ** 2))
        veins = 0.5 + 0.5 * np.sin(du * 120.0 * math.pi)
        var_n = BAKE._tileable_fbm(sz, base_freq=5, octaves=3, seed=1117)
        td = np.clip((V - 0.78) / 0.22, 0.0, 1.0)
        tip_dry = td * np.sqrt(td)

        green = np.array([0.088, 0.178, 0.042], dtype=np.float32).reshape(1, 1, 3)
        rib_c = np.array([0.27, 0.36, 0.14], dtype=np.float32).reshape(1, 1, 3)
        dry_c = np.array([0.28, 0.27, 0.09], dtype=np.float32).reshape(1, 1, 3)
        col = green * (0.84 + 0.24 * var_n[:, :, None] + 0.10 * veins[:, :, None])
        col = col * (1.0 - midrib[:, :, None] * 0.78) + rib_c * (midrib[:, :, None] * 0.78)
        col = col * (1.0 - tip_dry[:, :, None] * 0.42) + dry_c * (tip_dry[:, :, None] * 0.42)

        ao = np.clip(0.78 + 0.16 * veins + 0.06 * midrib, 0.60, 1.0)
        rough = np.clip(0.44 + (1.0 - veins) * 0.10 + tip_dry * 0.18, 0.34, 0.76)
        metal = np.zeros((sz, sz), dtype=np.float32)
        h = midrib * 0.0030 + veins * 0.0008
        nrm = BAKE._height_to_normal(h, 0.16, 0.85, strength=1.1)
        lf_m = _baked_organic_mat(
            "Corn Leaf Alpha", col, ao, rough, metal, nrm,
            alpha_map=alpha, alpha_cutoff=0.45, double_sided=True,
            transmission=0.14, ior=1.45, spec_level=0.55, normal_strength=0.75,
        )

    if hk_m is None:
        sz = 256
        u = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        v = 1.0 - (np.arange(sz, dtype=np.float32) + 0.5) / sz
        U, V = np.meshgrid(u, v)
        ribs = 0.5 + 0.5 * np.sin(U * 48.0 * math.pi + BAKE._tileable_fbm(sz, 8, 2, 1129) * 2.0)
        tip = np.clip((V - 0.65) / 0.35, 0.0, 1.0)[:, :, None]
        g_husk = np.array([0.21, 0.29, 0.085], dtype=np.float32).reshape(1, 1, 3)
        d_husk = np.array([0.45, 0.37, 0.17], dtype=np.float32).reshape(1, 1, 3)
        col = (g_husk * (1.0 - tip * 0.72) + d_husk * (tip * 0.72)) * (0.86 + 0.26 * ribs[:, :, None])
        ao = np.clip(0.72 + 0.28 * ribs, 0.50, 1.0)
        rough = np.clip(0.68 + tip[:, :, 0] * 0.16, 0.55, 0.90)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(ribs * 0.0018, 0.22, 0.30, strength=1.0)
        hk_m = _baked_organic_mat("Corn Husk PBR", col, ao, rough, metal, nrm, normal_strength=0.75)

    if ts_m is None:
        sz = 256
        u = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        v = 1.0 - (np.arange(sz, dtype=np.float32) + 0.5) / sz
        U, V = np.meshgrid(u, v)
        du = np.abs(U - 0.5)
        # Central panicle rachis + feathery alternating spikelet clusters
        stem_m = np.clip((0.045 * (1.0 - 0.55 * V) - du) / 0.02, 0.0, 1.0)
        floret_w = (0.34 * np.sin(math.pi * np.clip(V, 0.05, 0.98)) ** 0.7) * (0.55 + 0.45 * np.sin(V * 46.0 * math.pi + np.sign(U - 0.5) * 1.4))
        floret_m = np.clip((floret_w - du) / 0.035, 0.0, 1.0) * (V > 0.04) * (V < 0.98)
        grain = BAKE._tileable_fbm(sz, base_freq=22, octaves=2, seed=1151)
        alpha = np.clip(np.maximum(stem_m, floret_m * (0.55 + 0.65 * grain)), 0.0, 1.0)
        tan_c = np.array([0.48, 0.39, 0.19], dtype=np.float32).reshape(1, 1, 3)
        amber_c = np.array([0.34, 0.24, 0.10], dtype=np.float32).reshape(1, 1, 3)
        col = tan_c * (0.78 + 0.36 * grain[:, :, None]) * (1.0 - stem_m[:, :, None] * 0.25) + amber_c * (stem_m[:, :, None] * 0.25)
        ao = np.clip(0.65 + 0.35 * grain, 0.45, 1.0)
        rough = np.full((sz, sz), 0.84, dtype=np.float32)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(alpha * 0.002 + grain * 0.001, 0.15, 0.35, strength=0.9)
        ts_m = _baked_organic_mat(
            "Corn Tassel Alpha", col, ao, rough, metal, nrm,
            alpha_map=alpha, alpha_cutoff=0.45, double_sided=True, sheen=0.20, normal_strength=0.65,
        )

    return st_m, lf_m, hk_m, ts_m


def _wheat_mats():
    """Baked GLB-safe wheat materials: golden culm straw stem + alpha-masked bearded wheat spikelets & awns."""
    import numpy as np
    import bake as BAKE

    st_m = _cached_mat("Wheat Stem PBR")
    hd_m = _cached_mat("Wheat Head Awns Alpha")

    if st_m is None:
        sz = 256
        u = (np.arange(sz, dtype=np.float32) + 0.5) / sz
        v = 1.0 - (np.arange(sz, dtype=np.float32) + 0.5) / sz
        U, V = np.meshgrid(u, v)
        fib = BAKE._tileable_fbm(sz, base_freq=16, octaves=3, seed=1201, stretch=(3.5, 0.3))
        gold = np.array([0.56, 0.44, 0.19], dtype=np.float32).reshape(1, 1, 3)
        olive = np.array([0.42, 0.35, 0.16], dtype=np.float32).reshape(1, 1, 3)
        base_t = np.clip((0.28 - V) / 0.28, 0.0, 1.0)[:, :, None]
        col = (gold * (1.0 - base_t * 0.45) + olive * (base_t * 0.45)) * (0.86 + 0.26 * fib[:, :, None])
        ao = np.clip(0.74 + 0.26 * fib, 0.50, 1.0)
        rough = np.clip(0.80 + (1.0 - fib) * 0.12, 0.68, 0.94)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(fib * 0.0014, 0.12, 0.85, strength=0.85)
        st_m = _baked_organic_mat("Wheat Stem PBR", col, ao, rough, metal, nrm, double_sided=True, normal_strength=0.60)

    if hd_m is None:
        sz = 512
        u = (np.arange(sz, dtype=np.float32) + 0.5) / sz  # 0..1 width
        v = 1.0 - (np.arange(sz, dtype=np.float32) + 0.5) / sz  # 0 bottom (stem attachment) .. 1 top (awn tips)
        U, V = np.meshgrid(u, v)

        # Build braided 2-row bearded wheat ear (v in 0.02..0.64) + fine needle-like awns (whiskers) up to v = 0.98
        ear_h = np.zeros((sz, sz), dtype=np.float32)
        ear_a = np.zeros((sz, sz), dtype=np.float32)
        awn_a = np.zeros((sz, sz), dtype=np.float32)

        # 16 alternating plump grain spikelets (8 left, 8 right)
        n_sp = 16
        for i in range(n_sp):
            t = i / (n_sp - 1)
            side = -1.0 if (i % 2 == 0) else 1.0
            vc = 0.06 + t * 0.54
            taper = math.sin(math.pi * (0.14 + 0.82 * t)) ** 0.55
            uc = 0.5 + side * (0.075 * taper)
            # Angled plump ovoid glume/kernel
            ang = side * 0.34
            du = (U - uc) * math.cos(ang) + (V - vc) * math.sin(ang)
            dv = -(U - uc) * math.sin(ang) + (V - vc) * math.cos(ang)
            rw = 0.105 * taper + 0.032
            rh = 0.062 * taper + 0.020
            d2 = (du / rw) ** 2 + (dv / rh) ** 2
            sp_h = np.where(d2 < 1.0, np.power(np.maximum(1.0 - d2, 1e-7), 0.65), 0.0)
            sp_m = np.clip((1.05 - d2) / 0.14, 0.0, 1.0)
            ear_h = np.maximum(ear_h, sp_h * (0.84 + 0.16 * (i % 3 == 0)))
            ear_a = np.maximum(ear_a, sp_m)

            # Fine bearded awn (whisker) sprouting upward & slightly outward from each spikelet tip
            a_u0 = uc + side * rw * 0.55
            a_v0 = vc + rh * 0.45
            a_len = 0.33 + 0.06 * math.sin(i * 1.7)
            a_u1 = a_u0 + side * (0.12 + 0.06 * (1.0 - t))
            a_v1 = min(0.985, a_v0 + a_len)
            # Distance to line segment (a_u0, a_v0) -> (a_u1, a_v1)
            lx, ly = a_u1 - a_u0, a_v1 - a_v0
            l2 = max(lx * lx + ly * ly, 1e-6)
            proj = np.clip(((U - a_u0) * lx + (V - a_v0) * ly) / l2, 0.0, 1.0)
            dist = np.hypot(U - (a_u0 + proj * lx), V - (a_v0 + proj * ly))
            aw_w = 0.0125 * (1.0 - 0.42 * proj)
            aw_m = np.clip((aw_w - dist) / 0.0050, 0.0, 1.0)
            awn_a = np.maximum(awn_a, aw_m)

        # Central stem stalk base entering bottom of ear
        base_stem = np.clip((0.035 - np.abs(U - 0.5)) / 0.012, 0.0, 1.0) * (V < 0.14)
        alpha = np.clip(np.maximum(np.maximum(ear_a, awn_a), base_stem), 0.0, 1.0)

        grain_n = BAKE._tileable_fbm(sz, base_freq=26, octaves=2, seed=1217)
        amber = np.array([0.64, 0.49, 0.21], dtype=np.float32).reshape(1, 1, 3)
        gold_hi = np.array([0.74, 0.60, 0.28], dtype=np.float32).reshape(1, 1, 3)
        crev = np.array([0.34, 0.24, 0.095], dtype=np.float32).reshape(1, 1, 3)

        is_awn = (awn_a > ear_a).astype(np.float32)[:, :, None]
        col = amber * (0.76 + 0.36 * ear_h[:, :, None]) * (0.90 + 0.18 * grain_n[:, :, None])
        col = col * (1.0 - np.clip(0.55 - ear_h, 0.0, 0.55)[:, :, None]) + crev * np.clip(0.55 - ear_h, 0.0, 0.55)[:, :, None]
        col = col * (1.0 - is_awn) + gold_hi * (0.86 + 0.20 * grain_n[:, :, None]) * is_awn

        ao = np.clip(0.48 + 0.52 * np.maximum(ear_h, awn_a * 0.85), 0.40, 1.0)
        rough = np.clip(0.82 - ear_h * 0.08, 0.68, 0.92)
        metal = np.zeros((sz, sz), dtype=np.float32)
        nrm = BAKE._height_to_normal(ear_h * 0.0045 + awn_a * 0.0012, 0.06, 0.18, strength=1.15)
        hd_m = _baked_organic_mat(
            "Wheat Head Awns Alpha", col, ao, rough, metal, nrm,
            alpha_map=alpha, alpha_cutoff=0.42, double_sided=True, sheen=0.25, normal_strength=0.80,
        )

    return st_m, hd_m


# ---- plants ----------------------------------------------------------------------------------------------------------

def leaf(p, m, base, azimuth, length, width, rise=0.45, droop=0.55, segs=6):
    """A long curved V-creased blade from `base`: rises, then droops, tapering to the tip with clean UVs."""
    ca, sa = math.cos(azimuth), math.sin(azimuth)
    left, mid, right = [], [], []
    uv_layer = p.bm.loops.layers.uv.verify()
    mi = p._mat(m)
    for i in range(segs + 1):
        t = i / segs
        r = length * 0.88 * t
        z = base[2] + length * (rise * t - droop * t * t)
        # Keep blade card full enough for alpha-masked leaf texture while still tapering naturally
        w = width * (0.55 + 0.50 * math.sin(math.pi * (0.15 + 0.85 * t))) * (1.0 - 0.25 * t * t)
        v_dip = 0.14 * w * math.sin(math.pi * t)
        cx, cy = base[0] + ca * r, base[1] + sa * r
        left.append(p.bm.verts.new((cx - sa * w * 0.5, cy + ca * w * 0.5, z + v_dip)))
        mid.append(p.bm.verts.new((cx, cy, z)))
        right.append(p.bm.verts.new((cx + sa * w * 0.5, cy - ca * w * 0.5, z + v_dip)))
    for i in range(segs):
        v0, v1 = i / segs, (i + 1) / segs
        f1 = p.bm.faces.new((left[i], mid[i], mid[i + 1], left[i + 1]))
        f2 = p.bm.faces.new((mid[i], right[i], right[i + 1], mid[i + 1]))
        for f, u_pair in ((f1, (0.0, 0.5)), (f2, (0.5, 1.0))):
            f.material_index = mi
            f.smooth = True
            u0, u1 = u_pair
            for lp, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                lp[uv_layer].uv = uv


def corn_stalk(coll, name, height, seed):
    """Instancing-friendly photorealistic corn plant: segmented cane stalk with node rings, brace roots,
    11 arching V-creased alpha-masked leaves, 2 angled husk ears with drooping silk, and a branched pollen tassel."""
    import bmesh
    from mathutils import Vector

    rng = random.Random(seed)
    stalk_m, leaf_m, husk_m, tassel_m = _corn_mats()

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    mats = [stalk_m, leaf_m, husk_m, tassel_m]
    m_stalk, m_leaf, m_husk, m_tassel = 0, 1, 2, 3

    # Subtle natural lean/bow along stalk
    lean_a = rng.uniform(0.0, math.tau)
    lean_amp = rng.uniform(0.025, 0.065)
    lc, ls = math.cos(lean_a), math.sin(lean_a)

    def stalk_xy(z):
        t = z / max(height, 0.1)
        off = lean_amp * (t * t)
        return (lc * off, ls * off)

    # 1. Segmented cane stalk with subtle swollen node rings (6-sided smooth -> ~108 tris)
    n_seg = 6
    n_nodes = 9
    stalk_rings = []
    ring_zs = []
    for i in range(n_nodes + 1):
        t = i / n_nodes
        z = height * t
        r = 0.024 * (1.0 - 0.62 * t) + (0.0032 if 0 < i < n_nodes else 0.0)
        sx, sy = stalk_xy(z)
        ring = []
        for s in range(n_seg):
            a = s * math.tau / n_seg
            ring.append(bm.verts.new((sx + r * math.cos(a), sy + r * math.sin(a), z)))
        stalk_rings.append(ring)
        ring_zs.append(z)
    for i in range(n_nodes):
        r0, r1 = stalk_rings[i], stalk_rings[i + 1]
        v0, v1 = ring_zs[i] / height, ring_zs[i + 1] / height
        for s in range(n_seg):
            sn = (s + 1) % n_seg
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.material_index = m_stalk
            f.smooth = True
            for lp, uv in zip(f.loops, ((s / n_seg, v0), ((s + 1) / n_seg, v0), ((s + 1) / n_seg, v1), (s / n_seg, v1))):
                lp[uv_layer].uv = uv

    # 4 short angled brace (prop) roots flaring into z=0 at stalk base
    for k in range(4):
        ra = k * math.tau / 4.0 + rng.uniform(-0.3, 0.3)
        rc, rsn = math.cos(ra), math.sin(ra)
        _add_tapered_limb(
            bm, uv_layer, m_stalk,
            [((rc * 0.014, rsn * 0.014, 0.11), 0.007, 0.007), ((rc * 0.055, rsn * 0.055, 0.0), 0.004, 0.004)],
            seg=4, cap_start=False, cap_end=False,
        )

    # 2. 13 arching V-creased leaves with alpha-masked veined leaf texture (3D spiral phyllotaxis for full volume)
    az = rng.uniform(0.0, math.tau)
    n_leaves = 13
    for i in range(n_leaves):
        frac = 0.12 + 0.80 * (i / (n_leaves - 1))
        hz = height * frac
        sx, sy = stalk_xy(hz)
        # Alternating opposite sides with ~28 deg spiral precession so foliage fills 360 deg around stalk
        az += math.pi + 0.48 + rng.uniform(-0.22, 0.22)
        ca, sa = math.cos(az), math.sin(az)
        length = rng.uniform(0.74, 0.98) * (0.82 + 0.34 * math.sin(math.pi * frac))
        width = rng.uniform(0.125, 0.160) * (0.86 + 0.24 * math.sin(math.pi * frac))
        rise = rng.uniform(0.42, 0.62) * (0.85 + 0.35 * frac)
        droop = rng.uniform(0.58, 0.80) * (1.08 - 0.25 * frac)
        segs_l = 4
        # Slight lateral twist/curl so leaves look wind-sculpted
        twist = rng.uniform(-0.18, 0.18)
        left, mid, right = [], [], []
        for j in range(segs_l + 1):
            t = j / segs_l
            r_out = length * 0.88 * t
            z_cur = hz + length * (rise * t - droop * t * t)
            # Keep quad width full along mid-blade so the alpha texture controls the botanical taper/ruffle
            hw = width * 0.56 * (0.65 + 0.45 * math.sin(math.pi * (0.12 + 0.84 * t)))
            v_lift = 0.18 * hw * math.sin(math.pi * t)
            tw = twist * t
            ctw, stw = math.cos(tw), math.sin(tw)
            # Clasping base starts right at stalk radius
            cx = sx + ca * (0.012 + r_out)
            cy = sy + sa * (0.012 + r_out)
            lx = -sa * hw * ctw
            ly = ca * hw * ctw
            lz = hw * stw
            left.append(bm.verts.new((cx + lx, cy + ly, z_cur + v_lift + lz)))
            mid.append(bm.verts.new((cx, cy, z_cur)))
            right.append(bm.verts.new((cx - lx, cy - ly, z_cur + v_lift - lz)))
        for j in range(segs_l):
            v0, v1 = j / segs_l, (j + 1) / segs_l
            f1 = bm.faces.new((left[j], mid[j], mid[j + 1], left[j + 1]))
            f2 = bm.faces.new((mid[j], right[j], right[j + 1], mid[j + 1]))
            for f, (u0, u1) in ((f1, (0.0, 0.5)), (f2, (0.5, 1.0))):
                f.material_index = m_leaf
                f.smooth = True
                for lp, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                    lp[uv_layer].uv = uv

    # 3. 2 tapered husk-wrapped corn ears angled naturally from mid-stalk nodes + drooping silk tuft
    ear_specs = [(height * rng.uniform(0.40, 0.46), az + 0.85), (height * rng.uniform(0.53, 0.59), az + 3.95)]
    for e_idx, (ez, ea) in enumerate(ear_specs):
        ec, es = math.cos(ea), math.sin(ea)
        sx, sy = stalk_xy(ez)
        ear_len = rng.uniform(0.28, 0.33)
        tilt = rng.uniform(0.46, 0.62)  # clearly angled outward from stalk node
        st, ct = math.sin(tilt), math.cos(tilt)
        # Tapered cob/husk profile along ear axis
        ear_joints = []
        for k, (frac_e, rad_e) in enumerate(((0.0, 0.022), (0.22, 0.044), (0.55, 0.046), (0.82, 0.030), (1.0, 0.010))):
            px = sx + ec * (0.016 + ear_len * frac_e * st)
            py = sy + es * (0.016 + ear_len * frac_e * st)
            pz = ez + ear_len * frac_e * ct
            ear_joints.append(((px, py, pz), rad_e, rad_e))
        _add_tapered_limb(bm, uv_layer, m_husk, ear_joints, seg=6, cap_start=False, cap_end=True)
        # Drooping corn silk ribbon tuft at the ear tip (2 crossed slim cards)
        tip_p = Vector(ear_joints[-1][0])
        for sk in range(2):
            sa_s = ea + sk * math.pi * 0.5
            sc_s, ss_s = math.cos(sa_s), math.sin(sa_s)
            w_s = 0.028
            p0 = tip_p
            p1 = tip_p + Vector((ec * 0.042, es * 0.042, 0.015))
            p2 = tip_p + Vector((ec * 0.088, es * 0.088, -0.075))
            v_l = [bm.verts.new(p + Vector((-ss_s * w_s * (1.0 - 0.3 * i), sc_s * w_s * (1.0 - 0.3 * i), 0.0))) for i, p in enumerate((p0, p1, p2))]
            v_r = [bm.verts.new(p + Vector((ss_s * w_s * (1.0 - 0.3 * i), -sc_s * w_s * (1.0 - 0.3 * i), 0.0))) for i, p in enumerate((p0, p1, p2))]
            for j in range(2):
                f = bm.faces.new((v_l[j], v_r[j], v_r[j + 1], v_l[j + 1]))
                f.material_index = m_tassel
                f.smooth = True
                v0, v1 = j * 0.5, (j + 1) * 0.5
                for lp, uv in zip(f.loops, ((0.0, v0), (1.0, v0), (1.0, v1), (0.0, v1))):
                    lp[uv_layer].uv = uv

    # 4. Branched panicle corn tassel at top (central crossed spike + 6 angled side pollen branches)
    tx, ty = stalk_xy(height)
    top_p = Vector((tx, ty, height - 0.02))
    # Central vertical panicle (2 crossed alpha cards)
    t_h = rng.uniform(0.34, 0.42)
    for k in range(2):
        ta = az + k * math.pi * 0.5
        tc_t, ts_t = math.cos(ta), math.sin(ta)
        hw = 0.052
        pts_z = (0.0, t_h * 0.5, t_h)
        vl = [bm.verts.new(top_p + Vector((-ts_t * hw, tc_t * hw, dz))) for dz in pts_z]
        vr = [bm.verts.new(top_p + Vector((ts_t * hw, -tc_t * hw, dz))) for dz in pts_z]
        for j in range(2):
            f = bm.faces.new((vl[j], vr[j], vr[j + 1], vl[j + 1]))
            f.material_index = m_tassel
            f.smooth = True
            for lp, uv in zip(f.loops, ((0.0, j * 0.5), (1.0, j * 0.5), (1.0, (j + 1) * 0.5), (0.0, (j + 1) * 0.5))):
                lp[uv_layer].uv = uv
    # 6 outward-arching side tassel branches
    for k in range(6):
        ba = az + k * math.tau / 6.0 + rng.uniform(-0.22, 0.22)
        bc, bs = math.cos(ba), math.sin(ba)
        b_len = rng.uniform(0.22, 0.30)
        hw = 0.036
        p0 = top_p + Vector((0.0, 0.0, 0.04 + 0.025 * (k % 2)))
        p1 = p0 + Vector((bc * b_len * 0.52, bs * b_len * 0.52, b_len * 0.56))
        p2 = p0 + Vector((bc * b_len * 1.0, bs * b_len * 1.0, b_len * 0.40))
        vl = [bm.verts.new(p + Vector((-bs * hw, bc * hw, 0.0))) for p in (p0, p1, p2)]
        vr = [bm.verts.new(p + Vector((bs * hw, -bc * hw, 0.0))) for p in (p0, p1, p2)]
        for j in range(2):
            f = bm.faces.new((vl[j], vr[j], vr[j + 1], vl[j + 1]))
            f.material_index = m_tassel
            f.smooth = True
            for lp, uv in zip(f.loops, ((0.0, j * 0.5), (1.0, j * 0.5), (1.0, (j + 1) * 0.5), (0.0, (j + 1) * 0.5))):
                lp[uv_layer].uv = uv

    return _finalize_organic_bm(bm, mats, name, coll)


def wheat_tuft(coll, name, seed):
    """Dense 30-stem photorealistic wheat clump: 3D tubular curved culms, directly attached braided grain heads
    with delicate golden alpha-masked awns (whiskers), and curling golden flag leaves."""
    import bmesh
    from mathutils import Vector

    rng = random.Random(seed)
    stem_m, head_m = _wheat_mats()

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    mats = [stem_m, head_m]
    m_stem, m_head = 0, 1

    # Wind-lean bias for natural clump coherence
    wind_a = rng.uniform(0.0, math.tau)
    n_stems = 30
    for idx in range(n_stems):
        # Phyllotactic / jittered disk distribution across r <= 0.17 m (0.34 m diameter tuft)
        rad_d = 0.17 * math.sqrt((idx + 0.5) / n_stems)
        ang_d = idx * 2.39996 + rng.uniform(-0.25, 0.25)
        x0 = rad_d * math.cos(ang_d)
        y0 = rad_d * math.sin(ang_d)

        h = rng.uniform(0.76, 1.02)
        # Natural bend direction: outward from clump center mixed with subtle wind lean
        bend_a = math.atan2(y0 + 0.08 * math.sin(wind_a), x0 + 0.08 * math.cos(wind_a)) + rng.uniform(-0.55, 0.55)
        bc, bs = math.cos(bend_a), math.sin(bend_a)
        bend_r = rng.uniform(0.08, 0.18) * (0.75 + 0.5 * (rad_d / 0.17))

        # 4-segment smooth 3D tubular curved stem (3-sided prism tube -> never vanishes edge-on!)
        n_st = 4
        stem_pts = []
        for k in range(n_st + 1):
            t = k / n_st
            r_k = bend_r * (t ** 1.85)
            z_k = h * (t - 0.06 * (t ** 3.2))
            stem_pts.append(Vector((x0 + bc * r_k, y0 + bs * r_k, z_k)))

        r_base, r_tip = 0.0038, 0.0022
        rings = []
        for k, pt in enumerate(stem_pts):
            t = k / n_st
            rad_s = r_base * (1.0 - t) + r_tip * t
            ring = []
            for s in range(3):
                a = bend_a + s * math.tau / 3.0
                ring.append(bm.verts.new((pt.x + rad_s * math.cos(a), pt.y + rad_s * math.sin(a), pt.z)))
            rings.append(ring)
        for k in range(n_st):
            r0, r1 = rings[k], rings[k + 1]
            v0, v1 = k / n_st, (k + 1) / n_st
            for s in range(3):
                sn = (s + 1) % 3
                f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
                f.material_index = m_stem
                f.smooth = True
                for lp, uv in zip(f.loops, ((s / 3.0, v0), ((s + 1) / 3.0, v0), ((s + 1) / 3.0, v1), (s / 3.0, v1))):
                    lp[uv_layer].uv = uv

        # EXACT attached wheat ear & awns starting 1 cm inside the terminal stem vertex along exact stem tangent!
        p_end = stem_pts[-1]
        tang = (stem_pts[-1] - stem_pts[-2]).normalized()
        # Ripe wheat head nods gently further along the bend direction under grain weight
        nod = Vector((bc * 0.34, bs * 0.34, -0.10))
        ear_dir = (tang + nod).normalized()
        lat1 = Vector((-bs, bc, 0.0))
        lat2 = ear_dir.cross(lat1).normalized()

        # Total card length covers braided grain spike (0..0.64) + delicate golden awns (0.64..1.0)
        head_len = rng.uniform(0.175, 0.220)
        head_w = rng.uniform(0.046, 0.058)
        p_start = p_end - tang * 0.012  # 1.2 cm overlap guarantees zero detachment from any angle!
        p_mid = p_start + ear_dir * (head_len * 0.52)
        p_tip = p_mid + (ear_dir + nod * 0.45).normalized() * (head_len * 0.48)

        # Two crossed alpha-masked bearded spikelet+awn cards (4 quads = 8 tris per ear)
        for axis_v in (lat1, lat2):
            hw = head_w * 0.5
            vl = [bm.verts.new(p - axis_v * hw) for p in (p_start, p_mid, p_tip)]
            vr = [bm.verts.new(p + axis_v * hw) for p in (p_start, p_mid, p_tip)]
            for j in range(2):
                f = bm.faces.new((vl[j], vr[j], vr[j + 1], vl[j + 1]))
                f.material_index = m_head
                f.smooth = True
                v0, v1 = j * 0.5, (j + 1) * 0.5
                for lp, uv in zip(f.loops, ((0.0, v0), (1.0, v0), (1.0, v1), (0.0, v1))):
                    lp[uv_layer].uv = uv

        # Slender curling golden flag leaf on every second stem (fills mid-canopy naturally)
        if idx % 2 == 0:
            fl_p = stem_pts[2]  # mid-upper stem node
            fa = bend_a + rng.uniform(-1.3, 1.3)
            fc, fs = math.cos(fa), math.sin(fa)
            fl_len = rng.uniform(0.16, 0.24)
            fl_w = 0.011
            fpts = [
                fl_p,
                fl_p + Vector((fc * fl_len * 0.55, fs * fl_len * 0.55, fl_len * 0.28)),
                fl_p + Vector((fc * fl_len, fs * fl_len, -fl_len * 0.18)),
            ]
            vl = [bm.verts.new(p + Vector((-fs * fl_w * (1.0 - 0.42 * j), fc * fl_w * (1.0 - 0.42 * j), 0.0))) for j, p in enumerate(fpts)]
            vr = [bm.verts.new(p + Vector((fs * fl_w * (1.0 - 0.42 * j), -fc * fl_w * (1.0 - 0.42 * j), 0.0))) for j, p in enumerate(fpts)]
            for j in range(2):
                f = bm.faces.new((vl[j], vr[j], vr[j + 1], vl[j + 1]))
                f.material_index = m_stem
                f.smooth = True
                for lp, uv in zip(f.loops, ((0.0, j * 0.5), (1.0, j * 0.5), (1.0, (j + 1) * 0.5), (0.0, (j + 1) * 0.5))):
                    lp[uv_layer].uv = uv

    return _finalize_organic_bm(bm, mats, name, coll)


# ---- livestock (metres, facing +X, standing on z = 0) ----------------------------------------------------------------

def cow(P, coll, name, holstein, seed):
    """Organic sculpted cow (~1.45 m at withers, ~2.40 m long) with Catmull-Clark subdivided anatomy,
    articulated legs + cloven hooves, cupped ears, horns, moist muzzle, udder, hanging tail, and baked hide PBR."""
    import bmesh
    from mathutils import Vector

    rng = random.Random(seed)
    hide_m = _cow_hide_mat(holstein, seed)
    acc = _cow_accent_mats(holstein)
    comm = _animal_common_mats()

    # Slight seeded natural head pitch/yaw and leg stride so herd copies look alive
    head_drop = rng.uniform(-0.08, 0.06)
    head_yaw = rng.uniform(-0.14, 0.14)
    stride = rng.uniform(-0.04, 0.04)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    mats = [hide_m, acc["cream"], acc["muzzle"], acc["skin"], comm["hoof"], comm["horn"], comm["eye"]]
    m_hide, m_cream, m_muzzle, m_skin, m_hoof, m_horn, m_eye = range(7)
    m_head = m_hide if holstein else m_cream

    # 1. Unified sculpted torso + muscular neck (Catmull-Clark smoothed!)
    # Spec: (cx, cy, cz, ry_width, rz_top, rz_bot, pitch_rad, (back_ridge, belly_flat, pinch_low))
    torso_rings = [
        (-1.02, 0.0, 1.15, 0.21, 0.18, 0.22, -0.18, (0.22, 0.0, 0.12)),   # squared muscular rump / pin bones
        (-0.84, 0.0, 1.12, 0.34, 0.29, 0.34, -0.06, (0.26, 0.04, 0.12)),  # full croup / hip
        (-0.56, 0.0, 1.06, 0.37, 0.34, 0.38, 0.00,  (0.28, 0.06, 0.12)),  # hooks / rear flank
        (-0.22, 0.0, 1.03, 0.40, 0.36, 0.41, 0.00,  (0.22, 0.10, 0.10)),  # deep barrel / ribcage
        (0.14,  0.0, 1.03, 0.40, 0.38, 0.43, 0.00,  (0.24, 0.10, 0.10)),  # deep heart girth
        (0.46,  0.0, 1.05, 0.36, 0.41, 0.46, 0.06,  (0.40, 0.06, 0.18)),  # prominent withers & deep brisket
        (0.68,  0.0, 1.07, 0.28, 0.35, 0.40, 0.22,  (0.38, 0.0, 0.25)),   # muscular shoulder / hanging dewlap
        (0.84,  0.0, 1.17 + head_drop * 0.4, 0.20, 0.26, 0.30, 0.34, (0.32, 0.0, 0.26)),  # thick bovine neck + dewlap
        (0.95,  0.0, 1.27 + head_drop * 0.8, 0.16, 0.20, 0.21, 0.42, (0.18, 0.0, 0.15)),  # throatlatch / poll entry
    ]
    _add_organic_loft(
        bm, uv_layer, m_hide, torso_rings, seg=14, cap_start=True, cap_end=True,
        uv_u_range=(0.04, 0.86), uv_v_range=(0.0, 1.0), end_bulge=(0.04, 0.02),
    )

    # 2. Broad, heavy rectangular-wedge bovine skull & blunt boxy muzzle (poll -> brow -> heavy jaw -> broad muzzle)
    hy_c, hy_s = math.cos(head_yaw), math.sin(head_yaw)
    hx0, hz0 = 0.92, 1.29 + head_drop

    def hpt(dx, dy, dz):
        return (hx0 + dx * hy_c - dy * hy_s, dx * hy_s + dy * hy_c, hz0 + dz)

    head_specs = [
        (0.00, 0.0,  0.02, 0.155, 0.175, 0.185, 0.28, (0.10, 0.06, 0.10)),  # heavy poll & jowl
        (0.11, 0.0,  0.01, 0.162, 0.165, 0.195, 0.40, (0.08, 0.06, 0.16)),  # broad forehead / heavy cheeks
        (0.22, 0.0, -0.05, 0.132, 0.115, 0.145, 0.46, (0.08, 0.10, 0.14)),  # bridge of nose & lower jaw
        (0.32, 0.0, -0.10, 0.115, 0.095, 0.108, 0.50, (0.04, 0.14, 0.06)),  # broad upper muzzle
        (0.40, 0.0, -0.13, 0.106, 0.084, 0.092, 0.52, (0.00, 0.16, 0.00)),  # blunt wide bovine muzzle
    ]
    head_rings_world = [(*hpt(s[0], s[1], s[2]), s[3], s[4], s[5], s[6], s[7]) for s in head_specs]
    _add_organic_loft(
        bm, uv_layer, m_head, head_rings_world, seg=12, cap_start=True, cap_end=True,
        uv_u_range=(0.82, 0.98), uv_v_range=(0.0, 1.0), end_bulge=(0.03, 0.02),
    )

    # 3. Four articulated legs seamlessly tucked inside shoulders & hips (zero protruding cap seam!)
    for side in (-1.0, 1.0):
        st_f = stride * side
        st_h = -stride * side
        # Front leg: upper shoulder tucked inside ribcage (y = +/-0.15), flaring cleanly through forearm to knee/cannon
        front_j = [
            ((0.46 + st_f * 0.15, side * 0.15, 1.02), 0.155, 0.125),
            ((0.44 + st_f * 0.35, side * 0.21, 0.78), 0.125, 0.102),
            ((0.42 + st_f * 0.55, side * 0.22, 0.60), 0.092, 0.080),
            ((0.44 + st_f * 0.78, side * 0.215, 0.42), 0.064, 0.058),  # knee/carpus
            ((0.44 + st_f * 0.90, side * 0.210, 0.17), 0.046, 0.044),  # cannon bone
            ((0.45 + st_f,        side * 0.210, 0.12), 0.052, 0.048),  # fetlock nodule
            ((0.48 + st_f,        side * 0.210, 0.065), 0.048, 0.045),  # pastern
        ]
        _add_tapered_limb(bm, uv_layer, m_hide, front_j, seg=10, cap_start=False, cap_end=False, uv_u_range=(0.55, 0.72), uv_v_range=(0.35, 0.65))

        # Hind leg: broad muscular thigh tucked cleanly into pelvis (y = +/-0.16), stifle -> prominent hock -> cannon
        hind_j = [
            ((-0.68 + st_h * 0.15, side * 0.16, 1.08), 0.185, 0.135),
            ((-0.62 + st_h * 0.35, side * 0.23, 0.84), 0.150, 0.115),
            ((-0.60 + st_h * 0.50, side * 0.225, 0.68), 0.115, 0.090),  # stifle
            ((-0.78 + st_h * 0.72, side * 0.215, 0.46), 0.074, 0.060),  # prominent hock
            ((-0.77 + st_h * 0.90, side * 0.210, 0.17), 0.048, 0.044),  # hind cannon
            ((-0.75 + st_h,        side * 0.210, 0.12), 0.052, 0.048),  # fetlock
            ((-0.72 + st_h,        side * 0.210, 0.065), 0.048, 0.045),  # pastern
        ]
        _add_tapered_limb(bm, uv_layer, m_hide, hind_j, seg=10, cap_start=False, cap_end=False, uv_u_range=(0.15, 0.35), uv_v_range=(0.35, 0.65))

    # Subdivide main organic hull (torso, neck, head, legs) with 1 level of Catmull-Clark
    bm, uv_layer = _catmull_clark_bm(bm, uv_layer, levels=1)

    # 4. Crisp anatomical details added post-subdivision (hooves, broad moist muzzle, nostrils, eyes, ears, horns, udder, tail)
    for side in (-1.0, 1.0):
        st_f = stride * side
        st_h = -stride * side
        _add_cloven_hoof(bm, uv_layer, m_hoof, 0.495 + st_f, side * 0.210, 0.074, 0.068, 0.056)
        _add_cloven_hoof(bm, uv_layer, m_hoof, -0.705 + st_h, side * 0.210, 0.074, 0.068, 0.056)

    # Broad moist pebbled muzzle pad + recessed dark nostrils
    _add_uv_ellipsoid(bm, uv_layer, m_muzzle, hpt(0.415, 0.0, -0.135), (0.046, 0.098, 0.076), rot_euler=(0.0, 0.28, head_yaw), seg_u=12, seg_v=8)
    for side in (-1.0, 1.0):
        _add_uv_ellipsoid(bm, uv_layer, m_hoof, hpt(0.452, side * 0.044, -0.122), (0.014, 0.017, 0.020), rot_euler=(0.0, 0.2, head_yaw), seg_u=8, seg_v=6)
        # Glossy eyes recessed naturally under brow
        _add_uv_ellipsoid(bm, uv_layer, m_eye, hpt(0.145, side * 0.132, 0.038), (0.024, 0.016, 0.022), rot_euler=(0.0, 0.0, head_yaw), seg_u=10, seg_v=8)
        # Cupped bovine ears projecting horizontally outward & slightly forward from behind poll
        _add_sculpted_ear(
            bm, uv_layer, m_head, m_skin,
            hpt(0.03, side * 0.135, 0.105),
            length=0.22, width=0.115, thickness=0.020,
            yaw=head_yaw + side * 1.38, pitch=0.06, roll=side * 0.18, cup=0.38, droop=0.08,
        )
        # Short curved keratin horns
        h_j = [
            (hpt(0.05, side * 0.088, 0.165), 0.028, 0.028),
            (hpt(0.08, side * 0.155, 0.215), 0.022, 0.022),
            (hpt(0.13, side * 0.185, 0.255), 0.013, 0.013),
            (hpt(0.17, side * 0.185, 0.282), 0.004, 0.004),
        ]
        _add_tapered_limb(bm, uv_layer, m_horn, h_j, seg=8, cap_start=False, cap_end=True)

    # Udder (fuller on dairy Holstein, modest on brown beef cow) + 4 slim tapered teats
    u_sc = 1.0 if holstein else 0.65
    _add_uv_ellipsoid(bm, uv_layer, m_skin, (-0.42, 0.0, 0.64), (0.16 * u_sc, 0.13 * u_sc, 0.10 * u_sc), seg_u=12, seg_v=8)
    for tx in (-0.46, -0.37):
        for ty in (-0.055 * u_sc, 0.055 * u_sc):
            _add_tapered_limb(
                bm, uv_layer, m_skin,
                [((tx, ty, 0.58), 0.014 * u_sc, 0.014 * u_sc), ((tx, ty, 0.50 + 0.03 * (1.0 - u_sc)), 0.009 * u_sc, 0.009 * u_sc)],
                seg=6, cap_start=False, cap_end=True,
            )

    # Smooth hanging tail anchored inside rump + sculpted switch tuft
    sway = rng.uniform(-0.04, 0.04)
    tail_j = [
        ((-0.94, 0.0, 1.27), 0.034, 0.034),
        ((-1.06, 0.0, 1.24), 0.026, 0.026),
        ((-1.11, sway * 0.3, 1.02), 0.020, 0.020),
        ((-1.10, sway * 0.7, 0.76), 0.016, 0.016),
        ((-1.08, sway, 0.50), 0.013, 0.013),
    ]
    _add_tapered_limb(bm, uv_layer, m_hide, tail_j, seg=7, cap_start=False, cap_end=False)
    _add_uv_ellipsoid(bm, uv_layer, m_hoof, (-1.075, sway, 0.40), (0.032, 0.034, 0.105), seg_u=10, seg_v=8)

    return _finalize_organic_bm(bm, mats, name, coll)


def sheep(P, coll, name, seed):
    """Organic woolly sheep (~0.82 m at back, ~1.30 m long): unified sculpted fleece body with curly-lock displacement
    and KHR sheen, dark Suffolk face with drooping ears, thin articulated legs, and cloven hooves."""
    import bmesh

    rng = random.Random(seed)
    wool_m, face_m = _sheep_mats(seed)
    comm = _animal_common_mats()

    head_drop = rng.uniform(-0.06, 0.05)
    head_yaw = rng.uniform(-0.14, 0.14)
    ph1 = rng.uniform(0.0, math.tau)
    ph2 = rng.uniform(0.0, math.tau)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    mats = [wool_m, face_m, comm["hoof"], comm["eye"]]
    m_wool, m_face, m_hoof, m_eye = range(4)

    # 1. Unified plump woolly fleece torso + woolly neck collar (organic fleece lock displacement, NOT bubble spheres!)
    def fleece_disp(idx, t_long, a, x_e, y_l, z_l):
        amp = 0.016 * math.sin(math.pi * min(1.0, max(0.08, t_long)))
        d = amp * (
            0.55 * math.sin(t_long * 19.0 + ph1) * math.cos(a * 4.0 + ph2)
            + 0.45 * math.cos(t_long * 31.0 - a * 5.0 + ph2)
        )
        r_cur = max(math.hypot(y_l, z_l), 1e-4)
        sc = (r_cur + d) / r_cur
        return (x_e, y_l * sc, z_l * sc)

    wool_rings = [
        (-0.50, 0.0, 0.62, 0.17, 0.16, 0.19, -0.18, (0.05, 0.0, 0.0)),   # plump rounded woolly rump
        (-0.38, 0.0, 0.62, 0.28, 0.23, 0.27, -0.05, (0.05, 0.06, 0.0)),  # full hind fleece skirt
        (-0.16, 0.0, 0.61, 0.32, 0.25, 0.28, 0.00,  (0.04, 0.08, 0.0)),  # broad plump woolly barrel
        (0.08,  0.0, 0.61, 0.31, 0.24, 0.28, 0.00,  (0.04, 0.08, 0.0)),  # deep woolly chest
        (0.26,  0.0, 0.63, 0.26, 0.22, 0.24, 0.12,  (0.06, 0.04, 0.0)),  # woolly brisket / shoulder ruff
        (0.38,  0.0, 0.69 + head_drop * 0.4, 0.19, 0.18, 0.17, 0.28, (0.08, 0.0, 0.05)),  # wool neck collar
        (0.44,  0.0, 0.75 + head_drop * 0.7, 0.12, 0.12, 0.11, 0.40, (0.05, 0.0, 0.05)),  # collar rim
    ]
    _add_organic_loft(
        bm, uv_layer, m_wool, wool_rings, seg=14, cap_start=True, cap_end=True,
        uv_u_range=(0.0, 1.0), uv_v_range=(0.0, 1.0), profile_fn=fleece_disp, end_bulge=(0.05, 0.02),
    )

    # Short docked woolly tail hanging cleanly at rump
    _add_tapered_limb(
        bm, uv_layer, m_wool,
        [((-0.47, 0.0, 0.64), 0.058, 0.062), ((-0.54, 0.0, 0.54), 0.050, 0.052), ((-0.55, 0.0, 0.44), 0.034, 0.036)],
        seg=8, cap_start=False, cap_end=True,
    )

    # 2. Sculpted dark Suffolk ovine head (fuller cheeks, Roman nose bridge + soft muzzle)
    hy_c, hy_s = math.cos(head_yaw), math.sin(head_yaw)
    hx0, hz0 = 0.42, 0.76 + head_drop

    def hpt(dx, dy, dz):
        return (hx0 + dx * hy_c - dy * hy_s, dx * hy_s + dy * hy_c, hz0 + dz)

    head_specs = [
        (0.00, 0.0,  0.02, 0.092, 0.095, 0.088, 0.28, (0.05, 0.0, 0.08)),  # poll
        (0.08, 0.0,  0.03, 0.090, 0.092, 0.086, 0.42, (0.08, 0.0, 0.12)),  # brow / cheeks
        (0.16, 0.0, -0.01, 0.066, 0.068, 0.064, 0.54, (0.14, 0.05, 0.14)),  # Roman nose bridge
        (0.24, 0.0, -0.05, 0.050, 0.048, 0.050, 0.60, (0.05, 0.10, 0.08)),  # soft muzzle
    ]
    _add_organic_loft(
        bm, uv_layer, m_face,
        [(*hpt(s[0], s[1], s[2]), s[3], s[4], s[5], s[6], s[7]) for s in head_specs],
        seg=10, cap_start=True, cap_end=True, end_bulge=(0.02, 0.02),
    )

    # 3. Four thin articulated dark legs emerging cleanly from upper fleece chaps
    for side in (-1.0, 1.0):
        # Upper wool thigh/shoulder tufts tucked inside fleece skirt blending into slender legs
        _add_tapered_limb(
            bm, uv_layer, m_wool,
            [((0.20, side * 0.13, 0.50), 0.092, 0.082), ((0.20, side * 0.135, 0.36), 0.052, 0.048)],
            seg=8, cap_start=False, cap_end=True,
        )
        _add_tapered_limb(
            bm, uv_layer, m_wool,
            [((-0.28, side * 0.14, 0.52), 0.105, 0.088), ((-0.30, side * 0.14, 0.37), 0.056, 0.050)],
            seg=8, cap_start=False, cap_end=True,
        )
        # Slender dark front & hind lower legs
        f_j = [
            ((0.20,  side * 0.135, 0.42), 0.034, 0.030),
            ((0.205, side * 0.132, 0.26), 0.026, 0.024),  # knee
            ((0.205, side * 0.130, 0.09), 0.022, 0.021),  # cannon
            ((0.220, side * 0.130, 0.045), 0.024, 0.022),  # pastern
        ]
        _add_tapered_limb(bm, uv_layer, m_face, f_j, seg=8, cap_start=False, cap_end=False)
        h_j = [
            ((-0.29, side * 0.142, 0.44), 0.040, 0.034),
            ((-0.35, side * 0.138, 0.28), 0.029, 0.025),  # hock
            ((-0.34, side * 0.135, 0.09), 0.022, 0.021),  # cannon
            ((-0.32, side * 0.135, 0.045), 0.024, 0.022),  # pastern
        ]
        _add_tapered_limb(bm, uv_layer, m_face, h_j, seg=8, cap_start=False, cap_end=False)

    bm, uv_layer = _catmull_clark_bm(bm, uv_layer, levels=1)

    # 4. Woolly crown topknot cap, prominent drooping ears, glossy eyes, and delicate cloven hooves
    _add_uv_ellipsoid(bm, uv_layer, m_wool, hpt(0.03, 0.0, 0.102), (0.078, 0.086, 0.052), rot_euler=(0.0, 0.25, head_yaw), seg_u=12, seg_v=8)
    for side in (-1.0, 1.0):
        _add_cloven_hoof(bm, uv_layer, m_hoof, 0.226, side * 0.130, 0.048, 0.034, 0.028)
        _add_cloven_hoof(bm, uv_layer, m_hoof, -0.312, side * 0.135, 0.048, 0.034, 0.028)
        _add_uv_ellipsoid(bm, uv_layer, m_eye, hpt(0.10, side * 0.074, 0.038), (0.016, 0.012, 0.015), rot_euler=(0.0, 0.0, head_yaw), seg_u=8, seg_v=6)
        _add_sculpted_ear(
            bm, uv_layer, m_face, m_face,
            hpt(0.02, side * 0.078, 0.060),
            length=0.175, width=0.078, thickness=0.014,
            yaw=head_yaw + side * 1.48, pitch=0.38, roll=side * 0.28, cup=0.32, droop=0.25,
        )

    return _finalize_organic_bm(bm, mats, name, coll)


def pig(P, coll, name):
    """Organic sculpted farm hog (~0.80 m tall, ~1.56 m long): arched back, heavy jowls, conical snout with flat
    rimmed disc, floppy folded ears, articulated legs with split dark trotters, continuous connected curly tail,
    and baked mud-dusted pig skin texture."""
    import bmesh

    skin_m, snout_m = _pig_mats()
    comm = _animal_common_mats()

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    mats = [skin_m, snout_m, comm["hoof"], comm["eye"]]
    m_skin, m_snout, m_hoof, m_eye = range(4)

    # 1. Unified sculpted stocky hog body + heavy jowls + dished brow + broad upturned snout
    body_rings = [
        (-0.64, 0.0, 0.50, 0.16, 0.17, 0.19, -0.22, (0.05, 0.0, 0.0)),   # rounded hams rear
        (-0.48, 0.0, 0.51, 0.26, 0.27, 0.28, -0.06, (0.08, 0.06, 0.0)),  # deep full hams
        (-0.20, 0.0, 0.51, 0.28, 0.30, 0.29, 0.00,  (0.10, 0.10, 0.0)),  # arched loin & deep belly
        (0.10,  0.0, 0.51, 0.28, 0.29, 0.29, 0.00,  (0.10, 0.10, 0.0)),  # ribcage
        (0.32,  0.0, 0.52, 0.26, 0.26, 0.26, 0.08,  (0.12, 0.06, 0.0)),  # heavy muscular shoulders
        (0.46,  0.0, 0.54, 0.23, 0.23, 0.22, 0.16,  (0.10, 0.0, 0.04)),  # thick meaty jowls / neck
        (0.58,  0.0, 0.54, 0.175, 0.185, 0.165, 0.28, (0.08, 0.0, 0.10)),  # dished forehead / heavy cheeks
        (0.69,  0.0, 0.49, 0.108, 0.092, 0.092, 0.18, (0.0, 0.08, 0.06)),  # broad tapered snout bridge
        (0.76,  0.0, 0.48, 0.082, 0.068, 0.064, 0.10, (0.0, 0.10, 0.0)),   # snout tip collar
    ]
    _add_organic_loft(
        bm, uv_layer, m_skin, body_rings, seg=14, cap_start=True, cap_end=True,
        uv_u_range=(0.0, 1.0), uv_v_range=(0.0, 1.0), end_bulge=(0.045, 0.01),
    )

    # 2. Four sturdy porcine legs seamlessly tucked inside shoulders & hams
    for side in (-1.0, 1.0):
        f_j = [
            ((0.30, side * 0.105, 0.44), 0.115, 0.095),
            ((0.31, side * 0.140, 0.27), 0.072, 0.062),  # knee
            ((0.32, side * 0.138, 0.11), 0.046, 0.042),  # cannon
            ((0.34, side * 0.138, 0.05), 0.042, 0.038),  # pastern
        ]
        _add_tapered_limb(bm, uv_layer, m_skin, f_j, seg=9, cap_start=False, cap_end=False, uv_u_range=(0.6, 0.8), uv_v_range=(0.35, 0.65))
        h_j = [
            ((-0.38, side * 0.115, 0.46), 0.140, 0.105),
            ((-0.44, side * 0.148, 0.27), 0.074, 0.062),  # hock
            ((-0.42, side * 0.140, 0.11), 0.048, 0.043),  # cannon
            ((-0.39, side * 0.140, 0.05), 0.044, 0.040),  # pastern
        ]
        _add_tapered_limb(bm, uv_layer, m_skin, h_j, seg=9, cap_start=False, cap_end=False, uv_u_range=(0.1, 0.3), uv_v_range=(0.35, 0.65))

    bm, uv_layer = _catmull_clark_bm(bm, uv_layer, levels=1)

    # 3. Broad flat-rimmed cartilaginous snout disc + recessed nostrils + glossy eyes + floppy ears + trotters
    snout_rings = [
        (0.755, 0.0, 0.480, 0.080, 0.066, 0.062, 0.08, (0.0, 0.0, 0.0)),
        (0.790, 0.0, 0.482, 0.086, 0.070, 0.066, 0.04, (0.0, 0.0, 0.0)),
        (0.798, 0.0, 0.482, 0.070, 0.056, 0.054, 0.03, (0.0, 0.0, 0.0)),
    ]
    _add_organic_loft(bm, uv_layer, m_snout, snout_rings, seg=14, cap_start=False, cap_end=True, end_bulge=(0.0, 0.005))

    for side in (-1.0, 1.0):
        _add_cloven_hoof(bm, uv_layer, m_hoof, 0.352, side * 0.138, 0.058, 0.048, 0.038)
        _add_cloven_hoof(bm, uv_layer, m_hoof, -0.378, side * 0.140, 0.058, 0.048, 0.038)
        # Nostrils on snout disc
        _add_uv_ellipsoid(bm, uv_layer, m_hoof, (0.800, side * 0.030, 0.488), (0.009, 0.014, 0.018), seg_u=8, seg_v=6)
        # Small glossy eyes under brow
        _add_uv_ellipsoid(bm, uv_layer, m_eye, (0.595, side * 0.125, 0.585), (0.015, 0.012, 0.014), seg_u=8, seg_v=6)
        # Floppy folded porcine ears angling forward and outward over the brow
        _add_sculpted_ear(
            bm, uv_layer, m_skin, m_snout,
            (0.50, side * 0.118, 0.675),
            length=0.21, width=0.145, thickness=0.018,
            yaw=side * 0.48, pitch=0.34, roll=side * -0.45, cup=0.32, droop=0.30,
        )

    # 4. Continuous CONNECTED curly corkscrew tail emerging cleanly behind the upper rump (R55)
    tail_j = [((-0.60, 0.0, 0.58), 0.022, 0.022), ((-0.685, 0.0, 0.605), 0.017, 0.017)]
    n_curl = 20
    for i in range(n_curl + 1):
        t = i / n_curl
        ang = t * math.tau * 1.25  # 1.25 full spiral turns clearly proud of rump
        r_loop = 0.044 * (1.0 - 0.30 * t)
        tx = -0.735 - 0.095 * t + r_loop * 0.42 * math.sin(ang)
        ty = r_loop * math.sin(ang + 0.4)
        tz = 0.635 + r_loop * math.cos(ang) + 0.030 * t
        rad_t = 0.016 * (1.0 - 0.62 * t)
        tail_j.append(((tx, ty, tz), rad_t, rad_t))
    _add_tapered_limb(bm, uv_layer, m_skin, tail_j, seg=8, cap_start=False, cap_end=True)

    return _finalize_organic_bm(bm, mats, name, coll)


def chicken(P, coll, name, feather):
    """Real-scale (~0.35 m tall) sculpted hen with organic avian body + S-neck, folded sculpted side wings,
    fanned multi-feather tail, serrated red comb & wattles, curved beak, scaly legs, and 4-toed splayed feet on z=0."""
    import bmesh
    from mathutils import Euler, Vector

    plumage_m, comb_m, leg_m, beak_m = _chicken_mats(name, feather)
    comm = _animal_common_mats()

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    mats = [plumage_m, comb_m, leg_m, beak_m, comm["eye"], comm["hoof"]]
    m_feath, m_comb, m_leg, m_beak, m_eye, m_claw = range(6)

    # 1. Smooth organic avian body + graceful S-curved feathered neck + compact head (~0.35 m total height!)
    body_rings = [
        (-0.115, 0.0, 0.210, 0.034, 0.032, 0.036, -0.35, (0.05, 0.0, 0.0)),   # tail base rump
        (-0.075, 0.0, 0.175, 0.060, 0.052, 0.068, -0.15, (0.08, 0.05, 0.0)),  # saddle / rear body
        (-0.015, 0.0, 0.160, 0.072, 0.056, 0.078, 0.00,  (0.05, 0.06, 0.0)),  # broad keel / mid body
        (0.048,  0.0, 0.168, 0.066, 0.058, 0.072, 0.15,  (0.05, 0.04, 0.0)),  # full rounded breast
        (0.085,  0.0, 0.195, 0.046, 0.048, 0.048, 0.42,  (0.05, 0.0, 0.05)),  # chest / neck base
        (0.098,  0.0, 0.242, 0.030, 0.032, 0.032, 0.72,  (0.05, 0.0, 0.05)),  # mid S-neck
        (0.112,  0.0, 0.282, 0.026, 0.028, 0.026, 0.30,  (0.0, 0.0, 0.0)),    # head / cheeks
        (0.135,  0.0, 0.282, 0.016, 0.016, 0.016, 0.05,  (0.0, 0.0, 0.0)),    # face / beak base
    ]
    _add_organic_loft(
        bm, uv_layer, m_feath, body_rings, seg=12, cap_start=True, cap_end=True,
        uv_u_range=(0.0, 1.0), uv_v_range=(0.0, 1.0), end_bulge=(0.015, 0.008),
    )

    # 2. Folded contoured side wings (left & right, hugging flanks and tapering smoothly toward tail)
    for side in (-1.0, 1.0):
        wing_rings = [
            (0.055,  side * 0.056, 0.182, 0.016, 0.028, 0.026, 0.10, (0.0, 0.0, 0.0)),
            (0.015,  side * 0.070, 0.174, 0.020, 0.044, 0.042, 0.05, (0.0, 0.0, 0.0)),
            (-0.035, side * 0.066, 0.168, 0.016, 0.038, 0.036, -0.05, (0.0, 0.0, 0.0)),
            (-0.088, side * 0.046, 0.168, 0.009, 0.022, 0.018, -0.15, (0.0, 0.0, 0.0)),
            (-0.120, side * 0.030, 0.172, 0.004, 0.010, 0.008, -0.20, (0.0, 0.0, 0.0)),
        ]
        _add_organic_loft(
            bm, uv_layer, m_feath, wing_rings, seg=10, cap_start=True, cap_end=True,
            uv_u_range=(0.25, 0.78), uv_v_range=(0.1, 0.9), end_bulge=(0.012, 0.012),
        )
        # Feathered upper drumsticks (tibiotarsus)
        _add_tapered_limb(
            bm, uv_layer, m_feath,
            [((0.002, side * 0.036, 0.125), 0.026, 0.024), ((-0.004, side * 0.036, 0.078), 0.012, 0.011)],
            seg=8, cap_start=False, cap_end=True,
        )

    bm, uv_layer = _catmull_clark_bm(bm, uv_layer, levels=1)

    # 3. Fanned multi-feather tail (9 individual curved tapered overlapping feathers — NO solid box paddle!)
    n_tail = 9
    for i in range(n_tail):
        frac = -1.0 + 2.0 * (i / (n_tail - 1))  # -1..+1 left to right
        arch = 1.0 - 0.35 * (frac * frac)
        flen = 0.115 * arch + 0.028
        fw = 0.017
        # Arched inverted-V poultry tail fan
        base_p = Vector((-0.100, frac * 0.018, 0.205 + 0.014 * arch))
        dir_v = Vector((-0.78, frac * 0.28, 0.56 + 0.24 * arch)).normalized()
        side_v = Vector((0.0, math.cos(frac * 0.55), -math.sin(frac * 0.55) * 0.45)).normalized()
        thick_v = dir_v.cross(side_v).normalized()
        f_segs = 3
        v_l, v_m, v_r = [], [], []
        for j in range(f_segs + 1):
            t = j / f_segs
            droop_t = -0.020 * (t * t)
            c_p = base_p + dir_v * (flen * t) + Vector((0.0, 0.0, droop_t))
            w_t = fw * math.sin(math.pi * (0.18 + 0.78 * t))
            v_l.append(bm.verts.new(c_p - side_v * w_t))
            v_m.append(bm.verts.new(c_p + thick_v * 0.003))
            v_r.append(bm.verts.new(c_p + side_v * w_t))
        for j in range(f_segs):
            v0, v1 = j / f_segs, (j + 1) / f_segs
            f1 = bm.faces.new((v_l[j], v_m[j], v_m[j + 1], v_l[j + 1]))
            f2 = bm.faces.new((v_m[j], v_r[j], v_r[j + 1], v_m[j + 1]))
            for f, (u0, u1) in ((f1, (0.0, 0.5)), (f2, (0.5, 1.0))):
                f.material_index = m_feath
                f.smooth = True
                for lp, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                    lp[uv_layer].uv = uv

    # 4. Curved two-part beak, sculpted serrated fleshy red comb (~0.35 m peak), paired wattles, and glossy eyes
    _add_tapered_limb(
        bm, uv_layer, m_beak,
        [((0.132, 0.0, 0.282), 0.011, 0.010), ((0.152, 0.0, 0.280), 0.007, 0.006), ((0.172, 0.0, 0.272), 0.002, 0.0018)],
        seg=7, cap_start=False, cap_end=True,
    )
    _add_tapered_limb(
        bm, uv_layer, m_beak,
        [((0.132, 0.0, 0.273), 0.007, 0.007), ((0.158, 0.0, 0.271), 0.002, 0.002)],
        seg=6, cap_start=False, cap_end=True,
    )
    # Continuous serrated 5-point comb crest (max z ≈ 0.346 m!)
    comb_pts = [
        (0.088, 0.304, 0.011),
        (0.098, 0.314, 0.019),
        (0.108, 0.310, 0.015),
        (0.118, 0.322, 0.021),  # peak ≈ 0.345 m
        (0.128, 0.314, 0.015),
        (0.136, 0.315, 0.014),
        (0.142, 0.302, 0.007),
    ]
    comb_rings = [(cx, 0.0, cz, 0.0050, h_c, 0.013, 0.0, (0.3, 0.0, 0.0)) for cx, cz, h_c in comb_pts]
    _add_organic_loft(bm, uv_layer, m_comb, comb_rings, seg=8, cap_start=True, cap_end=True, end_bulge=(0.005, 0.004))

    for side in (-1.0, 1.0):
        # Paired hanging fleshy red wattles
        _add_uv_ellipsoid(bm, uv_layer, m_comb, (0.134, side * 0.009, 0.258), (0.010, 0.005, 0.017), seg_u=8, seg_v=6)
        # Glossy eyes seated cleanly in head contour
        _add_uv_ellipsoid(bm, uv_layer, m_eye, (0.126, side * 0.0195, 0.290), (0.0052, 0.0034, 0.0052), seg_u=8, seg_v=6)

        # 5. Articulated scaly yellow tarsi (shanks) + 4 splayed toes resting solidly on z = 0.0
        _add_tapered_limb(
            bm, uv_layer, m_leg,
            [((-0.004, side * 0.036, 0.084), 0.0075, 0.0070),
             ((-0.002, side * 0.036, 0.048), 0.0062, 0.0058),
             ((0.008,  side * 0.036, 0.008), 0.0068, 0.0065)],
            seg=7, cap_start=False, cap_end=True,
        )
        foot_c = Vector((0.008, side * 0.036, 0.0055))
        # 3 forward splayed toes (-32 deg, 0 deg, +32 deg) + 1 short rear hallux toe
        for toe_ang, toe_len in ((-0.54, 0.036), (0.0, 0.046), (0.54, 0.036), (math.pi, 0.020)):
            tc_a, ts_a = math.cos(toe_ang), math.sin(toe_ang)
            p1 = foot_c + Vector((tc_a * toe_len * 0.55, ts_a * toe_len * 0.55, -0.001))
            p2 = foot_c + Vector((tc_a * toe_len, ts_a * toe_len, -0.0025))
            _add_tapered_limb(
                bm, uv_layer, m_leg,
                [(foot_c, 0.0048, 0.0046), (p1, 0.0038, 0.0036), (p2, 0.0028, 0.0026)],
                seg=5, cap_start=False, cap_end=True,
            )
            # Tiny dark claw tip touching z = 0
            p3 = p2 + Vector((tc_a * 0.007, ts_a * 0.007, -0.0025))
            _add_tapered_limb(bm, uv_layer, m_claw, [(p2, 0.0024, 0.0022), (p3, 0.0008, 0.0008)], seg=4, cap_start=False, cap_end=True)

    return _finalize_organic_bm(bm, mats, f"Chicken {name}", coll)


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
    key = hashlib.sha256(f"rural51v4:{name}:{w}x{h}:{tile}:{coat:.2f}".encode("utf-8")).hexdigest()[:12]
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


# Real pressure-graded tension-rod elevations (metres) for the 14 m concrete stave silo:
# dense near base (0.36-0.50 m spacing where silage lateral pressure peaks), sparser near top (1.12-1.50 m).
_SILO_CONCRETE_Z_BOT = 0.48
_SILO_CONCRETE_Z_TOP = 14.00
_SILO_CONCRETE_HOOP_ZS = (
    0.68, 1.04, 1.40, 1.78, 2.18, 2.60, 3.06, 3.56,
    4.12, 4.74, 5.44, 6.22, 7.10, 8.08, 9.20, 10.45, 11.85, 13.35,
)


def _silo_concrete_mat():
    """Weathered grey precast concrete stave material with real stave joints, height-mapped weathering,
    CC0 scanned concrete grain, and organic rust drips directly beneath the pressure-graded steel hoops."""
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

    size = 1024
    # U wraps 2x seamlessly around the 2*pi*2.80 m circumference (8.796 m/tile);
    # V spans the full 13.52 m silo wall height (0.48..14.00 m) so rust drips align with exact hoop elevations.
    z_bot, z_top = _SILO_CONCRETE_Z_BOT, _SILO_CONCRETE_Z_TOP
    wall_h = z_top - z_bot
    tile = (math.tau * 2.80 / 2.0, wall_h)

    u = (np.arange(size, dtype=np.float32) + 0.5) / size
    v = (np.arange(size, dtype=np.float32) + 0.5) / size
    U, V = np.meshgrid(u, v)  # V=0 at top of silo (z=z_top), V=1 at bottom (z=z_bot)
    z_m = z_top - V * wall_h

    # Real precast concrete silo staves: ~0.26 m wide x ~0.75 m tall (10" x 30"), half-staggered
    cols, rows = 34, 18
    ru = U * cols
    ix = np.floor(ru).astype(np.int32) % cols
    rv = V * rows + (ix % 2) * 0.5
    iy = np.floor(rv).astype(np.int32) % rows
    fu = ru - np.floor(ru)
    fv = rv - np.floor(rv)

    # Subtle weathering irregularity along stave joint edges (crisp flat-faced precast staves, narrow mortar seams)
    edge_n = BAKE._tileable_fbm(size, base_freq=28, octaves=2, seed=109)
    ju_w = 0.036 + (edge_n - 0.5) * 0.014
    jv_w = 0.018 + (edge_n - 0.5) * 0.007
    du = np.minimum(fu, 1.0 - fu)
    dv_s = np.minimum(fv, 1.0 - fv)
    ju = np.clip((ju_w - du) / 0.018, 0.0, 1.0)
    jv = np.clip((jv_w - dv_s) / 0.010, 0.0, 1.0)
    joint = np.maximum(ju, jv)
    # Narrow micro-chamfer flanking each stave joint so staves stay flat-faced (not pillowed) while joints stay crisp
    bevel_u = np.clip((0.062 - du) / 0.026, 0.0, 1.0) * (1.0 - ju)
    bevel_v = np.clip((0.032 - dv_s) / 0.014, 0.0, 1.0) * (1.0 - jv)
    bevel = np.maximum(bevel_u, bevel_v)

    stave_var = BAKE._cell_hash(ix, iy, 107)
    stave_warm = BAKE._cell_hash(ix, iy, 139) - 0.5
    macro = BAKE._tileable_fbm(size, base_freq=4, octaves=3, seed=111)
    fine = BAKE._tileable_fbm(size, base_freq=24, octaves=3, seed=113)
    streak = BAKE._tileable_fbm(size, base_freq=10, octaves=3, seed=127, stretch=(5.0, 0.28))
    drip_n = BAKE._tileable_fbm(size, base_freq=18, octaves=3, seed=131, stretch=(6.5, 0.30))

    # Blend scanned CC0 brushed concrete (tiled 4x4 seamlessly across 1024x1024) for photographic concrete grain
    cc0 = BAKE._load_cc0_set("concrete", 256)
    cc0_lum = np.ones((size, size), dtype=np.float32)
    cc0_rough = np.full((size, size), 0.86, dtype=np.float32)
    cc0_ao = np.ones((size, size), dtype=np.float32)
    cc0_norm = None
    if cc0 is not None:
        if cc0["color"] is not None:
            c_tile = np.tile(cc0["color"], (4, 4, 1))
            lum = 0.2126 * c_tile[:, :, 0] + 0.7152 * c_tile[:, :, 1] + 0.0722 * c_tile[:, :, 2]
            cc0_lum = np.clip(lum / max(float(lum.mean()), 1e-4), 0.72, 1.28)
        if cc0["rough"] is not None:
            cc0_rough = np.tile(cc0["rough"], (4, 4))
        if cc0["ao"] is not None:
            cc0_ao = np.tile(cc0["ao"], (4, 4))
        if cc0["normal"] is not None:
            cc0_norm = np.tile(cc0["normal"], (4, 4, 1))

    # Height-dependent natural agricultural concrete weathering
    # 1) Rain-wash darkening & mineral grime streaking down from dome overhang (top 2.2 m)
    top_wash = np.exp(-np.maximum(0.0, z_top - z_m) / 1.45) * np.clip(0.45 + 0.85 * streak, 0.0, 1.0)
    # 2) Damp splash & darker aged concrete near base (bottom 3.0 m)
    bot_damp = np.exp(-np.maximum(0.0, z_m - z_bot) / 2.20) * np.clip(0.55 + 0.65 * macro, 0.0, 1.0)
    # 3) Subtle vertical silage-acid / mineral staining along scattered stave seams in lower half
    lower_mask = np.clip((7.5 - z_m) / 5.0, 0.0, 1.0)
    seam_stain = np.clip((streak - 0.56) * 2.4, 0.0, 1.0) * lower_mask * (0.35 + 0.65 * np.clip(ju + bevel_u * 0.7, 0.0, 1.0))

    # 4) Organic rust drips & oxidation stains directly below the REAL tension-rod heights
    rust_drip = np.zeros((size, size), dtype=np.float32)
    hoop_stain = np.zeros((size, size), dtype=np.float32)
    rng_r = np.random.default_rng(5103)
    for h_idx, zh in enumerate(_SILO_CONCRETE_HOOP_ZS):
        # Distance downward below hoop in metres (positive below hoop)
        dz_down = zh - z_m
        below = dz_down >= -0.015
        # Tight dark contact-oxidation line right under each steel rod
        hoop_stain += np.where(below, np.exp(-np.maximum(0.0, dz_down) / 0.045), 0.0) * 0.24
        # Continuous irregular rust wash weeping down from weathered rods (stronger on mid/lower hoops)
        h_strength = 0.62 + 0.38 * (1.0 - (zh - z_bot) / wall_h)
        wash_len = 0.28 + 0.38 * streak
        wash = np.where(below, np.exp(-np.maximum(0.0, dz_down) / wash_len), 0.0)
        wash *= np.clip((drip_n - 0.40) * 2.4, 0.0, 1.0) * 0.48 * h_strength
        rust_drip += wash
        # Discrete prominent rust drip plumes (e.g. under turnbuckles, corroded spots, stave joints)
        n_plumes = 8 if zh < 6.5 else 5
        for _ in range(n_plumes):
            u0 = float(rng_r.uniform(0.0, 1.0))
            w_u = float(rng_r.uniform(0.006, 0.018))
            d_len = float(rng_r.uniform(0.32, 1.05)) * (0.85 + 0.35 * h_strength)
            amp = float(rng_r.uniform(0.34, 0.74)) * h_strength
            # Periodic distance in U so plumes never clip at U=0/1 seam
            du_p = np.abs(((U - u0 + 0.5) % 1.0) - 0.5)
            # Slight downward taper + streak break-up
            taper = 1.0 + np.maximum(0.0, dz_down) * 0.65
            plume = np.where(
                below & (dz_down < d_len * 2.5),
                np.exp(-((du_p / (w_u * taper)) ** 2)) * np.exp(-np.maximum(0.0, dz_down) / d_len),
                0.0,
            )
            rust_drip += plume * amp * (0.62 + 0.52 * drip_n)

    rust_drip = np.clip(rust_drip, 0.0, 0.85)
    hoop_stain = np.clip(hoop_stain, 0.0, 0.55)

    # Physical weathered outdoor grey concrete palette (cool-neutral weathered Portland grey, NOT white!)
    base = np.array([0.275, 0.274, 0.266], dtype=np.float32).reshape(1, 1, 3)
    warm_shift = np.stack([stave_warm * 0.020, stave_warm * 0.009, -stave_warm * 0.017], axis=-1)
    mortar = np.array([0.140, 0.139, 0.134], dtype=np.float32).reshape(1, 1, 3)
    grime = np.array([0.130, 0.134, 0.124], dtype=np.float32).reshape(1, 1, 3)
    rust_col = np.array([0.22, 0.082, 0.032], dtype=np.float32).reshape(1, 1, 3)
    efflor = np.array([0.38, 0.375, 0.355], dtype=np.float32).reshape(1, 1, 3)

    # Combine per-stave variation, CC0 concrete grain, and subtle macro mottling
    tone = (0.87 + stave_var * 0.22) * (0.76 + 0.24 * cc0_lum) * (0.92 + fine * 0.14) * (0.92 + macro * 0.16)
    col = (base + warm_shift) * tone[:, :, None]

    # Apply weathering overlays
    grime_amt = np.clip(top_wash * 0.42 + bot_damp * 0.36 + hoop_stain * 0.30 + np.maximum(streak - 0.48, 0.0) * 0.28, 0.0, 0.65)
    col = col * (1.0 - grime_amt[:, :, None]) + grime * grime_amt[:, :, None]
    col = col * (1.0 - seam_stain[:, :, None] * 0.28) + efflor * (seam_stain[:, :, None] * 0.28)
    col = col * (1.0 - rust_drip[:, :, None] * 0.80) + rust_col * (rust_drip[:, :, None] * 0.80)
    col = col * (1.0 - joint[:, :, None] * 0.78) + mortar * (joint[:, :, None] * 0.78)

    ao = np.clip((0.82 + 0.18 * cc0_ao) * (1.0 - joint * 0.50 - bevel * 0.08 - hoop_stain * 0.20 - rust_drip * 0.14), 0.28, 1.0)
    col = np.clip(col * (0.78 + 0.22 * ao[:, :, None]), 0.035, 0.70)

    rough = np.clip(
        0.78 + (cc0_rough - 0.75) * 0.35 + (fine - 0.5) * 0.10 + joint * 0.11 + rust_drip * 0.08 + bot_damp * 0.04,
        0.68, 0.97,
    )
    metal = np.zeros((size, size), dtype=np.float32)

    # Flat-faced precast stave relief + RNM blend with scanned CC0 concrete micro-normals
    height = (1.0 - joint) * 0.0048 - bevel * 0.0010 + stave_var * 0.0010 + fine * 0.0014
    proc_norm = BAKE._height_to_normal(height, tile[0], tile[1], strength=1.10)
    if cc0_norm is not None:
        # Soften CC0 normal slightly so scanned grain complements stave joints without noisy sparkle
        cn = cc0_norm.copy()
        cn[:, :, 0] *= 0.45
        cn[:, :, 1] *= 0.45
        cn = cn / np.maximum(np.linalg.norm(cn, axis=-1, keepdims=True), 1e-5)
        normal = BAKE._blend_normals_rnm(proc_norm, cn)
    else:
        normal = proc_norm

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

    # 2) Irregular windrow spiral end face (1024x1024 mapped [0,1]x[0,1] onto circular bale end)
    # Real round-baler windrow ends have bold, irregular overlapping hay layers with strongly varying width,
    # deep broken dark folds that open/close/fork, tangled core, and bundled + loose cross-bridging straw stems.
    esize = 1024
    eu = (np.arange(esize, dtype=np.float32) + 0.5) / esize
    ev = (np.arange(esize, dtype=np.float32) + 0.5) / esize
    EU, EV = np.meshgrid(eu, ev)

    # Slightly off-center bale core (real round bales never roll mathematically centered)
    dx = (EU - 0.53) * 2.0
    dy = (EV - 0.48) * 2.0
    rad = np.sqrt(dx * dx + dy * dy)
    ang = np.arctan2(dy, dx)

    # Multi-scale organic domain warping & intermittency fields
    warp_lo = BAKE._tileable_fbm(esize, base_freq=3, octaves=3, seed=359)
    noise_e = BAKE._tileable_fbm(esize, base_freq=7, octaves=3, seed=367)
    noise_f = BAKE._tileable_fbm(esize, base_freq=22, octaves=3, seed=373)
    break_lo = BAKE._tileable_fbm(esize, base_freq=4, octaves=3, seed=379)
    break_hi = BAKE._tileable_fbm(esize, base_freq=10, octaves=2, seed=383)
    pocket_n = BAKE._tileable_fbm(esize, base_freq=8, octaves=3, seed=397)
    fork_mask_n = BAKE._tileable_fbm(esize, base_freq=5, octaves=2, seed=401)

    # Non-uniform radial layer density (monotone integral -> individual windrow layers vary ~2.8x in width!)
    r_lut = np.linspace(0.0, 1.35, 512, dtype=np.float32)
    layer_dens = (
        1.0
        + 0.52 * np.sin(r_lut * 11.2 + 0.5)
        + 0.36 * np.cos(r_lut * 19.5 - 1.4)
        + 0.24 * np.sin(r_lut * 29.0 + 2.2)
    )
    layer_dens = np.clip(layer_dens, 0.38, 2.15)
    cum_t = np.cumsum(layer_dens)
    cum_t = (cum_t - cum_t[0]) / max(float(cum_t[int(511 / 1.35)] - cum_t[0]), 1e-4) * 5.6

    # Strong organic radial bulge/pinch by angle + spatial domain warp so layers thicken & pinch organically
    r_distorted = np.clip(
        rad
        + 0.068 * np.cos(2.0 * ang + 0.4) * np.clip(rad, 0.0, 1.0)
        + 0.044 * np.sin(3.0 * ang - 1.0) * np.clip(rad, 0.0, 1.0)
        + 0.025 * np.cos(5.0 * ang + 1.7) * np.clip(rad, 0.0, 1.0)
        + (warp_lo - 0.5) * 0.19,
        0.0, 1.34,
    )
    turns_r = np.interp(r_distorted, r_lut, cum_t).astype(np.float32)

    # Primary irregular spiral + secondary splitting/forking fold so windrow layers visually tuck and branch
    sp_phase = turns_r - ang / math.tau + (warp_lo - 0.5) * 0.92 + (noise_e - 0.5) * 0.52
    sp_frac = sp_phase - np.floor(sp_phase)
    d_seam = np.minimum(sp_frac, 1.0 - sp_frac)

    # Genuine breaks: crevice drops cleanly to 0.0 across ~35% of each turn (no continuous pastry spiral!)
    break_field = break_lo * 0.64 + break_hi * 0.36
    gap_lin = np.clip((break_field - 0.34) / 0.32, 0.0, 1.0)
    gap_mask = gap_lin * np.sqrt(np.maximum(gap_lin, 1e-6)) * (gap_lin > 0.0)
    core_fade = np.clip((rad - 0.11) / 0.18, 0.0, 1.0)
    rim_fade = np.clip((1.05 - rad) / 0.13, 0.0, 1.0)

    # Spatially varying crevice width (tight pinch vs wide dark folded gap)
    seam_w = 0.065 + 0.145 * noise_e
    sp_seam = np.exp(-((d_seam / seam_w) ** 2)) * gap_mask * core_fade * rim_fade

    # Secondary tucked/forking sub-folds (appear only where fork_mask_n > 0.55)
    sp2_frac = (sp_phase + 0.48 + (noise_e - 0.5) * 0.25) % 1.0
    d_seam2 = np.minimum(sp2_frac, 1.0 - sp2_frac)
    fork_m = np.clip((fork_mask_n - 0.52) / 0.32, 0.0, 1.0)
    sp_fork = np.exp(-((d_seam2 / (0.06 + 0.09 * pocket_n)) ** 2)) * fork_m * core_fade * rim_fade * 0.72

    # Organic matted compression pockets + chaotic inner core folds (independent of main spiral)
    pock_lin = np.clip((0.38 - pocket_n) / 0.26, 0.0, 1.0)
    pockets = pock_lin * pock_lin * 0.65
    core_folds = (1.0 - core_fade) * np.clip((0.46 - noise_e) / 0.30, 0.0, 1.0) * 0.70

    crevice_base = np.clip(np.maximum(sp_seam, sp_fork) * 0.96 + pockets * 0.48 + core_folds * 0.65, 0.0, 0.96)

    # Asymmetric overlapping windrow ridge (pure organic noise + layer crown, no sine-wave fingerprint ripples)
    layer_crown = np.sin(np.clip(sp_frac, 0.0, 1.0) * math.pi) * (0.55 + 0.45 * warp_lo)
    micro_n = BAKE._tileable_fbm(esize, base_freq=48, octaves=2, seed=409)
    end_h = np.clip(
        (0.28 + 0.24 * layer_crown + 0.24 * noise_f + 0.14 * micro_n) * (1.0 - crevice_base * 0.78),
        0.04, 0.84,
    )

    # Rich golden/amber/olive/sun-bleached hay base (deep warm crevice shadows so windrow reads clearly from 3-10 m!)
    deep_shadow = np.array([0.085, 0.062, 0.024], dtype=np.float32).reshape(1, 1, 3)
    t_oe = np.clip((noise_e - 0.45) * 2.0, 0.0, 0.52)[:, :, None]
    t_be = np.clip((0.46 - warp_lo) * 1.9, 0.0, 0.46)[:, :, None]
    col_e = gold * (1.0 - t_oe - t_be) + olive * t_oe + bleached * t_be
    col_e = col_e * (0.56 + 0.58 * end_h[:, :, None])

    # Pass 1 & 2: Paint ~780 dense bundled windrow straw wisps (each bundle = 4-6 parallel flowing stalks)
    # BEFORE applying the deepest windrow crevices, so the fibrous hay lives INSIDE each rolled layer!
    rng_e = np.random.default_rng(5189)
    half_e = esize * 0.5
    cx_e = esize * 0.53
    cy_e = esize * 0.48
    stem_palette = np.array([
        [0.49, 0.37, 0.15],   # warm golden straw
        [0.58, 0.48, 0.22],   # sun-bleached pale straw
        [0.40, 0.30, 0.115],  # deep amber hay
        [0.33, 0.28, 0.125],  # dried olive grass
        [0.53, 0.43, 0.21],   # sunlit buff straw
    ], dtype=np.float32)

    def _paint_stems(count, r_lo, r_hi, ajit, l_lo, l_hi, h_lo, h_hi, thick_rng, smult, cross_frac, bundle_n, bridge_crevice):
        u_r = rng_e.uniform(0.0, 1.0, size=count)
        rrs = r_lo + (r_hi - r_lo) * np.sqrt(u_r)
        aas = rng_e.uniform(0.0, math.tau, size=count)
        is_cross = rng_e.uniform(0.0, 1.0, size=count) < cross_frac
        da_rand = rng_e.uniform(-ajit, ajit, size=count)
        da_cross = rng_e.uniform(-1.35, 1.35, size=count)
        slens = rng_e.integers(l_lo, l_hi + 1, size=count)
        curvs = rng_e.uniform(-0.007, 0.007, size=count)
        hvals = rng_e.uniform(h_lo, h_hi, size=count).astype(np.float32)
        p_idx = rng_e.integers(0, len(stem_palette), size=count)
        tones = rng_e.uniform(0.82, 1.16, size=count).astype(np.float32) * smult

        for k in range(count):
            rr = float(rrs[k])
            aa = float(aas[k])
            sx0 = cx_e + rr * half_e * math.cos(aa)
            sy0 = cy_e + rr * half_e * math.sin(aa)
            if rr < 0.17 or is_cross[k]:
                tang0 = aa + math.pi * 0.5 + float(da_cross[k])
            else:
                tang0 = aa + math.pi * 0.5 + float(da_rand[k])
            slen0 = int(slens[k])
            n_sub = int(rng_e.integers(bundle_n[0], bundle_n[1] + 1))
            base_col = stem_palette[p_idx[k]] * float(tones[k])
            ca0, sa0 = math.cos(tang0), math.sin(tang0)
            for bi in range(n_sub):
                lat = (bi - (n_sub - 1) * 0.5) * float(rng_e.uniform(2.2, 3.8))
                sx = sx0 + (-sa0) * lat + float(rng_e.uniform(-4.0, 4.0))
                sy = sy0 + ca0 * lat + float(rng_e.uniform(-4.0, 4.0))
                tang_a = tang0 + float(rng_e.uniform(-0.10, 0.10))
                ca, sa = math.cos(tang_a), math.sin(tang_a)
                slen = max(16, int(slen0 * float(rng_e.uniform(0.75, 1.15))))
                ts = np.arange(slen, dtype=np.float32) - (slen - 1) * 0.5
                curve = (0.0038 / max(rr, 0.24)) + float(curvs[k])
                bend = (ts * ts) * curve * 0.085
                xs = np.round(sx + ts * ca - bend * sa).astype(np.int32)
                ys = np.round(sy + ts * sa + bend * ca).astype(np.int32)
                valid = (xs >= 2) & (xs < esize - 2) & (ys >= 2) & (ys < esize - 2)
                xs, ys = xs[valid], ys[valid]
                if xs.size == 0:
                    continue
                hv = float(hvals[k]) * float(rng_e.uniform(0.90, 1.08))
                scol = base_col * float(rng_e.uniform(0.86, 1.12))
                taper_h = 0.85 + 0.15 * np.sin(np.linspace(0.15, math.pi - 0.15, xs.size, dtype=np.float32))
                hv_arr = hv * taper_h
                if not bridge_crevice:
                    # Keep layer-internal bundles recessed inside open crevices so windrow gaps stay crisp!
                    crev_here = crevice_base[ys, xs]
                    hv_arr = hv_arr * (1.0 - crev_here * 0.72)
                    scol_px = scol[None, :] * (1.0 - crev_here[:, None] * 0.72) + deep_shadow[0, 0][None, :] * (crev_here[:, None] * 0.72)
                else:
                    scol_px = np.broadcast_to(scol[None, :], (xs.size, 3))
                # Soft dark contact shadow 1-2 px beside each stalk
                ox, oy = int(round(-sa * 1.4)), int(round(ca * 1.4))
                col_e[ys + oy, xs + ox] *= 0.80
                thick = int(rng_e.integers(thick_rng[0], thick_rng[1] + 1))
                for dt in range(thick):
                    off = dt - (thick - 1) * 0.5
                    px_x = xs + int(round(off * (-sa)))
                    px_y = ys + int(round(off * ca))
                    mask = hv_arr >= end_h[px_y, px_x] - 0.08
                    if np.any(mask):
                        my, mx = px_y[mask], px_x[mask]
                        end_h[my, mx] = np.maximum(end_h[my, mx], hv_arr[mask])
                        blend = 0.78 if dt == 0 else 0.56
                        col_e[my, mx] = col_e[my, mx] * (1.0 - blend) + scol_px[mask] * blend

    # 1) Dense bundled hay layers covering 100% of the end face along the irregular rolled windrow
    _paint_stems(1350, 0.01, 1.04, 0.32, 38, 138, 0.40, 0.80, (2, 4), 0.96, 0.14, (4, 6), bridge_crevice=False)
    # 1b) Chaotic tangled core hay mass (rad < 0.26) so the center reads as real compressed hay, not a swirl
    _paint_stems(220, 0.00, 0.26, 1.35, 22, 68, 0.44, 0.82, (2, 3), 0.94, 0.85, (2, 4), bridge_crevice=False)

    # Apply strong shadowed windrow crevices & pockets onto the bundled mat so the irregular spiral reads clearly!
    col_e = col_e * (1.0 - crevice_base[:, :, None] * 0.76) + deep_shadow * (crevice_base[:, :, None] * 0.76)
    end_h = np.clip(end_h * (1.0 - crevice_base * 0.64), 0.03, 0.90)

    # 2) Loose surface & cross-cutting straw stems painted OVER the crevices (physically bridging breaks & fraying rim/core!)
    _paint_stems(620, 0.00, 1.05, 0.58, 30, 118, 0.58, 0.88, (2, 3), 1.05, 0.46, (1, 2), bridge_crevice=True)

    # Soft organic darkening in tangled core without a neat bullseye dot
    core_dim = 1.0 - 0.14 * np.exp(-(rad / 0.22) ** 2) * (0.45 + 0.55 * noise_e)
    col_e = col_e * core_dim[:, :, None]
    ao_e = np.clip((0.34 + 0.66 * end_h) * (1.0 - crevice_base * 0.36), 0.20, 1.0)
    col_e = np.clip(col_e, 0.036, 0.72)
    rough_e = np.clip(0.95 - end_h * 0.07, 0.83, 0.98)
    metal_e = np.zeros((esize, esize), dtype=np.float32)
    # Light 3x3 binomial anti-aliasing on heightfield before normal derivation to eliminate diagonal pixel-step jaggies
    h_x = 0.25 * np.roll(end_h, -1, axis=1) + 0.50 * end_h + 0.25 * np.roll(end_h, 1, axis=1)
    h_aa = 0.25 * np.roll(h_x, -1, axis=0) + 0.50 * h_x + 0.25 * np.roll(h_x, 1, axis=0)
    norm_e = BAKE._height_to_normal((0.40 * end_h + 0.60 * h_aa) * 0.018, 1.5, 1.5, strength=1.18)
    end_mat = _baked_pbr_mat(end_name, col_e, ao_e, rough_e, metal_e, norm_e, tile=(1.0, 1.0), normal_strength=0.95)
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
    base_m = mat("Silo Foundation", (0.28, 0.275, 0.26), rough=0.90, archetype="concrete", weathering=0.60)
    galv_m = mat("Silo Galvanized", (0.52, 0.54, 0.56), rough=0.40, metal=0.82, archetype="brushed_metal", weathering=0.32)
    chute_m = mat("Silo Chute Sheet", (0.48, 0.50, 0.52), rough=0.44, metal=0.78, archetype="corrugated_metal", weathering=0.48)
    band_m = mat("Silo Band", (0.38, 0.39, 0.40), rough=0.46, metal=0.78, archetype="painted_metal", weathering=0.35)
    hoop_m = mat("Silo Hoop Rod", (0.34, 0.31, 0.28), rough=0.60, metal=0.72, archetype="painted_metal", weathering=0.45)
    dome_m = mat("Silo Dome White", (0.68, 0.67, 0.65), rough=0.28, metal=0.05, coat=0.68, archetype="gelcoat", weathering=0.15) if blue else \
        mat("Silo Dome", (0.56, 0.58, 0.60), rough=0.36, metal=0.82, archetype="brushed_metal", weathering=0.28)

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
        _add_lathe(bm, uv_layer, mi(wall_m), [(R, _SILO_CONCRETE_Z_BOT), (R, H)], seg=seg, smooth_z=True)
        # 18 pressure-graded galvanized/weathered steel tension rods (~20 mm round rod profile, denser low / sparser high)
        for zh in _SILO_CONCRETE_HOOP_ZS:
            _add_lathe(
                bm, uv_layer, mi(hoop_m),
                [(R - 0.002, zh - 0.009), (R + 0.011, zh - 0.010), (R + 0.018, zh),
                 (R + 0.011, zh + 0.010), (R - 0.002, zh + 0.009)],
                seg=seg, smooth_z=True,
            )
            # Compact cast spreader / turnbuckle lug on front-right seam
            _add_box_direct(bm, uv_layer, mi(hoop_m), (R - 0.005, -0.042, zh - 0.028), (R + 0.048, 0.042, zh + 0.028))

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

    galv_out = mat("Trough Steel", (0.54, 0.56, 0.58), rough=0.40, metal=0.84, archetype="brushed_metal", weathering=0.32)
    galv_in = mat("Trough Interior", (0.32, 0.34, 0.33), rough=0.58, metal=0.72, archetype="painted_metal", weathering=0.40)
    algae_band = mat("Trough Waterline", (0.19, 0.23, 0.16), rough=0.82, metal=0.18, archetype="concrete", weathering=0.70)
    water_m = mat("Trough Water", (0.14, 0.27, 0.25), rough=0.03, coat=0.45, archetype="glass", transmission=0.90, ior=1.333)
    brass_m = mat("Trough Valve Brass", (0.56, 0.42, 0.18), rough=0.35, metal=0.88, archetype="brushed_metal", weathering=0.20)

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

    twine_yns = (-0.76, -0.46, -0.15, 0.15, 0.46, 0.76)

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
        # Subtle cinch groove where sisal twine compresses the hay wrap
        cinch = 0.0
        for ty in twine_yns:
            cinch += 0.0045 * math.exp(-((y_norm - ty) / 0.045) ** 2)
        rad = (R * haunch + irreg) * shoulder - cinch + r_extra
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

    # 2. Organic matted end faces on both ends (y = -L/2 and y = +L/2) — irregular lumpiness, no uniform rings
    n_er = 10
    for end_sign, outer_ring in ((-1.0, ax_rings[0]), (1.0, ax_rings[-1])):
        y_base = end_sign * (L * 0.5)
        end_rings = []
        ph = 0.0 if end_sign < 0 else 1.9
        # Slightly offset core matching the off-center texture core
        core_ox = 0.032 * R * (-1.0 if end_sign < 0 else 0.7)
        core_oz = -0.022 * R
        for rk in range(1, n_er):
            frac = rk / n_er
            ring = []
            for s in range(seg):
                theta = s * math.tau / seg
                ox, _, oz = bale_pt(theta, end_sign)
                ex = core_ox * (1.0 - frac) + ox * frac
                ez = (zc + core_oz) * (1.0 - frac) + oz * frac
                if ez < 0.005:
                    ez = 0.005
                # Irregular matted hay-chamber compression lumpiness (non-concentric, asymmetric)
                lump = (
                    0.011 * math.sin(2.0 * theta + frac * 3.4 + ph)
                    + 0.008 * math.cos(3.0 * theta - frac * 5.1 + ph * 1.3)
                    + 0.005 * math.sin(5.0 * theta + frac * 4.2 - ph)
                ) * frac * (1.0 - 0.35 * frac)
                core_dip = -0.026 * math.exp(-((frac / 0.24) ** 2))
                bulge = (1.0 - frac * frac) * 0.020 + lump + core_dip
                ey = y_base + end_sign * bulge
                ring.append(bm.verts.new((ex, ey, ez)))
            end_rings.append(ring)
        end_rings.append(outer_ring)
        center_v = bm.verts.new((core_ox, y_base - end_sign * 0.016, zc + core_oz))

        uv_rot = 0.0 if end_sign < 0 else 1.15
        c_ur, s_ur = math.cos(uv_rot), math.sin(uv_rot)

        def end_uv(co):
            ux = co.x / (R * 1.04)
            uz = (co.z - zc) / (R * 1.04)
            rx = ux * c_ur - uz * s_ur
            rz = ux * s_ur + uz * c_ur
            return (0.5 + 0.47 * rx, 0.5 + 0.47 * rz)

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
        # Concentric mesh topology carrying the irregular matted end relief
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

    # 3. Six taut sisal baling twine strands seated snugly around the slumped circumference
    for yn in twine_yns:
        t_pts = [bale_pt(s * math.tau / seg, yn, r_extra=0.005) for s in range(seg)]
        _add_tube_path(bm, uv_layer, m_twine, t_pts, radius=0.0055, seg=6, closed=True)

    # 4. Loose stray straw wisps around barrel shoulders/sides AND across both end faces
    rng = random.Random(6101)
    for _ in range(36):
        theta = rng.uniform(0.0, math.tau)
        yn = rng.uniform(-0.96, 0.96)
        px, py, pz = bale_pt(theta, yn, r_extra=-0.008)
        if pz < 0.16:
            continue
        nx, nz = math.cos(theta), math.sin(theta)
        tx, tz = -nz, nx
        wlen = rng.uniform(0.06, 0.15)
        ang_w = rng.uniform(-0.65, 0.65)
        dx = (nx * 0.42 + tx * math.cos(ang_w)) * wlen
        dy = math.sin(ang_w) * wlen * 0.85
        dz = (nz * 0.42 + tz * math.cos(ang_w)) * wlen
        w_w = rng.uniform(0.0045, 0.0075)
        v0 = bm.verts.new((px - tx * w_w, py - w_w, pz - tz * w_w))
        v1 = bm.verts.new((px + tx * w_w, py + w_w, pz + tz * w_w))
        v2 = bm.verts.new((px + dx, py + dy, max(0.03, pz + dz)))
        f = bm.faces.new((v0, v1, v2))
        f.material_index = m_side
        f.smooth = False
        u_s = rng.uniform(0.1, 0.9)
        for loop in f.loops:
            loop[uv_layer].uv = (u_s, 0.35)

    # Delicate 3D stray straw stems protruding around frayed end rims & hugging across end faces
    # (3-sided slender tubes so they never go pitch-black edge-on to sunlight!)
    for end_sign in (-1.0, 1.0):
        y_face = end_sign * (L * 0.5)
        for idx_w in range(38):
            # Bias 65% toward frayed outer rim (0.72..0.97 R) and 35% loosely across face/core
            if idx_w < 25:
                rr = rng.uniform(0.72, 0.96) * R
                out_y = end_sign * rng.uniform(0.014, 0.048)
            else:
                rr = math.sqrt(rng.uniform(0.02, 0.68)) * R
                out_y = end_sign * rng.uniform(0.005, 0.016)
            aa = rng.uniform(0.0, math.tau)
            px = rr * math.cos(aa)
            pz = zc + rr * math.sin(aa)
            if pz < 0.14:
                continue
            py = y_face + end_sign * rng.uniform(-0.004, 0.006)
            tang = aa + math.pi * 0.5 + rng.uniform(-0.95, 0.95)
            wlen = rng.uniform(0.07, 0.17)
            ca, sa = math.cos(tang), math.sin(tang)
            rad_drift = rng.uniform(-0.02, 0.045) if idx_w < 25 else rng.uniform(-0.02, 0.02)
            p0 = (px, py, pz)
            p1 = (px + ca * wlen * 0.52 + math.cos(aa) * rad_drift * 0.4,
                  py + out_y * 0.52,
                  max(0.03, pz + sa * wlen * 0.52 + math.sin(aa) * rad_drift * 0.4))
            p2 = (px + ca * wlen + math.cos(aa) * rad_drift,
                  py + out_y,
                  max(0.03, pz + sa * wlen + math.sin(aa) * rad_drift))
            _add_tube_path(bm, uv_layer, m_side, [p0, p1, p2], radius=rng.uniform(0.0022, 0.0036), seg=4, cap=True)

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
    """Geometry Nodes crop field generator (R11/R57/R58): tightened realistic planting density (corn ~0.27 m in-row,
    wheat ~0.34 m clumps), organic random lean & wheat wind-wave flow, and tilled furrow soil ridges with metric UVs."""
    ng = bpy.data.node_groups.get("GD Crop Rows") or bpy.data.node_groups.new("GD Crop Rows", "GeometryNodeTree")
    ng.nodes.clear()
    ng.interface.clear()
    t = G.Tree(ng)
    F, I = "NodeSocketFloat", "NodeSocketInt"
    G.add_inputs(ng, [("Size X", F, 60.0, 1.0, 1000.0), ("Size Y", F, 80.0, 1.0, 1000.0),
                      ("Row Spacing", F, 0.76, 0.1, 10.0), ("Plant Spacing", F, 0.27, 0.05, 10.0),
                      ("Jitter", F, 0.25, 0.0, 1.0), ("Height Min", F, 0.85, 0.1, 2.0), ("Height Max", F, 1.12, 0.1, 2.0),
                      ("Seed", I, 1, 0, 100000), ("Plants", "NodeSocketCollection"), ("Soil", "NodeSocketMaterial")])
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    g = t.node("NodeGroupInput").outputs

    # Distinguish row crops (corn: Row Spacing > 0.65 m) from broadcast/drilled grains (wheat: <= 0.65 m)
    is_row_crop = t.gt(g["Row Spacing"], 0.65)
    eff_ps = g["Plant Spacing"]
    eff_rs = g["Row Spacing"]

    nx = t.add(t.math("FLOOR", t.math("DIVIDE", g["Size X"], eff_ps)), 1)
    ny = t.add(t.math("FLOOR", t.math("DIVIDE", g["Size Y"], eff_rs)), 1)
    grid = t.node("GeometryNodeMeshGrid", {"Size X": g["Size X"], "Size Y": g["Size Y"], "Vertices X": nx, "Vertices Y": ny}).outputs[0]
    pts = t.node("GeometryNodeMeshToPoints", {"Mesh": grid}).outputs[0]

    # Tight cross-row jitter for tilled corn rows, broader organic scatter for seamless golden wheat meadows
    jx = t.mul(t.sub(t.rand(g["Seed"]), 0.5), t.mul(g["Jitter"], eff_ps))
    jy_amp = t.mix(is_row_crop, 0.05, 0.24)
    jy = t.mul(t.sub(t.rand(t.add(g["Seed"], 1)), 0.5), jy_amp)
    # Plant corn on top of raised tilled furrow hills (+0.04 m)
    jz = t.mix(is_row_crop, 0.045, 0.015)
    pts = t.node("GeometryNodeSetPosition", {"Geometry": pts, "Offset": t.xyz(jx, jy, jz)}).outputs[0]

    # Subtle natural stalk lean + gentle wind-wave ripple across wheat fields
    px, py, _ = t.sep(t.pos())
    wind_phase = t.add(t.mul(px, 0.28), t.mul(py, 0.19))
    wind_lean = t.mul(t.math("SINE", wind_phase), t.mix(is_row_crop, 0.018, 0.085))
    rx = t.add(t.mul(t.sub(t.rand(t.add(g["Seed"], 5)), 0.5), t.mix(is_row_crop, 0.11, 0.14)), wind_lean)
    ry = t.add(t.mul(t.sub(t.rand(t.add(g["Seed"], 6)), 0.5), t.mix(is_row_crop, 0.11, 0.14)), t.mul(wind_lean, 0.5))
    rz = t.mul(t.rand(t.add(g["Seed"], 4)), math.tau)

    kit = t.node("GeometryNodeCollectionInfo", {"Collection": g["Plants"], "Separate Children": True, "Reset Children": True}).outputs[0]
    h = t.fma(t.rand(t.add(g["Seed"], 2)), t.sub(g["Height Max"], g["Height Min"]), g["Height Min"])
    girth = t.fma(t.rand(t.add(g["Seed"], 7)), 0.24, 0.88)
    plants = t.node("GeometryNodeInstanceOnPoints", {
        "Points": pts, "Instance": kit, "Pick Instance": True,
        "Instance Index": t.rand(t.add(g["Seed"], 3), kind="INT", lo=0, hi=1000),
        "Rotation": t.xyz(rx, ry, rz),
        "Scale": t.xyz(t.mul(t.fma(h, 0.25, 0.75), girth), t.mul(t.fma(h, 0.25, 0.75), girth), h)}).outputs[0]

    # Tilled soil bed with raised cosine furrow ridges under corn rows & metric UVs
    soil_ny = t.mix(is_row_crop, t.add(t.mul(ny, 2), 1), 6)
    soil = t.node("GeometryNodeMeshGrid", {"Size X": g["Size X"], "Size Y": g["Size Y"], "Vertices X": 6, "Vertices Y": soil_ny}).outputs[0]
    spx, spy, _ = t.sep(t.pos())
    # Align furrow crest with plant rows (MeshGrid starts at -Size Y/2 and steps by Size Y/(ny-1))
    furrow_ang = t.mul(t.div(t.add(spy, t.mul(g["Size Y"], 0.5)), eff_rs), math.tau)
    furrow_h = t.mul(t.add(t.math("COSINE", furrow_ang), 1.0), t.mix(is_row_crop, 0.024, 0.005))
    soil = t.node("GeometryNodeSetPosition", {"Geometry": soil, "Offset": t.xyz(z=t.add(0.015, furrow_h))}).outputs[0]
    soil = t.store(soil, "UVMap", t.xyz(spx, spy, 0.0), kind="FLOAT2", domain="CORNER")
    soil = t.node("GeometryNodeSetShadeSmooth", {"Mesh": soil, "Shade Smooth": True}).outputs[0]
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
        spacing = (0.76, 0.27) if corn else (0.34, 0.34)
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
