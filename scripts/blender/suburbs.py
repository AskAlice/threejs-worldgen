"""Suburbs east of the city: a four-lane avenue, winding subdivisions ending in cul-de-sacs, single-family homes,
supermarkets set back behind parking lots, and an RV park.

Everything is seeded. Roads are curve objects with the "GD Road" node group (roads.py); houses, supermarkets and the RV
office are "GD Building" objects (gd_building.py) with suburban_types modules. Repeated props (trees, cars, mailboxes,
lamps, RVs, stall stripes) are linked copies sharing one mesh.
"""

import math
import random

import bpy

import building_types as B
import gd_building as G
import roads as R
import suburban_types as S
from toon_kit import Part, mat

AVENUE_HALF = 9.0  # 2 x 2 lanes of 3.5 m plus a 4 m median
STREET = dict(width=7.6, sidewalk=1.5, curb=0.15)
SETBACK = 7.0


# ---- small helpers -----------------------------------------------------------------------------------------------------

def place(src, coll, at, rot=0.0, scale=1.0):
    """Linked copy of a template object (shares mesh data)."""
    ob = src.copy()
    coll.objects.link(ob)
    ob.location = (at[0], at[1], at[2] if len(at) > 2 else 0.0)
    ob.rotation_euler = (0.0, 0.0, rot)
    ob.scale = (scale, scale, scale)
    return ob


def facing(n):
    """Rotation that turns a building's local -Y front toward direction n (unit 2D vector)."""
    return math.atan2(n[0], -n[1])


def obb(origin, rot, w, d):
    """Corners of a footprint whose front-edge centre is origin and which extends depth d behind it."""
    c, s = math.cos(rot), math.sin(rot)
    pts = []
    for lx, ly in ((-w / 2, 0), (w / 2, 0), (w / 2, d), (-w / 2, d)):
        pts.append((origin[0] + c * lx - s * ly, origin[1] + s * lx + c * ly))
    return pts


def overlap(a, b):
    """Separating-axis test for two convex quads."""
    for poly in (a, b):
        for i in range(4):
            (x0, y0), (x1, y1) = poly[i], poly[(i + 1) % 4]
            ax, ay = y1 - y0, x0 - x1
            pa = [ax * x + ay * y for x, y in a]
            pb = [ax * x + ay * y for x, y in b]
            if max(pa) < min(pb) or max(pb) < min(pa):
                return False
    return True


def rv_models(P, coll):
    """Class A motorhome, travel trailer and an aluminium caravan, all facing +X with the origin on the ground."""
    import bmesh
    from mathutils import Matrix, Vector

    dark_int = mat("RV Interior Dark", (0.032, 0.034, 0.038), rough=0.92, archetype="stucco", weathering=0.10)
    rv_glass = mat("RV Tinted Glass", (0.038, 0.052, 0.065), rough=0.04, coat=0.72, archetype="glass", transmission=0.36, ior=1.52)
    head_lens = mat("RV Headlight Lens", (0.72, 0.74, 0.76), rough=0.05, coat=0.80, archetype="glass", transmission=0.72, ior=1.50)
    amber_lens = mat("RV Amber Lens", (0.58, 0.24, 0.03), rough=0.12, coat=0.65, archetype="glass", transmission=0.35, ior=1.50)
    tail_lens = mat("RV Tail Lens", (0.42, 0.035, 0.03), rough=0.12, coat=0.65, archetype="glass", transmission=0.30, ior=1.50)
    chassis_m = mat("RV Chassis Steel", (0.065, 0.068, 0.074), rough=0.62, metal=0.68, archetype="metal", weathering=0.50)
    alu_trim = mat("RV Brushed Trim", (0.68, 0.70, 0.72), rough=0.30, metal=0.88, archetype="metal", weathering=0.22)
    ac_shroud = mat("RV Roof Shroud", (0.64, 0.63, 0.60), rough=0.36, coat=0.45, metal=0.05, archetype="metal", weathering=0.20)
    alloy_m = mat("RV Alloy Rim", (0.64, 0.66, 0.68), rough=0.26, metal=0.90, archetype="metal", weathering=0.20)
    diamond_m = mat("RV Diamond Plate", (0.46, 0.48, 0.50), rough=0.36, metal=0.86, archetype="metal", weathering=0.32)
    awning_fab = mat("RV Awning Fabric", (0.58, 0.55, 0.48), rough=0.82, archetype="stucco", weathering=0.25)

    def _tube(p, a, b, r, m, seg=10, r2=None, bevel=False):
        va, vb = Vector(a), Vector(b)
        d = vb - va
        h = d.length
        if h < 1e-5:
            return
        verts = bmesh.ops.create_cone(
            p.bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h
        )["verts"]
        quat = Vector((0.0, 0.0, 1.0)).rotation_difference(d.normalized())
        mtx = Matrix.Translation((va + vb) * 0.5) @ quat.to_matrix().to_4x4()
        bmesh.ops.transform(p.bm, matrix=mtx, verts=verts)
        p._finish(verts, m, bevel)

    def _loft(p, rings, m, cap_start=True, cap_end=True, bevel=False):
        vrings = [[p.bm.verts.new(pt) for pt in ring] for ring in rings]
        faces = []
        n = len(vrings[0])
        for k in range(len(vrings) - 1):
            r0, r1 = vrings[k], vrings[k + 1]
            for i in range(n):
                j = (i + 1) % n
                faces.append(p.bm.faces.new((r0[i], r0[j], r1[j], r1[i])))
        if cap_start and n >= 3:
            faces.append(p.bm.faces.new(vrings[0][::-1]))
        if cap_end and n >= 3:
            faces.append(p.bm.faces.new(vrings[-1]))
        bmesh.ops.recalc_face_normals(p.bm, faces=faces)
        p._finish([v for r in vrings for v in r], m, bevel)

    def _wheel(p, cx, cy, r_outer, width, side_sign, rim_m=alloy_m, dual=False, moon_cap=False, seg=20):
        """Profiled rubber tire touching z = 0 with recessed rim, hubcap, and optional dual rear wheel."""
        def _single_tire(y_center, w_t, show_face):
            r_rim = r_outer * 0.57
            r_sh = r_outer * 0.94
            hw = w_t * 0.5
            # Loft rounded tire cross-section around Y axis
            prof = [
                (r_rim, -hw * 0.88),
                (r_sh, -hw),
                (r_outer, -hw * 0.72),
                (r_outer, hw * 0.72),
                (r_sh, hw),
                (r_rim, hw * 0.88),
            ]
            rings = []
            for rad, dy in prof:
                ring = []
                for i in range(seg):
                    a = 2.0 * math.pi * i / seg
                    ring.append((cx + rad * math.cos(a), y_center + dy, r_outer + rad * math.sin(a)))
                rings.append(ring)
            rings.append(rings[0])
            _loft(p, rings, P["rubber"], cap_start=False, cap_end=False)
            # Inner backing drum so tire is never see-through
            p.cyl((cx, y_center - hw * 0.65, r_outer), r_rim * 1.02, w_t * 0.65, chassis_m, seg=seg, axis="Y", bevel=False)
            if show_face:
                face_y = y_center + side_sign * (hw * 0.72)
                # Recessed rim dish
                p.cyl((cx, y_center - hw * 0.35 if side_sign > 0 else y_center - hw * 0.65, r_outer),
                      r_rim * 1.01, w_t * 0.50, rim_m, seg=seg, axis="Y", bevel=False)
                # Outer rim lip ring
                lip_rings = []
                for rad, dy in ((r_rim * 0.86, 0.0), (r_rim * 1.02, 0.0), (r_rim * 1.02, side_sign * 0.03),
                                (r_rim * 0.86, side_sign * 0.03)):
                    lip_rings.append([(cx + rad * math.cos(2 * math.pi * i / seg), face_y + dy,
                                       r_outer + rad * math.sin(2 * math.pi * i / seg)) for i in range(seg)])
                lip_rings.append(lip_rings[0])
                _loft(p, lip_rings, rim_m, cap_start=False, cap_end=False)
                if moon_cap:
                    # Iconic domed chrome Airstream moon hubcap
                    p.sphere((cx, face_y + side_sign * 0.015, r_outer), r_rim * 0.68, P["chrome"], sub=2, scale=(1.0, 0.34, 1.0))
                else:
                    # Center hub + lug bolt ring
                    p.cyl((cx, face_y - (0.04 if side_sign < 0 else 0.0), r_outer), r_rim * 0.30, 0.055,
                          P["chrome"], seg=14, axis="Y", bevel=False)
                    n_lugs = 6
                    for k in range(n_lugs):
                        la = 2.0 * math.pi * k / n_lugs
                        lx = cx + r_rim * 0.54 * math.cos(la)
                        lz = r_outer + r_rim * 0.54 * math.sin(la)
                        p.cyl((lx, face_y - (0.025 if side_sign < 0 else 0.0), lz), 0.016, 0.03,
                              P["chrome"], seg=6, axis="Y", bevel=False)

        if dual:
            # Dual rear tires with real gap between inner & outer wheels
            _single_tire(cy - side_sign * (width * 1.15), width, False)
            _single_tire(cy, width, True)
        else:
            _single_tire(cy, width, True)

    def _side_window(p, x0, x1, y_wall, z0, z1, side_sign, divider=True, frame_m=P["charcoal"]):
        """Framed RV coach window with dark recessed cavity, tinted Fresnel glass, and sliding mullion."""
        s = side_sign
        ft = 0.038
        # Outer dark frame surround
        p.box((x0 - ft, min(y_wall, y_wall + s * 0.028), z0 - ft),
              (x1 + ft, max(y_wall, y_wall + s * 0.028), z0), frame_m, bevel=False)
        p.box((x0 - ft, min(y_wall, y_wall + s * 0.028), z1),
              (x1 + ft, max(y_wall, y_wall + s * 0.028), z1 + ft), frame_m, bevel=False)
        p.box((x0 - ft, min(y_wall, y_wall + s * 0.028), z0),
              (x0, max(y_wall, y_wall + s * 0.028), z1), frame_m, bevel=False)
        p.box((x1, min(y_wall, y_wall + s * 0.028), z0),
              (x1 + ft, max(y_wall, y_wall + s * 0.028), z1), frame_m, bevel=False)
        # Dark interior backing flush with wall face
        p.box((x0, min(y_wall - s * 0.004, y_wall + s * 0.008), z0),
              (x1, max(y_wall - s * 0.004, y_wall + s * 0.008), z1), dark_int, bevel=False)
        # Glazing pane slightly proud of backing inside the frame reveal
        p.box((x0 + 0.005, min(y_wall + s * 0.012, y_wall + s * 0.022), z0 + 0.005),
              (x1 - 0.005, max(y_wall + s * 0.012, y_wall + s * 0.022), z1 - 0.005), rv_glass, bevel=False)
        if divider and (x1 - x0) > 0.75:
            xm = 0.5 * (x0 + x1)
            p.box((xm - 0.016, min(y_wall + s * 0.010, y_wall + s * 0.030), z0),
                  (xm + 0.016, max(y_wall + s * 0.010, y_wall + s * 0.030), z1), frame_m, bevel=False)

    def _roof_ac_shroud(p, cx, cy, z_roof, length=1.18, width=0.76, height=0.30):
        """Aerodynamic low-profile RV rooftop AC shroud with base gasket and side intake grilles."""
        hl, hw = length * 0.5, width * 0.5
        # Dark base gasket
        p.box((cx - hl * 0.94, cy - hw * 0.94, z_roof - 0.01),
              (cx + hl * 0.94, cy + hw * 0.94, z_roof + 0.035), P["rubber"], bevel=False)
        # Lofted aerodynamic fiberglass cowl (sloped lower in front +X)
        r0 = [(cx - hl, cy - hw, z_roof + 0.03), (cx + hl, cy - hw, z_roof + 0.03),
              (cx + hl, cy + hw, z_roof + 0.03), (cx - hl, cy + hw, z_roof + 0.03)]
        r1 = [(cx - hl * 0.96, cy - hw * 0.95, z_roof + height * 0.65),
              (cx + hl * 0.88, cy - hw * 0.92, z_roof + height * 0.48),
              (cx + hl * 0.88, cy + hw * 0.92, z_roof + height * 0.48),
              (cx - hl * 0.96, cy + hw * 0.95, z_roof + height * 0.65)]
        r2 = [(cx - hl * 0.80, cy - hw * 0.76, z_roof + height),
              (cx + hl * 0.52, cy - hw * 0.74, z_roof + height * 0.86),
              (cx + hl * 0.52, cy + hw * 0.74, z_roof + height * 0.86),
              (cx - hl * 0.80, cy + hw * 0.76, z_roof + height)]
        _loft(p, [r0, r1, r2], ac_shroud, cap_start=True, cap_end=True)
        # Side intake louver slots
        for sy in (-1, 1):
            p.box((cx - hl * 0.55, cy + sy * hw * 0.95 - 0.012, z_roof + 0.06),
                  (cx + hl * 0.25, cy + sy * hw * 0.95 + 0.012, z_roof + height * 0.56), dark_int, bevel=False)
        # Rear condenser exhaust grille
        p.box((cx - hl - 0.01, cy - hw * 0.68, z_roof + 0.06),
              (cx - hl + 0.02, cy + hw * 0.68, z_roof + height * 0.60), P["charcoal"], bevel=False)

    def _roof_vent(p, cx, cy, z_roof):
        p.box((cx - 0.22, cy - 0.22, z_roof - 0.01), (cx + 0.22, cy + 0.22, z_roof + 0.07), alu_trim, bevel=False)
        r0 = [(cx - 0.24, cy - 0.24, z_roof + 0.07), (cx + 0.24, cy - 0.24, z_roof + 0.07),
              (cx + 0.24, cy + 0.24, z_roof + 0.07), (cx - 0.24, cy + 0.24, z_roof + 0.07)]
        r1 = [(cx - 0.21, cy - 0.20, z_roof + 0.19), (cx + 0.16, cy - 0.20, z_roof + 0.11),
              (cx + 0.16, cy + 0.20, z_roof + 0.11), (cx - 0.21, cy + 0.20, z_roof + 0.19)]
        _loft(p, [r0, r1], ac_shroud, cap_start=True, cap_end=True)

    def _wheel_arch_flare(p, cx, y_wall, z_bot, r_arch, side_sign, m, n=12, half_span_extra=0.0):
        """Curved wheel-arch flare framing a wheel cutout along Y = y_wall."""
        s = side_sign
        thick = 0.045
        outer_r = r_arch + 0.075
        pts = []
        for i in range(n + 1):
            a = math.pi - math.pi * i / n
            dx = r_arch * math.cos(a)
            dx += half_span_extra if dx > 0 else (-half_span_extra if dx < 0 else 0.0)
            pts.append((cx + dx, z_bot + r_arch * math.sin(a)))
        out_pts = []
        for i in range(n + 1):
            a = math.pi - math.pi * i / n
            dx = outer_r * math.cos(a)
            dx += half_span_extra if dx > 0 else (-half_span_extra if dx < 0 else 0.0)
            out_pts.append((cx + dx, z_bot + outer_r * math.sin(a)))
        # Build arch ribbon via quads between inner & outer curves, extruded by `thick`
        y0 = y_wall - s * 0.01
        y1 = y_wall + s * thick
        for i in range(n):
            ring0 = [(pts[i][0], y0, pts[i][1]), (out_pts[i][0], y0, out_pts[i][1]),
                     (out_pts[i][0], y1, out_pts[i][1]), (pts[i][0], y1, pts[i][1])]
            ring1 = [(pts[i + 1][0], y0, pts[i + 1][1]), (out_pts[i + 1][0], y0, out_pts[i + 1][1]),
                     (out_pts[i + 1][0], y1, out_pts[i + 1][1]), (pts[i + 1][0], y1, pts[i + 1][1])]
            _loft(p, [ring0, ring1], m, cap_start=(i == 0), cap_end=(i == n - 1))

    out = []

    # ---- 1 & 2: Class A Motorhomes (R48) ---------------------------------------------------------------------------
    specs = (
        ("Motorhome Sand", (0.66, 0.60, 0.49), (0.34, 0.13, 0.09), (0.22, 0.18, 0.14)),
        ("Motorhome White", (0.69, 0.68, 0.65), (0.12, 0.21, 0.34), (0.30, 0.33, 0.37)),
    )
    for name, rgb, stripe_rgb, accent_rgb in specs:
        body = mat(f"{name} Body", rgb, rough=0.28, coat=0.72, metal=0.05, archetype="metal", weathering=0.18)
        stripe = mat(f"{name} Stripe", stripe_rgb, rough=0.30, coat=0.68, metal=0.08, archetype="metal", weathering=0.16)
        accent = mat(f"{name} Accent", accent_rgb, rough=0.32, coat=0.60, metal=0.10, archetype="metal", weathering=0.18)
        p = Part()

        # Wheel positions: front single axle at x=+3.35, rear dual-wheel axle at x=-2.95 (r=0.48 touching z=0)
        fx, rx, wr = 3.35, -2.95, 0.48
        # Steel underframe / inner wheel-well core (recessed BEHIND tires so full wheels + duals show inside arches!)
        p.box((-5.42, -0.58, 0.38), (5.05, 0.58, 1.10), chassis_m, bevel=False)
        # Inner wheel-well backing walls (behind tire inner faces) & top arch ceilings
        p.box((fx - 0.62, -0.88, 0.44), (fx + 0.62, 0.88, 1.07), dark_int, bevel=False)
        p.box((fx - 0.62, -1.24, 1.02), (fx + 0.62, 1.24, 1.07), dark_int, bevel=False)
        p.box((rx - 0.64, -0.62, 0.44), (rx + 0.64, 0.62, 1.07), dark_int, bevel=False)
        p.box((rx - 0.64, -1.24, 1.02), (rx + 0.64, 1.24, 1.07), dark_int, bevel=False)
        # Re-carve real wheel well openings: lower coach skirt exists ONLY outside the wheel arches!
        for x0, x1 in ((-5.50, rx - 0.58), (rx + 0.58, fx - 0.56), (fx + 0.56, 4.95)):
            p.box((x0, -1.27, 0.44), (x1, 1.27, 1.06), body, bevel=False)
        # Upper coach shell (z = 1.06..3.30) with softly rounded upper roof shoulders via loft
        coach_prof = [
            (-1.27, 1.06), (-1.27, 3.06), (-1.23, 3.19), (-1.12, 3.28), (-0.95, 3.31),
            (0.95, 3.31), (1.12, 3.28), (1.23, 3.19), (1.27, 3.06), (1.27, 1.06),
        ]
        _loft(p, [[(x, y, z) for y, z in coach_prof] for x in (-5.50, 4.95)], body, cap_start=True, cap_end=True)

        # Curved wheel-arch fender flares around front & rear cutouts
        for side in (-1, 1):
            _wheel_arch_flare(p, fx, side * 1.26, 0.46, 0.56, side, P["charcoal"])
            _wheel_arch_flare(p, rx, side * 1.26, 0.46, 0.58, side, P["charcoal"])

        # Wheels: single front wheels + DUAL REAR WHEELS
        for side in (-1, 1):
            _wheel(p, fx, side * 1.06, wr, 0.25, side, rim_m=P["chrome"], dual=False)
            _wheel(p, rx, side * 1.09, wr, 0.22, side, rim_m=P["chrome"], dual=True)

        # ---- Sculpted front fiberglass cap with REAL RECESSED WINDSHIELD (x = 4.95..5.62) ----
        # 1) Lower nose hood / dashboard mask (z = 0.44..1.44), curving smoothly inward at front corners
        lower_stations = (
            (4.95, 1.27, 0.44, 1.44),
            (5.38, 1.24, 0.46, 1.43),
            (5.58, 1.15, 0.52, 1.40),
        )
        nose_rings = [
            [(x, -hw, z0), (x, -hw, z1), (x, hw, z1), (x, hw, z0)]
            for x, hw, z0, z1 in lower_stations
        ]
        _loft(p, nose_rings, body, cap_start=True, cap_end=True)

        # 2) Dark recessed cab interior behind the windshield (visible through Fresnel glass!)
        p.box((4.52, -1.16, 1.42), (4.98, 1.16, 2.86), dark_int, bevel=False)
        p.box((4.94, -1.12, 1.32), (5.42, 1.12, 1.46), P["charcoal"], bevel=False)  # dashboard top
        for sy in (-0.54, 0.54):
            p.box((4.62, sy - 0.24, 1.46), (4.86, sy + 0.24, 2.18), P["charcoal"], bevel=True)  # captain chairs
            p.box((4.65, sy - 0.14, 2.18), (4.82, sy + 0.14, 2.38), P["charcoal"], bevel=True)  # headrests
        # Steering wheel on driver (+Y) side
        p.cyl((5.08, 0.54, 1.72), 0.21, 0.03, P["rubber"], seg=16, axis="X", bevel=False)

        # 3) Sculpted raked A-pillars flanking the recessed windshield opening (y = +-1.12..+-1.27)
        for side in (-1, 1):
            y_in, y_out = side * 1.12, side * 1.27
            y0, y1 = min(y_in, y_out), max(y_in, y_out)
            p.prism([(4.95, 1.42), (5.54, 1.42), (5.16, 2.88), (4.95, 2.88)], y0, y1, body, bevel=False)
            # Crisp black rubber windshield side gasket along inner A-pillar edge
            gy0, gy1 = (y_in, y_in + 0.04) if side < 0 else (y_in - 0.04, y_in)
            p.prism([(5.44, 1.42), (5.52, 1.42), (5.14, 2.86), (5.06, 2.86)], gy0, gy1, P["rubber"], bevel=False)

        # 4) Recessed wraparound windshield glass (PROUD of cab cavity, cleanly seated inside A-pillars!)
        # Gently curved in Y (slightly bowed forward at center y=0)
        ws_ys = (-1.13, -0.78, 0.0, 0.78, 1.13)
        ws_bow = (0.0, 0.045, 0.065, 0.045, 0.0)
        ws_bot = [(5.44 + b, y, 1.44) for y, b in zip(ws_ys, ws_bow)]
        ws_top = [(5.07 + b, y, 2.85) for y, b in zip(ws_ys, ws_bow)]
        ws_bot_in = [(5.41 + b, y, 1.44) for y, b in zip(ws_ys, ws_bow)]
        ws_top_in = [(5.04 + b, y, 2.85) for y, b in zip(ws_ys, ws_bow)]
        for k in range(len(ws_ys) - 1):
            _loft(p, [
                [ws_bot[k], ws_top[k], ws_top_in[k], ws_bot_in[k]],
                [ws_bot[k + 1], ws_top[k + 1], ws_top_in[k + 1], ws_bot_in[k + 1]],
            ], rv_glass, cap_start=(k == 0), cap_end=(k == len(ws_ys) - 2))
        # Black lower/upper windshield gasket seals & center mullion divider
        p.prism([(5.42, 1.41), (5.54, 1.41), (5.52, 1.47), (5.40, 1.47)], -1.14, 1.14, P["rubber"], bevel=False)
        p.prism([(5.05, 2.82), (5.17, 2.82), (5.15, 2.89), (5.03, 2.89)], -1.14, 1.14, P["rubber"], bevel=False)
        p.prism([(5.48, 1.44), (5.52, 1.44), (5.15, 2.85), (5.11, 2.85)], -0.022, 0.022, P["charcoal"], bevel=False)
        # Twin windshield wipers resting along bottom of glass
        for sy in (-0.52, 0.52):
            _tube(p, (5.53, sy - 0.10, 1.43), (5.49, sy + 0.34, 1.56), 0.011, P["charcoal"], seg=6)
            _tube(p, (5.49, sy + 0.02, 1.52), (5.47, sy + 0.42, 1.62), 0.008, P["rubber"], seg=6)

        # 5) Upper aerodynamic fiberglass brow cap over windshield (z = 2.86..3.31)
        brow_rings = [
            [(4.95, -1.27, 2.86), (4.95, -1.23, 3.19), (4.95, -1.06, 3.30), (4.95, 1.06, 3.30), (4.95, 1.23, 3.19), (4.95, 1.27, 2.86)],
            [(5.17, -1.20, 2.86), (5.13, -1.14, 3.14), (5.06, -0.96, 3.24), (5.06, 0.96, 3.24), (5.13, 1.14, 3.14), (5.17, 1.20, 2.86)],
        ]
        _loft(p, brow_rings, body, cap_start=True, cap_end=True)
        # 5 amber roof clearance marker lights across upper brow
        for ly in (-0.92, -0.22, 0.0, 0.22, 0.92):
            p.box((5.10, ly - 0.045, 3.14), (5.16, ly + 0.045, 3.18), amber_lens, bevel=False)

        # Front radiator grille, bumper, headlights & bus-style mirrors
        p.box((5.54, -0.66, 0.72), (5.60, 0.66, 1.14), dark_int, bevel=False)
        for gz in (0.77, 0.85, 0.93, 1.01, 1.09):
            p.box((5.58, -0.64, gz), (5.62, 0.64, gz + 0.024), P["chrome"], bevel=False)
        # Front composite/chrome bumper
        p.box((5.50, -1.24, 0.42), (5.71, 1.24, 0.64), P["charcoal"], bevel=True)
        p.box((5.68, -0.82, 0.46), (5.725, 0.82, 0.59), P["chrome"], bevel=False)
        p.box((5.71, -0.16, 0.45), (5.735, 0.16, 0.60), P["white"], bevel=False)  # front license plate
        # Dual headlight assemblies (chrome reflector + clear lens + amber turn signal, zero daytime glow)
        for side in (-1, 1):
            hy0, hy1 = (0.76, 1.09) if side > 0 else (-1.09, -0.76)
            p.box((5.52, hy0, 0.84), (5.58, hy1, 1.06), P["charcoal"], bevel=False)
            p.box((5.55, hy0 + 0.02, 0.86), (5.59, hy1 - 0.02, 1.04), P["chrome"], bevel=False)
            p.box((5.58, hy0 + 0.02, 0.86), (5.61, hy1 - 0.02, 1.04), head_lens, bevel=False)
            ty0, ty1 = (1.09, 1.17) if side > 0 else (-1.17, -1.09)
            p.box((5.51, ty0, 0.85), (5.58, ty1, 1.05), amber_lens, bevel=False)
        # Extended bus-style side mirrors on curved tubular stalks
        for side in (-1, 1):
            _tube(p, (5.18, side * 1.25, 2.54), (5.56, side * 1.44, 2.46), 0.014, P["charcoal"], seg=8)
            _tube(p, (5.26, side * 1.25, 2.02), (5.56, side * 1.44, 2.06), 0.014, P["charcoal"], seg=8)
            p.box((5.52, side * 1.44 - 0.05, 2.02), (5.62, side * 1.44 + 0.05, 2.48), P["charcoal"], bevel=True)
            p.box((5.505, side * 1.44 - 0.04, 2.05), (5.525, side * 1.44 + 0.04, 2.45), P["chrome"], bevel=False)

        # ---- Entry door + folding steps (-Y curb side, x = 4.08..4.80) ----
        p.box((4.05, -1.288, 0.48), (4.83, -1.26, 2.52), P["charcoal"], bevel=False)  # dark perimeter gasket frame
        p.box((4.09, -1.296, 0.51), (4.79, -1.26, 2.48), body, bevel=False)  # body-coloured door leaf proud of frame
        _side_window(p, 4.18, 4.70, -1.296, 1.66, 2.38, -1, divider=False)  # upper door glass
        p.box((4.14, -1.320, 1.24), (4.24, -1.294, 1.38), P["charcoal"], bevel=False)  # paddle handle
        # Exterior entry grab handle beside door
        _tube(p, (3.98, -1.27, 1.18), (3.98, -1.33, 1.22), 0.012, P["chrome"], seg=6)
        _tube(p, (3.98, -1.27, 1.66), (3.98, -1.33, 1.62), 0.012, P["chrome"], seg=6)
        _tube(p, (3.98, -1.33, 1.22), (3.98, -1.33, 1.62), 0.015, alu_trim, seg=8)
        # 2-tier aluminum fold-out entry steps below threshold
        p.box((4.12, -1.44, 0.30), (4.76, -1.24, 0.34), alu_trim, bevel=False)
        p.box((4.12, -1.58, 0.14), (4.76, -1.36, 0.18), alu_trim, bevel=False)
        for sx in (4.14, 4.74):
            _tube(p, (sx, -1.24, 0.44), (sx, -1.54, 0.16), 0.014, chassis_m, seg=6)

        # ---- Slide-out rooms with perimeter seal seams & slide-topper awnings ----
        # Curb-side (-Y) rear bedroom slide-out (body panel proud of rubber perimeter seal!)
        p.box((-4.58, -1.305, 1.24), (-2.30, -1.26, 2.94), P["rubber"], bevel=False)
        p.box((-4.54, -1.318, 1.28), (-2.34, -1.26, 2.90), body, bevel=False)
        p.box((-4.54, -1.324, 1.28), (-2.34, -1.316, 1.40), stripe, bevel=False)  # livery stripe across slide-out
        p.box((-4.54, -1.324, 1.44), (-2.34, -1.316, 1.52), accent, bevel=False)
        p.box((-4.54, -1.324, 2.68), (-2.34, -1.316, 2.80), stripe, bevel=False)
        p.box((-4.60, -1.36, 2.92), (-2.28, -1.26, 3.01), alu_trim, bevel=False)  # slide topper cover
        # Driver-side (+Y) large living-room slide-out
        p.box((-1.85, 1.26, 1.18), (2.42, 1.305, 2.96), P["rubber"], bevel=False)
        p.box((-1.81, 1.26, 1.22), (2.38, 1.318, 2.92), body, bevel=False)
        p.box((-1.81, 1.316, 1.22), (2.38, 1.324, 1.40), stripe, bevel=False)
        p.box((-1.81, 1.316, 1.44), (2.38, 1.324, 1.52), accent, bevel=False)
        p.box((-1.81, 1.316, 2.68), (2.38, 1.324, 2.80), stripe, bevel=False)
        p.box((-1.87, 1.26, 2.94), (2.44, 1.36, 3.03), alu_trim, bevel=False)

        # ---- Individual framed coach windows (completely clear of door!) ----
        # Curb side (-Y)
        _side_window(p, 1.25, 2.60, -1.272, 1.66, 2.52, -1)
        _side_window(p, -0.78, 0.62, -1.272, 1.66, 2.52, -1)
        _side_window(p, -4.22, -2.72, -1.318, 1.72, 2.48, -1)
        # Driver side (+Y)
        _side_window(p, 4.02, 4.86, 1.272, 1.56, 2.60, 1, divider=False)
        _side_window(p, 0.25, 2.05, 1.318, 1.66, 2.52, 1)
        _side_window(p, -1.52, -0.32, 1.318, 1.72, 2.46, 1)
        _side_window(p, -4.45, -2.95, 1.272, 1.72, 2.48, 1)

        # ---- Coach livery stripes (cleanly clipped around door and wheel arches!) & basement bay seams ----
        for side in (-1, 1):
            wy = side * 1.276
            # Continuous upper livery band (above wheel arches, stops cleanly before door on -Y)
            x_end = 3.94 if side < 0 else 4.92
            for z0, h_b, m_b in ((1.18, 0.22, stripe), (1.44, 0.08, accent), (2.68, 0.12, stripe)):
                p.box((-5.46, wy - 0.008, z0), (x_end, wy + 0.008, z0 + h_b), m_b, bevel=False)
            # Basement luggage compartment door seams & stainless latches between wheels
            for bx in (-2.20, -1.00, 0.20, 1.40, 2.62):
                p.box((bx - 0.012, wy - 0.008, 0.48), (bx + 0.012, wy + 0.008, 1.14), P["charcoal"], bevel=False)
            p.box((-2.20, wy - 0.008, 1.13), (2.62, wy + 0.008, 1.155), P["charcoal"], bevel=False)
            for cx_b in (-1.60, -0.40, 0.80, 2.00):
                p.box((cx_b - 0.06, wy - 0.014, 0.56), (cx_b + 0.06, wy + 0.014, 0.62), P["chrome"], bevel=False)

        # ---- Patio awning rail & rolled awning (-Y curb side) ----
        p.box((-2.15, -1.29, 3.06), (3.85, -1.25, 3.13), alu_trim, bevel=False)  # top rail extrusion
        p.cyl((-2.10, -1.34, 3.07), 0.058, 5.90, awning_fab, seg=14, axis="X", bevel=False)  # rolled awning fabric
        for ax in (-2.10, 3.80):
            p.cyl((ax - 0.03, -1.34, 3.07), 0.066, 0.06, P["charcoal"], seg=12, axis="X", bevel=False)  # end caps
            p.box((ax - 0.03, -1.32, 1.38), (ax + 0.03, -1.27, 3.05), alu_trim, bevel=False)  # vertical support arm
            p.box((ax - 0.045, -1.33, 1.34), (ax + 0.045, -1.26, 1.44), P["charcoal"], bevel=False)  # lower mount bracket

        # ---- Rear bumper, taillights, license recess & aluminum roof access ladder (x = -5.50) ----
        p.box((-5.66, -1.24, 0.42), (-5.48, 1.24, 0.62), P["charcoal"], bevel=True)
        for side in (-1, 1):
            p.box((-5.53, side * 1.04 - 0.10, 0.88), (-5.49, side * 1.04 + 0.10, 1.28), tail_lens, bevel=False)
            p.box((-5.53, side * 1.04 - 0.10, 1.28), (-5.49, side * 1.04 + 0.10, 1.42), amber_lens, bevel=False)
        p.box((-5.53, -0.22, 3.12), (-5.49, 0.22, 3.18), tail_lens, bevel=False)  # high-mount brake light
        p.box((-5.52, -0.17, 0.92), (-5.49, 0.17, 1.12), P["white"], bevel=False)  # rear plate
        # Rear aluminum ladder (y = +0.46..+0.86) climbing up and over roof lip
        for ly in (0.46, 0.86):
            _tube(p, (-5.63, ly, 0.68), (-5.63, ly, 3.38), 0.017, alu_trim, seg=8)
            _tube(p, (-5.63, ly, 3.38), (-5.35, ly, 3.38), 0.017, alu_trim, seg=8)
            _tube(p, (-5.35, ly, 3.38), (-5.35, ly, 3.30), 0.017, alu_trim, seg=8)
            for sz in (0.85, 1.85, 2.85):
                _tube(p, (-5.50, ly, sz), (-5.63, ly, sz), 0.013, P["charcoal"], seg=6)
        for rz in (0.82, 1.14, 1.46, 1.78, 2.10, 2.42, 2.74, 3.06):
            _tube(p, (-5.63, 0.46, rz), (-5.63, 0.86, rz), 0.013, alu_trim, seg=8)

        # ---- Roof equipment: twin sculpted AC shrouds, MaxxAir vents, plumbing stack & dome antenna ----
        _roof_ac_shroud(p, -1.85, 0.0, 3.31)
        _roof_ac_shroud(p, 1.65, 0.0, 3.31)
        _roof_vent(p, -4.05, 0.0, 3.31)
        _roof_vent(p, -0.10, 0.25, 3.31)
        p.cyl((-3.10, -0.70, 3.30), 0.04, 0.20, P["charcoal"], seg=10, bevel=False)  # plumbing vent
        p.sphere((3.30, 0.0, 3.31), 0.28, ac_shroud, sub=2, scale=(1.0, 1.0, 0.68))  # satellite dome

        out.append(p.obj(f"RV {name}", coll, bevel=0.01, segments=2))

    # ---- 3: Travel Trailer (R49) -----------------------------------------------------------------------------------
    p = Part()
    t_body = mat("Trailer Cream", (0.68, 0.66, 0.60), rough=0.30, coat=0.65, metal=0.05, archetype="metal", weathering=0.22)
    t_teal = mat("Trailer Teal", (0.11, 0.27, 0.29), rough=0.32, coat=0.60, metal=0.08, archetype="metal", weathering=0.20)
    t_accent = mat("Trailer Accent Slate", (0.16, 0.18, 0.21), rough=0.35, coat=0.55, metal=0.10, archetype="metal", weathering=0.20)
    lp_white = mat("Trailer Propane White", (0.66, 0.65, 0.62), rough=0.38, metal=0.25, archetype="metal", weathering=0.25)

    # True curved-roof aerodynamic coach silhouette in XZ, lofted cleanly across Y in [-1.20, +1.20]
    tt_prof = [
        (-3.68, 0.62), (-3.72, 0.90), (-3.72, 2.74), (-3.65, 2.92), (-3.48, 3.01),
        (0.0, 3.06), (2.45, 3.02), (2.82, 2.94), (3.10, 2.72), (3.26, 2.34),
        (3.36, 1.80), (3.38, 1.24), (3.26, 0.56), (-3.56, 0.56),
    ]
    _loft(p, [[(x, y, z) for x, z in tt_prof] for y in (-1.20, 1.20)], t_body, cap_start=True, cap_end=True)

    # Aluminum J-rail perimeter edge molding along roof/front/rear edges
    for side in (-1, 1):
        ey = side * 1.208
        for i in range(len(tt_prof) - 2):
            a, b = tt_prof[i], tt_prof[i + 1]
            _tube(p, (a[0], ey, a[1]), (b[0], ey, b[1]), 0.016, alu_trim, seg=6)
    # Diamond-plate stone guard hugging lower curved front nose
    sg_pts = [(3.28, 0.56), (3.40, 1.24), (3.37, 1.38), (3.22, 1.38), (3.16, 0.56)]
    p.prism(sg_pts, -1.19, 1.19, diamond_m, bevel=False)

    # Steel I-beam chassis underframe + 4 corner scissor stabilizer jacks
    for sy in (-0.72, 0.72):
        p.box((-3.55, sy - 0.045, 0.44), (3.15, sy + 0.045, 0.56), chassis_m, bevel=False)
    for cx_j in (-3.25, 2.75):
        for sy in (-0.82, 0.82):
            p.box((cx_j - 0.14, sy - 0.06, 0.34), (cx_j + 0.14, sy + 0.06, 0.46), chassis_m, bevel=False)

    # Tandem axle wheels (x = -0.82 and x = +0.06, r = 0.36 touching z = 0) + flared tandem fender wells
    for side in (-1, 1):
        wy = side * 1.20
        # Recessed dark wheel-well backing tucked BEHIND inner tire face so full tires show cleanly
        p.box((-1.26, min(side * 0.90, side * 0.72), 0.54),
              (0.50, max(side * 0.90, side * 0.72), 0.98), dark_int, bevel=False)
        # Sculpted charcoal tandem fender flare spanning both tires
        _wheel_arch_flare(p, -0.38, wy, 0.54, 0.44, side, P["charcoal"], n=12, half_span_extra=0.44)
        _wheel(p, -0.82, side * 1.07, 0.36, 0.21, side, rim_m=alloy_m)
        _wheel(p, 0.06, side * 1.07, 0.36, 0.21, side, rim_m=alloy_m)

    # Entry door with window, latch, assist handle & 2-step fold-out stairs (-Y curb side, x = 1.18..1.88)
    p.box((1.15, -1.224, 0.60), (1.91, -1.19, 2.48), P["white"], bevel=False)
    p.box((1.19, -1.230, 0.63), (1.87, -1.19, 2.44), t_body, bevel=False)
    _side_window(p, 1.30, 1.76, -1.230, 1.66, 2.30, -1, divider=False)
    p.box((1.24, -1.258, 1.28), (1.33, -1.226, 1.40), P["charcoal"], bevel=False)  # door latch
    _tube(p, (1.07, -1.20, 1.26), (1.07, -1.26, 1.30), 0.011, P["chrome"], seg=6)
    _tube(p, (1.07, -1.20, 1.72), (1.07, -1.26, 1.68), 0.011, P["chrome"], seg=6)
    _tube(p, (1.07, -1.26, 1.30), (1.07, -1.26, 1.68), 0.014, P["charcoal"], seg=8)
    # 2-tier fold-out steel entry steps below threshold
    p.box((1.22, -1.42, 0.36), (1.84, -1.20, 0.40), chassis_m, bevel=False)
    p.box((1.22, -1.58, 0.17), (1.84, -1.36, 0.21), chassis_m, bevel=False)
    for sx in (1.24, 1.82):
        _tube(p, (sx, -1.20, 0.54), (sx, -1.55, 0.19), 0.013, chassis_m, seg=6)
    # Front pass-through storage compartment door (-Y) — cream hatch proud of dark perimeter seal
    p.box((2.12, -1.216, 0.68), (2.86, -1.19, 1.22), P["charcoal"], bevel=False)
    p.box((2.15, -1.223, 0.71), (2.83, -1.19, 1.19), t_body, bevel=False)
    p.box((2.45, -1.236, 0.76), (2.54, -1.220, 0.81), P["chrome"], bevel=False)

    # Individual framed coach windows (curb side, off-side & rear)
    _side_window(p, -2.85, -1.45, -1.204, 1.46, 2.26, -1)
    _side_window(p, -0.70, 0.58, -1.204, 1.56, 2.24, -1)
    _side_window(p, -2.85, -1.15, 1.204, 1.46, 2.26, 1)
    _side_window(p, 1.10, 2.38, 1.204, 1.56, 2.24, 1)
    # Rear picture window
    p.box((-3.75, -0.82, 1.50), (-3.71, 0.82, 2.34), P["charcoal"], bevel=False)
    p.box((-3.735, -0.78, 1.54), (-3.71, 0.78, 2.30), dark_int, bevel=False)
    p.box((-3.746, -0.77, 1.55), (-3.736, 0.77, 2.29), rv_glass, bevel=False)

    # Coach accent stripes (cleanly clipped clear of entry door and wheel fender!)
    for side in (-1, 1):
        wy = side * 1.206
        if side < 0:
            segs = ((-3.66, 1.06), (1.96, 3.16))
        else:
            segs = ((-3.66, 3.16),)
        for xa, xb in segs:
            p.box((xa, wy - 0.006, 1.16), (xb, wy + 0.006, 1.36), t_teal, bevel=False)
            p.box((xa, wy - 0.006, 1.38), (xb, wy + 0.006, 1.44), t_accent, bevel=False)
            p.box((xa, wy - 0.006, 2.52), (xb, wy + 0.006, 2.60), t_teal, bevel=False)

    # Patio awning on -Y curb side
    p.cyl((-2.50, -1.25, 2.82), 0.052, 4.75, awning_fab, seg=14, axis="X", bevel=False)
    for ax in (-2.50, 2.25):
        p.cyl((ax - 0.025, -1.25, 2.82), 0.058, 0.05, P["charcoal"], seg=10, axis="X", bevel=False)
        p.box((ax - 0.025, -1.24, 1.34), (ax + 0.025, -1.20, 2.80), alu_trim, bevel=False)

    # ---- Proper V-shaped steel A-frame hitch tongue with jack & twin propane tanks ----
    for side in (-1, 1):
        _tube(p, (3.00, side * 0.72, 0.49), (4.86, side * 0.03, 0.49), 0.048, chassis_m, seg=8)
    # Cross-plate tray across A-frame holding twin 20-lb propane tanks & battery box
    p.box((3.42, -0.44, 0.51), (4.24, 0.44, 0.56), chassis_m, bevel=False)
    # Ball coupler head + latch at front apex
    p.box((4.78, -0.075, 0.44), (5.00, 0.075, 0.56), chassis_m, bevel=True)
    p.cyl((4.94, 0.0, 0.42), 0.055, 0.14, chassis_m, seg=12, bevel=False)
    # Safety chains draped subtly under coupler
    for side in (-1, 1):
        _tube(p, (4.76, side * 0.06, 0.46), (4.88, side * 0.09, 0.34), 0.010, P["chrome"], seg=6)
    # Hand-crank tongue jack resting solidly on z = 0
    p.box((4.48, -0.075, 0.0), (4.64, 0.075, 0.025), chassis_m, bevel=False)  # ground footpad
    p.cyl((4.56, 0.0, 0.02), 0.024, 0.48, P["chrome"], seg=12, bevel=False)  # inner telescoping shaft
    p.cyl((4.56, 0.0, 0.48), 0.036, 0.54, chassis_m, seg=12, bevel=False)  # outer jack tube
    p.box((4.51, -0.05, 0.99), (4.62, 0.05, 1.07), chassis_m, bevel=False)  # top gear head
    _tube(p, (4.56, 0.04, 1.03), (4.56, 0.18, 1.03), 0.010, P["chrome"], seg=6)  # crank arm
    _tube(p, (4.56, 0.18, 1.03), (4.56, 0.18, 1.13), 0.014, P["rubber"], seg=6)  # crank grip
    # Twin 20 lb propane bottles + protective collars + regulator manifold
    for py in (-0.19, 0.19):
        p.cyl((3.96, py, 0.56), 0.155, 0.38, lp_white, seg=16, bevel=False)
        p.sphere((3.96, py, 0.94), 0.155, lp_white, sub=2, scale=(1.0, 1.0, 0.42))
        p.cyl((3.96, py, 0.98), 0.09, 0.09, lp_white, seg=12, bevel=False)  # protective valve collar
        p.cyl((3.96, py, 1.02), 0.024, 0.06, P["gold"], seg=8, bevel=False)  # brass valve
    _tube(p, (3.96, -0.19, 1.05), (3.96, 0.19, 1.05), 0.012, P["charcoal"], seg=6)  # regulator bar
    # 12V battery box tucked behind propane tanks
    p.box((3.46, -0.17, 0.56), (3.72, 0.17, 0.82), P["charcoal"], bevel=True)

    # Rear steel tube bumper + spare tire + rear ladder + taillights + clearance markers
    p.box((-3.90, -1.16, 0.44), (-3.68, 1.16, 0.56), chassis_m, bevel=False)
    # Rear spare tire mounted on bumper (-Y side of rear wall)
    p.cyl((-3.94, -0.45, 0.92), 0.34, 0.21, P["rubber"], seg=18, axis="X", bevel=False)
    p.cyl((-3.955, -0.45, 0.92), 0.19, 0.04, alloy_m, seg=14, axis="X", bevel=False)
    for side in (-1, 1):
        p.box((-3.75, side * 0.96 - 0.12, 0.78), (-3.71, side * 0.96 + 0.12, 0.94), tail_lens, bevel=False)
        p.box((-3.75, side * 1.06 - 0.04, 2.74), (-3.71, side * 1.06 + 0.04, 2.80), tail_lens, bevel=False)
        p.box((3.22, side * 1.02 - 0.04, 2.58), (3.28, side * 1.02 + 0.04, 2.64), amber_lens, bevel=False)
    # Rear ladder (+Y side of rear wall)
    for ly in (0.48, 0.84):
        _tube(p, (-3.84, ly, 0.58), (-3.84, ly, 3.06), 0.015, alu_trim, seg=8)
        _tube(p, (-3.84, ly, 3.06), (-3.56, ly, 3.06), 0.015, alu_trim, seg=8)
    for rz in (0.82, 1.14, 1.46, 1.78, 2.10, 2.42, 2.74):
        _tube(p, (-3.84, 0.48, rz), (-3.84, 0.84, rz), 0.012, alu_trim, seg=6)
    # Roof AC shroud + vents
    _roof_ac_shroud(p, 0.15, 0.0, 3.05, length=1.10, width=0.72, height=0.28)
    _roof_vent(p, -2.05, 0.0, 3.04)
    _roof_vent(p, 1.80, 0.0, 3.03)

    out.append(p.obj("RV Travel Trailer", coll, bevel=0.01, segments=2))

    # ---- 4: Aluminium Caravan — True Airstream Cross-Section + Geometric Riveted Panel Seams + Attached Hitch (R50) ---
    p = Part()
    alu = mat("Polished Aluminium", (0.76, 0.78, 0.80), rough=0.25, metal=0.92, archetype="metal", weathering=0.18)
    alu_seam = mat("Airstream Seam Alu", (0.68, 0.70, 0.73), rough=0.31, metal=0.88, archetype="metal", weathering=0.24)
    alu_rivet = mat("Airstream Rivet", (0.82, 0.84, 0.86), rough=0.22, metal=0.94, archetype="metal", weathering=0.14)

    # True flat-bottomed, rounded-shoulder, arched-crown Airstream cross-section (28 pts CCW around YZ)
    z_belly = 0.48
    max_hw = 1.22
    crown_h = 2.34  # roof crown at z = 0.48 + 2.34 = 2.82 m

    def _airstream_yz(n_arch=20):
        """Unit cross-section coordinates (u_y in [-1, 1], u_z in [0, 1]) with flat belly & rounded Airstream crown."""
        pts = [(-0.82, 0.0), (0.82, 0.0)]  # flat belly pan
        # Right lower tumblehome curve from (0.82, 0.0) up to max beltline (1.00, 0.28)
        for k in range(1, 4):
            t = k / 3.0
            a = -math.pi * 0.5 + math.pi * 0.5 * t
            pts.append((0.82 + 0.18 * math.cos(a), 0.28 + 0.28 * math.sin(a)))
        # Upper walls & generously arched semi-elliptical Airstream roof crown from right beltline to left beltline
        for k in range(1, n_arch):
            t = k / float(n_arch)
            a = math.pi * t
            # Superellipse (n=2.3) gives authentic upright Airstream shoulders + smooth domed roof
            ca, sa = math.cos(a), math.sin(a)
            uy = math.copysign(abs(ca) ** 0.84, ca)
            uz = 0.28 + 0.72 * (sa ** 0.86)
            pts.append((uy, uz))
        # Left lower tumblehome curve from (-1.00, 0.28) back to (-0.82, 0.0)
        for k in range(0, 3):
            t = k / 3.0
            a = math.pi + math.pi * 0.5 * t
            pts.append((-0.82 + 0.18 * math.cos(a), 0.28 + 0.28 * math.sin(a)))
        return pts

    base_yz = _airstream_yz(20)

    def _as_station_ring(x, sy, sz, z_lift=0.0, pad=0.0):
        ring = []
        for uy, uz in base_yz:
            y = uy * (max_hw * sy + pad)
            z = z_belly + z_lift + uz * (crown_h * sz + pad)
            ring.append((x, y, z))
        return ring

    # Longitudinal stations: smoothly curved bullet tail (-3.65..-2.20), barrel (-2.20..+2.05), bullet nose (+2.05..+3.45)
    body_stations = []
    # Rear bullet end cap (6 smooth rings)
    for t in (0.98, 0.90, 0.76, 0.56, 0.30, 0.0):
        x = -2.20 - 1.42 * t
        s = math.sqrt(max(0.02, 1.0 - t ** 2.2))
        z_lift = 0.16 * (1.0 - s)  # slight bottom departure taper at very rear
        body_stations.append((x, s, 0.18 + 0.82 * s, z_lift))
    # Main cylindrical Airstream barrel stations (aligned with riveted aluminum sheet seams)
    seam_xs = (-2.20, -1.35, -0.50, 0.35, 1.20, 2.05)
    for sx in seam_xs[1:]:
        body_stations.append((sx, 1.0, 1.0, 0.0))
    # Front bullet nose cap (6 smooth rings)
    for t in (0.30, 0.56, 0.76, 0.90, 0.98):
        x = 2.05 + 1.38 * t
        s = math.sqrt(max(0.02, 1.0 - t ** 2.2))
        z_lift = 0.08 * (1.0 - s)  # belly stays low so A-frame hitch connects directly into chassis!
        body_stations.append((x, s, 0.22 + 0.78 * s, z_lift))

    _loft(p, [_as_station_ring(x, sy, sz, zl) for x, sy, sz, zl in body_stations], alu, cap_start=True, cap_end=True)

    # Geometric riveted panel seams (proud lap-seam bands + physical rivet head rows along circumferential seams!)
    seam_defs = [(x, 1.0, 1.0, 0.0) for x in seam_xs]
    # Add two curved end-cap gore seam rings on nose & tail
    for t_e, sign_e in ((0.56, -1), (0.56, 1)):
        s_e = math.sqrt(max(0.02, 1.0 - t_e ** 2.2))
        x_e = (2.05 + 1.38 * t_e) if sign_e > 0 else (-2.20 - 1.42 * t_e)
        zl_e = (0.08 if sign_e > 0 else 0.16) * (1.0 - s_e)
        seam_defs.append((x_e, s_e, (0.22 if sign_e > 0 else 0.18) + (0.78 if sign_e > 0 else 0.82) * s_e, zl_e))

    for sx, sy, sz, zl in seam_defs:
        # Crisp proud circumferential aluminum panel lap-seam band (9 mm proud, 24 mm wide)
        r_a = _as_station_ring(sx - 0.012, sy, sz, zl, pad=0.009)
        r_b = _as_station_ring(sx + 0.012, sy, sz, zl, pad=0.009)
        _loft(p, [r_a, r_b], alu_seam, cap_start=False, cap_end=False)
        # Physical geometric rivet heads spaced cleanly along the panel seam
        pts_seam = _as_station_ring(sx, sy, sz, zl, pad=0.012)
        for idx_r in range(2, len(pts_seam)):
            rx_p, ry_p, rz_p = pts_seam[idx_r]
            if rz_p > z_belly + 0.22:
                p.sphere((rx_p, ry_p, rz_p), 0.013, alu_rivet, sub=1)

    # Iconic continuous wraparound horizontal chrome/rubber beltline rub-rail at z = 1.14
    belt_pts = []
    # Right side (+Y), around nose, down left side (-Y), around tail
    for x in (-2.20, -1.35, -0.50, 0.35, 1.20, 2.05):
        belt_pts.append((x, max_hw + 0.018, 1.14))
    for k in range(1, 9):
        a = -math.pi * 0.5 + math.pi * k / 9.0
        # Nose contour in XY at beltline
        ang = math.pi * 0.5 - math.pi * k / 9.0
        belt_pts.append((2.05 + 1.36 * math.cos(ang), (max_hw + 0.018) * math.sin(ang), 1.14))
    for x in (2.05, 1.20, 0.35, -0.50, -1.35, -2.20):
        belt_pts.append((x, -(max_hw + 0.018), 1.14))
    for k in range(1, 9):
        ang = -math.pi * 0.5 - math.pi * k / 9.0
        belt_pts.append((-2.20 + 1.38 * math.cos(ang), (max_hw + 0.018) * math.sin(ang), 1.14))
    for i in range(len(belt_pts)):
        _tube(p, belt_pts[i], belt_pts[(i + 1) % len(belt_pts)], 0.019, P["charcoal"], seg=6)
        _tube(p, (belt_pts[i][0], belt_pts[i][1], 1.162),
              (belt_pts[(i + 1) % len(belt_pts)][0], belt_pts[(i + 1) % len(belt_pts)][1], 1.162), 0.008, P["chrome"], seg=6)

    # Curved lower nose rock guards (perforated/ribbed stainless shields hugging lower front corners)
    for side in (-1, 1):
        rg_rings = []
        for tz in (0.04, 0.25):
            ring = []
            for k in range(6):
                ang = side * (0.25 + 0.85 * k / 5.0)
                rx_g = 2.05 + 1.37 * math.cos(ang)
                ry_g = (max_hw + 0.015) * math.sin(ang) * (0.86 + 0.14 * tz / 0.25)
                rz_g = z_belly + 0.06 + tz * crown_h
                ring.append((rx_g, ry_g, rz_g))
            rg_rings.append(ring)
        # Thicken rock guard ribbon slightly
        for k in range(5):
            a0, a1 = rg_rings[0][k], rg_rings[0][k + 1]
            b0, b1 = rg_rings[1][k], rg_rings[1][k + 1]
            _tube(p, a0, b0, 0.012, diamond_m, seg=6)
            _loft(p, [
                [a0, b0, (b0[0] - 0.018, b0[1] * 0.985, b0[2]), (a0[0] - 0.018, a0[1] * 0.985, a0[2])],
                [a1, b1, (b1[0] - 0.018, b1[1] * 0.985, b1[2]), (a1[0] - 0.018, a1[1] * 0.985, a1[2])],
            ], diamond_m, cap_start=True, cap_end=True)

    # ---- Attached continuous steel A-frame hitch (directly welded into belly chassis — ZERO gap!) ----
    for sy in (-0.64, 0.64):
        p.box((-2.40, sy - 0.04, 0.38), (2.40, sy + 0.04, 0.49), chassis_m, bevel=False)
        _tube(p, (2.25, sy, 0.44), (4.65, sy * 0.04, 0.44), 0.045, chassis_m, seg=8)
    p.box((3.20, -0.40, 0.45), (4.12, 0.40, 0.50), chassis_m, bevel=False)  # LP/jack mount deck
    # Ball coupler + safety chains
    p.box((4.58, -0.07, 0.39), (4.80, 0.07, 0.51), chassis_m, bevel=True)
    p.cyl((4.74, 0.0, 0.37), 0.052, 0.13, chassis_m, seg=12, bevel=False)
    for side in (-1, 1):
        _tube(p, (4.56, side * 0.055, 0.41), (4.68, side * 0.085, 0.30), 0.009, P["chrome"], seg=6)
    # Electric tongue jack touching z = 0
    p.box((4.26, -0.07, 0.0), (4.42, 0.07, 0.024), chassis_m, bevel=False)
    p.cyl((4.34, 0.0, 0.02), 0.022, 0.44, P["chrome"], seg=12, bevel=False)
    p.cyl((4.34, 0.0, 0.44), 0.036, 0.50, P["charcoal"], seg=12, bevel=False)
    p.box((4.28, -0.055, 0.92), (4.40, 0.055, 1.03), P["charcoal"], bevel=True)  # electric jack head
    # Streamlined Airstream aluminum LP bottle shroud cover
    sh_r0 = [(3.54, -0.32, 0.50), (4.06, -0.26, 0.50), (4.06, 0.26, 0.50), (3.54, 0.32, 0.50)]
    sh_r1 = [(3.56, -0.30, 0.94), (4.02, -0.24, 0.94), (4.02, 0.24, 0.94), (3.56, 0.30, 0.94)]
    sh_r2 = [(3.62, -0.22, 1.04), (3.94, -0.18, 1.04), (3.94, 0.18, 1.04), (3.62, 0.22, 1.04)]
    _loft(p, [sh_r0, sh_r1, sh_r2], alu_seam, cap_start=True, cap_end=True)

    # ---- Wraparound curved 3-panel panoramic front & rear windows (conforming cleanly outside bullet curvature!) ----
    def _curved_end_window(x_base, sign_x, z0, z1, ang_span, n_seg=12):
        """Curved wraparound window hugging the Airstream bullet nose or tail without skin poke-through."""
        rad_x = 1.38 if sign_x > 0 else 1.42

        def _pt(ang, zz, pad):
            uz = (zz - z_belly) / crown_h
            # Match _airstream_yz upper arch width cleanly with generous clearance over faceted end-cap loft
            sa = max(0.05, min(1.0, (uz - 0.28) / 0.72))
            ca = math.sqrt(max(0.0, 1.0 - sa ** (2.0 / 0.86)))
            hw_z = max_hw * (ca ** 0.84) if uz > 0.28 else max_hw
            # Account for bullet-cap superellipse radius bulging slightly at mid-angles
            rx_z = rad_x * (0.985 if uz > 0.55 else 1.015)
            cx_a = math.cos(ang)
            sy_a = math.sin(ang)
            return (x_base + sign_x * (rx_z + pad) * cx_a, (hw_z + pad) * sy_a, zz)

        for pad_f, m_f, dz_f in ((0.036, P["charcoal"], 0.036), (0.042, dark_int, 0.0), (0.050, rv_glass, -0.008)):
            za, zb = z0 - dz_f, z1 + dz_f
            for i in range(n_seg):
                a0 = -ang_span + 2.0 * ang_span * i / n_seg
                a1 = -ang_span + 2.0 * ang_span * (i + 1) / n_seg
                r0 = [_pt(a0, za, pad_f - 0.016), _pt(a0, zb, pad_f - 0.016), _pt(a0, zb, pad_f), _pt(a0, za, pad_f)]
                r1 = [_pt(a1, za, pad_f - 0.016), _pt(a1, zb, pad_f - 0.016), _pt(a1, zb, pad_f), _pt(a1, za, pad_f)]
                _loft(p, [r0, r1], m_f, cap_start=(i == 0), cap_end=(i == n_seg - 1))
        # Two vertical window mullions dividing wraparound glass into 3 panoramic panes
        for ma in (-ang_span * 0.42, ang_span * 0.42):
            _tube(p, _pt(ma, z0 - 0.025, 0.048), _pt(ma, z1 + 0.025, 0.048), 0.017, P["charcoal"], seg=6)

    _curved_end_window(2.05, 1, 1.32, 1.98, math.radians(66.0), n_seg=12)
    _curved_end_window(-2.20, -1, 1.34, 1.96, math.radians(56.0), n_seg=10)

    # ---- Rounded-top Airstream entry door (-Y curb side, x = 0.96..1.72) + retractable step ----
    door_x0, door_x1 = 0.96, 1.72
    # Dark rubber gasket frame slightly recessed behind the brushed aluminum door panel!
    p.box((door_x0 - 0.032, -1.230, 0.58), (door_x1 + 0.032, -1.14, 2.06), P["charcoal"], bevel=False)
    p.box((door_x0, -1.240, 0.61), (door_x1, -1.14, 2.03), alu_seam, bevel=False)
    # Rounded upper door arch conforming neatly inside the curved shoulder
    p.cyl((0.5 * (door_x0 + door_x1), -1.230, 2.02), 0.37, 0.12, P["charcoal"], seg=14, axis="Y", bevel=False)
    p.cyl((0.5 * (door_x0 + door_x1), -1.238, 2.02), 0.34, 0.12, alu_seam, seg=14, axis="Y", bevel=False)
    _side_window(p, door_x0 + 0.14, door_x1 - 0.14, -1.240, 1.48, 2.02, -1, divider=False)
    p.box((door_x0 + 0.06, -1.262, 1.24), (door_x0 + 0.15, -1.236, 1.34), P["chrome"], bevel=False)  # polished latch
    # Retractable aluminum entry step below door
    p.box((door_x0 + 0.06, -1.42, 0.24), (door_x1 - 0.06, -1.16, 0.28), alu_trim, bevel=False)
    for sx in (door_x0 + 0.10, door_x1 - 0.10):
        _tube(p, (sx, -1.14, 0.48), (sx, -1.39, 0.26), 0.013, chassis_m, seg=6)

    # ---- Framed side awning windows (conformed tightly to side wall y = +-1.195) + Zip-Dee awning ----
    _side_window(p, -1.92, -0.45, -1.198, 1.34, 1.98, -1)
    _side_window(p, -0.15, 0.65, -1.198, 1.38, 1.96, -1, divider=False)
    _side_window(p, -1.92, -0.18, 1.198, 1.34, 1.98, 1)
    _side_window(p, 0.45, 1.72, 1.198, 1.36, 1.96, 1)
    # Slim brushed-aluminum Zip-Dee awning tube along -Y upper shoulder
    p.cyl((-2.00, -1.12, 2.38), 0.048, 3.85, alu_trim, seg=14, axis="X", bevel=False)
    for ax in (-1.95, 1.80):
        _tube(p, (ax, -1.12, 2.36), (ax, -1.23, 1.18), 0.014, alu_trim, seg=6)

    # ---- Tandem wheels inside polished aluminum wheel-well skirts + iconic domed chrome moon hubcaps ----
    for side in (-1, 1):
        wy = side * 1.19
        p.box((-1.18, min(side * 0.90, side * 0.72), 0.48),
              (0.48, max(side * 0.90, side * 0.72), 0.92), dark_int, bevel=False)
        _wheel_arch_flare(p, -0.35, wy, 0.48, 0.42, side, alu_seam, n=12, half_span_extra=0.40)
        _wheel(p, -0.76, side * 1.07, 0.36, 0.21, side, rim_m=P["chrome"], moon_cap=True)
        _wheel(p, 0.06, side * 1.07, 0.36, 0.21, side, rim_m=P["chrome"], moon_cap=True)

    # ---- Roof AC, vents, taillights & bullet clearance lights ----
    _roof_ac_shroud(p, -0.35, 0.0, 2.80, length=1.08, width=0.68, height=0.25)
    _roof_vent(p, -1.70, 0.0, 2.79)
    _roof_vent(p, 1.15, 0.0, 2.79)
    for side in (-1, 1):
        # Round classic Airstream rear taillights
        p.cyl((-3.52, side * 0.72, 1.02), 0.075, 0.04, P["chrome"], seg=12, axis="X", bevel=False)
        p.cyl((-3.54, side * 0.72, 1.02), 0.062, 0.03, tail_lens, seg=12, axis="X", bevel=False)
    for ly in (-0.52, 0.0, 0.52):
        p.sphere((2.82, ly, 2.48), 0.032, amber_lens, sub=1)
        p.sphere((-2.98, ly, 2.48), 0.032, tail_lens, sub=1)

    out.append(p.obj("RV Aluminium Caravan", coll, bevel=0.008, segments=2))
    return out


def picnic_table(P, coll):
    import bmesh
    from mathutils import Matrix, Vector

    timber = mat("Picnic Timber", (0.31, 0.21, 0.125), rough=0.76, archetype="wood", weathering=0.45)
    frame_wood = mat("Picnic Frame Wood", (0.26, 0.175, 0.10), rough=0.80, archetype="wood", weathering=0.52)
    galv = mat("Picnic Hardware Galv", (0.58, 0.60, 0.62), rough=0.38, metal=0.85, archetype="metal", weathering=0.30)

    def _beam(p, a, b, wx, wz, m, bevel=True):
        """Rectangular timber plank/strut running from point `a` to `b` with cross-section (wx along X, wz perpendicular)."""
        va, vb = Vector(a), Vector(b)
        d = vb - va
        L = d.length
        if L < 1e-5:
            return
        verts = bmesh.ops.create_cube(p.bm, size=1.0)["verts"]
        bmesh.ops.scale(p.bm, vec=(wx, L, wz), verts=verts)
        # Align local +Y along d, keeping local +X horizontal when possible
        y_ax = d.normalized()
        ref = Vector((1.0, 0.0, 0.0)) if abs(y_ax.x) < 0.9 else Vector((0.0, 0.0, 1.0))
        z_ax = ref.cross(y_ax).normalized()
        x_ax = y_ax.cross(z_ax).normalized()
        rot = Matrix((
            (x_ax.x, y_ax.x, z_ax.x, 0.0),
            (x_ax.y, y_ax.y, z_ax.y, 0.0),
            (x_ax.z, y_ax.z, z_ax.z, 0.0),
            (0.0, 0.0, 0.0, 1.0),
        ))
        bmesh.ops.transform(p.bm, matrix=Matrix.Translation((va + vb) * 0.5) @ rot, verts=verts)
        p._finish(verts, m, bevel)

    p = Part()
    L = 1.84  # 6 ft real-world campground picnic table
    hx = L * 0.5

    # 1. Planked tabletop: 5 distinct beveled 2x6 planks (0.138 m wide x 0.038 m thick, 1.2 cm gaps), top at z = 0.76 m
    top_n = 5
    plank_w, gap, thick = 0.138, 0.012, 0.038
    pitch = plank_w + gap
    y_start = -0.5 * ((top_n - 1) * pitch)
    for i in range(top_n):
        yc = y_start + i * pitch
        p.box((-hx, yc - plank_w * 0.5, 0.76 - thick), (hx, yc + plank_w * 0.5, 0.76), timber)

    # 2. Planked benches (both sides): 2 distinct 2x6 planks per bench (top at z = 0.45 m)
    b_w, b_gap = 0.128, 0.012
    for side in (-1, 1):
        for off in (-0.5 * (b_w + b_gap), 0.5 * (b_w + b_gap)):
            yc = side * 0.60 + off
            p.box((-hx, yc - b_w * 0.5, 0.45 - thick), (hx, yc + b_w * 0.5, 0.45), timber)

    # 3. A-frame timber joinery at x = -0.62 and x = +0.62
    for fx in (-0.62, 0.62):
        # Upper tabletop cleat (2x4 beneath tabletop planks)
        p.box((fx - 0.022, -0.36, 0.635), (fx + 0.022, 0.36, 0.722), frame_wood)
        # Horizontal bench cross-beam (2x6 supporting both benches, chamfered bottom corners)
        p.box((fx - 0.022, -0.71, 0.315), (fx + 0.022, 0.71, 0.412), frame_wood)
        # Splayed A-frame 2x6 legs running from top cleat (y=+-0.23, z=0.71) out to ground (y=+-0.66, z=0.0)
        for side in (-1, 1):
            # Build leg as clean trapezoidal prism in YZ extruded along X so top and ground-contact bottom are dead flat!
            y_top_in, y_top_out = side * 0.18, side * 0.30
            y_bot_in, y_bot_out = side * 0.53, side * 0.65
            # Order CCW in YZ plane
            leg_pts = [(y_bot_in, 0.0), (y_bot_out, 0.0), (y_top_out, 0.72), (y_top_in, 0.72)]
            if side < 0:
                leg_pts = [(y_bot_out, 0.0), (y_bot_in, 0.0), (y_top_in, 0.72), (y_top_out, 0.72)]
            # Extrude along X around fx (offset slightly outside cleat so joinery laps authentically!)
            x_off = 0.044 if fx > 0 else -0.044
            x0, x1 = min(fx + x_off - 0.02, fx + x_off + 0.02), max(fx + x_off - 0.02, fx + x_off + 0.02)
            # Build leg faces directly in bmesh
            f0 = [p.bm.verts.new((x0, y, z)) for y, z in leg_pts]
            f1 = [p.bm.verts.new((x1, y, z)) for y, z in leg_pts]
            faces = [p.bm.faces.new(f0[::-1]), p.bm.faces.new(f1)]
            for i in range(4):
                j = (i + 1) % 4
                faces.append(p.bm.faces.new((f0[i], f0[j], f1[j], f1[i])))
            bmesh.ops.recalc_face_normals(p.bm, faces=faces)
            p._finish(f0 + f1, frame_wood, True)

            # Galvanized carriage bolts at upper cleat & bench cross-beam intersections
            bx = fx + (0.068 if fx > 0 else -0.068)
            p.cyl((bx - (0.015 if fx > 0 else 0.0), side * 0.25, 0.675), 0.014, 0.018, galv, seg=8, axis="X", bevel=False)
            p.cyl((bx - (0.015 if fx > 0 else 0.0), side * 0.43, 0.365), 0.014, 0.018, galv, seg=8, axis="X", bevel=False)
            # Bench cleat outer bolts
            p.cyl((fx - 0.032, side * 0.60, 0.365), 0.012, 0.064, galv, seg=8, axis="X", bevel=False)

    # 4. Central longitudinal spine cleat + diagonal A-frame anti-racking braces
    p.box((-0.66, -0.042, 0.665), (0.66, 0.042, 0.722), frame_wood)
    for sx in (-1, 1):
        _beam(p, (sx * 0.62, 0.0, 0.365), (sx * 0.14, 0.0, 0.69), 0.038, 0.075, frame_wood, bevel=True)
        p.cyl((sx * 0.58, -0.045, 0.365), 0.012, 0.09, galv, seg=8, axis="Y", bevel=False)
        p.cyl((sx * 0.16, -0.045, 0.685), 0.012, 0.09, galv, seg=8, axis="Y", bevel=False)

    return p.obj("Picnic Table", coll, bevel=0.006, segments=2)


def cart_corral(P, coll):
    import bmesh
    from mathutils import Matrix, Vector

    galv = mat("Corral Galvanized Steel", (0.62, 0.64, 0.66), rough=0.34, metal=0.88, archetype="metal", weathering=0.30)
    steel_dark = mat("Corral Anchor Steel", (0.22, 0.24, 0.26), rough=0.52, metal=0.78, archetype="metal", weathering=0.45)
    green = mat("Corral Green", (0.09, 0.28, 0.15), rough=0.38, coat=0.35, metal=0.10, archetype="metal", weathering=0.22)
    cart_wire = mat("Cart Chrome Wire", (0.76, 0.78, 0.80), rough=0.20, metal=0.95, archetype="metal", weathering=0.15)
    cart_red = mat("Cart Handle Red", (0.40, 0.07, 0.06), rough=0.42, coat=0.30, archetype="stucco", weathering=0.15)
    sign_white = mat("Corral Sign White", (0.70, 0.69, 0.66), rough=0.42, archetype="stucco", weathering=0.15)

    def _tube(p, a, b, r, m, seg=8, bevel=False):
        va, vb = Vector(a), Vector(b)
        d = vb - va
        h = d.length
        if h < 1e-5:
            return
        verts = bmesh.ops.create_cone(p.bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=h)["verts"]
        quat = Vector((0.0, 0.0, 1.0)).rotation_difference(d.normalized())
        mtx = Matrix.Translation((va + vb) * 0.5) @ quat.to_matrix().to_4x4()
        bmesh.ops.transform(p.bm, matrix=mtx, verts=verts)
        p._finish(verts, m, bevel)

    def _polyline_tube(p, pts, r, m, seg=8):
        for i in range(len(pts) - 1):
            _tube(p, pts[i], pts[i + 1], r, m, seg=seg)
            if 0 < i < len(pts) - 1:
                p.sphere(pts[i], r * 1.02, m, sub=1)

    p = Part()

    # ---- 1. Tubular galvanized corral cage (x in [-2.85, +2.85], y in [-0.68, +0.68]) ----
    r_pipe = 0.028
    for sy in (-0.68, 0.68):
        # Continuous upper rail, middle green-bumper rail & lower wheel-guide rail with curved U-bend front/rear loops
        loop_pts = []
        # Front U-bend loop at x = +2.85 from z=0.18 up to z=0.96
        for k in range(7):
            a = -math.pi * 0.5 + math.pi * k / 6.0
            loop_pts.append((2.70 + 0.22 * math.cos(a), sy, 0.57 + 0.39 * math.sin(a)))
        # Top horizontal rail back to x = -2.70
        loop_pts.append((-2.70, sy, 0.96))
        # Rear curved loop down to z=0.18
        for k in range(1, 7):
            a = math.pi * 0.5 + math.pi * k / 6.0
            loop_pts.append((-2.70 + 0.22 * math.cos(a), sy, 0.57 + 0.39 * math.sin(a)))
        # Lower horizontal rail forward back to x = +2.70
        loop_pts.append((2.70, sy, 0.18))
        _polyline_tube(p, loop_pts, r_pipe, galv, seg=10)

        # Middle bumper rail + protective green bumper sleeve
        _tube(p, (-2.88, sy, 0.57), (2.88, sy, 0.57), r_pipe * 0.92, galv, seg=10)
        p.box((-2.55, sy - 0.036, 0.52), (2.55, sy + 0.036, 0.62), green, bevel=True)

        # 4 vertical support posts with bolted square anchor base plates resting on z = 0
        for px in (-2.70, -0.90, 0.90, 2.70):
            _tube(p, (px, sy, 0.016), (px, sy, 0.96), r_pipe, galv, seg=10)
            p.box((px - 0.085, sy - 0.085, 0.0), (px + 0.085, sy + 0.085, 0.018), steel_dark, bevel=False)
            for bx in (-0.055, 0.055):
                for by in (-0.055, 0.055):
                    p.cyl((px + bx, sy + by, 0.016), 0.009, 0.014, galv, seg=6, bevel=False)

    # Rear closed wheel-stop bars & ground curb bar (x = -2.85)
    for rz in (0.18, 0.57, 0.96):
        _tube(p, (-2.86, -0.68, rz), (-2.86, 0.68, rz), r_pipe * 0.95, galv, seg=10)
    p.box((-2.90, -0.64, 0.0), (-2.76, 0.64, 0.075), P["rubber"], bevel=True)  # floor wheel-stop bumper

    # ---- 2. Overhead double-sided "CART RETURN" sign arch (at rear x = -2.70, headroom z = 2.05 m) ----
    for sy in (-0.68, 0.68):
        _tube(p, (-2.70, sy, 0.96), (-2.70, sy, 2.38), r_pipe, galv, seg=10)
    _tube(p, (-2.70, -0.68, 2.38), (-2.70, 0.68, 2.38), r_pipe, galv, seg=10)
    _tube(p, (-2.70, -0.68, 1.98), (-2.70, 0.68, 1.98), r_pipe * 0.85, galv, seg=8)
    # Double-sided framed sign board facing +X (incoming shoppers) & -X
    p.box((-2.725, -0.62, 2.00), (-2.675, 0.62, 2.36), sign_white, bevel=False)
    p.box((-2.732, -0.58, 2.03), (-2.668, 0.58, 2.33), green, bevel=False)
    p.text("CART RETURN", (-2.665, 0.0, 2.18), 0.145, 0.012, sign_white, facing="+X")
    p.text("CART RETURN", (-2.735, 0.0, 2.18), 0.145, 0.012, sign_white, facing="-X")

    # ---- 3. 4 Realistic Nested Open-Wire Shopping Carts (all caster wheels touching z = 0.0!) ----
    def _shopping_cart(cx):
        """Detailed supermarket shopping cart facing -X (push handle at +X) with caster wheels at z = 0."""
        # 4 rubber caster wheels (r = 0.055 m touching z = 0) + steel caster forks
        casters = ((-0.36, -0.21), (-0.36, 0.21), (0.34, -0.25), (0.34, 0.25))
        for dx, dy in casters:
            p.cyl((cx + dx, dy - 0.013, 0.055), 0.055, 0.026, P["rubber"], seg=12, axis="Y", bevel=False)
            p.cyl((cx + dx, dy - 0.016, 0.055), 0.022, 0.032, galv, seg=8, axis="Y", bevel=False)
            p.box((cx + dx - 0.018, dy - 0.022, 0.055), (cx + dx + 0.022, dy + 0.022, 0.145), galv, bevel=False)

        # Tubular lower chassis frame (U-shaped tapering toward nose -X) + angled rear upright push-handle tubes
        for s in (-1, 1):
            _tube(p, (cx - 0.38, s * 0.21, 0.15), (cx + 0.36, s * 0.25, 0.15), 0.013, cart_wire, seg=8)
            _tube(p, (cx + 0.36, s * 0.25, 0.15), (cx + 0.44, s * 0.27, 0.96), 0.013, cart_wire, seg=8)
            # Lower basket support strut
            _tube(p, (cx - 0.26, s * 0.215, 0.15), (cx - 0.12, s * 0.23, 0.46), 0.011, cart_wire, seg=6)
        _tube(p, (cx - 0.38, -0.21, 0.15), (cx - 0.38, 0.21, 0.15), 0.013, cart_wire, seg=8)
        _tube(p, (cx + 0.35, -0.25, 0.15), (cx + 0.35, 0.25, 0.15), 0.012, cart_wire, seg=8)
        # Bottom storage rack wire rods
        for ry in (-0.14, -0.07, 0.0, 0.07, 0.14):
            _tube(p, (cx - 0.36, ry, 0.155), (cx + 0.33, ry * 1.15, 0.155), 0.005, cart_wire, seg=6)

        # Tapered open wire-grid basket: rear at x=+0.38 (hw=0.26), nose at x=-0.44 (hw=0.20), z=0.46..0.90
        def _bpt(u, v, s_y):
            """Point on basket wall: u in [0=nose, 1=rear], v in [0=floor, 1=rim], s_y in {-1, +1}."""
            x = cx - 0.44 + (0.82 * u) - 0.04 * v * (1.0 - u)
            hw = (0.19 + 0.065 * u) + 0.018 * v
            z = 0.46 + 0.04 * (1.0 - u) + (0.40 - 0.04 * (1.0 - u)) * v
            return (x, s_y * hw, z)

        # Horizontal perimeter wire hoops (4 vertical tiers)
        for v in (0.0, 0.34, 0.67, 1.0):
            r_w = 0.009 if v in (0.0, 1.0) else 0.005
            f_l, f_r = _bpt(0.0, v, -1), _bpt(0.0, v, 1)
            r_l, r_r = _bpt(1.0, v, -1), _bpt(1.0, v, 1)
            _tube(p, f_l, f_r, r_w, cart_wire, seg=6)  # nose front wire
            _tube(p, f_l, r_l, r_w, cart_wire, seg=6)  # -Y side wire
            _tube(p, f_r, r_r, r_w, cart_wire, seg=6)  # +Y side wire
            if v == 0.0:
                _tube(p, r_l, r_r, r_w, cart_wire, seg=6)  # rear floor bar

        # Vertical wire ribs along both sides (6 per side) + nose vertical wires (4) + floor wires (5)
        for i in range(6):
            u = i / 5.0
            r_v = 0.009 if i in (0, 5) else 0.0045
            for s in (-1, 1):
                _tube(p, _bpt(u, 0.0, s), _bpt(u, 1.0, s), r_v, cart_wire, seg=6)
        for fy in (-0.12, -0.04, 0.04, 0.12):
            x_bot = cx - 0.44
            x_top = cx - 0.48
            _tube(p, (x_bot, fy, 0.50), (x_top, fy * 1.08, 0.86), 0.0045, cart_wire, seg=6)
        for fy in (-0.14, -0.07, 0.0, 0.07, 0.14):
            _tube(p, (cx - 0.43, fy, 0.50), (cx + 0.37, fy * 1.32, 0.46), 0.0045, cart_wire, seg=6)

        # Coloured plastic nose corner bumpers
        for s in (-1, 1):
            p.sphere(_bpt(0.0, 1.0, s), 0.022, cart_red, sub=1)
        # Angled child-seat plastic flap inside rear of basket
        p.box((cx + 0.14, -0.22, 0.66), (cx + 0.34, 0.22, 0.69), cart_red, bevel=False)  # seat base
        p.box((cx + 0.13, -0.22, 0.66), (cx + 0.16, 0.22, 0.88), cart_red, bevel=False)  # child backrest
        # Ergonomic coloured push handle at rear top (x = +0.44, z = 0.96)
        p.cyl((cx + 0.44, -0.27, 0.96), 0.019, 0.54, cart_red, seg=10, axis="Y", bevel=False)

    # Place 4 nested shopping carts spaced at realistic 0.42 m nesting pitch inside the corral
    for i in range(4):
        _shopping_cart(-2.22 + i * 0.42)

    return p.obj("Cart Corral", coll, bevel=0.006, segments=2)


# ---- layout ------------------------------------------------------------------------------------------------------------

class Suburbs:
    def __init__(self, P, seed, mats, lib, coll):
        self.P, self.rng, self.mats, self.coll = P, random.Random(seed), mats, coll
        self.lib = lib
        self.modules = B.build_modules(P, bpy.data.collections.new("Suburban Modules"), types=S.ALL)
        lib.children.link(bpy.data.collections["Suburban Modules"])
        self.clutter = bpy.data.collections["Rooftop Clutter"]
        self.trees = list(bpy.data.collections["Trees"].objects)
        self.cars = list(bpy.data.collections["Cars"].objects)
        props = bpy.data.collections["Street Props"].objects
        self.mailbox, self.lamp = props["Mailbox"], props["Street Lamp"]
        self.rvs = rv_models(P, lib)
        self.table, self.corral = picnic_table(P, lib), cart_corral(P, lib)
        self.roads = []  # (polyline, clearance half-width)
        self.footprints = []
        self.counts = {"houses": 0, "cul-de-sacs": 0, "supermarkets": 0, "rv pads": 0, "parked cars": 0}
        self.house_types = set()

    # roads ---------------------------------------------------------------------------------------------------------
    def road(self, name, pl, half, **inputs):
        ob = R.make_road(name, pl, self.coll, self.mats, **inputs)
        self.roads.append((pl, half))
        return ob

    def street(self, name, pl, bulb=0.0, trim_start=0.0, gaps=()):
        """Residential street: asphalt with markings, plus sidewalks split around junction mouths `gaps` (distance,
        side, width) where side +1 is the right-hand side of travel."""
        w, sw = STREET["width"], STREET["sidewalk"]
        self.road(name, pl, w / 2 + sw, **{"Width": w, "Sidewalk Width": sw, "Curb Height": STREET["curb"], "Left Sidewalk": False,
                                           "Right Sidewalk": False, "Bulb Radius": bulb, "Centre Line": 0, "Lane Dashes": False})
        L = R.length(pl)
        for side in (1, -1):
            cuts = sorted((d - gw / 2, d + gw / 2) for d, s, gw in gaps if s == side)
            start = trim_start
            for a, b in cuts + [(L - (bulb if bulb else 0.0), L)]:
                if a - start > 2.0:
                    R.make_road(f"{name} Walk {side:+d}", R.sub_polyline(pl, start, a), self.coll, self.mats, **{
                        "Asphalt": False, "Width": w, "Sidewalk Width": sw, "Curb Height": STREET["curb"],
                        "Left Sidewalk": side < 0, "Right Sidewalk": side > 0})
                start = b

    def clear_of_roads(self, pts, margin=1.0, skip=None):
        for pl, half in self.roads:
            if pl is skip:
                continue
            for p in pts:
                if R.distance_to(pl, p) < half + margin:
                    return False
        return True

    # buildings -----------------------------------------------------------------------------------------------------
    def building(self, kind, origin, rot, size, seed):
        ob = G.make_building(f"{kind['name']} {len(self.footprints):03d}", kind, self.modules[kind["name"]],
                             self.clutter, seed, size, self.coll)
        ob.location = (origin[0], origin[1], 0.0)
        ob.rotation_euler.z = rot
        return ob

    def try_house(self, origin, rot):
        """Place a random house with its front edge at origin; returns True if it fits."""
        kind = self.rng.choices(S.HOUSES, weights=[t["weight"] for t in S.HOUSES])[0]
        w = kind["cell"][0]
        nx = self.rng.randint(*kind["nx"])
        size = (nx, self.rng.randint(*kind["ny"]), self.rng.randint(*kind["nz"]))
        quad = obb(origin, rot, nx * w + 2.0, size[1] * w + 2.0)
        if any(overlap(quad, q) for q in self.footprints) or not self.clear_of_roads(quad, 0.5):
            return False
        self.footprints.append(quad)
        self.building(kind, origin, rot, size, self.rng.randint(0, 99999))
        self.counts["houses"] += 1
        self.house_types.add(kind["name"])
        # mailbox by the curb at the driveway, trees in the yards
        c, s = math.cos(rot), math.sin(rot)
        gx = -nx * w / 2 + w / 2 + 2.2  # just beside the garage bay
        curb = SETBACK + STREET["sidewalk"] + 0.4
        place(self.mailbox, self.coll, (origin[0] + c * gx + s * curb, origin[1] + s * gx - c * curb, 0.0), rot)
        for ly, lx in ((-SETBACK * 0.55, nx * w / 2 - 1.5), (size[1] * w + 6.0, self.rng.uniform(-nx * w / 2, nx * w / 2))):
            if self.rng.random() < 0.75:
                tree = self.rng.choice(self.trees)
                place(tree, self.coll, (origin[0] + c * lx - s * ly, origin[1] + s * lx + c * ly, 0.0),
                      self.rng.uniform(0, 6.28), self.rng.uniform(0.75, 1.1))
        return True

    def line_lots(self, pl, half, start, end, spacing=(21.0, 27.0)):
        L = R.length(pl)
        for side in (1, -1):
            d = start + self.rng.uniform(0, 6)
            while d < L - end:
                p, (tx, ty) = R.sample(pl, d)
                n = (ty * side, -tx * side)  # outward from the road on this side
                off = half + SETBACK
                origin = (p[0] + n[0] * off, p[1] + n[1] * off)
                self.try_house(origin, facing((-n[0], -n[1])))
                d += self.rng.uniform(*spacing)

    def bulb_lots(self, pl, bulb):
        end, (tx, ty) = R.sample(pl, R.length(pl))
        back = math.atan2(-ty, -tx)
        for k in range(7):
            a = back + math.radians(55 + k * 41)
            n = (math.cos(a), math.sin(a))
            off = bulb + STREET["sidewalk"] + SETBACK
            self.try_house((end[0] + n[0] * off, end[1] + n[1] * off), facing((-n[0], -n[1])))

    # zones ---------------------------------------------------------------------------------------------------------
    def subdivision(self, x0, side, name):
        rng = self.rng
        amp, phase = rng.uniform(14, 26), rng.uniform(0, 6.28)
        ctrl = [(x0, side * AVENUE_HALF)] + [(x0 + amp * math.sin(phase + k * 1.1) * (k > 0), side * (AVENUE_HALF + k * 42.0))
                                             for k in range(1, 6)]
        coll_pl = R.smooth(ctrl, 2.0)
        L = R.length(coll_pl)
        branches, gaps = [], []
        for i, d in enumerate(x for x in (48.0, 92.0, 136.0, 175.0) if x < L - 40):
            p, (tx, ty) = R.sample(coll_pl, d)
            s = 1 if i % 2 == 0 else -1
            n = (ty * s, -tx * s)
            reach = rng.uniform(38, 55)
            bend = rng.uniform(-14, 14)
            bctrl = [p, (p[0] + n[0] * reach * 0.5 + tx * bend * 0.5, p[1] + n[1] * reach * 0.5 + ty * bend * 0.5),
                     (p[0] + n[0] * reach + tx * bend, p[1] + n[1] * reach + ty * bend)]
            branches.append(R.smooth(bctrl, 2.0))
            gaps.append((d, s, STREET["width"] + 1.0))
        bulb = 12.0
        self.street(f"{name} Collector", coll_pl, bulb=bulb, gaps=gaps)
        self.counts["cul-de-sacs"] += 1
        for j, bpl in enumerate(branches):
            self.street(f"{name} Court {j}", bpl, bulb=11.0, trim_start=STREET["width"] / 2 + STREET["sidewalk"])
            self.counts["cul-de-sacs"] += 1
        half = STREET["width"] / 2 + STREET["sidewalk"]
        self.line_lots(coll_pl, half, 24.0, bulb + 4.0)
        self.bulb_lots(coll_pl, bulb)
        for bpl in branches:
            self.line_lots(bpl, half, 10.0, 15.0)
            self.bulb_lots(bpl, 11.0)

    def supermarket(self, x, side, seed):
        kind = S.SUPERMARKET
        rng = self.rng
        w = kind["cell"][0]
        nx, ny = rng.randint(*kind["nx"]), rng.randint(*kind["ny"])
        front = AVENUE_HALF + 66.0
        self.building(kind, (x, side * front), facing((0.0, -side)), (nx, ny, 1), seed)
        self.footprints.append(obb((x, side * front), facing((0.0, -side)), nx * w + 4, ny * w + 4))
        self.counts["supermarkets"] += 1
        # parking lot with stall stripes, islands, lamps, corrals and parked cars
        asphalt, paint = self.mats["asphalt"], self.mats["white"]
        p = Part()
        y0, y1 = AVENUE_HALF + 4.0, front - 2.0
        p.box((x - 52, min(side * y0, side * y1), -0.05), (x + 52, max(side * y0, side * y1), 0.01), asphalt, bevel=False)
        p.box((x - 7, min(side * AVENUE_HALF, side * y0), -0.05), (x + 7, max(side * AVENUE_HALF, side * y0), 0.01), asphalt, bevel=False)
        rows = [AVENUE_HALF + 12.0 + k * 18.0 for k in range(3)]
        stall, depth = 2.7, 5.5
        for ry in rows:
            for facing_sign in (-1, 1):
                yc = ry + facing_sign * depth / 2
                for i in range(-17, 18):
                    if abs(i) < 2:
                        continue  # drive aisle to the door
                    xs = x + i * stall
                    p.box((xs - 0.06, side * yc - depth / 2, 0.011), (xs + 0.06, side * yc + depth / 2, 0.02), paint, bevel=False)
                    if rng.random() < 0.55:
                        car = rng.choice(self.cars)
                        place(car, self.coll, (xs + stall / 2, side * yc, 0.0), math.pi / 2 * (facing_sign * side) + rng.uniform(-0.05, 0.05))
                        self.counts["parked cars"] += 1
            p.box((x - 46, side * ry - 0.6, 0.0), (x + 46, side * ry + 0.6, 0.15), mat("Island Grass", (0.3, 0.5, 0.2)), bevel=False)
            for lx in (-40, -14, 14, 40):
                place(self.lamp, self.coll, (x + lx, side * ry, 0.15), 0.0, 0.9)
            place(self.corral, self.coll, (x + 30, side * (ry + 9), 0.0), 0.0)
        lot = bpy.data.objects.new(f"Parking Lot {seed}", bpy.data.meshes.new("Parking Lot"))
        p.bm.to_mesh(lot.data)
        for m in p.mats:
            lot.data.materials.append(m)
        self.coll.objects.link(lot)
        self.roads.append(([(x - 52, side * (y0 + y1) / 2), (x + 52, side * (y0 + y1) / 2)], (y1 - y0) / 2))

    def rv_park(self, x0, side):
        rng = self.rng
        gravel = mat("Campground Gravel", (0.55, 0.52, 0.46), rough=0.95)
        mats = dict(self.mats, asphalt=gravel)
        ys = [side * v for v in (AVENUE_HALF + 22.0, AVENUE_HALF + 120.0)]
        x1 = x0 + 120.0
        loop = R.smooth([(x0, ys[0]), (x1, ys[0]), (x1, ys[1]), (x0, ys[1]), (x0, ys[0])], 2.0)[:-1]  # cyclic: no repeated end
        R.make_road("RV Loop", loop, self.coll, mats, cyclic=True, **{"Width": 6.0, "Sidewalk Width": 0.0, "Centre Line": 0,
                                                                     "Lane Dashes": False})
        R.make_road("RV Entrance", [(x0 + 60, side * AVENUE_HALF), (x0 + 60, ys[0])], self.coll, mats,
                    **{"Width": 6.0, "Sidewalk Width": 0.0, "Centre Line": 0, "Lane Dashes": False})
        self.roads.append((loop, 3.0))
        pad_m = mat("Pad Gravel", (0.62, 0.6, 0.55), rough=0.95)
        L = R.length(loop)
        d = 6.0
        while d < L - 6:
            p, (tx, ty) = R.sample(loop, d)
            n = (ty, -tx) if side > 0 else (-ty, tx)  # outward from the loop
            n = (-n[0], -n[1]) if (p[0] - (x0 + x1) / 2) * n[0] + (p[1] - sum(ys) / 2) * n[1] < 0 else n
            near = (p[0] + n[0] * 3.5, p[1] + n[1] * 3.5)
            if abs(near[0] - (x0 + 60)) > 8 or abs(abs(near[1]) - abs(ys[0])) > 6:
                cx, cy = p[0] + n[0] * 11.0, p[1] + n[1] * 11.0
                rot = math.atan2(n[1], n[0])
                pad = Part()
                pad.box((-7.5, -2.6, -0.04), (7.5, 2.6, 0.02), pad_m, bevel=False)
                po = bpy.data.objects.new("RV Pad", bpy.data.meshes.new("RV Pad"))
                pad.bm.to_mesh(po.data)
                po.data.materials.append(pad_m)
                self.coll.objects.link(po)
                po.location, po.rotation_euler.z = (cx, cy, 0.0), rot
                place(rng.choice(self.rvs), self.coll, (cx, cy, 0.0), rot + (math.pi if rng.random() < 0.5 else 0.0))
                side_dir = (-n[1], n[0])
                place(self.table, self.coll, (cx + side_dir[0] * 4.5, cy + side_dir[1] * 4.5, 0.0), rot)
                self.counts["rv pads"] += 1
            d += 15.0
        office = S.RV_OFFICE
        self.building(office, (x0 + 44, side * (ys[0] / side + 8.0)), facing((0, -side)), (3, 2, 1), 7)
        for _ in range(26):
            place(rng.choice(self.trees), self.coll, (rng.uniform(x0 + 15, x1 - 15), side * rng.uniform(abs(ys[0]) + 18, abs(ys[1]) - 18), 0.0),
                  rng.uniform(0, 6.28), rng.uniform(0.8, 1.15))


def build_suburbs(P, seed, mats, lib):
    """Avenue-side suburbs from x = 110 to 900. Returns (counts, house types placed)."""
    coll = bpy.data.collections.new("Suburbs")
    bpy.context.scene.collection.children.link(coll)
    s = Suburbs(P, seed, mats, lib, coll)
    s.roads.append(([(85.0, 0.0), (900.0, 0.0)], AVENUE_HALF))
    for i, x0 in enumerate((150.0, 300.0, 450.0)):
        s.subdivision(x0, 1, f"Maple Court {i}")
        s.subdivision(x0 + 70.0, -1, f"Willow Run {i}")
    s.supermarket(640.0, 1, 11)
    s.supermarket(700.0, -1, 12)
    s.rv_park(760.0, 1)
    # avenue dressing: median lamps and street trees
    for x in range(110, 900, 45):
        place(s.lamp, coll, (x, 1.2, 0.15), math.pi, 0.8)
        place(s.lamp, coll, (x + 22, -1.2, 0.15), 0.0, 0.8)
    return s.counts, s.house_types


def check_suburbs(counts, house_types):
    assert counts["houses"] >= 60, counts
    assert counts["cul-de-sacs"] >= 12, counts
    assert counts["supermarkets"] == 2, counts
    assert counts["rv pads"] >= 10, counts
    assert len(house_types) == len(S.HOUSES), f"house styles missing: {set(t['name'] for t in S.HOUSES) - house_types}"
    print("suburbs:", counts, sorted(house_types))
