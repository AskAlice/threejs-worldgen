"""Roads from curves: one Geometry Nodes group for avenues, winding subdivision streets, cul-de-sacs and country roads.

Each road is a poly-curve object with the "GD Road" modifier. The group sweeps profiled ribbons along the curve:
crowned asphalt, an optional raised median with rounded concrete curbs, raised sidewalks with rounded bullnose curbs
and gutter pans, feathered gravel shoulders, solid edge/median lines, trimmed dashed lane dividers, and an optional
open-mouth cul-de-sac bulb with smooth flared curb returns and a continuous rounded-curb sidewalk ring.

Every strip stores curve-aligned metre-scale UVs in `UVMap` (U = distance along the road in metres, V = across) and
uses GLB-safe baked PBR image textures (CC0 asphalt, concrete, gravel + procedural patches, tar cracks, panel joints,
worn thermoplastic paint, and feathered shoulder alpha) so everything survives a glTF/GLB export identically.

Plain-Python helpers smooth control points into polylines and sample them for lot layout.
"""

import hashlib
import json
import math
import os
import struct
import sys
import zlib

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bake as BAKE  # noqa: E402
import gd_building as G  # noqa: E402
import toon_kit as K  # noqa: E402

GROUP = "GD Road"
ROAD_BAKE_VERSION = 2

_road_mats_cache = {}


# ---- polylines ---------------------------------------------------------------------------------------------------------

def smooth(ctrl, step=2.0):
    """Catmull-Rom through 2D control points, resampled about every `step` metres."""
    pts = [ctrl[0]] + list(ctrl) + [ctrl[-1]]
    out = []
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = pts[i - 1], pts[i], pts[i + 1], pts[i + 2]
        n = max(2, int(math.dist(p1, p2) / step))
        for k in range(n):
            t = k / n
            t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2
                                    + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3) for j in range(2)))
    out.append(tuple(ctrl[-1]))
    return out


def length(pl):
    return sum(math.dist(pl[i], pl[i + 1]) for i in range(len(pl) - 1))


def sample(pl, d):
    """(point, unit tangent) at distance d along the polyline (clamped)."""
    for i in range(len(pl) - 1):
        seg = math.dist(pl[i], pl[i + 1])
        if d <= seg or i == len(pl) - 2:
            t = min(max(d / seg if seg else 0.0, 0.0), 1.0)
            a, b = pl[i], pl[i + 1]
            tx, ty = (b[0] - a[0]) / (seg or 1), (b[1] - a[1]) / (seg or 1)
            return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t), (tx, ty)
        d -= seg
    return pl[-1], (1.0, 0.0)


def distance_to(pl, p):
    best = float("inf")
    for i in range(len(pl) - 1):
        (ax, ay), (bx, by) = pl[i], pl[i + 1]
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy or 1e-9
        t = min(max(((p[0] - ax) * dx + (p[1] - ay) * dy) / L2, 0.0), 1.0)
        best = min(best, math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy))
    return best


def sub_polyline(pl, d0, d1):
    """Part of the polyline between distances d0 and d1."""
    out = [sample(pl, d0)[0]]
    acc = 0.0
    for i in range(len(pl) - 1):
        seg = math.dist(pl[i], pl[i + 1])
        if d0 < acc + seg < d1:
            out.append(pl[i + 1])
        acc += seg
    out.append(sample(pl, d1)[0])
    return out


# ---- GLB-safe baked road PBR materials ---------------------------------------------------------------------------------

def _write_png_rgba(path, arr_u8):
    """Write an (H, W, 4) uint8 RGBA array to an exact PNG file (no colour-space mangling)."""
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


def _tileable_fbm_rect(h, w, base_freq_u=4, base_freq_v=4, octaves=3, seed=17):
    """Seamless periodic 2D fBm noise on an (h, w) rectangular grid in [0, 1]."""
    rng = np.random.default_rng(seed)
    fy = np.fft.fftfreq(h, d=1.0 / h)[:, None]
    fx = np.fft.rfftfreq(w, d=1.0 / w)[None, :]
    rx = fx / max(float(base_freq_u), 0.5)
    ry = fy / max(float(base_freq_v), 0.5)
    r = np.sqrt(rx * rx + ry * ry)
    max_r = float(2 ** max(octaves, 1))
    amp = np.where((r >= 0.5) & (r <= max_r), 1.0 / np.maximum(r, 0.5) ** 1.35, 0.0).astype(np.float32)
    amp[0, 0] = 0.0
    phases = rng.uniform(0.0, 2.0 * math.pi, size=amp.shape).astype(np.float32)
    field = np.fft.irfft2(amp * (np.cos(phases) + 1j * np.sin(phases)), s=(h, w)).astype(np.float32)
    lo, hi = float(field.min()), float(field.max())
    if hi - lo < 1e-6:
        return np.full((h, w), 0.5, dtype=np.float32)
    return (field - lo) / (hi - lo)


def _tile_cc0(archetype, tile_size, rep_v, rep_u):
    """Load a CC0 PBR set at `tile_size` and tile it `(rep_v, rep_u)` times."""
    cc0 = BAKE._load_cc0_set(archetype, tile_size)
    if cc0 is None:
        return None
    out = {}
    for k in ("color", "normal", "ao", "rough", "metal"):
        arr = cc0.get(k)
        if arr is None:
            out[k] = None
        elif arr.ndim == 3:
            out[k] = np.tile(arr, (rep_v, rep_u, 1))
        else:
            out[k] = np.tile(arr, (rep_v, rep_u))
    return out


def _smoothstep(edge0, edge1, x):
    t = np.clip((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _bake_paths(kind, spec):
    digest = hashlib.sha256(json.dumps(spec, sort_keys=True).encode("utf-8")).hexdigest()[:12]
    stem = f"gd_road_{kind}_{digest}"
    return {
        "basecolor": os.path.join(BAKE.BAKED_DIR, f"{stem}_basecolor.png"),
        "orm": os.path.join(BAKE.BAKED_DIR, f"{stem}_orm.png"),
        "normal": os.path.join(BAKE.BAKED_DIR, f"{stem}_normal.png"),
    }


def _bake_road_asphalt():
    """Bake 12m x 12m worn road asphalt: CC0 aggregate, subtle patches, tar-sealed cracks, macro wear."""
    h = w = 1024
    tile_u = tile_v = 12.0
    spec = {"v": ROAD_BAKE_VERSION, "kind": "asphalt", "h": h, "w": w, "tile": [tile_u, tile_v]}
    paths = _bake_paths("asphalt", spec)
    if all(os.path.exists(p) for p in paths.values()):
        return paths, (tile_u, tile_v)

    # Tile 256px CC0 asphalt_02 scan 4x4 across 12m x 12m (exact 3.0m physical aggregate scale)
    cc0 = _tile_cc0("asphalt", 256, 4, 4)
    u = (np.arange(w, dtype=np.float32) + 0.5) / w
    v = 1.0 - (np.arange(h, dtype=np.float32) + 0.5) / h
    U, V = np.meshgrid(u, v)

    base_rgb = np.array((0.062, 0.065, 0.071), dtype=np.float32).reshape(1, 1, 3)
    if cc0 is not None and cc0["color"] is not None:
        scan = cc0["color"]
        lum = 0.2126 * scan[:, :, 0] + 0.7152 * scan[:, :, 1] + 0.0722 * scan[:, :, 2]
        mean_lum = float(np.maximum(np.mean(lum), 1e-4))
        val_ratio = np.clip(1.0 + (lum / mean_lum - 1.0) * 0.85, 0.54, 1.46)[:, :, None]
        base_lin = base_rgb * val_ratio
    else:
        g = _tileable_fbm_rect(h, w, 40, 40, 4, seed=101)
        base_lin = base_rgb * (0.84 + 0.32 * g)[:, :, None]

    # Fine mineral aggregate speckle + subtle non-repetitive macro weathering + soft longitudinal wear
    fine_grain = _tileable_fbm_rect(h, w, 64, 64, 3, seed=107)
    macro = _tileable_fbm_rect(h, w, 2, 2, 3, seed=109)
    wear_noise = _tileable_fbm_rect(h, w, 2, 4, 3, seed=113)
    wheel_track = (0.5 + 0.5 * np.cos((V * 6.0 + 0.12 * (wear_noise - 0.5)) * 2.0 * math.pi)) * (0.5 + 0.5 * wear_noise)
    base_lin = base_lin * (1.0 - 0.06 * wheel_track + 0.09 * (macro - 0.5) + 0.07 * (fine_grain - 0.5))[:, :, None]

    height = (fine_grain - 0.5) * 0.0014
    ao = cc0["ao"].copy() if (cc0 is not None and cc0["ao"] is not None) else np.ones((h, w), dtype=np.float32)
    ao = np.clip(ao, 0.35, 1.0)
    if cc0 is not None and cc0["rough"] is not None:
        sr = cc0["rough"]
        rough = 0.85 + (sr - float(np.mean(sr))) * 0.55
    else:
        rough = 0.85 + (fine_grain - 0.5) * 0.12
    rough = rough - 0.07 * wheel_track + (macro - 0.5) * 0.08

    # Subtle irregular asphalt repair patches (low contrast so they never tile like a grid from aerial views)
    wobble_u = (_tileable_fbm_rect(h, w, 5, 5, 2, seed=127) - 0.5) * 0.018
    wobble_v = (_tileable_fbm_rect(h, w, 5, 5, 2, seed=131) - 0.5) * 0.018
    patch_specs = (
        # Elongated utility trench patch
        (0.14, 0.42, 0.22, 0.31, 0.90, -0.06),
        # Soft weathered resurfaced patch
        (0.62, 0.82, 0.66, 0.78, 0.92, -0.05),
    )
    tar_mask = np.zeros((h, w), dtype=np.float32)
    for u0, u1, v0, v1, darken, dr in patch_specs:
        uw = U + wobble_u
        vw = V + wobble_v
        du = np.maximum(u0 - uw, uw - u1)
        dv = np.maximum(v0 - vw, vw - v1)
        sdf = np.maximum(du, dv)
        inside = _smoothstep(0.007, -0.009, sdf)
        seam = np.exp(-((sdf / 0.0024) ** 2))
        base_lin = base_lin * (1.0 - inside[:, :, None] * (1.0 - darken))
        rough = rough + inside * dr
        height = height + inside * 0.0014
        tar_mask = np.maximum(tar_mask, seam * 0.72)

    # Organic meandering tar-sealed cracks & fine hairline fissures (wrapped seamlessly across 12m)
    warp1 = (_tileable_fbm_rect(h, w, 3, 3, 3, seed=137) - 0.5) * 0.11
    warp2 = (_tileable_fbm_rect(h, w, 6, 6, 3, seed=149) - 0.5) * 0.07
    w_mod = 0.65 + 0.55 * _tileable_fbm_rect(h, w, 7, 7, 2, seed=157)
    crack_mask = np.zeros((h, w), dtype=np.float32)
    crack_halo = np.zeros((h, w), dtype=np.float32)

    def add_crack(dist_field, half_w, strength=1.0, active_mask=1.0):
        nonlocal crack_mask, crack_halo
        hw_var = half_w * w_mod
        c = _smoothstep(hw_var, hw_var * 0.22, dist_field) * strength * active_mask
        hl = _smoothstep(hw_var * 3.5, hw_var * 1.1, dist_field) * 0.42 * strength * active_mask
        crack_mask = np.maximum(crack_mask, c)
        crack_halo = np.maximum(crack_halo, hl)

    # Meandering partial longitudinal cracks
    c1 = np.abs(((V - (0.28 + 0.05 * np.sin(U * 2.0 * math.pi) + warp1)) + 0.5) % 1.0 - 0.5)
    c1_act = _smoothstep(0.06, 0.18, U) * _smoothstep(0.82, 0.68, U)
    add_crack(c1, 0.0021, 0.88, c1_act)

    c2 = np.abs(((V - (0.76 + 0.04 * np.cos(U * 4.0 * math.pi + 0.9) + warp2)) + 0.5) % 1.0 - 0.5)
    c2_act = _smoothstep(0.32, 0.44, U) * _smoothstep(0.95, 0.84, U)
    add_crack(c2, 0.0019, 0.82, c2_act)

    # Transverse thermal shrinkage cracks
    for u_pos, v_lo, v_hi in ((0.22, 0.42, 0.84), (0.58, 0.10, 0.52), (0.86, 0.34, 0.72)):
        dt = np.abs(((U - (u_pos + 0.03 * np.sin(V * 2.0 * math.pi + u_pos * 9.0) + warp2 * 0.65)) + 0.5) % 1.0 - 0.5)
        act = _smoothstep(v_lo - 0.05, v_lo + 0.04, V) * _smoothstep(v_hi + 0.05, v_hi - 0.04, V)
        add_crack(dt, 0.0018, 0.80, act)

    # Diagonal branch cracks
    cd1 = np.abs(((U + V * 0.80 - (0.74 + warp1 * 0.60)) + 0.5) % 1.0 - 0.5)
    add_crack(cd1, 0.0016, 0.72, _smoothstep(0.28, 0.38, U) * _smoothstep(0.62, 0.52, U))
    cd2 = np.abs(((U - V * 0.70 - (0.18 + warp2 * 0.55)) + 0.5) % 1.0 - 0.5)
    add_crack(cd2, 0.0015, 0.68, _smoothstep(0.45, 0.55, U) * _smoothstep(0.84, 0.74, U))

    # Apply dusty crack edges, recessed cracks, and glossy dark bitumen tar seals
    seal = np.maximum(tar_mask, crack_mask * 0.82)
    tar_col = np.array((0.034, 0.035, 0.037), dtype=np.float32).reshape(1, 1, 3)
    base_lin = base_lin * (1.0 + crack_halo[:, :, None] * 0.07)
    base_lin = base_lin * (1.0 - seal[:, :, None]) + tar_col * seal[:, :, None]
    ao = np.clip(ao * (1.0 - crack_mask * 0.42 - tar_mask * 0.22), 0.25, 1.0)
    height = height - crack_mask * 0.0040 + tar_mask * 0.0015
    rough = rough * (1.0 - seal) + 0.42 * seal + crack_mask * 0.14

    base_lin = np.clip(base_lin * (0.74 + 0.26 * ao[:, :, None]), 0.032, 0.87)
    rough = np.clip(rough, 0.30, 0.96)
    metal = np.zeros((h, w), dtype=np.float32)

    proc_n = BAKE._height_to_normal(height, tile_u, tile_v, strength=1.15)
    if cc0 is not None and cc0["normal"] is not None:
        sn = cc0["normal"].copy()
        sn[:, :, 0] *= 0.92
        sn[:, :, 1] *= 0.92
        sn /= np.maximum(np.linalg.norm(sn, axis=-1, keepdims=True), 1e-5)
        normal = BAKE._blend_normals_rnm(sn, proc_n)
    else:
        normal = proc_n

    BAKE._write_png_rgb(paths["basecolor"], np.clip(np.round(BAKE._linear_to_srgb(base_lin) * 255.0), 0, 255).astype(np.uint8))
    BAKE._write_png_rgb(paths["orm"], np.clip(np.round(np.stack([ao, rough, metal], axis=-1) * 255.0), 0, 255).astype(np.uint8))
    BAKE._write_png_rgb(paths["normal"], np.clip(np.round((normal * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8))
    return paths, (tile_u, tile_v)


def _bake_road_sidewalk():
    """Bake 6m x 3m concrete sidewalk panels: 1.5m x 1.5m slabs, control joints, tooled edges, broom finish."""
    h, w = 512, 1024
    tile_u, tile_v = 6.0, 3.0
    spec = {"v": ROAD_BAKE_VERSION, "kind": "sidewalk", "h": h, "w": w, "tile": [tile_u, tile_v]}
    paths = _bake_paths("sidewalk", spec)
    if all(os.path.exists(p) for p in paths.values()):
        return paths, (tile_u, tile_v)

    cc0 = _tile_cc0("concrete", 512, 1, 2)
    u = (np.arange(w, dtype=np.float32) + 0.5) / w
    v = 1.0 - (np.arange(h, dtype=np.float32) + 0.5) / h
    U, V = np.meshgrid(u, v)

    base_rgb = np.array((0.47, 0.455, 0.425), dtype=np.float32).reshape(1, 1, 3)
    if cc0 is not None and cc0["color"] is not None:
        scan = cc0["color"]
        lum = 0.2126 * scan[:, :, 0] + 0.7152 * scan[:, :, 1] + 0.0722 * scan[:, :, 2]
        mean_lum = float(np.maximum(np.mean(lum), 1e-4))
        val_ratio = np.clip(1.0 + (lum / mean_lum - 1.0) * 0.58, 0.65, 1.35)[:, :, None]
        base_lin = base_rgb * val_ratio
    else:
        g = _tileable_fbm_rect(h, w, 12, 6, 3, seed=211)
        base_lin = base_rgb * (0.90 + 0.20 * g)[:, :, None]

    # 4 slabs along U (1.5m each) x 2 rows across V (1.5m each)
    nu, nv = 4, 2
    ru, rv = U * nu, V * nv
    iu = np.floor(ru).astype(np.int32) % nu
    iv = np.floor(rv).astype(np.int32) % nv
    fu = ru - np.floor(ru)
    fv = rv - np.floor(rv)

    # Subtle per-slab variation so each poured panel reads individually
    sh = BAKE._cell_hash(iu, iv, seed=223)
    sh2 = BAKE._cell_hash(iu + 17, iv + 31, seed=227)
    slab_tone = 0.935 + sh * 0.13
    warmth = (sh2 - 0.5) * 0.04
    base_lin = base_lin * slab_tone[:, :, None]
    base_lin[:, :, 0] *= (1.0 + warmth)
    base_lin[:, :, 2] *= (1.0 - warmth)

    # Transverse & longitudinal scored control joints (~1.8cm wide) + 7cm smooth tooled picture-frame border
    edge_u = np.minimum(fu, 1.0 - fu)  # in [0, 0.5] of 1.5m
    edge_v = np.minimum(fv, 1.0 - fv)
    jw = 0.0085  # ~1.3cm half-width -> crisp visible control joint
    ju = _smoothstep(jw, jw * 0.35, edge_u)
    jv = _smoothstep(jw, jw * 0.35, edge_v)
    joint = np.maximum(ju, jv)
    border = np.maximum(_smoothstep(0.055, 0.032, edge_u), _smoothstep(0.055, 0.032, edge_v)) * (1.0 - joint)

    # Fine transverse broom-finish striations across each slab (suppressed inside smooth tooled border)
    broom = _tileable_fbm_rect(h, w, 80, 6, 2, seed=229)
    weath = _tileable_fbm_rect(h, w, 6, 3, 3, seed=233)
    broom_h = (broom - 0.5) * 0.0009 * (1.0 - border * 0.8) * (1.0 - joint)

    # Joint grime + subtle concrete blotch weathering
    grime = _smoothstep(0.035, 0.0, np.minimum(edge_u, edge_v)) * (0.4 + 0.6 * weath)
    base_lin = base_lin * (1.0 - joint[:, :, None] * 0.48 - grime[:, :, None] * 0.12 + border[:, :, None] * 0.025)
    base_lin = base_lin * (0.94 + 0.12 * weath)[:, :, None]

    height = broom_h - joint * 0.0055 + border * 0.0005
    ao = cc0["ao"].copy() if (cc0 is not None and cc0["ao"] is not None) else np.ones((h, w), dtype=np.float32)
    ao = np.clip(ao * (1.0 - joint * 0.48 - grime * 0.12), 0.25, 1.0)
    if cc0 is not None and cc0["rough"] is not None:
        sr = cc0["rough"]
        rough = 0.80 + (sr - float(np.mean(sr))) * 0.45
    else:
        rough = np.full((h, w), 0.80, dtype=np.float32)
    rough = rough + (sh2 - 0.5) * 0.06 + joint * 0.14 - border * 0.06 + (weath - 0.5) * 0.06

    base_lin = np.clip(base_lin * (0.76 + 0.24 * ao[:, :, None]), 0.032, 0.87)
    rough = np.clip(rough, 0.35, 0.96)
    metal = np.zeros((h, w), dtype=np.float32)

    proc_n = BAKE._height_to_normal(height, tile_u, tile_v, strength=1.0)
    if cc0 is not None and cc0["normal"] is not None:
        sn = cc0["normal"].copy()
        sn[:, :, 0] *= 0.60
        sn[:, :, 1] *= 0.60
        sn /= np.maximum(np.linalg.norm(sn, axis=-1, keepdims=True), 1e-5)
        normal = BAKE._blend_normals_rnm(sn, proc_n)
    else:
        normal = proc_n

    BAKE._write_png_rgb(paths["basecolor"], np.clip(np.round(BAKE._linear_to_srgb(base_lin) * 255.0), 0, 255).astype(np.uint8))
    BAKE._write_png_rgb(paths["orm"], np.clip(np.round(np.stack([ao, rough, metal], axis=-1) * 255.0), 0, 255).astype(np.uint8))
    BAKE._write_png_rgb(paths["normal"], np.clip(np.round((normal * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8))
    return paths, (tile_u, tile_v)


def _bake_road_shoulder():
    """Bake 4m x full-width feathered gravel shoulder: CC0 gravel with organic pebble-guided alpha fade."""
    h, w = 512, 1024
    tile_u, tile_v = 4.0, 1.0
    spec = {"v": ROAD_BAKE_VERSION, "kind": "shoulder_gravel", "h": h, "w": w, "tile": [tile_u, tile_v]}
    paths = _bake_paths("shoulder", spec)
    if all(os.path.exists(p) for p in paths.values()):
        return paths, (tile_u, tile_v)

    cc0 = _tile_cc0("gravel", 512, 1, 2)
    u = (np.arange(w, dtype=np.float32) + 0.5) / w
    # Top-down array: row 0 is UV V=1.0 (outer feathered edge), row h-1 is UV V=0.0 (inner road edge).
    v = 1.0 - (np.arange(h, dtype=np.float32) + 0.5) / h
    U, V = np.meshgrid(u, v)

    base_rgb = np.array((0.29, 0.27, 0.23), dtype=np.float32).reshape(1, 1, 3)
    if cc0 is not None and cc0["color"] is not None:
        scan = cc0["color"]
        lum = 0.2126 * scan[:, :, 0] + 0.7152 * scan[:, :, 1] + 0.0722 * scan[:, :, 2]
        mean_lum = float(np.maximum(np.mean(lum), 1e-4))
        val_ratio = np.clip(1.0 + (lum / mean_lum - 1.0) * 0.82, 0.52, 1.48)[:, :, None]
        scan_norm = scan / np.maximum(lum[:, :, None], 1e-4)
        mean_chroma = np.mean(scan_norm, axis=(0, 1), keepdims=True)
        chroma = np.clip(1.0 + (scan_norm - mean_chroma) * 0.38, 0.75, 1.25)
        base_lin = base_rgb * val_ratio * chroma
        pebble = np.clip((lum - float(np.percentile(lum, 15))) / max(float(np.percentile(lum, 85) - np.percentile(lum, 15)), 1e-4), 0.0, 1.0)
    else:
        pebble = _tileable_fbm_rect(h, w, 32, 16, 3, seed=307)
        base_lin = base_rgb * (0.75 + 0.5 * pebble)[:, :, None]

    # Subtle darkening right along road edge (compacted dust) and earthy transition toward outer verge
    inner_dust = _smoothstep(0.16, 0.0, V)
    outer_earth = _smoothstep(0.48, 0.88, V)
    earth_rgb = np.array((0.18, 0.16, 0.11), dtype=np.float32).reshape(1, 1, 3)
    base_lin = base_lin * (1.0 - 0.14 * inner_dust[:, :, None])
    base_lin = base_lin * (1.0 - 0.38 * outer_earth[:, :, None]) + earth_rgb * (0.38 * outer_earth[:, :, None])

    # Organic ragged gravel feathering along outer edge (tileable in U, zero wrap-bleed at V >= 0.91)
    wave_lo = (0.5 * np.sin(U * 2.0 * math.pi + 0.4) + 0.35 * np.cos(U * 4.0 * math.pi - 1.1)
               + 0.15 * np.sin(U * 6.0 * math.pi + 2.3))
    n_mid = _tileable_fbm_rect(h, w, 8, 4, 3, seed=311) - 0.5
    n_hi = _tileable_fbm_rect(h, w, 24, 12, 2, seed=313) - 0.5
    edge_v = 0.68 + 0.08 * wave_lo + 0.14 * n_mid + 0.07 * n_hi + 0.09 * (pebble - 0.5)
    alpha = _smoothstep(edge_v + 0.12, edge_v - 0.08, V)
    # Hard safety envelope so V >= 0.91 is 100% transparent (prevents REPEAT wrap-bleed at V=0.96)
    alpha = alpha * _smoothstep(0.91, 0.82, V)
    # Keep inner edge strictly opaque
    alpha = np.where(V < 0.28, 1.0, alpha)

    ao = cc0["ao"].copy() if (cc0 is not None and cc0["ao"] is not None) else np.ones((h, w), dtype=np.float32)
    ao = np.clip(ao, 0.30, 1.0)
    if cc0 is not None and cc0["rough"] is not None:
        sr = cc0["rough"]
        rough = 0.92 + (sr - float(np.mean(sr))) * 0.45
    else:
        rough = 0.92 + (pebble - 0.5) * 0.08
    rough = np.clip(rough, 0.72, 0.98)
    metal = np.zeros((h, w), dtype=np.float32)

    base_lin = np.clip(base_lin * (0.74 + 0.26 * ao[:, :, None]), 0.032, 0.87)
    rgb_u8 = np.clip(np.round(BAKE._linear_to_srgb(base_lin) * 255.0), 0, 255).astype(np.uint8)
    a_u8 = np.clip(np.round(alpha * 255.0), 0, 255).astype(np.uint8)
    rgba_u8 = np.concatenate([rgb_u8, a_u8[:, :, None]], axis=-1)

    if cc0 is not None and cc0["normal"] is not None:
        normal = cc0["normal"].copy()
    else:
        normal = BAKE._height_to_normal(pebble * 0.008, tile_u, 1.6, strength=1.0)

    _write_png_rgba(paths["basecolor"], rgba_u8)
    BAKE._write_png_rgb(paths["orm"], np.clip(np.round(np.stack([ao, rough, metal], axis=-1) * 255.0), 0, 255).astype(np.uint8))
    BAKE._write_png_rgb(paths["normal"], np.clip(np.round((normal * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8))
    return paths, (tile_u, tile_v)


def _bake_road_paint(kind, rgb, seed):
    """Bake 3m x 0.4m weathered thermoplastic road paint over asphalt aggregate."""
    h, w = 256, 512
    tile_u, tile_v = 3.0, 0.4
    spec = {"v": ROAD_BAKE_VERSION, "kind": f"paint_{kind}", "rgb": list(rgb), "h": h, "w": w}
    paths = _bake_paths(f"paint_{kind}", spec)
    if all(os.path.exists(p) for p in paths.values()):
        return paths, (tile_u, tile_v)

    cc0 = BAKE._load_cc0_set("asphalt", 512)
    # Crop 256x512 band of asphalt aggregate for micro-grain and normal bleed-through
    agg_n = cc0["normal"][:h, :w].copy() if (cc0 is not None and cc0["normal"] is not None) else None
    agg_ao = cc0["ao"][:h, :w].copy() if (cc0 is not None and cc0["ao"] is not None) else np.ones((h, w), dtype=np.float32)

    wear = _tileable_fbm_rect(h, w, 6, 3, 3, seed=seed)
    chips = _tileable_fbm_rect(h, w, 28, 14, 3, seed=seed + 11)
    streaks = _tileable_fbm_rect(h, w, 2, 12, 2, seed=seed + 23)

    # Subtle micro-chipped flecks where dark asphalt shows through (~12% area) + tire scuffing
    chip_mask = _smoothstep(0.73, 0.84, chips * 0.72 + wear * 0.28) * 0.82
    scuff = 0.08 * (streaks - 0.5) + 0.07 * (wear - 0.5)

    paint_rgb = np.array(rgb, dtype=np.float32).reshape(1, 1, 3)
    asph_rgb = np.array((0.060, 0.063, 0.069), dtype=np.float32).reshape(1, 1, 3)
    base_lin = paint_rgb * (1.0 - scuff)[:, :, None]
    base_lin = base_lin * (1.0 - chip_mask[:, :, None]) + asph_rgb * chip_mask[:, :, None]
    ao = np.clip(0.82 + 0.18 * agg_ao, 0.45, 1.0)
    base_lin = np.clip(base_lin * (0.85 + 0.15 * ao[:, :, None]), 0.032, 0.87)

    rough = np.clip(0.56 + (wear - 0.5) * 0.14 + chip_mask * 0.28, 0.38, 0.94)
    metal = np.zeros((h, w), dtype=np.float32)

    if agg_n is not None:
        agg_n[:, :, 0] *= 0.45
        agg_n[:, :, 1] *= 0.45
        agg_n /= np.maximum(np.linalg.norm(agg_n, axis=-1, keepdims=True), 1e-5)
        normal = agg_n
    else:
        normal = BAKE._height_to_normal(chips * 0.001, tile_u, tile_v, strength=0.6)

    BAKE._write_png_rgb(paths["basecolor"], np.clip(np.round(BAKE._linear_to_srgb(base_lin) * 255.0), 0, 255).astype(np.uint8))
    BAKE._write_png_rgb(paths["orm"], np.clip(np.round(np.stack([ao, rough, metal], axis=-1) * 255.0), 0, 255).astype(np.uint8))
    BAKE._write_png_rgb(paths["normal"], np.clip(np.round((normal * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8))
    return paths, (tile_u, tile_v)


def _build_road_pbr_mat(mat_name, paths, tile, normal_strength=0.80, alpha_blend=False):
    """Build a 1:1 glTF-exportable Principled BSDF material from baked PNG maps."""
    cached = _road_mats_cache.get(mat_name)
    if cached is not None:
        try:
            if cached.name in bpy.data.materials:
                return cached
        except ReferenceError:
            pass
        _road_mats_cache.pop(mat_name, None)

    existing = bpy.data.materials.get(mat_name)
    if existing is not None:
        _road_mats_cache[mat_name] = existing
        return existing

    tile_u, tile_v = tile
    m = bpy.data.materials.new(mat_name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (620, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (300, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tc = nt.nodes.new("ShaderNodeTexCoord")
    tc.location = (-760, 0)
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.location = (-540, 0)
    mp.inputs["Scale"].default_value = (1.0 / max(tile_u, 1e-3), 1.0 / max(tile_v, 1e-3), 1.0)
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])

    tex_col = nt.nodes.new("ShaderNodeTexImage")
    tex_col.name = "BaseColorTex"
    tex_col.location = (-240, 260)
    tex_col.image = K._load_baked_image(paths["basecolor"], "sRGB")
    nt.links.new(mp.outputs["Vector"], tex_col.inputs["Vector"])
    nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])
    if alpha_blend:
        nt.links.new(tex_col.outputs["Alpha"], bsdf.inputs["Alpha"])
        if hasattr(m, "surface_render_method"):
            m.surface_render_method = "BLENDED"
        if hasattr(m, "blend_method"):
            m.blend_method = "BLEND"

    tex_orm = nt.nodes.new("ShaderNodeTexImage")
    tex_orm.name = "ORMTex"
    tex_orm.location = (-240, -20)
    tex_orm.image = K._load_baked_image(paths["orm"], "Non-Color")
    nt.links.new(mp.outputs["Vector"], tex_orm.inputs["Vector"])

    sep = nt.nodes.new("ShaderNodeSeparateColor")
    sep.mode = "RGB"
    sep.location = (40, -20)
    nt.links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    gltf_out = nt.nodes.new("ShaderNodeGroup")
    gltf_out.node_tree = K._get_gltf_output_group()
    gltf_out.location = (300, -340)
    nt.links.new(sep.outputs["Red"], gltf_out.inputs["Occlusion"])

    tex_nor = nt.nodes.new("ShaderNodeTexImage")
    tex_nor.name = "NormalTex"
    tex_nor.location = (-240, -300)
    tex_nor.image = K._load_baked_image(paths["normal"], "Non-Color")
    nt.links.new(mp.outputs["Vector"], tex_nor.inputs["Vector"])

    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.space = "TANGENT"
    nmap.location = (40, -300)
    nmap.inputs["Strength"].default_value = normal_strength
    nt.links.new(tex_nor.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["IOR"].default_value = 1.45
    bsdf.inputs["Emission Strength"].default_value = 0.0

    _road_mats_cache[mat_name] = m
    return m


def _upgrade_road_materials(mats):
    """Upgrade standard road materials to specialized baked PBR road surfaces while preserving custom overrides."""
    out = dict(mats)
    if out.get("asphalt") is not None and out["asphalt"].name == "Asphalt":
        p, tile = _bake_road_asphalt()
        out["asphalt"] = _build_road_pbr_mat("GD Road Asphalt", p, tile, normal_strength=0.85)
    if out.get("sidewalk") is not None and out["sidewalk"].name == "Sidewalk":
        p, tile = _bake_road_sidewalk()
        out["sidewalk"] = _build_road_pbr_mat("GD Road Sidewalk", p, tile, normal_strength=0.80)
    if out.get("shoulder") is not None and out["shoulder"].name == "Road Shoulder Gravel":
        p, tile = _bake_road_shoulder()
        out["shoulder"] = _build_road_pbr_mat("GD Road Shoulder Gravel", p, tile, normal_strength=0.95, alpha_blend=True)
    if out.get("white") is not None and out["white"].name == "Paint White":
        p, tile = _bake_road_paint("white", (0.68, 0.67, 0.63), seed=401)
        out["white"] = _build_road_pbr_mat("GD Road Paint White", p, tile, normal_strength=0.45)
    if out.get("yellow") is not None and out["yellow"].name == "Paint Yellow":
        p, tile = _bake_road_paint("yellow", (0.60, 0.43, 0.08), seed=409)
        out["yellow"] = _build_road_pbr_mat("GD Road Paint Yellow", p, tile, normal_strength=0.45)
    return out


# ---- modular Geometry Nodes sub-groups ---------------------------------------------------------------------------------

def _fresh_group(name):
    ng = bpy.data.node_groups.get(name) or bpy.data.node_groups.new(name, "GeometryNodeTree")
    ng.nodes.clear()
    ng.interface.clear()
    return ng


def _profile_curve_nodes(t, pts):
    """Parametric polyline profile in XY (x across road, -z into profile +y for Z-Up normals)."""
    line = t.node("GeometryNodeCurvePrimitiveLine", {"Start": (0, 0, 0), "End": (1, 0, 0)}).outputs[0]
    line = t.node("GeometryNodeResampleCurve", {"Curve": line, "Mode": "Count", "Count": len(pts)}).outputs[0]
    idx = t.node("GeometryNodeInputIndex").outputs[0]
    xs = t.switch(idx, [p[0] for p in pts])
    zs = t.switch(idx, [p[1] for p in pts])
    pos = t.xyz(xs, t.mul(zs, -1.0), 0.0)
    return t.node("GeometryNodeSetPosition", {"Geometry": line, "Position": pos}).outputs[0]


def _build_sweep_group():
    """Sub-group: sweep Profile (with POINT `_v` attribute) along Curve, write curve-aligned `UVMap`, smooth & shade."""
    ng = _fresh_group(f"{GROUP} Sweep")
    F, B = "NodeSocketFloat", "NodeSocketBool"
    ng.interface.new_socket("Curve", in_out="INPUT", socket_type="NodeSocketGeometry")
    ng.interface.new_socket("Profile", in_out="INPUT", socket_type="NodeSocketGeometry")
    ng.interface.new_socket("Material", in_out="INPUT", socket_type="NodeSocketMaterial")
    G.add_inputs(ng, [
        ("U Offset", F, 0.0), ("Use Smooth", B, False), ("Smooth Angle", F, math.radians(48.0)),
        ("Taper Len", F, 0.0),
    ])
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    t = G.Tree(ng)
    g = t.node("NodeGroupInput").outputs

    crv = g["Curve"]
    crv_len = t.node("GeometryNodeCurveLength", {"Curve": crv}).outputs[0]
    u_raw = t.node("GeometryNodeSplineParameter").outputs["Length"]
    crv_u = t.store(crv, "_u", u_raw, kind="FLOAT", domain="POINT")

    mesh = t.node("GeometryNodeCurveToMesh", {"Curve": crv_u, "Profile Curve": g["Profile"]}).outputs[0]

    # Optional crown taper to z = 0 over the final `Taper Len` metres (so crowned road meets flat cul-de-sac bulb)
    px, py, pz = t.sep(t.pos())
    u_pt = t.attr("_u", "FLOAT")
    use_taper = t.gt(g["Taper Len"], 0.01)
    # Taper reaches 0.0 slightly before the overlap tip (0.20 m before end) so the 20cm underlap lies flat at z=0
    tap_fac = t.math("DIVIDE", t.sub(t.sub(crv_len, 0.20), u_pt), t.mx(g["Taper Len"], 0.001), clamp=True)
    eff_fac = t.mix(t.mul(use_taper, t.gt(pz, 0.0)), tap_fac, 1.0)
    mesh = t.node("GeometryNodeSetPosition", {"Geometry": mesh, "Position": t.xyz(px, py, t.mul(pz, eff_fac))}).outputs[0]

    # Fix cyclic curve seam wrap-around on CORNER domain: where u jumps from ~L back to 0, add L
    u_face = t.field_on(u_pt, domain="FACE", kind="FLOAT")
    is_wrap = t.gt(t.sub(u_face, u_pt), t.mul(crv_len, 0.25))
    u_fixed = t.add(t.mix(is_wrap, t.add(u_pt, crv_len), u_pt), g["U Offset"])
    v_attr = t.attr("_v", "FLOAT")
    mesh = t.store(mesh, "UVMap", t.xyz(u_fixed, v_attr, 0.0), kind="FLOAT2", domain="CORNER")
    mesh = t.node("GeometryNodeRemoveAttribute", {"Geometry": mesh, "Name": "_u"}).outputs[0]
    mesh = t.node("GeometryNodeRemoveAttribute", {"Geometry": mesh, "Name": "_v"}).outputs[0]

    ang = t.node("GeometryNodeInputMeshEdgeAngle").outputs["Unsigned Angle"]
    sm_mesh = t.node("GeometryNodeSplitEdges", {"Mesh": mesh, "Selection": t.gt(ang, g["Smooth Angle"])}).outputs["Mesh"]
    sm_mesh = t.node("GeometryNodeSetShadeSmooth", {"Mesh": sm_mesh, "Shade Smooth": True}).outputs[0]
    fl_mesh = t.node("GeometryNodeSetShadeSmooth", {"Mesh": mesh, "Shade Smooth": False}).outputs[0]
    out_mesh = t.node("GeometryNodeSwitch", {"Switch": g["Use Smooth"], "False": fl_mesh, "True": sm_mesh},
                      input_type="GEOMETRY").outputs[0]
    out_mesh = t.node("GeometryNodeSetMaterial", {"Geometry": out_mesh, "Material": g["Material"]}).outputs[0]
    t.links.new(out_mesh, t.node("NodeGroupOutput").inputs["Geometry"])
    return ng


def _build_sidewalk_profile_group():
    """Sub-group: 12-point rounded bullnose curb + gutter pan + sidewalk top + grounded outer skirt with `_v` UV."""
    ng = _fresh_group(f"{GROUP} Sidewalk Profile")
    F, B = "NodeSocketFloat", "NodeSocketBool"
    G.add_inputs(ng, [("Base X", F, 3.8), ("Sidewalk Width", F, 1.5), ("Curb Height", F, 0.15), ("Left Side", B, False)])
    ng.interface.new_socket("Profile", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    t = G.Tree(ng)
    g = t.node("NodeGroupInput").outputs
    bx, sw, ch = g["Base X"], g["Sidewalk Width"], g["Curb Height"]

    raw = [
        (-0.12, 0.003),
        (-0.02, 0.002),
        (-0.005, t.mul(ch, 0.06)),
        (0.004, t.mul(ch, 0.18)),
        (0.016, t.mul(ch, 0.72)),
        (0.024, t.mul(ch, 0.88)),
        (0.038, t.mul(ch, 0.97)),
        (0.058, ch),
        (0.090, ch),
        (t.sub(sw, 0.025), t.add(ch, 0.012)),
        (sw, t.sub(ch, 0.008)),
        (sw, -0.032),
    ]
    right_pts = [(t.add(bx, dx), z) for dx, z in raw]
    left_pts = [(t.mul(t.add(bx, dx), -1.0), z) for dx, z in reversed(raw)]

    pr = _profile_curve_nodes(t, right_pts)
    pl = _profile_curve_nodes(t, left_pts)
    v_off = t.mul(t.add(0.14, ch), -1.0)
    sp = t.node("GeometryNodeSplineParameter").outputs["Length"]
    pr = t.store(pr, "_v", t.add(sp, v_off), kind="FLOAT", domain="POINT")
    pl_len = t.node("GeometryNodeCurveLength", {"Curve": pl}).outputs[0]
    pl = t.store(pl, "_v", t.add(t.sub(pl_len, sp), v_off), kind="FLOAT", domain="POINT")
    prof = t.node("GeometryNodeSwitch", {"Switch": g["Left Side"], "False": pr, "True": pl},
                  input_type="GEOMETRY").outputs[0]
    t.links.new(prof, t.node("NodeGroupOutput").inputs["Profile"])
    return ng


def _build_median_curb_profile_group():
    """Sub-group: 9-point rounded concrete curb header for raised medians with `_v` UV."""
    ng = _fresh_group(f"{GROUP} Median Curb Profile")
    F, B = "NodeSocketFloat", "NodeSocketBool"
    G.add_inputs(ng, [("Half Median", F, 2.0), ("Curb Height", F, 0.15), ("Left Side", B, False)])
    ng.interface.new_socket("Profile", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    t = G.Tree(ng)
    g = t.node("NodeGroupInput").outputs
    hm, ch = g["Half Median"], g["Curb Height"]

    raw = [
        (0.10, 0.003),
        (0.018, 0.002),
        (0.004, t.mul(ch, 0.08)),
        (-0.005, t.mul(ch, 0.22)),
        (-0.016, t.mul(ch, 0.74)),
        (-0.026, t.mul(ch, 0.90)),
        (-0.042, t.mul(ch, 0.98)),
        (-0.062, ch),
        (-0.16, ch),
    ]
    right_pts = [(t.add(hm, dx), z) for dx, z in reversed(raw)]
    left_pts = [(t.mul(t.add(hm, dx), -1.0), z) for dx, z in raw]
    pr = _profile_curve_nodes(t, right_pts)
    pl = _profile_curve_nodes(t, left_pts)
    sp = t.node("GeometryNodeSplineParameter").outputs["Length"]
    pr = t.store(pr, "_v", sp, kind="FLOAT", domain="POINT")
    pl_len = t.node("GeometryNodeCurveLength", {"Curve": pl}).outputs[0]
    pl = t.store(pl, "_v", t.sub(pl_len, sp), kind="FLOAT", domain="POINT")
    prof = t.node("GeometryNodeSwitch", {"Switch": g["Left Side"], "False": pr, "True": pl},
                  input_type="GEOMETRY").outputs[0]
    t.links.new(prof, t.node("NodeGroupOutput").inputs["Profile"])
    return ng


def _build_line_group(sweep_ng):
    """Sub-group: sweep one flat paint stripe at lateral offset `Offset` with metre UVs."""
    ng = _fresh_group(f"{GROUP} Line")
    F, B = "NodeSocketFloat", "NodeSocketBool"
    ng.interface.new_socket("Curve", in_out="INPUT", socket_type="NodeSocketGeometry")
    ng.interface.new_socket("Material", in_out="INPUT", socket_type="NodeSocketMaterial")
    G.add_inputs(ng, [("Enabled", B, True), ("Offset", F, 0.0), ("Width", F, 0.14), ("Z Height", F, 0.012)])
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    t = G.Tree(ng)
    g = t.node("NodeGroupInput").outputs
    hw = t.mul(g["Width"], 0.5)
    prof = _profile_curve_nodes(t, [(t.sub(g["Offset"], hw), g["Z Height"]), (t.add(g["Offset"], hw), g["Z Height"])])
    prof = t.store(prof, "_v", t.node("GeometryNodeSplineParameter").outputs["Length"], kind="FLOAT", domain="POINT")
    sw = t.node("GeometryNodeGroup", {
        "Curve": g["Curve"], "Profile": prof, "Material": g["Material"], "Use Smooth": False,
    }, node_tree=sweep_ng).outputs["Geometry"]
    out = t.node("GeometryNodeSwitch", {"Switch": g["Enabled"], "True": sw}, input_type="GEOMETRY").outputs[0]
    t.links.new(out, t.node("NodeGroupOutput").inputs["Geometry"])
    return ng


def _build_dashes_group():
    """Sub-group: place realized, UV-mapped 3m dashes along sampled points at lateral offset `Offset`."""
    ng = _fresh_group(f"{GROUP} Dashes")
    F, B = "NodeSocketFloat", "NodeSocketBool"
    ng.interface.new_socket("Points", in_out="INPUT", socket_type="NodeSocketGeometry")
    ng.interface.new_socket("Lateral", in_out="INPUT", socket_type="NodeSocketVector")
    ng.interface.new_socket("Rotation", in_out="INPUT", socket_type="NodeSocketRotation")
    ng.interface.new_socket("Material", in_out="INPUT", socket_type="NodeSocketMaterial")
    G.add_inputs(ng, [("Enabled", B, True), ("Offset", F, 0.0), ("Z Height", F, 0.012)])
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    t = G.Tree(ng)
    g = t.node("NodeGroupInput").outputs

    moved = t.node("GeometryNodeSetPosition", {
        "Geometry": g["Points"],
        "Offset": t.vmath("SCALE", g["Lateral"], scale=g["Offset"]),
    }).outputs[0]
    dash = t.node("GeometryNodeMeshCube", {"Size": (3.0, 0.13, 0.008)}).outputs[0]
    dp = t.sep(t.pos())
    dash = t.store(dash, "UVMap", t.xyz(t.add(dp["X"], 1.5), t.add(dp["Y"], 0.065), 0.0), kind="FLOAT2", domain="CORNER")
    dash = t.node("GeometryNodeSetShadeSmooth", {"Mesh": dash, "Shade Smooth": False}).outputs[0]
    dash = t.node("GeometryNodeSetMaterial", {"Geometry": dash, "Material": g["Material"]}).outputs[0]
    inst = t.node("GeometryNodeInstanceOnPoints", {"Points": moved, "Instance": dash, "Rotation": g["Rotation"]}).outputs[0]
    inst = t.node("GeometryNodeTranslateInstances", {
        "Instances": inst, "Translation": t.xyz(z=g["Z Height"]), "Local Space": False,
    }).outputs[0]
    real = t.node("GeometryNodeRealizeInstances", {"Geometry": inst}).outputs[0]
    out = t.node("GeometryNodeSwitch", {"Switch": g["Enabled"], "True": real}, input_type="GEOMETRY").outputs[0]
    t.links.new(out, t.node("NodeGroupOutput").inputs["Geometry"])
    return ng


def _build_culdesac_group(sweep_ng, sw_prof_ng):
    """Sub-group: open-mouth cul-de-sac asphalt + C1 flared curb returns + continuous rounded-curb sidewalk ring."""
    ng = _fresh_group(f"{GROUP} Cul-de-Sac")
    F, B = "NodeSocketFloat", "NodeSocketBool"
    ng.interface.new_socket("Curve", in_out="INPUT", socket_type="NodeSocketGeometry")
    G.add_inputs(ng, [
        ("Asphalt", B, True), ("Half Width", F, 3.8), ("Curb Height", F, 0.15),
        ("Sidewalk Width", F, 1.5), ("Bulb Radius", F, 11.0), ("Mouth Dist", F, 20.0),
    ])
    ng.interface.new_socket("Asphalt Material", in_out="INPUT", socket_type="NodeSocketMaterial")
    ng.interface.new_socket("Sidewalk Material", in_out="INPUT", socket_type="NodeSocketMaterial")
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    t = G.Tree(ng)
    g = t.node("NodeGroupInput").outputs

    crv, hw, ch, sw, R, d_mouth = g["Curve"], g["Half Width"], g["Curb Height"], g["Sidewalk Width"], g["Bulb Radius"], g["Mouth Dist"]
    has_bulb = t.mul(g["Asphalt"], t.gt(R, 0.5))

    end_pos = t.node("GeometryNodeSampleCurve", {"Curves": crv, "Factor": 1.0}, mode="FACTOR").outputs["Position"]
    ex, ey, _ = t.sep(end_pos)
    end_xy = t.xyz(ex, ey, 0.0)

    mouth_s = t.node("GeometryNodeSampleCurve", {"Curves": crv, "Length": d_mouth}, mode="LENGTH")
    pmx, pmy, _ = t.sep(mouth_s.outputs["Position"])
    pm_xy = t.xyz(pmx, pmy, 0.0)
    tmx, tmy, _ = t.sep(mouth_s.outputs["Tangent"])
    tm_xy = t.vmath("NORMALIZE", t.xyz(tmx, tmy, 0.0))
    tm_nx, tm_ny, _ = t.sep(tm_xy)
    rm_xy = t.xyz(tm_ny, t.mul(tm_nx, -1.0), 0.0)

    ar = t.vmath("ADD", pm_xy, t.vmath("SCALE", rm_xy, scale=hw))
    al = t.vmath("ADD", pm_xy, t.vmath("SCALE", rm_xy, scale=t.mul(hw, -1.0)))

    def vec_angle(p_from, p_to):
        dx, dy, _ = t.sep(t.vmath("SUBTRACT", p_to, p_from))
        return t.math("ARCTAN2", dy, dx)

    pad_ang = math.radians(38.0)
    theta_r = t.add(vec_angle(end_xy, ar), pad_ang)
    theta_l = t.sub(vec_angle(end_xy, al), pad_ang)
    sweep_ang = t.math("FLOORED_MODULO", t.sub(theta_l, theta_r), 2.0 * math.pi)

    def circle_pt_tan(ang):
        ca, sa = t.math("COSINE", ang), t.math("SINE", ang)
        return (t.vmath("ADD", end_xy, t.xyz(t.mul(R, ca), t.mul(R, sa), 0.0)),
                t.xyz(t.mul(sa, -1.0), ca, 0.0))

    cr, t_cr = circle_pt_tan(theta_r)
    cl, t_cl = circle_pt_tan(theta_l)
    hl_r = t.mul(t.vmath("DISTANCE", ar, cr), 0.38)
    hl_l = t.mul(t.vmath("DISTANCE", cl, al), 0.38)

    fillet_r = t.node("GeometryNodeCurvePrimitiveBezierSegment", {
        "Resolution": 12, "Start": ar,
        "Start Handle": t.vmath("ADD", ar, t.vmath("SCALE", tm_xy, scale=hl_r)),
        "End Handle": t.vmath("SUBTRACT", cr, t.vmath("SCALE", t_cr, scale=hl_r)),
        "End": cr,
    }).outputs[0]
    bulb_arc = t.node("GeometryNodeCurveArc", {
        "Resolution": 48, "Radius": R, "Start Angle": theta_r, "Sweep Angle": sweep_ang,
    }, mode="RADIUS").outputs["Curve"]
    bulb_arc = t.node("GeometryNodeTransform", {"Geometry": bulb_arc, "Translation": end_xy}).outputs[0]
    fillet_l = t.node("GeometryNodeCurvePrimitiveBezierSegment", {
        "Resolution": 12, "Start": cl,
        "Start Handle": t.vmath("ADD", cl, t.vmath("SCALE", t_cl, scale=hl_l)),
        "End Handle": t.vmath("ADD", al, t.vmath("SCALE", tm_xy, scale=hl_l)),
        "End": al,
    }).outputs[0]

    curb_edges = t.node("GeometryNodeCurveToMesh", {"Curve": t.join([fillet_r, bulb_arc, fillet_l])}).outputs[0]
    curb_edges = t.node("GeometryNodeMergeByDistance", {"Geometry": curb_edges, "Distance": 0.01}).outputs[0]
    bulb_crv = t.node("GeometryNodeMeshToCurve", {"Mesh": curb_edges}).outputs["Curve"]
    mid_s = t.node("GeometryNodeSampleCurve", {"Curves": bulb_crv, "Factor": 0.5}, mode="FACTOR")
    rx, ry, _ = t.sep(t.vmath("SUBTRACT", mid_s.outputs["Position"], end_xy))
    tx_m, ty_m, _ = t.sep(mid_s.outputs["Tangent"])
    is_cw = t.lt(t.sub(t.mul(rx, ty_m), t.mul(ry, tx_m)), 0.0)
    bulb_crv = t.node("GeometryNodeSwitch", {
        "Switch": is_cw, "False": bulb_crv,
        "True": t.node("GeometryNodeReverseCurve", {"Curve": bulb_crv}).outputs["Curve"],
    }, input_type="GEOMETRY").outputs[0]
    bulb_crv = t.node("GeometryNodeSetCurveNormal", {"Curve": bulb_crv, "Mode": "Z Up"}).outputs[0]

    bulb_closed = t.node("GeometryNodeSetSplineCyclic", {"Curve": bulb_crv, "Cyclic": True}).outputs[0]
    bulb_asph = t.node("GeometryNodeFillCurve", {"Curve": bulb_closed, "Mode": "Triangles"}).outputs["Mesh"]
    # Lift bulb asphalt by 1 mm over the 20 cm mouth underlap so the seam is watertight with zero z-fighting
    bulb_asph = t.node("GeometryNodeTransform", {"Geometry": bulb_asph, "Translation": (0.0, 0.0, 0.001)}).outputs[0]
    dp_b = t.vmath("SUBTRACT", t.pos(), pm_xy)
    u_bulb = t.add(d_mouth, t.vmath("DOT_PRODUCT", dp_b, tm_xy))
    v_bulb = t.vmath("DOT_PRODUCT", dp_b, rm_xy)
    bulb_asph = t.store(bulb_asph, "UVMap", t.xyz(u_bulb, v_bulb, 0.0), kind="FLOAT2", domain="CORNER")
    bulb_asph = t.node("GeometryNodeSetShadeSmooth", {"Mesh": bulb_asph, "Shade Smooth": False}).outputs[0]
    bulb_asph = t.node("GeometryNodeSetMaterial", {"Geometry": bulb_asph, "Material": g["Asphalt Material"]}).outputs[0]

    sw_prof = t.node("GeometryNodeGroup", {
        "Base X": 0.0, "Sidewalk Width": sw, "Curb Height": ch, "Left Side": False,
    }, node_tree=sw_prof_ng).outputs["Profile"]
    bulb_walk = t.node("GeometryNodeGroup", {
        "Curve": bulb_crv, "Profile": sw_prof, "Material": g["Sidewalk Material"],
        "U Offset": d_mouth, "Use Smooth": True, "Smooth Angle": math.radians(48.0),
    }, node_tree=sweep_ng).outputs["Geometry"]

    p_asph = t.node("GeometryNodeSwitch", {"Switch": has_bulb, "True": bulb_asph}, input_type="GEOMETRY").outputs[0]
    p_walk = t.node("GeometryNodeSwitch", {"Switch": t.mul(has_bulb, t.gt(sw, 0.01)), "True": bulb_walk},
                    input_type="GEOMETRY").outputs[0]
    t.links.new(t.join([p_asph, p_walk]), t.node("NodeGroupOutput").inputs["Geometry"])
    return ng


def _build_crown_group():
    """Sub-group: analytical road crown Z height at lateral offset `Offset`."""
    ng = _fresh_group(f"{GROUP} Crown Z")
    F, B = "NodeSocketFloat", "NodeSocketBool"
    G.add_inputs(ng, [("Offset", F, 0.0), ("Half Width", F, 3.8), ("Half Median", F, 0.0), ("Has Median", B, False)])
    ng.interface.new_socket("Z", in_out="OUTPUT", socket_type=F)
    t = G.Tree(ng)
    g = t.node("NodeGroupInput").outputs
    abs_off = t.abs(g["Offset"])
    t_u = t.div(abs_off, t.mx(g["Half Width"], 0.1))
    z_u = t.mul(0.025, t.mx(t.sub(1.0, t.mul(t_u, t_u)), 0.0))
    t_d = t.div(t.mx(t.sub(abs_off, g["Half Median"]), 0.0), t.mx(t.sub(g["Half Width"], g["Half Median"]), 0.1))
    z_d = t.mul(0.022, t.mx(t.sub(1.0, t_d), 0.0))
    t.links.new(t.mix(g["Has Median"], z_d, z_u), t.node("NodeGroupOutput").inputs["Z"])
    return ng


# ---- main node group ---------------------------------------------------------------------------------------------------

def build_group(mats):
    umats = _upgrade_road_materials(mats)
    sweep_ng = _build_sweep_group()
    sw_prof_ng = _build_sidewalk_profile_group()
    med_curb_ng = _build_median_curb_profile_group()
    line_ng = _build_line_group(sweep_ng)
    dashes_ng = _build_dashes_group()
    culdesac_ng = _build_culdesac_group(sweep_ng, sw_prof_ng)
    crown_ng = _build_crown_group()

    ng = _fresh_group(GROUP)
    t = G.Tree(ng)
    F, I, B = "NodeSocketFloat", "NodeSocketInt", "NodeSocketBool"
    ng.interface.new_socket("Curve", in_out="INPUT", socket_type="NodeSocketGeometry")
    G.add_inputs(ng, [
        ("Width", F, 7.5, 0.0, 60.0), ("Lanes Per Side", I, 1, 1, 6), ("Median Width", F, 0.0, 0.0, 30.0),
        ("Curb Height", F, 0.15, 0.0, 1.0), ("Sidewalk Width", F, 1.6, 0.0, 10.0),
        ("Asphalt", B, True), ("Left Sidewalk", B, True), ("Right Sidewalk", B, True),
        ("Shoulder Width", F, 0.0, 0.0, 10.0), ("Trim Start", F, 0.0, 0.0, 500.0), ("Trim End", F, 0.0, 0.0, 500.0),
        ("Centre Line", I, 1, 0, 2), ("Edge Lines", B, False), ("Lane Dashes", B, True), ("Bulb Radius", F, 0.0, 0.0, 50.0),
    ])
    for name in ("Asphalt Material", "Sidewalk Material", "Median Material", "Shoulder Material"):
        ng.interface.new_socket(name, in_out="INPUT", socket_type="NodeSocketMaterial")
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")

    g = t.node("NodeGroupInput").outputs
    curve = t.node("GeometryNodeResampleCurve", {"Curve": g["Curve"], "Mode": "Length", "Length": 1.0}).outputs[0]
    curve = t.node("GeometryNodeSetCurveNormal", {"Curve": curve, "Mode": "Z Up"}).outputs[0]
    W, M, CH, SW, R = g["Width"], g["Median Width"], g["Curb Height"], g["Sidewalk Width"], g["Bulb Radius"]
    hw, hm = t.mul(W, 0.5), t.mul(M, 0.5)
    has_bulb = t.gt(R, 0.5)
    has_med = t.gt(M, 0.01)
    undivided = t.lt(M, 0.01)

    curve_len = t.node("GeometryNodeCurveLength", {"Curve": curve}).outputs[0]
    d_mouth = t.mx(t.sub(curve_len, R), 0.1)

    def switch(on, geo):
        return t.node("GeometryNodeSwitch", {"Switch": on, "True": geo}, input_type="GEOMETRY").outputs[0]

    def trim_len(crv, d0, d1):
        return t.node("GeometryNodeTrimCurve", {"Curve": crv, 4: d0, 5: d1}, mode="LENGTH").outputs[0]

    def sweep(crv, prof, m, u_off=0.0, smooth=False, smooth_ang=math.radians(48.0), taper_len=0.0):
        return t.node("GeometryNodeGroup", {
            "Curve": crv, "Profile": prof, "Material": m,
            "U Offset": u_off, "Use Smooth": smooth, "Smooth Angle": smooth_ang, "Taper Len": taper_len,
        }, node_tree=sweep_ng).outputs["Geometry"]

    def crown_z_at(off):
        return t.node("GeometryNodeGroup", {
            "Offset": off, "Half Width": hw, "Half Median": hm, "Has Median": has_med,
        }, node_tree=crown_ng).outputs["Z"]

    # Extend asphalt 20 cm under the cul-de-sac mouth chord (flat at z=0 under bulb z=0.001) so zero hairline crack can appear
    asph_end = t.mn(t.add(d_mouth, 0.20), curve_len)
    asph_curve = t.node("GeometryNodeSwitch", {
        "Switch": has_bulb, "False": curve, "True": trim_len(curve, 0.0, asph_end),
    }, input_type="GEOMETRY").outputs[0]

    # 1. Crowned asphalt strip with grounded bevel edge
    hw_sk, hw_mid = t.add(hw, 0.035), t.mul(hw, 0.5)
    z_mid, z_ctr = crown_z_at(hw_mid), crown_z_at(0.0)
    asph_prof = _profile_curve_nodes(t, [
        (t.mul(hw_sk, -1.0), -0.032), (t.mul(hw, -1.0), 0.0), (t.mul(hw_mid, -1.0), z_mid),
        (0.0, z_ctr), (hw_mid, z_mid), (hw, 0.0), (hw_sk, -0.032),
    ])
    asph_prof = t.store(asph_prof, "_v", t.sep(t.pos())["X"], kind="FLOAT", domain="POINT")
    parts = [switch(g["Asphalt"], sweep(
        asph_curve, asph_prof, g["Asphalt Material"],
        smooth=True, smooth_ang=math.radians(32.0), taper_len=t.mix(has_bulb, 6.0, 0.0),
    ))]

    # 2. Raised median: crowned grass strip framed by rounded concrete curbs
    med_gh = t.mx(t.sub(hm, 0.16), 0.05)
    med_prof = _profile_curve_nodes(t, [
        (t.mul(med_gh, -1.0), CH), (t.mul(med_gh, -0.5), t.add(CH, 0.028)),
        (0.0, t.add(CH, 0.040)), (t.mul(med_gh, 0.5), t.add(CH, 0.028)), (med_gh, CH),
    ])
    med_prof = t.store(med_prof, "_v", t.sep(t.pos())["X"], kind="FLOAT", domain="POINT")
    med_on = t.mul(g["Asphalt"], has_med)
    parts.append(switch(med_on, sweep(asph_curve, med_prof, g["Median Material"], smooth=True, smooth_ang=math.radians(40.0))))
    for left_flag in (False, True):
        mc_prof = t.node("GeometryNodeGroup", {
            "Half Median": hm, "Curb Height": CH, "Left Side": left_flag,
        }, node_tree=med_curb_ng).outputs["Profile"]
        parts.append(switch(med_on, sweep(asph_curve, mc_prof, g["Sidewalk Material"], smooth=True, smooth_ang=math.radians(48.0))))

    # 3. Street sidewalks (rounded curb) and feathered gravel shoulders
    eff_trim_end = t.mix(has_bulb, t.mx(g["Trim End"], R), g["Trim End"])
    trimmed = trim_len(curve, g["Trim Start"], t.mx(t.sub(curve_len, eff_trim_end), t.add(g["Trim Start"], 0.05)))
    has_trim_len = t.gt(t.sub(t.sub(curve_len, eff_trim_end), g["Trim Start"]), 0.25)

    for side, on, left_flag in ((1.0, g["Right Sidewalk"], False), (-1.0, g["Left Sidewalk"], True)):
        sw_prof = t.node("GeometryNodeGroup", {
            "Base X": hw, "Sidewalk Width": SW, "Curb Height": CH, "Left Side": left_flag,
        }, node_tree=sw_prof_ng).outputs["Profile"]
        sw_geo = sweep(trimmed, sw_prof, g["Sidewalk Material"], u_off=g["Trim Start"], smooth=True, smooth_ang=math.radians(48.0))
        parts.append(switch(t.mul(t.mul(on, t.gt(SW, 0.01)), has_trim_len), sw_geo))

        sh_raw = [(t.sub(hw, 0.05), 0.002), (t.add(hw, t.mul(g["Shoulder Width"], 0.45)), -0.008),
                  (t.add(hw, g["Shoulder Width"]), -0.024)]
        sh_pts = [(t.mul(x, side), z) for x, z in (sh_raw if side > 0 else reversed(sh_raw))]
        sh_prof = _profile_curve_nodes(t, sh_pts)
        fac = t.node("GeometryNodeSplineParameter").outputs["Factor"]
        fac = t.sub(1.0, fac) if left_flag else fac
        sh_prof = t.store(sh_prof, "_v", t.fma(fac, 0.94, 0.02), kind="FLOAT", domain="POINT")
        parts.append(switch(t.mul(g["Asphalt"], t.gt(g["Shoulder Width"], 0.01)),
                            sweep(asph_curve, sh_prof, g["Shoulder Material"])))

    # 4. Markings: solid lines + trimmed lane dashes
    white, yellow = umats["white"], umats["yellow"]
    asph_len = t.node("GeometryNodeCurveLength", {"Curve": asph_curve}).outputs[0]
    line_curve = trim_len(asph_curve, 0.04, t.mx(t.sub(asph_len, 0.04), 0.1))
    lane_w = t.math("DIVIDE", t.sub(hw, hm), g["Lanes Per Side"])

    def line_node(off, w, m, on):
        return t.node("GeometryNodeGroup", {
            "Curve": line_curve, "Material": m, "Enabled": t.mul(g["Asphalt"], on),
            "Offset": off, "Width": w, "Z Height": t.add(crown_z_at(off), 0.006),
        }, node_tree=line_ng).outputs["Geometry"]

    for side in (1.0, -1.0):
        parts.append(line_node(t.mul(t.sub(hw, 0.35), side), 0.14, white, g["Edge Lines"]))
        parts.append(line_node(t.mul(t.add(hm, 0.25), side), 0.14, yellow, has_med))
    dbl_y = t.mul(undivided, t.eq(g["Centre Line"], 2))
    parts.append(line_node(0.12, 0.10, yellow, dbl_y))
    parts.append(line_node(-0.12, 0.10, yellow, dbl_y))

    dash_start = 2.5
    dash_end = t.sub(curve_len, t.mix(has_bulb, t.add(R, 2.5), 2.5))
    dash_valid = t.mul(g["Asphalt"], t.gt(t.sub(dash_end, dash_start), 0.5))
    dash_curve = trim_len(curve, dash_start, t.mx(dash_end, dash_start + 0.1))
    pts = t.node("GeometryNodeCurveToPoints", {"Curve": dash_curve, "Length": 9.0}, mode="LENGTH")
    tangent = pts.outputs["Tangent"]
    lateral = t.vmath("NORMALIZE", t.vmath("CROSS_PRODUCT", tangent, (0, 0, 1)))
    align = t.node("FunctionNodeAlignRotationToVector", {"Vector": tangent}, axis="X").outputs[0]

    def dash_node(off, m, on):
        return t.node("GeometryNodeGroup", {
            "Points": pts.outputs["Points"], "Lateral": lateral, "Rotation": align, "Material": m,
            "Enabled": t.mul(dash_valid, on), "Offset": off, "Z Height": t.add(crown_z_at(off), 0.005),
        }, node_tree=dashes_ng).outputs["Geometry"]

    parts.append(dash_node(0.0, yellow, t.mul(undivided, t.eq(g["Centre Line"], 1))))
    for side in (1.0, -1.0):
        for k in range(1, 4):
            off = t.mul(t.fma(lane_w, k, hm), side)
            parts.append(dash_node(off, white, t.mul(g["Lane Dashes"], t.gt(g["Lanes Per Side"], k + 0.5))))

    # 5. Open-mouth cul-de-sac bulb + rounded-curb sidewalk ring
    parts.append(t.node("GeometryNodeGroup", {
        "Curve": curve, "Asphalt": g["Asphalt"], "Half Width": hw, "Curb Height": CH,
        "Sidewalk Width": SW, "Bulb Radius": R, "Mouth Dist": d_mouth,
        "Asphalt Material": g["Asphalt Material"], "Sidewalk Material": g["Sidewalk Material"],
    }, node_tree=culdesac_ng).outputs["Geometry"])

    t.links.new(t.join(parts), t.node("NodeGroupOutput").inputs["Geometry"])
    G.layout(ng)
    return ng


def make_road(name, polyline, coll, mats, cyclic=False, **inputs):
    """A poly-curve object along `polyline` (2D points, metres) with the road modifier and the given inputs."""
    umats = _upgrade_road_materials(mats)
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    sp = cu.splines.new("POLY")
    sp.points.add(len(polyline) - 1)
    for p, (x, y) in zip(sp.points, polyline):
        p.co = (x, y, 0.0, 1.0)
    sp.use_cyclic_u = cyclic
    ob = bpy.data.objects.new(name, cu)
    coll.objects.link(ob)
    mod = ob.modifiers.new("Road", "NODES")
    mod.node_group = bpy.data.node_groups.get(GROUP) or build_group(umats)
    values = {"Asphalt Material": umats["asphalt"], "Sidewalk Material": umats["sidewalk"],
              "Median Material": umats["median"], "Shoulder Material": umats["shoulder"]}
    values.update(inputs)
    # Attach materials to curve data slots so Blender's glTF exporter exports all GN-assigned materials 1:1.
    seen_mats = set()
    for m in (values["Asphalt Material"], values["Sidewalk Material"], values["Median Material"],
              values["Shoulder Material"], umats.get("white"), umats.get("yellow")):
        if m is not None and m.name not in seen_mats:
            cu.materials.append(m)
            seen_mats.add(m.name)
    for k, v in values.items():
        G.set_input(ob, mod, k, v)
    ob["polyline"] = [list(p) for p in polyline]
    return ob
