"""Suburban building types: six house styles, a supermarket and an RV-park office.

Same contract as building_types.py (unit-cell modules, one dict of slot builders per type) and the same
gradient-descent Geometry Nodes group, so footprints, wings and gable/hip roofs come for free. Houses add a
`garage` slot: the front-left ground bay on lots at least three bays wide.
"""

import math

from building_types import column, flat_roof, parapet
from toon_kit import FACE, REVEAL, band, door, mat, shape, slab, window


DRIVE = 2.6  # driveway and walkway length in cells: front setback plus the sidewalk (suburbs.py)


def shingles(name, rgb):
    return mat(name, rgb, rough=0.85, paving=((rgb[0] * 0.7, rgb[1] * 0.7, rgb[2] * 0.7), 1.4))


def corner_board(m, r=0.04):
    return lambda p: p.box((-0.5 - r, -0.5 - r, 0), (-0.5 + r, -0.5 + r, 1.0), m)


def garage_door(p, P, panel_m, trim, w=0.84, h=0.62, carriage=False):
    """Sectional (or carriage) garage door set into the wall, with a trim surround and a light above."""
    p.holes.append(("rect", 0, 0.0, w + 0.06, h + 0.04))
    p.ring(shape("rect", 0, 0.0, w + 0.06, h + 0.04), shape("rect", 0, 0.0, w, h + 0.01), FACE - 0.03, FACE + REVEAL + 0.01, trim)
    if carriage:
        for x in (-w / 4, w / 4):
            p.box((x - w / 4 + 0.008, FACE + REVEAL - 0.01, 0.01), (x + w / 4 - 0.008, FACE + REVEAL, h), panel_m)
            for d in (-1, 1):  # X bracing
                p.prism([(x - w / 4 + 0.03, 0.05 if d > 0 else h * 0.55), (x - w / 4 + 0.07, 0.05 if d > 0 else h * 0.55),
                         (x + w / 4 - 0.03, h * 0.55 if d > 0 else 0.05), (x + w / 4 - 0.07, h * 0.55 if d > 0 else 0.05)],
                        FACE + REVEAL - 0.025, FACE + REVEAL - 0.01, trim)
            for i in range(3):
                p.box((x - w / 4 + 0.04 + i * (w / 6 - 0.02), FACE + REVEAL - 0.02, h * 0.66), (x - w / 4 + 0.03 + (i + 1) * (w / 6 - 0.02), FACE + REVEAL - 0.012, h * 0.92), P["glass"], bevel=False)
    else:
        for r in range(4):
            z = 0.012 + r * h / 4
            p.box((-w / 2 + 0.01, FACE + REVEAL - 0.012, z), (w / 2 - 0.01, FACE + REVEAL, z + h / 4 - 0.012), panel_m)
            for c in range(4):  # raised panels
                x0 = -w / 2 + 0.03 + c * (w - 0.04) / 4
                p.box((x0, FACE + REVEAL - 0.02, z + 0.03), (x0 + (w - 0.04) / 4 - 0.03, FACE + REVEAL - 0.012, z + h / 4 - 0.04), panel_m)
    p.sphere((0, FACE - 0.04, h + 0.12), 0.025, P["bulb"], sub=1)
    p.box((-0.6, FACE - DRIVE, -0.02), (0.6, FACE + 0.01, 0.006), mat("Driveway Concrete", (0.72, 0.71, 0.68), rough=0.9))


def walkway(p):
    p.box((-0.16, FACE - DRIVE, -0.02), (0.16, FACE + 0.01, 0.006), mat("Walkway Concrete", (0.76, 0.75, 0.72), rough=0.9))


def porch_lamp(p, P, x, z):
    p.box((x - 0.02, FACE - 0.02, z - 0.04), (x + 0.02, FACE + 0.01, z + 0.04), P["charcoal"])
    p.sphere((x, FACE - 0.05, z), 0.025, P["bulb"], sub=1)


def gutter_eave(p, fascia, gutter, depth=0.12, rafters=None):
    p.box((-0.52, FACE - depth, 0.93), (0.52, FACE + 0.04, 1.0), fascia)
    p.box((-0.52, FACE - depth - 0.03, 0.95), (0.52, FACE - depth, 1.0), gutter)
    if rafters:
        for i in range(6):
            x = -0.5 + (i + 0.5) / 6
            p.box((x - 0.012, FACE - depth - 0.06, 0.9), (x + 0.012, FACE + 0.02, 0.935), rafters)


def chimney(p, m, cap, x=0.25, y=0.15):
    p.box((x - 0.12, y - 0.12, 0.6), (x + 0.12, y + 0.12, 1.75), m, bevel=False)
    p.box((x - 0.14, y - 0.14, 1.75), (x + 0.14, y + 0.14, 1.8), cap)
    p.box((x - 0.05, y - 0.05, 1.8), (x + 0.05, y + 0.05, 1.88), cap)


# ---- houses ----------------------------------------------------------------------------------------------------------

def ranch(P):
    siding = mat("Ranch Siding Tan", (0.8, 0.7, 0.55), siding=((0.6, 0.52, 0.4), 1.0))
    brick = mat("Ranch Brick", (0.55, 0.3, 0.22), brick=((0.75, 0.72, 0.68), 6.0))
    shutter, roof = mat("Shutter Brown", (0.3, 0.2, 0.12)), shingles("Shingle Brown", (0.3, 0.24, 0.2))

    def wainscot(p):  # brick lower third, siding above
        slab(p, siding)
        p.box((-0.52, FACE - 0.02, 0.0), (0.52, FACE + 0.02, 0.3), brick, bevel=False)
        p.box((-0.52, FACE - 0.035, 0.3), (0.52, FACE + 0.02, 0.33), P["white"])

    def wall(p):
        wainscot(p)
        window(p, P, 0, 0.36, 0.3, 0.38, shutters=shutter, muntins=(1, 1))

    def picture(p):
        wainscot(p)
        window(p, P, 0, 0.34, 0.66, 0.42, shutters=None, muntins=(2, 0), sill=P["white"])
        for x in (-0.45, 0.45):
            p.box((x - 0.04, FACE - 0.03, 0.34), (x + 0.04, FACE + 0.01, 0.76), shutter)

    def entrance(p):
        wainscot(p)
        door(p, P, 0, 0.0, 0.26, 0.68, mat("Door Red", (0.6, 0.1, 0.08)))
        p.box((-0.32, FACE - 0.35, 0.0), (0.32, FACE + 0.01, 0.05), P["cream"])  # stoop
        for x in (-0.26, 0.26):
            p.box((x - 0.025, FACE - 0.32, 0.05), (x + 0.025, FACE - 0.27, 0.82), P["white"])
        p.prism([(-0.36, 0.82), (0.36, 0.82), (0.0, 1.02)], FACE - 0.36, FACE + 0.01, roof)
        p.box((-0.34, FACE - 0.34, 0.8), (0.34, FACE + 0.01, 0.84), P["white"])
        porch_lamp(p, P, 0.2, 0.55)

    return dict(walls=siding, roof_mat=roof, wall=wall, ground=picture, entrance=entrance,
                garage=lambda p: (wainscot(p), garage_door(p, P, P["white"], P["white"])),
                corner=corner_board(P["white"]), cornice=lambda p: gutter_eave(p, P["white"], P["white"]),
                roof=lambda p: flat_roof(p, roof), landmark=lambda p: chimney(p, brick, P["charcoal"]))


def colonial(P):
    siding = mat("Colonial Siding Blue", (0.7, 0.8, 0.88), siding=((0.55, 0.65, 0.72), 1.0))
    shutter, roof = mat("Shutter Black", (0.05, 0.06, 0.07)), shingles("Shingle Slate", (0.28, 0.3, 0.33))
    red = mat("Colonial Door Red", (0.55, 0.06, 0.05), rough=0.35, coat=0.4)

    def wall(p):
        slab(p, siding)
        window(p, P, 0, 0.22, 0.28, 0.5, shutters=shutter, muntins=(2, 2), lintel=P["white"])

    def entrance(p):
        slab(p, siding)
        door(p, P, 0, 0.0, 0.26, 0.7, red)
        p.ring(shape("round", 0, 0.68, 0.3, 0.2), shape("round", 0, 0.7, 0.24, 0.16), FACE - 0.02, FACE + 0.01, P["white"])
        for x in (-0.3, 0.3):  # portico
            p.cyl((x, FACE - 0.3, 0.04), 0.03, 0.76, P["white"], seg=14)
        p.box((-0.38, FACE - 0.4, 0.0), (0.38, FACE + 0.01, 0.04), P["cream"])
        p.box((-0.38, FACE - 0.36, 0.8), (0.38, FACE + 0.01, 0.86), P["white"])
        p.prism([(-0.4, 0.86), (0.4, 0.86), (0.0, 1.02)], FACE - 0.37, FACE + 0.01, P["white"])
        porch_lamp(p, P, -0.2, 0.5); porch_lamp(p, P, 0.2, 0.5)

    def feature(p):  # arched upper centre window
        slab(p, siding)
        window(p, P, 0, 0.2, 0.3, 0.56, kind="arch", muntins=(2, 2), keystone=P["white"])

    def cornice(p):
        gutter_eave(p, P["white"], P["white"], depth=0.1)
        for i in range(8):
            x = -0.5 + (i + 0.5) / 8
            p.box((x - 0.02, FACE - 0.08, 0.89), (x + 0.02, FACE + 0.01, 0.93), P["white"])

    return dict(walls=siding, roof_mat=roof, wall=wall, ground=wall, entrance=entrance, feature=feature,
                garage=lambda p: (slab(p, siding), garage_door(p, P, P["white"], P["white"], carriage=True)),
                corner=corner_board(P["white"], 0.045), cornice=cornice, roof=lambda p: flat_roof(p, roof),
                landmark=lambda p: chimney(p, mat("Colonial Brick", (0.6, 0.25, 0.18), brick=((0.8, 0.78, 0.74), 6.0)),
                                           P["charcoal"], x=0.35, y=0.3))


def craftsman(P):
    siding = mat("Craftsman Sage", (0.55, 0.62, 0.48), siding=((0.42, 0.48, 0.36), 1.0))
    stone = mat("Fieldstone", (0.55, 0.52, 0.47), ashlar=((0.38, 0.36, 0.33), 7.0))
    trim, roof = mat("Craftsman Trim", (0.88, 0.84, 0.72)), shingles("Shingle Umber", (0.25, 0.2, 0.17))
    wood = mat("Door Oak", (0.5, 0.3, 0.14), rough=0.5)

    def base(p):
        slab(p, siding)
        p.box((-0.52, FACE - 0.04, 0.0), (0.52, FACE + 0.02, 0.18), stone, bevel=False)

    def wall(p):
        base(p)
        for x in (-0.22, 0.0, 0.22):  # ganged windows
            window(p, P, x, 0.32, 0.18, 0.4, frame=trim, muntins=(0, 1), sill=False)
        p.box((-0.36, FACE - 0.04, 0.27), (0.36, FACE + 0.01, 0.31), trim)
        p.box((-0.38, FACE - 0.05, 0.76), (0.38, FACE + 0.01, 0.82), trim)

    def entrance(p):  # deep porch: tapered columns on stone piers
        base(p)
        door(p, P, 0, 0.0, 0.28, 0.68, wood)
        p.box((-0.52, FACE - 0.62, 0.0), (0.52, FACE + 0.01, 0.12), stone, bevel=False)
        for i in range(2):
            p.box((-0.2, FACE - 0.82 + i * 0.1, 0.0), (0.2, FACE - 0.62, 0.04 + i * 0.04), stone)
        for x in (-0.42, 0.42):
            p.box((x - 0.07, FACE - 0.6, 0.12), (x + 0.07, FACE - 0.46, 0.4), stone)
            p.cyl((x, FACE - 0.53, 0.4), 0.06, 0.42, trim, seg=4, r2=0.035, rot=math.pi / 4)
        p.box((-0.55, FACE - 0.68, 0.82), (0.55, FACE + 0.01, 0.9), trim)
        p.prism([(-0.58, 0.9), (0.58, 0.9), (0.0, 1.12)], FACE - 0.7, FACE + 0.01, roof)
        for i in range(5):
            x = -0.5 + i * 0.25
            p.box((x - 0.012, FACE - 0.72, 0.86), (x + 0.012, FACE - 0.62, 0.9), trim)

    return dict(walls=siding, roof_mat=roof, wall=wall, ground=wall, entrance=entrance,
                garage=lambda p: (base(p), garage_door(p, P, wood, trim, carriage=True)),
                corner=corner_board(trim, 0.05), cornice=lambda p: gutter_eave(p, trim, trim, depth=0.18, rafters=trim),
                roof=lambda p: flat_roof(p, roof), landmark=lambda p: chimney(p, stone, trim, x=-0.3, y=0.2))


def cape_cod(P):
    shingle_wall = mat("Cedar Shingle White", (0.92, 0.91, 0.88), siding=((0.75, 0.74, 0.7), 1.6))
    shutter, roof = mat("Shutter Navy", (0.12, 0.2, 0.38)), shingles("Shingle Weathered", (0.38, 0.38, 0.36))

    def wall(p):
        slab(p, shingle_wall)
        window(p, P, 0, 0.3, 0.28, 0.46, shutters=shutter, muntins=(1, 2))

    def entrance(p):
        slab(p, shingle_wall)
        door(p, P, 0, 0.0, 0.26, 0.66, mat("Cape Door Red", (0.62, 0.08, 0.06), rough=0.35, coat=0.4))
        p.ring(shape("arch", 0, 0.7, 0.4, 0.2), shape("arch", 0, 0.71, 0.34, 0.16), FACE - 0.12, FACE + 0.01, P["white"])
        p.box((-0.24, FACE - 0.18, 0.0), (0.24, FACE + 0.01, 0.04), P["cream"])
        porch_lamp(p, P, 0.22, 0.5)

    def cornice(p):  # eave plus a gabled dormer standing on the steep roof
        gutter_eave(p, P["white"], P["white"], depth=0.08)
        p.box((-0.16, FACE + 0.12, 0.98), (0.16, FACE + 0.42, 1.42), shingle_wall)
        p.prism([(-0.2, 1.42), (0.2, 1.42), (0.0, 1.6)], FACE + 0.1, FACE + 0.44, roof)
        p.box((-0.1, FACE + 0.1, 1.08), (0.1, FACE + 0.13, 1.34), P["white"])
        p.box((-0.08, FACE + 0.095, 1.1), (0.08, FACE + 0.11, 1.32), P["glass"], bevel=False)

    return dict(walls=shingle_wall, roof_mat=roof, wall=wall, ground=wall, entrance=entrance, cornice=cornice,
                corner=corner_board(P["white"]), roof=lambda p: flat_roof(p, roof),
                landmark=lambda p: chimney(p, mat("Cape Brick", (0.58, 0.28, 0.2), brick=((0.8, 0.78, 0.74), 6.0)), P["charcoal"], x=0.0, y=0.0))


def modern_farmhouse(P):
    batten = mat("Board and Batten White", (0.93, 0.93, 0.91), batten=((0.8, 0.8, 0.78), 1.2))
    black = mat("Window Black", (0.04, 0.04, 0.05), rough=0.4)
    roof = mat("Standing Seam Charcoal", (0.16, 0.17, 0.19), rough=0.45, metal=0.6, paving=((0.1, 0.1, 0.11), 2.5))
    oak = mat("Door White Oak", (0.62, 0.45, 0.28), rough=0.5)

    def wall(p):
        slab(p, batten)
        window(p, P, 0, 0.16, 0.4, 0.66, frame=black, muntins=(1, 1), sill=False)

    def entrance(p):
        slab(p, batten)
        door(p, P, 0, 0.0, 0.3, 0.74, oak)
        p.box((-0.34, FACE - 0.3, 0.8), (0.34, FACE + 0.01, 0.83), black)  # metal awning on brackets
        for x in (-0.28, 0.28):
            p.box((x - 0.01, FACE - 0.28, 0.76), (x + 0.01, FACE + 0.01, 0.8), black)
        for x in (-0.24, 0.24):  # gooseneck lamps
            p.box((x - 0.008, FACE - 0.08, 0.7), (x + 0.008, FACE + 0.01, 0.72), black)
            p.cyl((x, FACE - 0.08, 0.64), 0.04, 0.05, black, seg=12, r2=0.015)

    def wide(p):
        slab(p, batten)
        window(p, P, 0, 0.16, 0.7, 0.66, frame=black, muntins=(2, 1), sill=False)

    def gable_vent(p):
        gutter_eave(p, black, black, depth=0.06)

    return dict(walls=batten, roof_mat=roof, wall=wall, wall_alt=wide, ground=wide, entrance=entrance,
                garage=lambda p: (slab(p, batten), garage_door(p, P, oak, black, carriage=True)),
                corner=corner_board(batten, 0.03), cornice=gable_vent, roof=lambda p: flat_roof(p, roof),
                landmark=lambda p: chimney(p, mat("Chimney Black", (0.08, 0.08, 0.09)), black, x=0.3, y=0.25))


def mid_century(P):
    white, walnut = mat("Stucco White", (0.92, 0.91, 0.88)), mat("Walnut Slats", (0.36, 0.22, 0.12), rough=0.5, batten=((0.22, 0.13, 0.07), 4.0))
    stone, teal = mat("Stacked Stone", (0.62, 0.58, 0.52), ashlar=((0.4, 0.38, 0.34), 9.0)), mat("Door Teal Mod", (0.1, 0.5, 0.52), rough=0.3, coat=0.4)

    def glass_wall(p):
        p.box((-0.5, FACE, 0.0), (0.5, FACE + 0.14, 0.12), white, bevel=False)
        p.box((-0.5, FACE + REVEAL, 0.12), (0.5, FACE + REVEAL + 0.01, 0.92), P["glass"], bevel=False)
        p.box((-0.5, FACE, 0.92), (0.5, FACE + 0.14, 1.0), white, bevel=False)
        for x in (-0.5, -0.17, 0.17):
            p.box((x - 0.012, FACE + REVEAL - 0.02, 0.12), (x + 0.012, FACE + REVEAL, 0.92), P["charcoal"])

    def slats(p):
        slab(p, walnut)
        window(p, P, 0, 0.72, 0.8, 0.16, frame=P["charcoal"], muntins=(3, 0), sill=False)  # clerestory

    def entrance(p):
        slab(p, stone)
        door(p, P, 0.18, 0.0, 0.28, 0.8, teal)
        for i in range(4):  # breeze-block screen
            for j in range(5):
                x, z = -0.38 + i * 0.09, 0.08 + j * 0.15
                p.ring(shape("round", x, z, 0.08, 0.12), shape("round", x, z + 0.02, 0.05, 0.08), FACE - 0.2, FACE - 0.12, white)

    def eave(p):  # thin, deep flat-roof overhang
        p.box((-0.52, FACE - 0.45, 0.97), (0.52, FACE + 0.04, 1.04), white)
        p.box((-0.52, FACE - 0.46, 0.94), (0.52, FACE - 0.44, 1.04), walnut)

    return dict(walls=white, roof_mat=P["gravel"], wall=glass_wall, wall_alt=slats, ground=glass_wall, entrance=entrance,
                garage=lambda p: (slab(p, white), garage_door(p, P, walnut, P["charcoal"])),
                corner=lambda p: None, cornice=eave, roof=lambda p: flat_roof(p, P["gravel"]),
                landmark=lambda p: p.cyl((0, 0, 1.0), 0.05, 0.3, P["charcoal"], seg=10))


# ---- commercial ------------------------------------------------------------------------------------------------------

def supermarket(P):
    panel = mat("Tilt-up Concrete", (0.82, 0.8, 0.75), ashlar=((0.66, 0.64, 0.6), 2.2))
    green, red = mat("Grocer Green", (0.1, 0.45, 0.25)), mat("Grocer Red", (0.75, 0.15, 0.1))
    sign = mat("Sign Glow White", (1.0, 0.98, 0.92), emit=2.5)

    def wall(p):
        slab(p, panel)
        for x in (-0.25, 0.25):
            p.box((x - 0.006, FACE - 0.004, 0.0), (x + 0.006, FACE + 0.01, 1.0), mat("Panel Joint", (0.5, 0.49, 0.46)), bevel=False)
        band(p, green, 0.78, 0.86, out=0.02)

    def storefront(p):
        slab(p, panel, z0=0.62)
        p.box((-0.5, FACE + REVEAL, 0.0), (0.5, FACE + REVEAL + 0.01, 0.62), P["glass_lit"], bevel=False)
        for x in (-0.5, -0.25, 0.0, 0.25):
            p.box((x - 0.01, FACE - 0.01, 0.0), (x + 0.01, FACE + REVEAL, 0.62), P["chrome"])
        p.box((-0.52, FACE - 0.02, 0.0), (0.52, FACE + REVEAL, 0.05), P["charcoal"])
        p.box((-0.52, FACE - 0.4, 0.6), (0.52, FACE + 0.01, 0.65), green)  # canopy
        band(p, green, 0.78, 0.86, out=0.02)

    def entrance(p):  # entry tower with sliding doors and the store sign
        storefront(p)
        p.box((-0.6, FACE - 0.3, 0.0), (0.6, FACE - 0.1, 1.45), panel, bevel=False)
        p.box((-0.32, FACE - 0.31, 0.0), (0.32, FACE - 0.29, 0.5), P["glass"], bevel=False)
        p.box((-0.005, FACE - 0.32, 0.0), (0.005, FACE - 0.29, 0.5), P["chrome"])
        p.box((-0.65, FACE - 0.36, 1.45), (0.65, FACE - 0.05, 1.52), green)
        p.box((-0.55, FACE - 0.32, 0.95), (0.55, FACE - 0.3, 1.3), green)
        p.text("FRESH", (0, FACE - 0.33, 1.2), 0.14, 0.015, sign)
        p.text("MARKET", (0, FACE - 0.33, 1.04), 0.1, 0.015, sign)
        p.sphere((0, FACE - 0.34, 0.75), 0.07, red, sub=2)  # apple logo
        p.box((-0.006, FACE - 0.35, 0.8), (0.006, FACE - 0.33, 0.85), P["wood"])

    return dict(walls=panel, wall=wall, ground=storefront, entrance=entrance,
                corner=lambda p: column(p, panel, r=0.05), cornice=lambda p: parapet(p, panel, P["chrome"], h=0.12),
                roof=lambda p: flat_roof(p, P["gravel"]), landmark=lambda p: None)


def rv_office(P):
    logs = mat("Log Siding", (0.5, 0.32, 0.18), rough=0.75, siding=((0.32, 0.2, 0.1), 0.7))
    green, roof = mat("Lodge Green", (0.15, 0.3, 0.2)), shingles("Shingle Forest", (0.2, 0.28, 0.22))

    def wall(p):
        slab(p, logs)
        window(p, P, 0, 0.32, 0.32, 0.4, frame=green, shutters=green, muntins=(1, 1))

    def entrance(p):
        slab(p, logs)
        door(p, P, 0, 0.0, 0.26, 0.68, green)
        p.box((-0.5, FACE - 0.45, 0.0), (0.5, FACE + 0.01, 0.06), P["wood"])
        for x in (-0.45, 0.45):
            p.box((x - 0.03, FACE - 0.43, 0.06), (x + 0.03, FACE - 0.37, 0.86), P["wood"])
        p.box((-0.52, FACE - 0.48, 0.86), (0.52, FACE + 0.01, 0.92), roof)
        p.box((-0.3, FACE - 0.47, 0.93), (0.3, FACE - 0.45, 1.12), P["wood"])
        p.text("PINE HOLLOW RV", (0, FACE - 0.475, 1.03), 0.055, 0.008, P["white"])

    return dict(walls=logs, roof_mat=roof, wall=wall, ground=wall, entrance=entrance,
                corner=lambda p: p.cyl((-0.5, -0.5, 0), 0.06, 1.0, logs, seg=10),
                cornice=lambda p: gutter_eave(p, green, green), roof=lambda p: flat_roof(p, roof),
                landmark=lambda p: chimney(p, mat("River Stone", (0.5, 0.5, 0.48), ashlar=((0.35, 0.35, 0.33), 8.0)), P["charcoal"]))


TYPES = [
    dict(name="Ranch House", role="Single-family home", motif="brick wainscot, picture window, hip roof, attached garage",
         build=ranch, cell=(3.4, 3.0), nx=(4, 6), ny=(3, 3), nz=(1, 1), setback=0.0, noise=0.0, weight=3,
         footprints=("rect", "L"), roofs=("hip", "gable"), pitch=0.35, rise=0.8),
    dict(name="Colonial", role="Single-family home", motif="symmetry, shutters, portico, arched centre window",
         build=colonial, cell=(3.3, 3.0), nx=(3, 5), ny=(3, 3), nz=(2, 2), setback=0.0, noise=0.0, weight=3,
         footprints=("rect", "L"), roofs=("gable",), pitch=0.55, rise=1.2, wing=(0, 1)),
    dict(name="Craftsman", role="Single-family home", motif="deep porch, tapered columns on stone piers, rafter tails",
         build=craftsman, cell=(3.4, 3.0), nx=(3, 4), ny=(3, 4), nz=(1, 1), setback=0.0, noise=0.0, weight=2,
         footprints=("rect", "L"), roofs=("gable",), pitch=0.5, rise=1.0),
    dict(name="Cape Cod", role="Single-family home", motif="steep roof with dormers, cedar shingles, arched hood",
         build=cape_cod, cell=(3.3, 3.0), nx=(3, 4), ny=(2, 3), nz=(1, 1), setback=0.0, noise=0.0, weight=2,
         footprints=("rect",), roofs=("gable",), pitch=1.1, rise=1.3),
    dict(name="Modern Farmhouse", role="Single-family home", motif="board and batten, black frames, metal roof",
         build=modern_farmhouse, cell=(3.5, 3.1), nx=(3, 5), ny=(3, 3), nz=(1, 2), setback=0.0, noise=0.0, weight=2,
         footprints=("rect", "L", "T"), roofs=("gable",), pitch=0.9, rise=1.4),
    dict(name="Mid-Century", role="Single-family home", motif="glass walls, walnut slats, breeze blocks, flat roof",
         build=mid_century, cell=(3.6, 3.0), nx=(4, 6), ny=(3, 3), nz=(1, 1), setback=0.0, noise=0.0, weight=1,
         footprints=("rect", "L"), roofs=("flat",)),
]
SUPERMARKET = dict(name="Supermarket", role="Groceries", motif="tilt-up panels, storefront, entry tower with sign",
                   build=supermarket, cell=(5.0, 6.5), nx=(10, 12), ny=(8, 9), nz=(1, 1), setback=0.0, noise=0.0,
                   weight=0, footprints=("rect",), roofs=("flat",))
RV_OFFICE = dict(name="RV Park Office", role="Campground office", motif="log siding, porch, stone chimney",
                 build=rv_office, cell=(3.2, 3.0), nx=(3, 3), ny=(2, 3), nz=(1, 1), setback=0.0, noise=0.0, weight=0,
                 footprints=("rect",), roofs=("gable",), pitch=0.6, rise=1.0)


def _with_walkway(build):
    def wrapped(P):
        fns = build(P)
        entrance = fns["entrance"]
        fns["entrance"] = lambda p: (entrance(p), walkway(p))
        return fns
    return wrapped


for _t in TYPES + [RV_OFFICE]:
    _t["build"] = _with_walkway(_t["build"])

ALL = TYPES + [SUPERMARKET, RV_OFFICE]
HOUSES = TYPES
