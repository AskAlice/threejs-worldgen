"""Farm building types for the rural zone, in the building_types.TYPES format (same gradient-descent building nodes).

    Farmhouse      two storeys, white clapboard, shutters, a deep front porch with posts and railings, gable roof
    Barn           big red board-and-batten barn, sliding doors with white X bracing, hay loft door, cupola
    Machine Shed   corrugated steel, wide roll-up doors, low gable, roof ventilators
    Chicken Coop   small plank coop, nest box, pop hole with a ramp, steep gable

Module conventions are in building_types.py (unit cell, face at y = -0.5, outward -y).
"""

import math

import bmesh
from building_types import column, disc, railing
from toon_kit import FACE, door, mat, slab, window


def brace(p, m, x0, z0, x1, z1, w=0.03, y0=FACE - 0.035, y1=FACE - 0.015):
    """Diagonal board from (x0, z0) to (x1, z1) in the facade plane."""
    p.prism([(x0, z0), (x0 + w, z0), (x1, z1), (x1 - w, z1)] if x1 > x0 else
            [(x0 - w, z0), (x0, z0), (x1 + w, z1), (x1, z1)], y0, y1, m)


def x_door(p, frame, panel, x0, x1, z0, z1):
    """Barn door leaf: panel, white frame and X bracing."""
    p.box((x0, FACE - 0.02, z0), (x1, FACE + 0.01, z1), panel)
    for a, b, c, d in ((x0, z0, x1, z0 + 0.04), (x0, z1 - 0.04, x1, z1), (x0, z0, x0 + 0.04, z1), (x1 - 0.04, z0, x1, z1)):
        p.box((a, FACE - 0.04, b), (c, FACE - 0.015, d), frame)
    brace(p, frame, x0 + 0.04, z0 + 0.04, x1 - 0.04, z1 - 0.04)
    brace(p, frame, x1 - 0.04, z0 + 0.04, x0 + 0.04, z1 - 0.04)


def boards(p, m, n=10, z0=0.0, z1=1.0, out=0.012):
    """Battens over the wall boards (board-and-batten siding)."""
    for i in range(n):
        x = -0.5 + (i + 0.5) / n
        p.box((x - 0.008, FACE - out, z0), (x + 0.008, FACE + 0.01, z1), m, bevel=False)


def laps(p, m, n=12, z0=0.0, z1=1.0):
    """Clapboard shadow lines."""
    for i in range(n):
        z = z0 + (z1 - z0) * i / n
        p.box((-0.5, FACE - 0.012, z), (0.5, FACE + 0.01, z + 0.012), m, bevel=False)


def barn(P):
    red = mat("Barn Red", (0.5, 0.07, 0.05), rough=0.75)
    white = P["white"]
    tin = mat("Barn Roof Tin", (0.32, 0.34, 0.35), rough=0.45, metal=0.6, paving=((0.25, 0.26, 0.27), 2.2))
    hay = mat("Hay", (0.85, 0.7, 0.32), rough=0.9)

    def wall(p):
        slab(p, red)
        boards(p, red)
        window(p, P, 0, 0.55, 0.22, 0.22, frame=white, muntins=(1, 1), sill=white)

    def stall(p):  # dutch stall door
        slab(p, red)
        boards(p, red)
        x_door(p, white, red, -0.2, 0.2, 0.0, 0.4)
        x_door(p, white, red, -0.2, 0.2, 0.42, 0.75)

    def entrance(p):  # big sliding doors on a track, with a hood
        slab(p, red)
        for x0, x1 in ((-0.46, 0.0), (0.0, 0.46)):
            x_door(p, white, red, x0, x1, 0.0, 0.86)
        p.box((-0.6, FACE - 0.07, 0.88), (0.6, FACE - 0.03, 0.91), P["charcoal"])  # track
        p.box((-0.55, FACE - 0.16, 0.92), (0.55, FACE + 0.01, 0.97), white)  # hood

    def loft(p):  # hay loft door and hay hood with a pulley beam
        slab(p, red)
        boards(p, red)
        x_door(p, white, red, -0.2, 0.2, 0.3, 0.85)
        p.box((-0.05, FACE - 0.4, 0.93), (0.05, FACE + 0.01, 0.99), P["wood"])
        p.cyl((0, FACE - 0.36, 0.88), 0.03, 0.05, P["charcoal"], seg=10)
        for i in range(4):
            p.sphere((-0.1 + i * 0.07, FACE - 0.05, 0.33), 0.05, hay, sub=1, scale=(1, 0.8, 0.7))

    def corner(p):
        column(p, white, r=0.035)

    def cornice(p):
        p.box((-0.52, FACE - 0.05, 0.93), (0.52, FACE + 0.02, 1.0), white)

    def landmark(p):  # cupola with louvres and a weathervane
        p.box((-0.18, -0.18, 1.0), (0.18, 0.18, 1.32), white)
        for k in range(4):
            a = k * math.pi / 2
            nx, ny = -math.sin(a), -math.cos(a)
            for i in range(4):
                z = 1.08 + i * 0.05
                if nx == 0:
                    p.box((-0.12, ny * 0.185 - 0.01, z), (0.12, ny * 0.185 + 0.01, z + 0.02), P["charcoal"], bevel=False)
                else:
                    p.box((nx * 0.185 - 0.01, -0.12, z), (nx * 0.185 + 0.01, 0.12, z + 0.02), P["charcoal"], bevel=False)
        p.cyl((0, 0, 1.32), 0.3, 0.22, tin, seg=4, r2=0.0, rot=math.pi / 4)
        p.cyl((0, 0, 1.54), 0.008, 0.3, P["charcoal"], seg=6)
        p.box((-0.12, -0.004, 1.74), (0.12, 0.004, 1.76), P["charcoal"])
        p.prism([(0.12, 1.72), (0.18, 1.75), (0.12, 1.78)], -0.004, 0.004, P["charcoal"])

    return dict(walls=red, roof_mat=tin, wall=wall, ground=stall, entrance=entrance, feature=loft,
                corner=corner, cornice=cornice, landmark=landmark)


def farmhouse(P):
    clap = mat("Farmhouse White", (0.93, 0.92, 0.88))
    trim, shutter = P["white"], mat("Shutter Hunter Green", (0.1, 0.26, 0.17))
    roof = mat("Farmhouse Roof", (0.2, 0.24, 0.27), rough=0.55, metal=0.4, paving=((0.15, 0.17, 0.19), 2.2))
    lap = mat("Clapboard Shadow", (0.78, 0.77, 0.73))
    floor_m = mat("Porch Boards", (0.55, 0.42, 0.3), rough=0.8)

    def wall(p):
        slab(p, clap)
        laps(p, lap)
        window(p, P, 0, 0.25, 0.3, 0.55, frame=trim, shutters=shutter, sill=trim, muntins=(1, 1))

    def paired(p):
        slab(p, clap)
        laps(p, lap)
        for x in (-0.18, 0.18):
            window(p, P, x, 0.27, 0.22, 0.5, frame=trim, sill=trim, muntins=(1, 1))
        p.box((-0.36, FACE - 0.05, 0.82), (0.36, FACE + 0.01, 0.86), trim)

    def porch(p, has_door):
        slab(p, clap)
        laps(p, lap)
        p.box((-0.52, FACE - 0.62, 0.0), (0.52, FACE + 0.01, 0.07), floor_m)  # porch deck
        p.box((-0.52, FACE - 0.63, 0.0), (0.52, FACE - 0.6, 0.07), trim)
        p.box((-0.535, FACE - 0.6, 0.07), (-0.465, FACE - 0.53, 0.86), trim)  # one post per bay
        railing(p, trim, -0.46, 0.46, FACE - 0.57, 0.07, h=0.24, n=12, post=0.008)
        _porch_roof(p, roof, trim)
        if has_door:
            door(p, P, 0, 0.07, 0.26, 0.62, mat("Door Red", (0.6, 0.1, 0.08)))
            for x in (-0.2, 0.2):  # sidelights
                window(p, P, x, 0.12, 0.07, 0.5, frame=trim, sill=False, muntins=(0, 2))
            for i in range(3):  # steps down from the porch deck
                p.box((-0.18, FACE - 0.62 - (3 - i) * 0.08, 0.0), (0.18, FACE - 0.6, 0.0233 * (i + 1)), floor_m)
        else:
            window(p, P, 0, 0.18, 0.34, 0.56, frame=trim, shutters=shutter, sill=trim, muntins=(1, 2))

    def cornice(p):
        p.box((-0.52, FACE - 0.07, 0.92), (0.52, FACE + 0.02, 1.0), trim)
        for i in range(6):
            x = -0.5 + (i + 0.5) / 6
            p.box((x - 0.012, FACE - 0.09, 0.9), (x + 0.012, FACE - 0.0, 0.93), trim)

    def landmark(p):  # brick chimney
        brick = mat("Chimney Brick", (0.5, 0.2, 0.13), brick=((0.7, 0.65, 0.6), 7.0))
        p.box((0.15, 0.05, 0.8), (0.33, 0.25, 1.9), brick)
        p.box((0.13, 0.03, 1.9), (0.35, 0.27, 1.95), P["cream"])

    return dict(walls=clap, roof_mat=roof, wall=wall, wall_alt=paired, ground=lambda p: porch(p, False),
                entrance=lambda p: porch(p, True), corner=lambda p: column(p, trim, r=0.04), cornice=cornice,
                landmark=landmark)


def _porch_roof(p, roof, trim):
    """Shed roof over the porch, sloping out from the wall."""
    prof = [(FACE + 0.01, 0.99), (FACE - 0.72, 0.87), (FACE - 0.72, 0.84), (FACE + 0.01, 0.95)]
    front = [p.bm.verts.new((-0.53, y, z)) for y, z in prof]
    back = [p.bm.verts.new((0.53, y, z)) for y, z in prof]
    faces = [p.bm.faces.new(front), p.bm.faces.new(back[::-1])]
    for i in range(4):
        j = (i + 1) % 4
        faces.append(p.bm.faces.new((front[i], back[i], back[j], front[j])))
    bmesh.ops.recalc_face_normals(p.bm, faces=faces)
    p._finish(front + back, roof, True)
    p.box((-0.53, FACE - 0.74, 0.8), (0.53, FACE - 0.7, 0.86), trim)  # fascia


def machine_shed(P):
    steel = mat("Shed Steel", (0.55, 0.6, 0.62), rough=0.4, metal=0.7)
    trim = mat("Shed Trim", (0.15, 0.32, 0.5), rough=0.4, metal=0.5)
    roll = mat("Roll Door", (0.82, 0.82, 0.8), rough=0.45, metal=0.5)

    def wall(p):
        slab(p, steel)
        for i in range(14):  # corrugation ribs
            x = -0.5 + (i + 0.5) / 14
            p.box((x - 0.006, FACE - 0.012, 0.0), (x + 0.006, FACE + 0.01, 1.0), steel, bevel=False)
        window(p, P, 0, 0.62, 0.3, 0.16, frame=trim, muntins=(1, 0), sill=False)

    def bay(p, has_door):
        slab(p, steel)
        p.box((-0.44, FACE - 0.03, 0.0), (0.44, FACE + 0.01, 0.82), trim)
        for i in range(16):  # roll-up door slats
            z = 0.01 + i * 0.05
            p.box((-0.41, FACE - 0.04, z), (0.41, FACE - 0.02, z + 0.044), roll, bevel=False)
        p.box((-0.46, FACE - 0.1, 0.82), (0.46, FACE + 0.01, 0.9), trim)  # door box
        if has_door:
            p.box((0.3, FACE - 0.05, 0.0), (0.42, FACE - 0.035, 0.5), trim)

    def landmark(p):  # roof ventilators
        for x in (-0.6, 0.0, 0.6):
            p.cyl((x, 0, 1.0), 0.05, 0.12, steel, seg=10)
            p.sphere((x, 0, 1.16), 0.08, steel, sub=2, scale=(1, 1, 0.8))

    return dict(walls=steel, roof_mat=mat("Shed Roof", (0.6, 0.62, 0.64), rough=0.35, metal=0.7,
                                         paving=((0.45, 0.47, 0.5), 3.0)),
                wall=wall, ground=lambda p: bay(p, False), entrance=lambda p: bay(p, True),
                corner=lambda p: column(p, trim, r=0.03),
                cornice=lambda p: p.box((-0.52, FACE - 0.04, 0.95), (0.52, FACE + 0.02, 1.0), trim), landmark=landmark)


def chicken_coop(P):
    plank = mat("Coop Planks", (0.72, 0.55, 0.36), rough=0.85, brick=((0.5, 0.36, 0.22), 9.0))
    trim = P["white"]
    nest = mat("Nest Box Teal", (0.25, 0.55, 0.55))

    def wall(p):
        slab(p, plank)
        window(p, P, 0, 0.5, 0.3, 0.25, frame=trim, muntins=(1, 0), sill=trim, glass=mat("Chicken Wire", (0.3, 0.32, 0.32)))

    def nestbox(p):
        slab(p, plank)
        p.box((-0.35, FACE - 0.3, 0.3), (0.35, FACE + 0.01, 0.55), nest)
        p.box((-0.38, FACE - 0.33, 0.55), (0.38, FACE + 0.01, 0.6), trim)

    def entrance(p):  # pop hole with ramp and a people door
        slab(p, plank)
        door(p, P, 0.18, 0.0, 0.26, 0.75, plank, glass=False)
        p.box((-0.32, FACE - 0.02, 0.15), (-0.14, FACE + 0.01, 0.35), P["charcoal"])
        _ramp(p, plank)

    def landmark(p):
        p.cyl((0, 0, 1.0), 0.01, 0.4, P["charcoal"], seg=6)
        p.sphere((0, 0, 1.42), 0.05, P["red"], sub=1, scale=(1.4, 0.4, 1))

    return dict(walls=plank, roof_mat=mat("Coop Roof", (0.35, 0.18, 0.12), rough=0.8, paving=((0.25, 0.12, 0.08), 3.0)),
                wall=wall, wall_alt=nestbox, ground=wall, entrance=entrance, corner=lambda p: column(p, trim, r=0.03),
                cornice=lambda p: p.box((-0.52, FACE - 0.05, 0.94), (0.52, FACE + 0.02, 1.0), trim), landmark=landmark)


def _ramp(p, m):
    """Chicken ramp from the pop hole to the ground, with cleats."""
    prof = [(FACE - 0.55, 0.0), (FACE - 0.55, 0.02), (FACE + 0.0, 0.17), (FACE + 0.0, 0.15)]
    a, b = -0.31, -0.15
    front = [p.bm.verts.new((a, y, z)) for y, z in prof]
    back = [p.bm.verts.new((b, y, z)) for y, z in prof]
    faces = [p.bm.faces.new(front), p.bm.faces.new(back[::-1])]
    for i in range(4):
        j = (i + 1) % 4
        faces.append(p.bm.faces.new((front[i], back[i], back[j], front[j])))
    bmesh.ops.recalc_face_normals(p.bm, faces=faces)
    p._finish(front + back, m, True)
    for i in range(5):
        t = (i + 0.5) / 5
        y, z = FACE - 0.55 * (1 - t), 0.02 + 0.15 * t
        p.box((a, y - 0.008, z), (b, y + 0.008, z + 0.015), m, bevel=False)


TYPES = [
    dict(name="Farmhouse", role="Home of the farm family", motif="clapboard, shutters, deep porch, chimney",
         build=farmhouse, cell=(3.4, 3.0), nx=(3, 4), ny=(3, 3), nz=(2, 2), setback=0.0, noise=0.0, weight=1,
         footprints=("rect", "L"), roofs=("gable",), pitch=0.7, rise=1.3),
    dict(name="Barn", role="Livestock and hay", motif="red board-and-batten, X-braced doors, hay loft, cupola",
         build=barn, cell=(4.2, 4.0), nx=(3, 3), ny=(4, 5), nz=(2, 2), setback=0.0, noise=0.0, weight=1,
         footprints=("rect",), roofs=("gable",), pitch=0.85, rise=2.0),
    dict(name="Machine Shed", role="Tractors and implements", motif="corrugated steel, roll-up doors, ventilators",
         build=machine_shed, cell=(5.0, 5.0), nx=(3, 4), ny=(3, 3), nz=(1, 1), setback=0.0, noise=0.0, weight=1,
         footprints=("rect",), roofs=("gable",), pitch=0.3, rise=0.6),
    dict(name="Chicken Coop", role="Laying hens", motif="plank walls, nest box, ramp, weathervane",
         build=chicken_coop, cell=(1.8, 1.9), nx=(2, 3), ny=(2, 2), nz=(1, 1), setback=0.0, noise=0.0, weight=1,
         footprints=("rect",), roofs=("gable",), pitch=0.8, rise=0.8),
]
