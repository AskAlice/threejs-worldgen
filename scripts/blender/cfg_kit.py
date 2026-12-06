"""Photoreal PBR material library and linked architectural component kit for the dual-grid tileset.

All materials go through `toon_kit.mat()` (baked CC0 + procedural PNG PBR textures, 1:1 glTF 2.0
compatible, zero unbaked procedural shader nodes). Never edits or imports `building_types.py`,
`suburban_types.py`, `rural_types.py`, `rural.py`, or `city_street.py`.

Coordinate convention (Blender Z-up, converted to glTF +Y-up on export via `export_yup=True`):
  - Spot bounds: `X in [-1.50, +1.50]`, `Y in [-1.50, +1.50]`, `Z in [0.00, 3.20]`
  - Shell thickness: `SHELL_T = 0.28 m`
  - Half-edge components span `X in [-0.75, +0.75]` with exterior face at `Y = 0.0` (facing `-Y`)
    and solid backing in `Y in [0.0, +SHELL_T]`, so all 4 orientations use pure rigid Z-rotations
    (`0, pi/2, pi, -pi/2`) with `scale = (1, 1, 1)` and zero winding inversions.
  - Corner components are authored in canonical quadrant `(cx=0, cz=0)` -> `X < 0, Y > 0`
    (exterior facing `+X` and `-Y`), rotated rigidly for all 4 quadrants.
"""

import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cfg_math as CM  # noqa: E402
import toon_kit as K  # noqa: E402

HALF_W = CM.HALF_W          # 1.50 m
HALF_H = CM.HALF_H          # 1.60 m
CELL_W = CM.CELL_W          # 3.00 m
CELL_H = CM.CELL_H          # 3.20 m
T = CM.SHELL_T              # 0.28 m
BAND_Z_EPS = CM.BAND_Z_EPS  # 0.015 m

# Architectural trim constants (strictly face-local on spot boundaries!)
STRING_Z0 = 0.03
STRING_Z1 = 0.13
STRING_PROJ = 0.055

CORNICE_Z0 = 1.38
CORNICE_Z1 = HALF_H         # 1.60
CORNICE_PROJ = 0.16

PARAPET_TOP_Z = 2.26
COPING_TOP_Z = 2.34
COPING_OUT = 0.06
COPING_IN = 0.04
FLASH_H = 0.12
FLASH_W = 0.05

CURB_H = 0.20               # Setback water-table curb height above Z=1.60
CURB_PROJ = 0.075

DRIP_H = 0.16               # Overhang soffit fascia height above Z=1.60
DRIP_PROJ = 0.06

# Half-span of an octant along X or Y
OCT_HALF = HALF_W * 0.5     # 0.75 m


# ---- Shared cell-periodic PBR material library (deduped reference library) -----------------------------------------

def make_cfg_materials():
    """Return the canonical shared PBR material library for the corner-configuration tileset.

    Every material uses cell-commensurate metric tile periods (dividing 3.0 m x 3.2 m cleanly)
    and calibrated daytime photoreal albedos/roughnesses (no camo noise, no unbaked nodes).
    """
    K.set_daylight(True)
    P = K.palette()
    IP = K.interior_palette()
    M = {}

    # Primary structural masonry & architectural surfaces (tile=(1.5, 1.6) => exact 2x2 per spot!)
    M["brick"] = K.mat(
        "CFG Historic Brick", (0.29, 0.12, 0.078), rough=0.82,
        brick=((0.55, 0.51, 0.45), 6.0), tile=(1.5, 1.6), weathering=0.34,
    )
    M["limestone"] = K.mat(
        "CFG Civic Limestone", (0.63, 0.58, 0.48), rough=0.75,
        ashlar=((0.49, 0.45, 0.38), 5.0), tile=(1.5, 1.6), weathering=0.28,
    )
    M["trim_stone"] = K.mat(
        "CFG Carved Limestone", (0.67, 0.63, 0.54), rough=0.72,
        archetype="ashlar", tile=(1.5, 1.6), weathering=0.24,
    )
    M["plinth_granite"] = K.mat(
        "CFG Granite Plinth", (0.38, 0.37, 0.35), rough=0.78,
        ashlar=((0.28, 0.27, 0.25), 4.0), tile=(1.5, 1.6), weathering=0.32,
    )
    M["soffit_concrete"] = K.mat(
        "CFG Architectural Concrete", (0.56, 0.54, 0.50), rough=0.82,
        archetype="concrete_panel", tile=(1.5, 1.5), weathering=0.26,
    )
    M["roof_membrane"] = K.mat(
        "CFG Roof Gravel Deck", (0.25, 0.24, 0.23), rough=0.92,
        archetype="gravel", tile=(1.5, 1.5), weathering=0.36,
    )
    M["interior_core"] = K.mat(
        "CFG Solid Core", (0.14, 0.135, 0.13), rough=0.92,
        archetype="concrete", tile=(1.5, 1.6), weathering=0.10, tex_size=256,
    )

    # Metals & roofing
    M["zinc_flash"] = K.mat(
        "CFG Zinc Flashing", (0.30, 0.32, 0.35), rough=0.42, metal=0.78,
        archetype="metal", tile=(1.5, 1.5), weathering=0.30,
    )
    M["iron"] = K.mat(
        "CFG Wrought Iron", (0.062, 0.066, 0.072), rough=0.46, metal=0.78,
        archetype="metal", tile=(1.5, 1.5), weathering=0.28,
    )
    M["galv_steel"] = K.mat(
        "CFG Galvanized Steel", (0.52, 0.54, 0.56), rough=0.40, metal=0.82,
        archetype="metal", tile=(1.5, 1.5), weathering=0.35,
    )
    M["galv_dark"] = K.mat(
        "CFG Dark Steel", (0.24, 0.26, 0.29), rough=0.46, metal=0.78,
        archetype="metal", tile=(1.5, 1.5), weathering=0.35,
    )
    M["copper"] = K.mat(
        "CFG Copper Patina", (0.22, 0.39, 0.32), rough=0.46, metal=0.68,
        archetype="metal", tile=(1.5, 1.5), weathering=0.32,
    )
    M["bronze"] = K.mat(
        "CFG Architectural Bronze", (0.28, 0.21, 0.12), rough=0.36, metal=0.86,
        archetype="metal", tile=(1.5, 1.5), weathering=0.22,
    )
    M["corrugated"] = K.mat(
        "CFG Corrugated Door Steel", (0.44, 0.46, 0.48), rough=0.44, metal=0.74,
        archetype="corrugated_metal", tile=(1.5, 1.6), weathering=0.32,
    )
    M["slate"] = K.mat(
        "CFG Mansard Slate", (0.17, 0.185, 0.215), rough=0.82,
        paving=((0.11, 0.12, 0.14), 1.5), archetype="shingles", tile=(1.5, 1.5), weathering=0.34,
    )

    # Wood, paint, trim, fabric
    M["trim_white"] = K.mat(
        "CFG Window Trim", (0.72, 0.70, 0.65), rough=0.48,
        archetype="stucco", tile=(1.5, 1.6), weathering=0.16, tex_size=256,
    )
    M["door_wood"] = K.mat(
        "CFG Mahogany Door", (0.23, 0.115, 0.062), rough=0.44, coat=0.22,
        archetype="wood", tile=(1.2, 1.2), weathering=0.20,
    )
    M["cedar_wood"] = K.mat(
        "CFG Cedar Stave Wood", (0.32, 0.20, 0.115), rough=0.74,
        archetype="wood", tile=(1.5, 1.5), weathering=0.38,
    )
    M["shutter_green"] = K.mat(
        "CFG Heritage Green", (0.095, 0.21, 0.145), rough=0.56,
        archetype="wood", tile=(1.2, 1.2), weathering=0.22, tex_size=256,
    )
    M["awning_red"] = K.mat(
        "CFG Awning Burgundy", (0.34, 0.088, 0.088), rough=0.82, sheen=0.25,
        archetype="stucco", tile=(1.5, 1.5), weathering=0.22, tex_size=256,
    )
    M["awning_cream"] = K.mat(
        "CFG Awning Canvas", (0.68, 0.64, 0.56), rough=0.84, sheen=0.25,
        archetype="stucco", tile=(1.5, 1.5), weathering=0.20, tex_size=256,
    )
    M["safety_yellow"] = K.mat(
        "CFG Safety Yellow", (0.64, 0.46, 0.07), rough=0.42, coat=0.18,
        archetype="stucco", tile=(1.0, 1.0), weathering=0.22, tex_size=256,
    )

    # Glazing & solar
    M["glass"] = P["glass"]
    M["solar_cell"] = K.mat(
        "CFG Solar Photovoltaic", (0.045, 0.068, 0.125), rough=0.08, metal=0.25, coat=0.75,
        archetype="metal", tile=(0.6, 0.6), weathering=0.08, tex_size=256,
    )

    # Ground deck & landscaping
    M["pavers"] = K.mat(
        "CFG Plaza Stone Pavers", (0.50, 0.48, 0.44), rough=0.82,
        paving=((0.36, 0.34, 0.31), 1.5), archetype="concrete", tile=(1.5, 1.5), weathering=0.30,
    )
    M["asphalt"] = K.mat(
        "CFG Street Asphalt", (0.14, 0.145, 0.155), rough=0.88,
        archetype="asphalt", tile=(1.5, 1.5), weathering=0.35,
    )
    M["grass"] = K.mat(
        "CFG Urban Turf Grass", (0.14, 0.24, 0.085), rough=0.88,
        archetype="grass", tile=(1.5, 1.5), weathering=0.22,
    )
    M["soil"] = K.mat(
        "CFG Planter Soil", (0.13, 0.095, 0.068), rough=0.95,
        archetype="soil", tile=(1.5, 1.5), weathering=0.20, tex_size=256,
    )
    M["foliage"] = P["leaf"]
    M["foliage_dark"] = P["leaf_dark"]
    M["foliage_olive"] = K.mat(
        "CFG Sedum Olive", (0.14, 0.20, 0.075), rough=0.72,
        archetype="grass", tile=(1.2, 1.2), weathering=0.20, tex_size=256,
    )
    M["bark"] = K.mat(
        "CFG Shrub Bark", (0.16, 0.11, 0.075), rough=0.88,
        archetype="bark", tile=(1.0, 1.0), weathering=0.25, tex_size=256,
    )
    M["rubber"] = P["rubber"]
    M["gold"] = P["gold"]
    M["paint_line"] = K.mat(
        "CFG Road Stripe White", (0.74, 0.73, 0.68), rough=0.72,
        archetype="stucco", tile=(1.0, 1.0), weathering=0.32, tex_size=256,
    )

    # Shaded interior room materials (reuse toon_kit's calibrated interior palette)
    M["int_wall_warm"] = IP["walls"][0]
    M["int_wall_cool"] = IP["walls"][1]
    M["int_floor_wood"] = IP["floor_wood"]
    M["int_floor_tile"] = IP["floor_tile"]
    M["int_ceiling"] = IP["ceiling"]
    M["int_dark"] = IP["slab_dark"]
    M["int_blind"] = IP["blinds"][0]
    M["int_curtain"] = IP["curtains"][0]
    M["int_shelf"] = IP["shelf_wood"]
    M["int_goods_warm"] = IP["goods_warm"]
    M["int_goods_green"] = IP["goods_green"]
    M["int_frame_dark"] = IP["frame_dark"]

    return M


# ---- Geometry utilities ---------------------------------------------------------------------------------------------

def clear_boundary_bevel(p, eps=0.008, half_x=HALF_W, half_y=HALF_W, z_min=0.0, z_max=CELL_H):
    """Force sharp unbevelled edges on any edge touching a spot boundary plane."""
    bw = p.bw
    for e in p.bm.edges:
        v0, v1 = e.verts[0].co, e.verts[1].co
        on_x = (abs(abs(v0.x) - half_x) < eps) and (abs(abs(v1.x) - half_x) < eps)
        on_y = (abs(abs(v0.y) - half_y) < eps) and (abs(abs(v1.y) - half_y) < eps)
        on_z0 = (abs(v0.z - z_min) < eps) and (abs(v1.z - z_min) < eps)
        on_z1 = (abs(v0.z - z_max) < eps) and (abs(v1.z - z_max) < eps)
        if on_x or on_y or on_z0 or on_z1:
            e[bw] = 0.0
            e.smooth = False


def apply_world_metric_uvs(p):
    """Write box-projected metric UVs (1 UV unit = 1 metre) on every face of `Part` `p`."""
    uv_layer = p.uv
    for f in p.bm.faces:
        f.normal_update()
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        if az >= ax and az >= ay:
            for loop in f.loops:
                co = loop.vert.co
                loop[uv_layer].uv = (co.x, co.y)
        elif ay >= ax:
            sign = 1.0 if n.y <= 0.0 else -1.0
            for loop in f.loops:
                co = loop.vert.co
                loop[uv_layer].uv = (co.x * sign, co.z)
        else:
            sign = 1.0 if n.x >= 0.0 else -1.0
            for loop in f.loops:
                co = loop.vert.co
                loop[uv_layer].uv = (co.y * sign, co.z)


def add_tube(p, a, b, r, m, seg=10, r2=None, bevel=False):
    """Cylinder/strut between 3D points `a` and `b`."""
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


def add_angled_box(p, center, size, euler, m, bevel=False):
    """Rotated box centered at `center` with `size` and XYZ `euler` radians."""
    verts = bmesh.ops.create_cube(p.bm, size=1.0)["verts"]
    bmesh.ops.scale(p.bm, vec=size, verts=verts)
    mtx = (
        Matrix.Translation(center)
        @ Matrix.Rotation(euler[2], 4, "Z")
        @ Matrix.Rotation(euler[1], 4, "Y")
        @ Matrix.Rotation(euler[0], 4, "X")
    )
    bmesh.ops.transform(p.bm, matrix=mtx, verts=verts)
    p._finish(verts, m, bevel)


def _part_to_mesh(p, name):
    """Convert a `toon_kit.Part` into a standalone `bpy.types.Mesh` with metric UVs."""
    p._build_slabs()
    p._build_interiors(name)
    p.bm.normal_update()
    apply_world_metric_uvs(p)
    me = bpy.data.meshes.new(name)
    p.bm.to_mesh(me)
    p.bm.free()
    for m in p.mats:
        me.materials.append(m)
    return me


# ---- Reusable Linked Architectural Component Kit (~20 shared meshes) -----------------------------------------------

def build_kit_meshes(M):
    """Build and return dict `{comp_id: bpy.types.Mesh}` of reusable linked architectural components.

    Every base configuration in `cfg_tiles.py` instances these shared meshes via a pure rule table,
    so editing any component updates all 55 configurations automatically (Phantom Brigade Part 1).
    """
    kit = {}

    # 1. Bottom half-wall panel (X in [-0.75, +0.75], Y in [0.0, +T], Z in [0.0, 1.60])
    #    Includes continuous stone stringcourse at Z in [0.03, 0.13] (stays clear of Z=0.0!).
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    p.box((-OCT_HALF, 0.0, 0.0), (OCT_HALF, T, HALF_H), M["brick"], bevel=False)
    p.box((-OCT_HALF, -STRING_PROJ, STRING_Z0), (OCT_HALF, 0.01, STRING_Z1), M["trim_stone"], bevel=False)
    kit["wall_half_bot"] = _part_to_mesh(p, "Kit_WallHalfBot")

    # 2. Top half-wall panel (X in [-0.75, +0.75], Y in [0.0, +T], Z in [1.60, 3.20])
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    p.box((-OCT_HALF, 0.0, HALF_H), (OCT_HALF, T, CELL_H), M["brick"], bevel=False)
    kit["wall_half_top"] = _part_to_mesh(p, "Kit_WallHalfTop")

    # 3. Roof deck quadrant (X in [-0.75, +0.75], Y in [-0.75, +0.75], Z in [1.32, 1.60])
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    p.box((-OCT_HALF, -OCT_HALF, HALF_H - T), (OCT_HALF, OCT_HALF, HALF_H - 0.04), M["interior_core"], bevel=False)
    p.box((-OCT_HALF, -OCT_HALF, HALF_H - 0.04), (OCT_HALF, OCT_HALF, HALF_H), M["roof_membrane"], bevel=False)
    kit["roof_quad"] = _part_to_mesh(p, "Kit_RoofQuad")

    # 4. Ceiling soffit quadrant (X in [-0.75, +0.75], Y in [-0.75, +0.75], Z in [1.60, 1.88])
    #    Includes recessed architectural concrete coffer panel strictly inside [-0.55, +0.55].
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    p.box((-OCT_HALF, -OCT_HALF, HALF_H + 0.05), (OCT_HALF, OCT_HALF, HALF_H + T), M["soffit_concrete"], bevel=False)
    # Four perimeter coffer ribs flush at Z = 1.60 (so boundary cross-section is full Z in [1.60, 1.88]!)
    p.box((-OCT_HALF, -OCT_HALF, HALF_H), (OCT_HALF, -0.55, HALF_H + 0.05), M["soffit_concrete"], bevel=False)
    p.box((-OCT_HALF, 0.55, HALF_H), (OCT_HALF, OCT_HALF, HALF_H + 0.05), M["soffit_concrete"], bevel=False)
    p.box((-OCT_HALF, -0.55, HALF_H), (-0.55, 0.55, HALF_H + 0.05), M["soffit_concrete"], bevel=False)
    p.box((0.55, -0.55, HALF_H), (OCT_HALF, 0.55, HALF_H + 0.05), M["soffit_concrete"], bevel=False)
    kit["soffit_quad"] = _part_to_mesh(p, "Kit_SoffitQuad")

    # 5. Parapet & classical cornice run (X in [-0.75, +0.75], exterior facing -Y)
    #    Placed whenever bottom solid meets bottom empty AND both top corners above are empty.
    def _build_parapet_run_mesh(mesh_name, flash_x0=-OCT_HALF, flash_x1=OCT_HALF):
        pp = K.Part(uv_scale=(1.0, 1.0, 1.0))
        pp.box((-OCT_HALF, -0.075, CORNICE_Z0), (OCT_HALF, 0.01, 1.47), M["trim_stone"], bevel=False)
        pp.box((-OCT_HALF, -CORNICE_PROJ, 1.47), (OCT_HALF, 0.01, CORNICE_Z1), M["trim_stone"], bevel=False)
        for bx in (-0.375, 0.375):
            pp.box((bx - 0.055, -0.14, 1.24), (bx + 0.055, 0.01, 1.47), M["trim_stone"], bevel=True)
        pp.box((-OCT_HALF, 0.0, HALF_H), (OCT_HALF, T, PARAPET_TOP_Z), M["brick"], bevel=False)
        pp.box((-OCT_HALF, -COPING_OUT, PARAPET_TOP_Z), (OCT_HALF, T + COPING_IN, COPING_TOP_Z), M["trim_stone"], bevel=False)
        pp.box((flash_x0, T, HALF_H), (flash_x1, T + FLASH_W, HALF_H + FLASH_H), M["zinc_flash"], bevel=False)
        return _part_to_mesh(pp, mesh_name)

    kit["parapet_run"] = _build_parapet_run_mesh("Kit_ParapetRun", -OCT_HALF, OCT_HALF)
    kit["parapet_run_trim_hi"] = _build_parapet_run_mesh("Kit_ParapetRunTrimHi", -OCT_HALF, OCT_HALF - 0.03)
    kit["parapet_run_trim_lo"] = _build_parapet_run_mesh("Kit_ParapetRunTrimLo", -OCT_HALF + 0.03, OCT_HALF)

    # 6. Parapet outer corner miter (canonical quadrant X<0, Y>0 -> corner protrudes into X>0, Y<0)
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    # Mitered cornice & frieze corner block
    p.box((-0.01, -0.075, CORNICE_Z0), (0.075, 0.01, 1.47), M["trim_stone"], bevel=False)
    p.box((-0.01, -CORNICE_PROJ, 1.47), (CORNICE_PROJ, 0.01, CORNICE_Z1), M["trim_stone"], bevel=False)
    # Mitered coping outer corner cap
    p.box((-0.01, -COPING_OUT, PARAPET_TOP_Z), (COPING_OUT, 0.01, COPING_TOP_Z), M["trim_stone"], bevel=False)
    kit["parapet_outer_corner"] = _part_to_mesh(p, "Kit_ParapetOuterCorner")

    # 7. Parapet inner corner miter (canonical solid quadrant X<0, Y>0; empty notch at X>0, Y<0)
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    # Solid T x T brick inner parapet corner post
    p.box((-T, 0.0, HALF_H), (0.0, T, PARAPET_TOP_Z), M["brick"], bevel=False)
    # Limestone coping inner corner cap
    p.box((-T - COPING_IN, 0.0, PARAPET_TOP_Z), (0.0, T + COPING_IN, COPING_TOP_Z), M["trim_stone"], bevel=False)
    # Inner zinc flashing corner square
    p.box((-T - FLASH_W, T, HALF_H), (0.0, T + FLASH_W, HALF_H + FLASH_H), M["zinc_flash"], bevel=False)
    p.box((-T - FLASH_W, 0.0, HALF_H), (-T, T, HALF_H + FLASH_H), M["zinc_flash"], bevel=False)
    kit["parapet_inner_corner"] = _part_to_mesh(p, "Kit_ParapetInnerCorner")

    # 8. Setback / terrace water-table flashing curb run (X in [-0.75, +0.75], exterior facing -Y)
    #    Placed where an upper wall rises above an exposed lower roof deck (b0=1, b1=1, t0=1, t1=0).
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    # T x T interior slab-wall tie beam inside octant b0 (Y in [0, T], Z in [1.32, 1.60])
    p.box((-OCT_HALF, 0.0, HALF_H - T), (OCT_HALF, T, HALF_H), M["interior_core"], bevel=False)
    # Carved limestone water-table & zinc cant flashing at foot of upper wall
    p.box((-OCT_HALF, -CURB_PROJ, HALF_H), (OCT_HALF, 0.01, HALF_H + CURB_H), M["trim_stone"], bevel=False)
    p.box((-OCT_HALF, -CURB_PROJ - 0.025, HALF_H), (OCT_HALF, -CURB_PROJ, HALF_H + 0.07), M["zinc_flash"], bevel=False)
    kit["setback_curb_run"] = _part_to_mesh(p, "Kit_SetbackCurbRun")

    # 9. Setback outer corner miter (canonical solid top quadrant X<0, Y>0 -> protrudes into X>0, Y<0)
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    p.box((-0.01, -CURB_PROJ, HALF_H), (CURB_PROJ, 0.01, HALF_H + CURB_H), M["trim_stone"], bevel=False)
    p.box((-0.01, -CURB_PROJ - 0.025, HALF_H), (CURB_PROJ + 0.025, 0.01, HALF_H + 0.07), M["zinc_flash"], bevel=False)
    kit["setback_outer_corner"] = _part_to_mesh(p, "Kit_SetbackOuterCorner")

    # 10. Overhang soffit drip-edge fascia run (X in [-0.75, +0.75], exterior facing -Y)
    #     Placed where an upper wall terminates over empty space below (b0=0, b1=0, t0=1, t1=0).
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    p.box((-OCT_HALF, -DRIP_PROJ, HALF_H), (OCT_HALF, 0.01, HALF_H + DRIP_H), M["trim_stone"], bevel=False)
    # Thin zinc drip lip along bottom edge
    p.box((-OCT_HALF, -DRIP_PROJ - 0.015, HALF_H), (OCT_HALF, 0.01, HALF_H + 0.028), M["zinc_flash"], bevel=False)
    kit["soffit_drip_run"] = _part_to_mesh(p, "Kit_SoffitDripRun")

    # 11. Overhang soffit drip-edge outer corner miter (canonical X<0, Y>0 -> X>0, Y<0)
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    p.box((-0.01, -DRIP_PROJ, HALF_H), (DRIP_PROJ, 0.01, HALF_H + DRIP_H), M["trim_stone"], bevel=False)
    p.box((-0.01, -DRIP_PROJ - 0.015, HALF_H), (DRIP_PROJ + 0.015, 0.01, HALF_H + 0.028), M["zinc_flash"], bevel=False)
    kit["soffit_drip_outer_corner"] = _part_to_mesh(p, "Kit_SoffitDripOuterCorner")

    # 12. Overhang soffit-wall inner tie beam run (X in [-0.75, +0.75], facing -Y)
    #     Placed where an upper soffit extends over a lower wall (b0=1, b1=0, t0=1, t1=1).
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    # T x T interior tie beam inside octant t0 (Y in [0, T], Z in [1.60, 1.88])
    p.box((-OCT_HALF, 0.0, HALF_H), (OCT_HALF, T, HALF_H + T), M["interior_core"], bevel=False)
    # Recessed cove shadow molding along wall-soffit junction
    p.box((-OCT_HALF, -0.06, HALF_H - 0.08), (OCT_HALF, 0.01, HALF_H), M["trim_stone"], bevel=False)
    kit["soffit_inner_run"] = _part_to_mesh(p, "Kit_SoffitInnerRun")

    # 13. Outer corner column - bottom half (canonical quadrant X<0, Y>0, Z in [0.0, 1.60])
    #     Mitered stringcourse + alternating carved limestone quoins!
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    # Mitered stringcourse corner square (matches STRING_PROJ on both faces!)
    p.box((-0.01, -STRING_PROJ, STRING_Z0), (STRING_PROJ, 0.01, STRING_Z1), M["trim_stone"], bevel=False)
    # Carved limestone quoins (stay cleanly inside Z in [0.18, 1.34] so they never clash with cornice or Z=0)
    z0_q, z1_q, nq = 0.18, 1.34, 4
    step_q = (z1_q - z0_q) / nq
    for i in range(nq):
        zb = z0_q + i * step_q + 0.012
        zt = z0_q + (i + 1) * step_q - 0.012
        lx = 0.34 if i % 2 == 0 else 0.21
        ly = 0.21 if i % 2 == 0 else 0.34
        p.box((-lx, -0.032, zb), (0.032, 0.02, zt), M["trim_stone"], bevel=True)
        p.box((-0.02, -0.032, zb), (0.032, ly, zt), M["trim_stone"], bevel=True)
    kit["outer_corner_bot"] = _part_to_mesh(p, "Kit_OuterCornerBot")

    # 14. Outer corner column - top half (canonical quadrant X<0, Y>0, Z in [1.60, 3.20])
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    z0_q, z1_q, nq = 1.68, 3.12, 4
    step_q = (z1_q - z0_q) / nq
    for i in range(nq):
        zb = z0_q + i * step_q + 0.012
        zt = z0_q + (i + 1) * step_q - 0.012
        lx = 0.21 if i % 2 == 0 else 0.34
        ly = 0.34 if i % 2 == 0 else 0.21
        p.box((-lx, -0.032, zb), (0.032, 0.02, zt), M["trim_stone"], bevel=True)
        p.box((-0.02, -0.032, zb), (0.032, ly, zt), M["trim_stone"], bevel=True)
    kit["outer_corner_top"] = _part_to_mesh(p, "Kit_OuterCornerTop")

    # 15. Inner corner column - bottom half (canonical solid quadrant X<0, Y>0; empty notch at X>0, Y<0)
    #     Solid T x T masonry corner post (flush Z=0..1.60 so py/ny vertical seams are 100% solid!)
    #     plus zinc rainwater downspout tucked neatly in the concave notch!
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    p.box((-T, 0.0, 0.0), (0.0, T, HALF_H), M["brick"], bevel=False)
    # Zinc downspout pipe + mounting brackets (stays strictly inside Z in [0.02, 1.58])
    add_tube(p, (0.075, -0.075, 0.02), (0.075, -0.075, HALF_H - 0.02), 0.042, M["zinc_flash"], seg=10)
    for bz in (0.35, 1.15):
        p.box((-0.01, -0.095, bz - 0.018), (0.095, -0.055, bz + 0.018), M["iron"], bevel=False)
        p.box((0.055, -0.095, bz - 0.018), (0.095, 0.01, bz + 0.018), M["iron"], bevel=False)
    kit["inner_corner_bot"] = _part_to_mesh(p, "Kit_InnerCornerBot")

    # 16. Inner corner column - top half (canonical solid quadrant X<0, Y>0, Z in [1.60, 3.20])
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    p.box((-T, 0.0, HALF_H), (0.0, T, CELL_H), M["brick"], bevel=False)
    add_tube(p, (0.075, -0.075, HALF_H + 0.02), (0.075, -0.075, CELL_H - 0.02), 0.042, M["zinc_flash"], seg=10)
    for bz in (2.05, 2.85):
        p.box((-0.01, -0.095, bz - 0.018), (0.095, -0.055, bz + 0.018), M["iron"], bevel=False)
        p.box((0.055, -0.095, bz - 0.018), (0.095, 0.01, bz + 0.018), M["iron"], bevel=False)
    kit["inner_corner_top"] = _part_to_mesh(p, "Kit_InnerCornerTop")

    # 17. Central 3-way structural tie block (canonical quadrant X<0, Y>0, bottom Z in [1.32, 1.60])
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    p.box((-T, 0.0, HALF_H - T), (0.0, T, HALF_H), M["interior_core"], bevel=False)
    kit["center_tie_bot"] = _part_to_mesh(p, "Kit_CenterTieBot")

    # 18. Central 3-way structural tie block - top (canonical quadrant X<0, Y>0, Z in [1.60, 1.88])
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    p.box((-T, 0.0, HALF_H), (0.0, T, HALF_H + T), M["interior_core"], bevel=False)
    kit["center_tie_top"] = _part_to_mesh(p, "Kit_CenterTieTop")

    # 19. Parapet scupper/gutter accent (sits cleanly ABOVE the Z=1.60 cornice with zero intersection!)
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    # Through-parapet zinc scupper sleeve (Z in [1.66, 1.88]) + recessed dark spout throat + outer drip hood
    p.box((-0.14, -0.09, HALF_H + 0.06), (0.14, T + 0.04, HALF_H + 0.26), M["zinc_flash"], bevel=True)
    p.box((-0.10, -0.10, HALF_H + 0.09), (0.10, -0.04, HALF_H + 0.22), M["int_dark"], bevel=False)
    p.box((-0.16, -0.13, HALF_H + 0.05), (0.16, -0.04, HALF_H + 0.08), M["zinc_flash"], bevel=False)
    kit["gutter_scupper"] = _part_to_mesh(p, "Kit_GutterScupper")

    # 20. Ground plinth strip (X in [-0.75, +0.75], Y in [-0.04, +0.01], Z in [0.13, 0.62])
    p = K.Part(uv_scale=(1.0, 1.0, 1.0))
    p.box((-OCT_HALF, -0.04, STRING_Z1), (OCT_HALF, 0.01, 0.62), M["plinth_granite"], bevel=False)
    kit["plinth_half"] = _part_to_mesh(p, "Kit_PlinthHalf")

    return kit


# ---- Photoreal architectural detail helpers for subtypes & multi-blocks --------------------------------------------
# All helpers author real recessed openings, transmissive glass + dark 3D interior rooms, and
# strictly preserve the canonical spot boundary cross-section (0.000 mm border match!).

def add_wall_shell_with_openings(p, M, openings, wall_mat=None, has_stringcourse=True, skip_string_x=None):
    """Build the canonical `00110011` wall shell (`X in [-1.5, 1.5], Y in [0.0, T], Z in [0.0, 3.2]`)
    with real cut-through openings `openings = [(x0, x1, z0, z1), ...]`.

    Leaves unbroken solid masonry piers along `X in [-1.5, -1.32]` and `[+1.32, +1.5]` and
    top/bottom headers `Z in [0.0, 0.04]` / `[3.16, 3.20]` so all 6 spot boundary cross-sections
    match `cfg_00110011__base_0` to 0.000 mm!
    """
    wm = wall_mat or M["brick"]
    # Clamp openings safely away from the 4 wall boundary edges so border profiles are 100% invariant
    safe_ops = []
    for ox0, ox1, oz0, oz1 in openings:
        sx0 = max(-HALF_W + 0.16, ox0)
        sx1 = min(HALF_W - 0.16, ox1)
        sz0 = max(0.04, oz0)
        sz1 = min(CELL_H - 0.10, oz1)
        if sx1 - sx0 > 0.05 and sz1 - sz0 > 0.05:
            safe_ops.append((sx0, sx1, sz0, sz1))

    xs = sorted({-HALF_W, HALF_W, *[v for op in safe_ops for v in op[:2]]})
    zs = sorted({0.0, CELL_H, *[v for op in safe_ops for v in op[2:]]})
    for i in range(len(xs) - 1):
        for j in range(len(zs) - 1):
            mx = 0.5 * (xs[i] + xs[i + 1])
            mz = 0.5 * (zs[j] + zs[j + 1])
            if not any(a < mx < b and c < mz < d for a, b, c, d in safe_ops):
                p.box((xs[i], 0.0, zs[j]), (xs[i + 1], T, zs[j + 1]), wm, bevel=False)

    # Canonical continuous bottom stringcourse (exact match at X = +-1.50!)
    if has_stringcourse:
        if skip_string_x is not None:
            gx0, gx1 = skip_string_x
            if gx0 > -HALF_W + 0.05:
                p.box((-HALF_W, -STRING_PROJ, STRING_Z0), (gx0, 0.01, STRING_Z1), M["trim_stone"], bevel=False)
            if HALF_W > gx1 + 0.05:
                p.box((gx1, -STRING_PROJ, STRING_Z0), (HALF_W, 0.01, STRING_Z1), M["trim_stone"], bevel=False)
        else:
            p.box((-HALF_W, -STRING_PROJ, STRING_Z0), (HALF_W, 0.01, STRING_Z1), M["trim_stone"], bevel=False)


def add_recessed_room_box(p, M, x0, x1, z0, z1, y_front=0.22, y_back=0.88, style="residential", seed=0):
    """Build a shaded 3D interior room box + blinds/curtains or shop fixtures behind a window/storefront.

    Stays strictly inside `X in [-1.34, +1.34], Y in [0.18, 0.96], Z in [0.06, 3.12]` (zero boundary impact!).
    """
    rx0 = max(-HALF_W + 0.14, x0 - 0.04)
    rx1 = min(HALF_W - 0.14, x1 + 0.04)
    rz0 = max(0.05, z0 - 0.04)
    rz1 = min(CELL_H - 0.08, z1 + 0.04)
    ry0 = max(0.18, y_front)
    ry1 = min(0.95, max(ry0 + 0.35, y_back))

    wall_m = M["int_wall_warm"] if (seed % 2 == 0) else M["int_wall_cool"]
    floor_m = M["int_floor_wood"] if style == "residential" else M["int_floor_tile"]
    ceil_m = M["int_ceiling"]

    # 5 inward-facing quads (back, floor, ceiling, left, right)
    p.quad([(rx0, ry1, rz0), (rx1, ry1, rz0), (rx1, ry1, rz1), (rx0, ry1, rz1)], wall_m)
    p.quad([(rx0, ry0, rz0), (rx1, ry0, rz0), (rx1, ry1, rz0), (rx0, ry1, rz0)], floor_m)
    p.quad([(rx0, ry0, rz1), (rx0, ry1, rz1), (rx1, ry1, rz1), (rx1, ry0, rz1)], ceil_m)
    p.quad([(rx0, ry0, rz0), (rx0, ry1, rz0), (rx0, ry1, rz1), (rx0, ry0, rz1)], wall_m)
    p.quad([(rx1, ry1, rz0), (rx1, ry0, rz0), (rx1, ry0, rz1), (rx1, ry1, rz1)], wall_m)

    if style == "shop":
        # Storefront display counter + rear stocked shelving
        h = rz1 - rz0
        zc = rz0 + h * 0.34
        cy0, cy1 = ry0 + 0.12, min(ry0 + 0.36, ry1 - 0.16)
        p.quad([(rx0 + 0.08, cy0, rz0), (rx1 - 0.08, cy0, rz0),
                (rx1 - 0.08, cy0, zc), (rx0 + 0.08, cy0, zc)], M["int_shelf"])
        p.quad([(rx0 + 0.08, cy0, zc), (rx1 - 0.08, cy0, zc),
                (rx1 - 0.08, cy1, zc), (rx0 + 0.08, cy1, zc)], M["int_floor_tile"])
        sy0 = max(cy1 + 0.08, ry1 - 0.20)
        for ti, (f0, f1) in enumerate(((0.24, 0.46), (0.52, 0.74))):
            zs0, zs1 = rz0 + h * f0, rz0 + h * f1
            gm = M["int_goods_warm"] if (ti + seed) % 2 == 0 else M["int_goods_green"]
            p.quad([(rx0 + 0.10, sy0, zs0), (rx1 - 0.10, sy0, zs0),
                    (rx1 - 0.10, ry1 - 0.02, zs0), (rx0 + 0.10, ry1 - 0.02, zs0)], M["int_shelf"])
            p.quad([(rx0 + 0.12, sy0 + 0.02, zs0 + 0.01), (rx1 - 0.12, sy0 + 0.02, zs0 + 0.01),
                    (rx1 - 0.12, sy0 + 0.02, zs1), (rx0 + 0.12, sy0 + 0.02, zs1)], gm)
    elif style == "blinds":
        # Half-drawn Venetian blinds right behind glazing
        yt = ry0 + 0.04
        n_slats = 5
        zb = rz1 - (rz1 - rz0) * 0.48
        step = (rz1 - zb) / n_slats
        for i in range(n_slats):
            zm = zb + (i + 0.5) * step
            p.quad([(rx0 + 0.05, yt, zm - step * 0.25), (rx1 - 0.05, yt, zm - step * 0.25),
                    (rx1 - 0.05, yt + 0.035, zm + step * 0.25), (rx0 + 0.05, yt + 0.035, zm + step * 0.25)], M["int_blind"])
    elif style == "curtains":
        # Draped linen curtains on left & right sides
        yt = ry0 + 0.04
        cw = (rx1 - rx0) * 0.26
        p.quad([(rx0 + 0.03, yt + 0.03, rz0 + 0.02), (rx0 + cw, yt, rz0 + 0.02),
                (rx0 + cw, yt, rz1 - 0.02), (rx0 + 0.03, yt + 0.03, rz1 - 0.02)], M["int_curtain"])
        p.quad([(rx1 - cw, yt, rz0 + 0.02), (rx1 - 0.03, yt + 0.03, rz0 + 0.02),
                (rx1 - 0.03, yt + 0.03, rz1 - 0.02), (rx1 - cw, yt, rz1 - 0.02)], M["int_curtain"])


def add_framed_window(
    p, M, cx, z0, w, h, *,
    frame_m=None, sill_m=None, lintel_m=None,
    muntins=(1, 1), arch=False, shutters=False, room_style="blinds", seed=0,
):
    """Build a photoreal recessed window assembly inside an already-cut wall opening at Y in [0.0, T]."""
    fm = frame_m or M["trim_white"]
    sm = sill_m or M["trim_stone"]
    lm = lintel_m or M["trim_stone"]
    x0, x1 = cx - w * 0.5, cx + w * 0.5
    z1 = z0 + h
    ft = 0.075
    y_gl = 0.16

    # Exterior jamb/head/sill frame surround recessed into masonry reveal
    p.box((x0, 0.02, z0), (x0 + ft, y_gl + 0.04, z1), fm, bevel=True)
    p.box((x1 - ft, 0.02, z0), (x1, y_gl + 0.04, z1), fm, bevel=True)
    p.box((x0 + ft, 0.02, z0), (x1 - ft, y_gl + 0.04, z0 + ft), fm, bevel=True)
    p.box((x0 + ft, 0.02, z1 - ft), (x1 - ft, y_gl + 0.04, z1), fm, bevel=True)

    # Transmissive glazing sheet facing -Y
    p.quad([(x0 + ft, y_gl, z0 + ft), (x1 - ft, y_gl, z0 + ft),
            (x1 - ft, y_gl, z1 - ft), (x0 + ft, y_gl, z1 - ft)], M["glass"])

    # Sash meeting rail & muntins
    vx, hz = muntins
    iw, ih = w - 2 * ft, h - 2 * ft
    for i in range(1, vx + 1):
        mx = (x0 + ft) + iw * i / (vx + 1)
        p.box((mx - 0.018, y_gl - 0.035, z0 + ft), (mx + 0.018, y_gl + 0.015, z1 - ft), fm, bevel=False)
    for j in range(1, hz + 1):
        mz = (z0 + ft) + ih * j / (hz + 1)
        p.box((x0 + ft, y_gl - 0.04, mz - 0.024), (x1 - ft, y_gl + 0.015, mz + 0.024), fm, bevel=False)

    # Carved limestone projecting sill & lintel / arch keystone
    p.box((x0 - 0.09, -0.11, z0 - 0.09), (x1 + 0.09, 0.04, z0 + 0.01), sm, bevel=True)
    if arch:
        # Carved arched stone hood & central keystone
        r = w * 0.5 + 0.06
        zc = z1 - 0.02
        n_seg = 10
        for k in range(n_seg):
            a0 = math.pi * k / n_seg
            a1 = math.pi * (k + 1) / n_seg
            am = 0.5 * (a0 + a1)
            px = cx + (r - 0.05) * math.cos(am)
            pz = zc + (r - 0.05) * math.sin(am) * 0.42
            add_angled_box(p, (px, -0.04, pz), (0.14, 0.12, 0.14), (0.0, am - math.pi * 0.5, 0.0), lm, bevel=True)
        # Keystone
        p.prism(
            [(cx - 0.07, zc + r * 0.30), (cx + 0.07, zc + r * 0.30),
             (cx + 0.10, zc + r * 0.56), (cx - 0.10, zc + r * 0.56)],
            -0.11, 0.02, lm, bevel=True, plane="XZ",
        )
    else:
        p.box((x0 - 0.09, -0.09, z1 - 0.01), (x1 + 0.09, 0.04, z1 + 0.14), lm, bevel=True)

    # Optional heritage louvered shutters
    if shutters:
        sw = min(0.38, w * 0.36)
        for side in (-1, 1):
            sx0 = (x0 - sw - 0.03) if side < 0 else (x1 + 0.03)
            sx1 = sx0 + sw
            p.box((sx0, -0.055, z0 + 0.02), (sx1, 0.005, z1 - 0.02), M["shutter_green"], bevel=True)
            for k in range(6):
                lz = z0 + 0.10 + (h - 0.20) * (k + 0.5) / 6.0
                p.box((sx0 + 0.03, -0.07, lz - 0.012), (sx1 - 0.03, -0.045, lz + 0.012), M["shutter_green"], bevel=False)

    # Recessed dark 3D interior room box
    add_recessed_room_box(p, M, x0 + 0.02, x1 - 0.02, z0 + 0.02, z1 - 0.02, y_front=y_gl + 0.02, style=room_style, seed=seed)


def add_striped_awning(p, M, x0, x1, z_top, drop=0.44, out=0.72, stripes=8):
    """Sloped striped fabric storefront awning with scalloped valance & iron side arms."""
    for i in range(stripes):
        a = x0 + (x1 - x0) * i / stripes
        b = x0 + (x1 - x0) * (i + 1) / stripes
        m = M["awning_red"] if i % 2 == 0 else M["awning_cream"]
        prof = [
            (0.01, z_top),
            (-out, z_top - drop),
            (-out, z_top - drop - 0.16),
            (-out + 0.03, z_top - drop - 0.16),
            (0.01, z_top - 0.05),
        ]
        front = [p.bm.verts.new((a, y, zz)) for y, zz in prof]
        back = [p.bm.verts.new((b, y, zz)) for y, zz in prof]
        faces = [p.bm.faces.new(front), p.bm.faces.new(back[::-1])]
        n = len(prof)
        for k in range(n):
            j = (k + 1) % n
            faces.append(p.bm.faces.new((front[k], back[k], back[j], front[j])))
        bmesh.ops.recalc_face_normals(p.bm, faces=faces)
        p._finish(front + back, m, False)
    # Iron support brackets
    for sx in (x0 + 0.06, x1 - 0.06):
        add_tube(p, (sx, 0.0, z_top - drop - 0.20), (sx, -out + 0.04, z_top - drop - 0.04), 0.018, M["iron"], seg=8)


def add_rooftop_hvac_unit(p, M, cx=0.0, cy=0.0, z0=HALF_H):
    """Commercial galvanized HVAC condensing unit on rubber isolation rails (photoreal detail)."""
    # Rubber rails & steel curb
    for dy in (-0.42, 0.42):
        p.box((cx - 0.68, cy + dy - 0.05, z0), (cx + 0.68, cy + dy + 0.05, z0 + 0.06), M["rubber"], bevel=False)
    p.box((cx - 0.64, cy - 0.48, z0 + 0.06), (cx + 0.64, cy + 0.48, z0 + 0.14), M["galv_dark"], bevel=False)
    # Dark interior fan well
    p.box((cx - 0.58, cy - 0.42, z0 + 0.14), (cx + 0.58, cy + 0.42, z0 + 0.72), M["int_dark"], bevel=False)
    # Corner structural posts
    for sx in (-1, 1):
        for sy in (-1, 1):
            p.box((cx + sx * 0.56 - 0.05, cy + sy * 0.40 - 0.05, z0 + 0.14),
                  (cx + sx * 0.56 + 0.05, cy + sy * 0.40 + 0.05, z0 + 0.88), M["galv_steel"], bevel=True)
    # Top collar framing fan well & horizontal louvers on front/back
    for sy in (-1, 1):
        y0 = cy + (0.40 if sy > 0 else -0.45)
        y1 = y0 + 0.05
        p.box((cx - 0.60, y0, z0 + 0.14), (cx + 0.60, y1, z0 + 0.24), M["galv_steel"], bevel=False)
        p.box((cx - 0.60, y0, z0 + 0.78), (cx + 0.60, y1, z0 + 0.88), M["galv_steel"], bevel=False)
        for k in range(6):
            lz = z0 + 0.28 + k * 0.08
            add_angled_box(p, (cx, cy + sy * 0.44, lz), (1.02, 0.04, 0.016), (sy * math.radians(30), 0.0, 0.0), M["galv_dark"])
    # Left/right service panels
    p.box((cx - 0.61, cy - 0.43, z0 + 0.14), (cx - 0.55, cy + 0.43, z0 + 0.88), M["galv_steel"], bevel=False)
    p.box((cx + 0.55, cy - 0.43, z0 + 0.14), (cx + 0.61, cy + 0.43, z0 + 0.88), M["galv_steel"], bevel=False)
    # Top fan shroud ring + fan hub + 4 angled blades + safety grille bars
    p.cyl((cx, cy, z0 + 0.72), 0.34, 0.18, M["galv_dark"], seg=16)
    p.cyl((cx, cy, z0 + 0.74), 0.075, 0.12, M["iron"], seg=10)
    for bi in range(4):
        ang = bi * math.pi * 0.5
        add_angled_box(
            p, (cx + 0.16 * math.cos(ang), cy + 0.16 * math.sin(ang), z0 + 0.80),
            (0.24, 0.08, 0.015), (math.radians(20), 0.0, ang), M["galv_steel"],
        )
    for gx in (-0.22, -0.11, 0.0, 0.11, 0.22):
        add_tube(p, (cx + gx, cy - 0.34, z0 + 0.90), (cx + gx, cy + 0.34, z0 + 0.90), 0.008, M["iron"], seg=6)
    # Insulated copper refrigerant line & disconnect box
    p.box((cx + 0.61, cy - 0.14, z0 + 0.36), (cx + 0.72, cy + 0.14, z0 + 0.64), M["galv_dark"], bevel=True)
    add_tube(p, (cx + 0.66, cy + 0.24, z0 + 0.40), (cx + 0.66, cy + 0.24, z0), 0.025, M["copper"], seg=8)
    add_tube(p, (cx + 0.66, cy + 0.32, z0 + 0.32), (cx + 0.66, cy + 0.32, z0), 0.018, M["copper"], seg=8)
