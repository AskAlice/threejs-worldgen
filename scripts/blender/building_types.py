"""Ten building types for the toy-town street, each with its own modules, motif and role.

Every type supplies seven modules, all authored in one unit cell (scaled to Cell Width x Cell Width x Floor Height):

    Ground    street-front ground-floor bay        face at y = -0.5, outward -y, z in [0, 1]
    Entrance  replaces the Ground bay at the centre of the front
    Wall      every other exposed face
    Corner    convex corner column, centred on the cell corner (-0.5, -0.5)
    Cornice   top edge of an exposed face (parapet, entablature, mansard...)
    Roof      cap of a roof cell
    Landmark  one per building, on the roof of the centre column; base at the type's roof height

Massing comes from the gradient-descent field; these only decide what each grid face looks like.
"""

import math

import bmesh
import bpy
from toon_kit import FACE, Part, awning, band, door, mat, rescaled, shape, slab, window


def pilaster(p, x, m, w=0.05, out=0.035, z0=0.0, z1=1.0, cap=None):
    p.box((x - w, FACE - out, z0), (x + w, FACE + 0.02, z1), m)
    if cap:
        p.box((x - w - 0.015, FACE - out - 0.02, z1 - 0.05), (x + w + 0.015, FACE + 0.02, z1), cap)


def column(p, m, r=0.06, cap=None, quoins=None):
    """Corner column centred on the cell corner."""
    c = (-0.5, -0.5)
    if quoins:
        for i in range(8):
            s = r + (0.025 if i % 2 else 0.0)
            p.box((c[0] - s, c[1] - s, i / 8 + 0.004), (c[0] + s, c[1] + s, (i + 1) / 8 - 0.004), quoins)
        p.box((c[0] - r * 0.9, c[1] - r * 0.9, 0), (c[0] + r * 0.9, c[1] + r * 0.9, 1), m, bevel=False)
    else:
        p.box((c[0] - r, c[1] - r, 0), (c[0] + r, c[1] + r, 1), m)
    if cap:
        p.box((c[0] - r - 0.02, c[1] - r - 0.02, 0.94), (c[0] + r + 0.02, c[1] + r + 0.02, 1.0), cap)


def flat_roof(p, m, z=1.0, lip=None):
    p.box((-0.5, -0.5, z - 0.04), (0.5, 0.5, z), m, bevel=False)
    if lip:
        p.box((-0.5, -0.5, z - 0.041), (0.5, 0.5, z - 0.039), lip, bevel=False)


def parapet(p, wall, cap, h=0.1, out=0.04):
    """Low wall above the roof line, capped."""
    p.box((-0.52, FACE, 0.96), (0.52, FACE + 0.06, 1.0 + h), wall)
    p.box((-0.53, FACE - out, 1.0 + h), (0.53, FACE + 0.08, 1.0 + h + 0.03), cap)


def brackets(p, m, n, z, out=0.07):
    for i in range(n):
        x = -0.5 + (i + 0.5) / n
        p.box((x - 0.018, FACE - out, z - 0.07), (x + 0.018, FACE + 0.01, z), m)


def dentils(p, m, z, n=10, out=0.05):
    for i in range(n):
        x = -0.5 + (i + 0.5) / n
        p.box((x - 0.016, FACE - out, z - 0.035), (x + 0.016, FACE + 0.01, z), m)


def disc(p, c, r, t, m, axis):
    """Cylinder of thickness t centred on c, axis X or Y."""
    i = "XY".index(axis)
    p.cyl(tuple(v - t / 2 if k == i else v for k, v in enumerate(c)), r, t, m, seg=28, axis=axis)


def flag(p, P, base, h, cloth):
    p.cyl(base, 0.008, h, P["white"], seg=8)
    p.box((base[0] + 0.01, base[1] - 0.004, base[2] + h - 0.14), (base[0] + 0.2, base[1] + 0.004, base[2] + h - 0.02), cloth)
    p.sphere((base[0], base[1], base[2] + h), 0.015, P["gold"], sub=1)


def bay_window(p, P, wall_m, trim, glass=None, w=0.72, depth=0.26, z0=0.0, z1=1.0, bow=False):
    """Projecting canted (or bowed) bay: spandrel panel, glazed sides, trim at sill and head. Stacks into an oriel."""
    glass = glass or P["glass"]
    if bow:
        n = 10
        plan = [(w / 2 * math.cos(math.pi * i / n), FACE + 0.01 - depth * math.sin(math.pi * i / n)) for i in range(n + 1)]
    else:
        plan = [(w / 2, FACE + 0.01), (w * 0.3, FACE - depth), (-w * 0.3, FACE - depth), (-w / 2, FACE + 0.01)]
    p.prism(plan, z0, z0 + 0.07, trim, plane="XY")
    p.prism(plan, z0 + 0.07, z0 + 0.3, wall_m, plane="XY")
    p.prism(plan, z0 + 0.3, z0 + 0.33, trim, plane="XY")
    inset = [(x * 0.97, FACE + 0.01 + (y - FACE - 0.01) * 0.97) for x, y in plan]
    p.prism(inset, z0 + 0.33, z1 - 0.1, glass, bevel=False, plane="XY")
    for x, y in plan[1:-1] if not bow else plan[1:-1:3]:
        p.box((x - 0.018, y - 0.018, z0 + 0.33), (x + 0.018, y + 0.018, z1 - 0.1), trim)
    p.prism(plan, z1 - 0.1, z1 - 0.04, wall_m, plane="XY")
    p.prism([(x * 1.04, FACE + 0.01 + (y - FACE - 0.01) * 1.15) for x, y in plan], z1 - 0.04, z1, trim, plane="XY")


def railing(p, m, x0, x1, y, z, h=0.26, n=8, post=0.006):
    for i in range(n + 1):
        p.cyl((x0 + (x1 - x0) * i / n, y, z), post, h, m, seg=6)
    p.box((x0 - 0.008, y - 0.01, z + h - 0.01), (x1 + 0.008, y + 0.01, z + h + 0.012), m)


def balcony(p, slab_m, rail_m, x0, x1, depth=0.22, z=0.03):
    p.box((x0, FACE - depth, z), (x1, FACE + 0.01, z + 0.035), slab_m)
    railing(p, rail_m, x0 + 0.01, x1 - 0.01, FACE - depth + 0.015, z + 0.035)
    for x in (x0 + 0.01, x1 - 0.01):
        p.box((x - 0.006, FACE - depth + 0.005, z + 0.035), (x + 0.006, FACE, z + 0.3), rail_m)


def statue(p, P, cx, z, m):
    p.box((cx - 0.05, FACE + 0.0, z), (cx + 0.05, FACE + 0.06, z + 0.05), P["cream"])
    p.cyl((cx, FACE + 0.03, z + 0.05), 0.035, 0.2, m, seg=12, r2=0.025)
    p.sphere((cx, FACE + 0.03, z + 0.28), 0.03, m, sub=2)


def urn(p, P, at, m=None):
    x, y, z = at
    m = m or P["cream"]
    p.box((x - 0.05, y - 0.05, z), (x + 0.05, y + 0.05, z + 0.08), m)
    p.cyl((x, y, z + 0.08), 0.025, 0.03, m, seg=10)
    p.sphere((x, y, z + 0.15), 0.06, m, sub=2, scale=(1, 1, 0.9))
    p.sphere((x, y, z + 0.22), 0.02, m, sub=1)


def pinnacle(p, at, m, r=0.05, h=0.3):
    x, y, z = at
    p.box((x - r, y - r, z), (x + r, y + r, z + h * 0.45), m)
    p.cyl((x, y, z + h * 0.45), r * 1.25, h * 0.55, m, seg=4, r2=0.0, rot=math.pi / 4)


def fire_escape(p, iron):
    """Platform, railings and a stair flight to the platform above (one floor of a stacked fire escape)."""
    p.box((-0.42, FACE - 0.3, 0.02), (0.42, FACE + 0.01, 0.04), iron, bevel=False)
    railing(p, iron, -0.42, 0.42, FACE - 0.29, 0.04, h=0.28, n=10, post=0.005)
    for x in (-0.42, 0.42):
        p.box((x - 0.005, FACE - 0.3, 0.04), (x + 0.005, FACE, 0.32), iron)
    p.prism([(-0.3, 0.04), (-0.18, 0.04), (0.36, 1.02), (0.24, 1.02)], FACE - 0.27, FACE - 0.13, iron)
    for i in range(7):
        z = 0.12 + i * 0.13
        x = -0.24 + (z - 0.04) / 0.98 * 0.54
        p.box((x - 0.04, FACE - 0.28, z - 0.006), (x + 0.04, FACE - 0.12, z + 0.006), iron, bevel=False)


# ---- the ten types --------------------------------------------------------------------------------------------------

def brownstone(P):
    brick = mat("Brownstone Brick", (0.46, 0.22, 0.15), brick=((0.6, 0.55, 0.5), 6.0))
    stone, green = P["cream"], mat("Door Green", (0.1, 0.32, 0.22))

    def wall(p):
        slab(p, brick); band(p, stone, 0, 0.035)
        window(p, P, 0, 0.25, 0.34, 0.5, lintel=stone, sill=stone, flowerbox=True)

    def ground(p):
        slab(p, brick); band(p, stone, 0, 0.1, out=0.02)
        window(p, P, 0, 0.32, 0.36, 0.5, kind="arch", lintel=None, keystone=stone, sill=stone)

    def entrance(p):
        slab(p, brick); band(p, stone, 0, 0.1, out=0.02)
        for i in range(4):  # stoop
            p.box((-0.22, FACE - 0.36 + i * 0.09, 0), (0.22, FACE + 0.01, 0.07 * (i + 1)), stone)
        for s in (-1, 1):
            p.cyl((s * 0.2, FACE - 0.33, 0.07), 0.01, 0.32, P["charcoal"], seg=8)
            p.box((s * 0.2 - 0.008, FACE - 0.34, 0.37), (s * 0.2 + 0.008, FACE, 0.39), P["charcoal"])
        door(p, P, 0, 0.29, 0.26, 0.48, green, kind="arch")
        pilaster(p, -0.2, stone, w=0.03, z0=0.29, z1=0.85); pilaster(p, 0.2, stone, w=0.03, z0=0.29, z1=0.85)
        p.box((-0.24, FACE - 0.07, 0.85), (0.24, FACE + 0.01, 0.9), stone)
        p.sphere((0.27, FACE - 0.05, 0.7), 0.03, P["bulb"], sub=1)

    def cornice(p):
        p.box((-0.52, FACE - 0.04, 0.9), (0.52, FACE + 0.02, 1.0), stone)
        p.box((-0.53, FACE - 0.1, 1.0), (0.53, FACE + 0.06, 1.05), stone)
        brackets(p, stone, 4, 1.0)

    def landmark(p):
        for x in (-0.25, 0.25):
            p.box((x - 0.08, 0.15, 1.0), (x + 0.08, 0.3, 1.3), brick)
            p.box((x - 0.1, 0.13, 1.3), (x + 0.1, 0.32, 1.34), stone)
        p.cyl((0, 0, 1.0), 0.006, 0.45, P["charcoal"], seg=6)
        p.box((-0.15, -0.004, 1.38), (0.15, 0.004, 1.395), P["charcoal"])

    def oriel(p):  # canted bay stacked up the facade
        slab(p, brick); band(p, stone, 0, 0.035)
        bay_window(p, P, brick, stone, w=0.74, depth=0.24)

    def juliet(p):
        slab(p, brick); band(p, stone, 0, 0.035)
        door(p, P, 0, 0.08, 0.3, 0.62, P["glass"], double=True)
        p.box((-0.24, FACE - 0.12, 0.06), (0.24, FACE + 0.01, 0.09), stone)
        railing(p, P["charcoal"], -0.22, 0.22, FACE - 0.11, 0.09, h=0.2, n=9)
        p.prism([(-0.22, 0.74), (0.22, 0.74), (0.0, 0.86)], FACE - 0.07, FACE + 0.01, stone)

    def attic(p):
        slab(p, brick); band(p, stone, 0, 0.035)
        for x in (-0.2, 0.2):
            window(p, P, x, 0.32, 0.16, 0.26, sill=stone, muntins=(0, 1))
        p.box((-0.5, FACE - 0.02, 0.72), (0.5, FACE + 0.01, 0.8), stone)

    return dict(walls=brick, wall_alt=oriel, feature=juliet, attic=attic, wall=wall, ground=ground, entrance=entrance, cornice=cornice, landmark=landmark,
                corner=lambda p: column(p, brick, r=0.06, quoins=stone),
                roof=lambda p: flat_roof(p, P["tar"]))


def diner(P):
    teal, cream, red = mat("Diner Teal", (0.1, 0.6, 0.6)), mat("Diner Cream", (0.97, 0.92, 0.78)), P["red"]
    neon = mat("Neon Red", (1.0, 0.15, 0.2), emit=8.0)

    def wall(p):
        slab(p, teal); band(p, red, 0.1, 0.16, out=0.02); band(p, P["chrome"], 0, 0.1, out=0.015)
        p.box((-0.52, FACE - 0.02, 0.8), (0.52, FACE + 0.02, 0.84), P["chrome"])
        window(p, P, 0, 0.32, 0.86, 0.38, frame=P["chrome"], muntins=(2, 0), sill=P["chrome"], glass=P["glass_lit"])

    def ground(p):
        wall(p)
        p.box((-0.5, FACE - 0.12, 0.88), (0.5, FACE + 0.01, 0.9), P["chrome"])

    def entrance(p):
        slab(p, teal); band(p, red, 0.1, 0.16, out=0.02); band(p, P["chrome"], 0, 0.1, out=0.015)
        door(p, P, 0, 0.0, 0.3, 0.7, P["glass"], double=True)
        p.box((-0.32, FACE - 0.28, 0.76), (0.32, FACE + 0.01, 0.82), cream)  # canopy
        p.box((-0.33, FACE - 0.3, 0.74), (0.33, FACE - 0.26, 0.84), P["chrome"])
        p.text("OPEN", (0.33, FACE - 0.03, 0.55), 0.08, 0.01, neon)

    def cornice(p):
        p.box((-0.52, FACE - 0.08, 0.92), (0.52, FACE + 0.06, 1.0), cream)
        p.box((-0.53, FACE - 0.09, 1.0), (0.53, FACE + 0.07, 1.03), P["chrome"])
        band(p, red, 0.88, 0.92, out=0.05)

    def corner(p):
        p.cyl((-0.5, -0.5, 0), 0.07, 1.0, teal, seg=20)
        for z in (0.12, 0.8):
            p.cyl((-0.5, -0.5, z), 0.075, 0.04, P["chrome"], seg=20)

    def landmark(p):
        for x in (-0.55, 0.55):
            p.cyl((x, 0, 1.0), 0.02, 0.3, P["chrome"], seg=8)
        p.box((-0.85, -0.05, 1.3), (0.85, 0.05, 1.7), cream)
        p.box((-0.88, -0.07, 1.27), (0.88, 0.07, 1.31), P["chrome"]); p.box((-0.88, -0.07, 1.69), (0.88, 0.07, 1.73), P["chrome"])
        p.text("DINER", (0, -0.06, 1.5), 0.3, 0.03, neon)
        star = [(0.18 * (1 if i % 2 == 0 else 0.45) * math.cos(math.pi / 2 + i * math.pi / 5),
                 1.93 + 0.18 * (1 if i % 2 == 0 else 0.45) * math.sin(math.pi / 2 + i * math.pi / 5)) for i in range(10)]
        p.prism(star, -0.03, 0.03, P["gold"]); p.cyl((0, 0, 1.73), 0.015, 0.05, P["chrome"], seg=8)
        for i in range(9):
            p.sphere((-0.8 + i * 0.2, -0.075, 1.29), 0.022, P["bulb"], sub=1)

    def porthole(p):
        slab(p, teal); band(p, red, 0.1, 0.16, out=0.02); band(p, P["chrome"], 0, 0.1, out=0.015)
        p.box((-0.52, FACE - 0.02, 0.8), (0.52, FACE + 0.02, 0.84), P["chrome"])
        window(p, P, 0, 0.3, 0.38, 0.38, kind="round", frame=P["chrome"], muntins=(0, 0), sill=False, glass=P["glass_lit"])
        for x in (-0.36, 0.36):
            p.box((x - 0.04, FACE - 0.03, 0.2), (x + 0.04, FACE + 0.01, 0.78), cream)

    return dict(walls=teal, wall_alt=porthole, wall=wall, ground=ground, entrance=entrance, cornice=cornice, corner=corner, landmark=landmark,
                roof=lambda p: flat_roof(p, P["gravel"]))


def bakery(P):
    pink, mint = mat("Bakery Pink", (0.96, 0.62, 0.68)), mat("Shutter Mint", (0.5, 0.85, 0.72))
    slate = mat("Mansard Slate", (0.36, 0.32, 0.48))
    cocoa = mat("Cocoa", (0.32, 0.17, 0.1))

    def wall(p):
        slab(p, pink); band(p, P["white"], 0, 0.035)
        window(p, P, 0, 0.28, 0.3, 0.46, shutters=mint, flowerbox=P["white"], sill=P["white"])

    def storefront(p, has_door):
        slab(p, pink); band(p, P["white"], 0, 0.12, out=0.02)
        p.box((-0.5, FACE - 0.03, 0.72), (0.5, FACE + 0.02, 0.9), P["white"])
        if has_door:
            door(p, P, 0, 0.0, 0.26, 0.66, mint)
            p.text("BAKERY", (0, FACE - 0.035, 0.81), 0.12, 0.012, cocoa)
        else:
            window(p, P, 0, 0.14, 0.78, 0.52, frame=P["white"], muntins=(2, 0), glass=P["glass_lit"], sill=P["white"])
            for i, c in enumerate((P["flower_yellow"], cocoa, pink)):  # cakes in the display
                p.cyl((-0.25 + i * 0.25, FACE + 0.05, 0.16), 0.07, 0.08, P["white"]); p.sphere((-0.25 + i * 0.25, FACE + 0.05, 0.26), 0.06, c, sub=1)
        awning(p, pink, P["white"], -0.52, 0.52, 0.72)

    def cornice(p):  # eave band and a dormer poking out of the steep (mansard) hip roof
        p.box((-0.53, FACE - 0.06, 0.94), (0.53, FACE + 0.04, 1.0), P["white"])
        # dormer
        p.box((-0.12, FACE + 0.02, 1.0), (0.12, FACE + 0.22, 1.3), pink)
        p.prism([(-0.15, 1.3), (0.15, 1.3), (0, 1.42)], FACE + 0.0, FACE + 0.24, slate)
        _dormer_window(p, P)

    def landmark(p):  # giant cupcake
        p.cyl((0, 0, 1.0), 0.2, 0.25, mat("Cupcake Wrapper", (0.98, 0.85, 0.3)), seg=18, r2=0.26)
        for i, (z, r) in enumerate(((1.3, 0.27), (1.43, 0.21), (1.54, 0.14))):
            p.sphere((0, 0, z), r, pink if i % 2 == 0 else P["white"], sub=3, scale=(1, 1, 0.6))
        p.sphere((0, 0, 1.63), 0.06, P["red"], sub=2)
        for i in range(10):
            a = i * 0.63
            p.box((0.22 * math.cos(a) - 0.01, 0.22 * math.sin(a) - 0.01, 1.37), (0.22 * math.cos(a) + 0.01, 0.22 * math.sin(a) + 0.01, 1.39),
                  P["flower_yellow"] if i % 2 else mint)

    def bow(p):
        slab(p, pink); band(p, P["white"], 0, 0.035)
        bay_window(p, P, pink, P["white"], w=0.66, depth=0.22, bow=True)

    def flower_balcony(p):
        slab(p, pink); band(p, P["white"], 0, 0.035)
        door(p, P, 0, 0.06, 0.3, 0.62, P["glass"], double=True)
        balcony(p, P["white"], mint, -0.34, 0.34)
        for x in (-0.25, 0.25):
            p.cyl((x, FACE - 0.13, 0.065), 0.035, 0.06, mat("Pot Terracotta", (0.78, 0.38, 0.22)), seg=10)
            p.sphere((x, FACE - 0.13, 0.15), 0.06, P["flower_red"] if x < 0 else P["flower_yellow"], sub=1)

    def turret(p):  # round corner tower, one floor at a time
        p.cyl((-0.5, -0.5, 0), 0.2, 1.0, pink, seg=24)
        p.cyl((-0.5, -0.5, 0), 0.215, 0.04, P["white"], seg=24)
        p.cyl((-0.5, -0.5, 0.94), 0.215, 0.06, P["white"], seg=24)
        d = math.sqrt(0.5)
        disc(p, (-0.5 - 0.2 * d, -0.5 - 0.2 * d, 0.5), 0.07, 0.03, P["white"], "X")
        p.sphere((-0.5 - 0.2 * d, -0.5 - 0.2 * d, 0.5), 0.06, P["glass"], sub=2, scale=(0.4, 0.4, 1))

    def turret_cap(p):
        p.cyl((-0.5, -0.5, 1.0), 0.24, 0.5, slate, seg=24, r2=0.0)
        p.sphere((-0.5, -0.5, 1.52), 0.03, P["gold"], sub=1)

    return dict(walls=pink, roof_mat=slate, wall_alt=bow, feature=flower_balcony, roof_corner=turret_cap, corner=turret, wall=wall, ground=lambda p: storefront(p, False), entrance=lambda p: storefront(p, True),
                cornice=cornice, landmark=landmark,
                roof=lambda p: flat_roof(p, slate, z=1.0))


def _dormer_window(p, P):
    p.box((-0.08, FACE + 0.005, 1.06), (0.08, FACE + 0.02, 1.24), P["white"])
    p.box((-0.06, FACE - 0.0, 1.08), (0.06, FACE + 0.01, 1.22), P["glass"], bevel=False)


def fire_station(P):
    brick = mat("Firehouse Brick", (0.62, 0.13, 0.08), brick=((0.75, 0.7, 0.65), 6.0))
    red = mat("Engine Red", (0.8, 0.07, 0.04), rough=0.35)

    def wall(p):
        slab(p, brick); band(p, P["white"], 0, 0.04)
        window(p, P, 0, 0.22, 0.32, 0.56, kind="arch", keystone=P["white"], sill=P["white"])

    def garage(p):
        slab(p, brick); band(p, P["white"], 0, 0.04)
        p.ring(shape("rect", 0, 0, 0.84, 0.8), shape("rect", 0, 0, 0.74, 0.75), FACE - 0.05, FACE + 0.01, P["white"])
        for r in range(5):  # sectional door
            z = 0.01 + r * 0.149
            p.box((-0.36, FACE - 0.012, z), (0.36, FACE + 0.01, z + 0.14), P["glass"] if r == 3 else red)
        p.box((-0.44, FACE - 0.06, 0.8), (0.44, FACE + 0.01, 0.86), P["white"])

    def entrance(p):
        slab(p, brick); band(p, P["white"], 0, 0.04)
        door(p, P, 0, 0.0, 0.26, 0.6, red, kind="arch")
        p.box((-0.48, FACE - 0.05, 0.74), (0.48, FACE + 0.01, 0.92), P["white"])
        p.text("FIRE DEPT", (0, FACE - 0.055, 0.83), 0.11, 0.012, P["gold"])
        p.cyl((0, FACE - 0.06, 0.62), 0.07, 0.025, P["gold"], seg=20, axis="Y")
        p.cyl((0, FACE - 0.07, 0.62), 0.05, 0.015, red, seg=20, axis="Y")

    def cornice(p):
        p.box((-0.52, FACE - 0.05, 0.92), (0.52, FACE + 0.04, 1.02), P["white"])
        for i in range(5):  # crenellations
            x = -0.5 + (i + 0.5) / 5
            p.box((x - 0.06, FACE - 0.02, 1.02), (x + 0.06, FACE + 0.08, 1.12), brick)
            p.box((x - 0.07, FACE - 0.03, 1.12), (x + 0.07, FACE + 0.09, 1.14), P["white"])

    def landmark(p):  # hose-drying tower
        p.box((-0.22, -0.22, 1.0), (0.22, 0.22, 2.0), brick, bevel=False)
        p.box((-0.25, -0.25, 1.0), (0.25, 0.25, 1.05), P["white"]); p.box((-0.25, -0.25, 1.95), (0.25, 0.25, 2.02), P["white"])
        for a in range(4):
            x, y = [(0, -0.225), (0.225, 0), (0, 0.225), (-0.225, 0)][a]
            if a % 2 == 0:
                p.box((-0.07, y - 0.01, 1.65), (0.07, y + 0.01, 1.88), P["glass"], bevel=False)
            else:
                p.box((x - 0.01, -0.07, 1.65), (x + 0.01, 0.07, 1.88), P["glass"], bevel=False)
        p.cyl((0, 0, 2.02), 0.36, 0.3, red, seg=4, r2=0.0, rot=math.pi / 4)
        flag(p, P, (0, 0, 2.3), 0.4, red)

    def twin_arches(p):
        slab(p, brick); band(p, P["white"], 0, 0.04)
        for x in (-0.17, 0.17):
            window(p, P, x, 0.22, 0.2, 0.56, kind="arch", keystone=P["white"], sill=P["white"], muntins=(0, 2))
        pilaster(p, 0, P["white"], w=0.025, z0=0.2, z1=0.82)

    def oculus(p):
        slab(p, brick); band(p, P["white"], 0, 0.04)
        window(p, P, 0, 0.2, 0.5, 0.5, kind="round", frame=P["white"], muntins=(1, 1), sill=False)
        star = [(0.08 * (1 if i % 2 == 0 else 0.45) * math.cos(math.pi / 2 + i * math.pi / 5),
                 0.83 + 0.08 * (1 if i % 2 == 0 else 0.45) * math.sin(math.pi / 2 + i * math.pi / 5)) for i in range(10)]
        p.prism(star, FACE - 0.03, FACE + 0.01, P["gold"])

    def corner_cap(p):
        pinnacle(p, (-0.5, -0.5, 1.0), P["white"], r=0.06, h=0.32)

    return dict(walls=brick, roof_mat=mat("Roof Tile Red", (0.55, 0.16, 0.1), rough=0.7, paving=((0.4, 0.1, 0.06), 1.6)), wall_alt=twin_arches, feature=oculus, roof_corner=corner_cap, wall=wall, ground=garage, entrance=entrance, cornice=cornice, landmark=landmark,
                corner=lambda p: column(p, P["white"], r=0.05, cap=P["white"]),
                roof=lambda p: flat_roof(p, P["tar"]))


def library(P):
    stone = mat("Library Limestone", (0.88, 0.82, 0.68), ashlar=((0.78, 0.72, 0.6), 5.0))
    copper = mat("Copper Patina", (0.35, 0.65, 0.55), rough=0.45)

    def wall(p):
        slab(p, stone)
        pilaster(p, -0.5, P["cream"], w=0.045, cap=P["cream"])
        window(p, P, 0, 0.12, 0.32, 0.7, kind="arch", keystone=P["cream"], sill=P["cream"], muntins=(1, 2))

    def ground(p):
        slab(p, stone)
        for i in range(5):
            p.box((-0.52, FACE - 0.025, i * 0.2 + 0.01), (0.52, FACE + 0.02, i * 0.2 + 0.19), stone, bevel=True)
        window(p, P, 0, 0.3, 0.3, 0.44, sill=P["cream"], muntins=(1, 1))

    def entrance(p):  # a portico spanning three bays, standing out over the steps
        ground(p)
        for i in range(4):
            p.box((-1.05 + i * 0.05, FACE - 0.78 + i * 0.13, 0), (1.05 - i * 0.05, FACE, 0.04 * (i + 1)), P["cream"])
        door(p, P, 0, 0.16, 0.34, 0.56, P["wood"], double=True)
        for x in (-0.86, -0.3, 0.3, 0.86):
            p.box((x - 0.08, FACE - 0.55, 0.16), (x + 0.08, FACE - 0.39, 0.21), P["cream"])
            p.cyl((x, FACE - 0.47, 0.21), 0.06, 0.66, P["white"], seg=18, r2=0.05)
            p.box((x - 0.08, FACE - 0.55, 0.87), (x + 0.08, FACE - 0.39, 0.91), P["cream"])
        p.box((-1.0, FACE - 0.6, 0.91), (1.0, FACE + 0.01, 1.01), P["cream"])
        p.box((-1.0, FACE - 0.6, 0.16), (1.0, FACE + 0.01, 0.17), P["cream"])
        p.prism([(-1.04, 1.01), (1.04, 1.01), (0, 1.26)], FACE - 0.6, FACE + 0.01, P["cream"])
        p.prism([(-0.86, 1.04), (0.86, 1.04), (0, 1.21)], FACE - 0.61, FACE - 0.59, P["white"])
        p.text("PUBLIC LIBRARY", (0, FACE - 0.605, 0.96), 0.07, 0.008, P["charcoal"])

    def cornice(p):
        band(p, P["cream"], 0.86, 0.95, out=0.03)
        dentils(p, P["white"], 0.95)
        p.box((-0.53, FACE - 0.09, 0.95), (0.53, FACE + 0.04, 1.02), P["cream"])
        p.box((-0.52, FACE - 0.01, 1.02), (0.52, FACE + 0.05, 1.1), stone)

    def landmark(p):  # dome
        p.cyl((0, 0, 1.0), 0.52, 0.26, stone, seg=32)
        for i in range(12):
            a = i * math.pi / 6
            p.cyl((0.53 * math.cos(a), 0.53 * math.sin(a), 1.0), 0.025, 0.26, P["white"], seg=8)
        p.cyl((0, 0, 1.26), 0.56, 0.04, P["cream"], seg=32)
        p.sphere((0, 0, 1.3), 0.48, copper, sub=3, scale=(1, 1, 0.85))
        p.cyl((0, 0, 1.68), 0.08, 0.14, P["white"], seg=12)
        p.cyl((0, 0, 1.82), 0.1, 0.1, copper, seg=12, r2=0.0)
        p.sphere((0, 0, 1.94), 0.025, P["gold"], sub=1)

    def niche(p):
        slab(p, stone)
        pilaster(p, -0.5, P["cream"], w=0.045, cap=P["cream"])
        window(p, P, 0, 0.18, 0.26, 0.56, kind="arch", frame=P["cream"], glass=mat("Niche Shadow", (0.62, 0.56, 0.46)),
               muntins=(0, 0), sill=P["cream"], keystone=P["cream"])
        statue(p, P, 0, 0.19, mat("Bronze", (0.45, 0.3, 0.15), rough=0.35, metal=0.8))
        for z in (0.06, 0.88):
            p.box((-0.16, FACE - 0.03, z), (0.16, FACE + 0.01, z + 0.06), P["cream"])

    def palladian(p):
        slab(p, stone)
        pilaster(p, -0.5, P["cream"], w=0.045, cap=P["cream"])
        window(p, P, 0, 0.14, 0.26, 0.7, kind="arch", keystone=P["cream"], muntins=(1, 3), sill=False)
        for x in (-0.27, 0.27):
            window(p, P, x, 0.14, 0.12, 0.42, sill=False, muntins=(0, 2))
            p.cyl((x + (0.09 if x < 0 else -0.09), FACE - 0.03, 0.14), 0.018, 0.44, P["white"], seg=10)
        balcony(p, P["cream"], P["white"], -0.42, 0.42, depth=0.16, z=0.06)

    def attic(p):
        slab(p, stone)
        pilaster(p, -0.5, P["cream"], w=0.045, cap=P["cream"])
        window(p, P, 0, 0.36, 0.3, 0.3, sill=P["cream"], muntins=(1, 1))
        for x in (-0.3, 0.3):  # carved panels with medallions
            p.box((x - 0.1, FACE - 0.02, 0.3), (x + 0.1, FACE + 0.01, 0.62), P["cream"])
            disc(p, (x, FACE - 0.03, 0.46), 0.06, 0.02, P["white"], "Y")
            disc(p, (x, FACE - 0.045, 0.46), 0.035, 0.015, P["cream"], "Y")

    def corner_urn(p):
        urn(p, P, (-0.46, -0.46, 1.1))

    return dict(walls=stone, roof_mat=copper, wall_alt=niche, feature=palladian, attic=attic, roof_corner=corner_urn, wall=wall, ground=ground, entrance=entrance, cornice=cornice, landmark=landmark,
                corner=lambda p: column(p, stone, r=0.07, quoins=P["cream"]),
                roof=lambda p: flat_roof(p, P["gravel"]))


def office_tower(P):
    glass = mat("Curtain Glass", (0.22, 0.42, 0.66), rough=0.06, coat=0.8)
    navy, steel = mat("Spandrel Navy", (0.1, 0.14, 0.25)), mat("Mullion Steel", (0.72, 0.75, 0.8), rough=0.3, metal=0.8)
    granite = mat("Granite", (0.25, 0.24, 0.26), rough=0.35)
    beacon = mat("Beacon Red", (1.0, 0.1, 0.05), emit=10.0)

    def wall(p):
        p.box((-0.5, FACE, 0.0), (0.5, FACE + 0.14, 1.0), glass, bevel=False)
        p.box((-0.52, FACE - 0.015, 0.0), (0.52, FACE + 0.02, 0.16), navy)
        for x in (-0.5, 0.0):
            p.box((x - 0.014, FACE - 0.035, 0), (x + 0.014, FACE + 0.02, 1.0), steel)

    def lobby(p, has_door):
        p.box((-0.5, FACE, 0.0), (0.5, FACE + 0.14, 1.0), glass, bevel=False)
        p.box((-0.52, FACE - 0.03, 0), (0.52, FACE + 0.02, 0.06), granite)
        p.box((-0.52, FACE - 0.03, 0.82), (0.52, FACE + 0.02, 1.0), granite)
        for x in (-0.5, -0.17, 0.17):
            p.box((x - 0.02, FACE - 0.04, 0), (x + 0.02, FACE + 0.02, 0.82), steel)
        if has_door:
            p.cyl((0, FACE - 0.08, 0.06), 0.16, 0.5, P["glass"], seg=24)
            p.cyl((0, FACE - 0.08, 0.56), 0.18, 0.06, steel, seg=24)
            p.box((-0.4, FACE - 0.35, 0.7), (0.4, FACE + 0.01, 0.76), steel)
            p.text("SKYLINE", (0, FACE - 0.355, 0.73), 0.07, 0.01, P["white"])

    def cornice(p):
        p.box((-0.52, FACE - 0.03, 0.9), (0.52, FACE + 0.04, 1.06), steel)
        p.box((-0.52, FACE + 0.0, 1.06), (0.52, FACE + 0.06, 1.12), navy)

    def landmark(p):
        p.box((-0.3, -0.3, 1.0), (0.3, 0.3, 1.35), navy)
        p.box((-0.32, -0.32, 1.35), (0.32, 0.32, 1.39), steel)
        p.box((-0.18, -0.18, 1.39), (0.18, 0.18, 1.7), glass)
        p.cyl((0, 0, 1.7), 0.08, 0.1, steel, seg=12)
        p.cyl((0, 0, 1.8), 0.03, 1.2, steel, seg=10, r2=0.012)
        p.sphere((0, 0, 3.0), 0.04, beacon, sub=1)

    def fins(p):
        wall(p)
        for x in (-0.25, 0.25):
            p.box((x - 0.012, FACE - 0.16, 0.0), (x + 0.012, FACE, 1.0), steel)

    def louvres(p):
        p.box((-0.5, FACE, 0.0), (0.5, FACE + 0.14, 1.0), navy, bevel=False)
        for i in range(9):
            z = 0.08 + i * 0.1
            p.box((-0.52, FACE - 0.07, z), (0.52, FACE + 0.01, z + 0.025), steel)

    return dict(walls=glass, wall_alt=fins, attic=louvres, wall=wall, ground=lambda p: lobby(p, False), entrance=lambda p: lobby(p, True), cornice=cornice,
                landmark=landmark, corner=lambda p: column(p, steel, r=0.03),
                roof=lambda p: flat_roof(p, P["tar"], z=1.06))


def apartments(P):
    stucco = mat("Stucco Sunflower", (0.97, 0.78, 0.4))
    terra = mat("Terracotta", (0.78, 0.38, 0.22))
    rail = mat("Railing Green", (0.12, 0.3, 0.22), rough=0.4)

    def wall(p):
        slab(p, stucco); band(p, terra, 0, 0.035)
        window(p, P, -0.08, 0.06, 0.26, 0.72, sill=False, muntins=(1, 2), frame=P["white"])
        window(p, P, 0.3, 0.42, 0.14, 0.26, sill=terra, muntins=(0, 1))
        p.box((-0.32, FACE - 0.22, 0.03), (0.16, FACE + 0.01, 0.06), terra)  # balcony slab
        for i in range(7):
            x = -0.3 + i * 0.075
            p.cyl((x, FACE - 0.21, 0.06), 0.006, 0.26, rail, seg=6)
        for x in (-0.31, 0.15):
            p.box((x - 0.006, FACE - 0.22, 0.06), (x + 0.006, FACE, 0.32), rail)
        p.box((-0.32, FACE - 0.225, 0.31), (0.16, FACE, 0.33), rail)
        p.cyl((-0.25, FACE - 0.12, 0.06), 0.035, 0.06, terra, seg=10); p.sphere((-0.25, FACE - 0.12, 0.15), 0.055, P["leaf"], sub=1)

    def shop(p, has_door):
        slab(p, stucco); band(p, terra, 0, 0.06, out=0.02)
        green = mat("Awning Green", (0.15, 0.55, 0.3))
        if has_door:
            door(p, P, 0, 0.0, 0.26, 0.62, mat("Door Teal", (0.1, 0.45, 0.5)))
            p.box((-0.24, FACE - 0.2, 0.68), (0.24, FACE + 0.01, 0.72), terra)
            p.text("12", (0, FACE - 0.03, 0.78), 0.08, 0.01, terra)
            p.sphere((0.22, FACE - 0.04, 0.55), 0.025, P["bulb"], sub=1)
        else:
            window(p, P, 0, 0.12, 0.74, 0.5, glass=P["glass_lit"], muntins=(1, 0), sill=terra)
            awning(p, green, green, -0.45, 0.45, 0.76, stripes=2)
            p.text("CORNER SHOP", (0, FACE - 0.03, 0.86), 0.06, 0.008, P["white"])

    def cornice(p):
        parapet(p, stucco, terra, h=0.08)
        for i in range(10):
            x = -0.5 + (i + 0.5) / 10
            p.box((x - 0.03, FACE - 0.03, 0.9), (x + 0.03, FACE + 0.01, 0.94), terra)

    def landmark(p):  # water tower
        for a in range(4):
            ang = math.pi / 4 + a * math.pi / 2
            p.cyl((0.22 * math.cos(ang), 0.22 * math.sin(ang), 1.0), 0.015, 0.4, P["charcoal"], seg=8)
        p.box((-0.3, -0.3, 1.38), (0.3, 0.3, 1.42), P["wood"])
        p.cyl((0, 0, 1.42), 0.28, 0.5, P["wood"], seg=24)
        for z in (1.5, 1.66, 1.82):
            p.cyl((0, 0, z), 0.29, 0.02, P["charcoal"], seg=24)
        p.cyl((0, 0, 1.92), 0.32, 0.22, P["charcoal"], seg=24, r2=0.0)
        p.sphere((0, 0, 2.15), 0.03, P["charcoal"], sub=1)

    def bay(p):
        slab(p, stucco); band(p, terra, 0, 0.035)
        bay_window(p, P, stucco, terra, w=0.78, depth=0.3)

    def escape(p):
        slab(p, stucco); band(p, terra, 0, 0.035)
        window(p, P, -0.15, 0.12, 0.22, 0.6, sill=terra, muntins=(1, 2))
        window(p, P, 0.22, 0.35, 0.16, 0.3, sill=terra, muntins=(0, 1))
        fire_escape(p, mat("Fire Escape Black", (0.06, 0.07, 0.07), rough=0.5))

    def attic(p):
        slab(p, stucco); band(p, terra, 0, 0.035)
        for x in (-0.22, 0.22):
            window(p, P, x, 0.3, 0.18, 0.36, kind="arch", sill=terra, muntins=(0, 1))
            p.prism([(x - 0.15, 0.73), (x + 0.15, 0.73), (x, 0.82)], FACE - 0.08, FACE + 0.01, terra)

    return dict(walls=stucco, roof_mat=terra, wall_alt=bay, feature=escape, attic=attic, wall=wall, ground=lambda p: shop(p, False), entrance=lambda p: shop(p, True), cornice=cornice,
                landmark=landmark, corner=lambda p: (p.cyl((-0.5, -0.5, 0), 0.06, 1.0, terra, seg=16)),
                roof=lambda p: flat_roof(p, P["tar"]))


def town_hall(P):
    marble = mat("Marble White", (0.94, 0.93, 0.89), ashlar=((0.85, 0.84, 0.8), 4.0))
    slate_blue, navy = mat("Trim Slate Blue", (0.4, 0.5, 0.62)), mat("Flag Navy", (0.12, 0.2, 0.55))
    clock = mat("Clock Face", (0.98, 0.96, 0.88), emit=0.3)

    def wall(p):
        slab(p, marble); band(p, slate_blue, 0, 0.03)
        window(p, P, 0, 0.18, 0.3, 0.56, pediment=P["white"], sill=P["white"], muntins=(1, 2), frame=slate_blue)

    def ground(p):
        slab(p, marble)
        for i in range(4):
            p.box((-0.52, FACE - 0.02, i * 0.25 + 0.01), (0.52, FACE + 0.02, i * 0.25 + 0.24), marble)
        window(p, P, 0, 0.24, 0.32, 0.52, kind="arch", keystone=P["white"], sill=P["white"], frame=slate_blue)

    def entrance(p):
        ground(p)
        for i in range(3):
            p.box((-0.46, FACE - 0.36 + i * 0.1, 0), (0.46, FACE, 0.035 * (i + 1)), marble)
        door(p, P, 0, 0.1, 0.36, 0.66, P["wood"], double=True, kind="arch")
        p.ring(shape("arch", 0, 0.1, 0.48, 0.74), shape("arch", 0, 0.1, 0.38, 0.67), FACE - 0.06, FACE + 0.01, P["white"])
        p.box((-0.5, FACE - 0.05, 0.86), (0.5, FACE + 0.01, 0.97), P["white"])
        p.text("CITY HALL", (0, FACE - 0.055, 0.915), 0.07, 0.008, P["gold"])
        flag(p, P, (-0.4, FACE - 0.1, 0.1), 0.75, navy); flag(p, P, (0.4, FACE - 0.1, 0.1), 0.75, P["red"])

    def cornice(p):
        p.box((-0.52, FACE - 0.04, 0.88), (0.52, FACE + 0.02, 0.98), P["white"])
        p.box((-0.53, FACE - 0.08, 0.98), (0.53, FACE + 0.06, 1.02), P["white"])
        p.box((-0.52, FACE - 0.04, 1.02), (0.52, FACE + 0.02, 1.04), marble)
        for i in range(8):  # balustrade
            x = -0.5 + (i + 0.5) / 8
            p.cyl((x, FACE - 0.01, 1.04), 0.018, 0.1, P["white"], seg=8, r2=0.012)
        p.box((-0.53, FACE - 0.04, 1.14), (0.53, FACE + 0.02, 1.17), P["white"])

    def landmark(p):  # clock tower
        p.box((-0.28, -0.28, 1.0), (0.28, 0.28, 1.9), marble, bevel=False)
        for z in (1.0, 1.45):
            p.box((-0.31, -0.31, z), (0.31, 0.31, z + 0.05), P["white"])
        for nx, ny in ((0, -1), (1, 0), (0, 1), (-1, 0)):
            axis = "Y" if nx == 0 else "X"
            at = lambda d, z: (nx * d, ny * d, z)
            disc(p, at(0.29, 1.68), 0.17, 0.03, P["gold"], axis)
            disc(p, at(0.305, 1.68), 0.14, 0.012, clock, axis)
            hx, hy, _ = at(0.315, 0)
            p.box((hx - 0.01, hy - 0.01, 1.675), (hx + 0.01, hy + 0.01, 1.79), P["charcoal"])  # minute hand
            tx, ty = (0.08, 0.01) if axis == "Y" else (0.01, 0.08)
            p.box((hx - 0.01, hy - 0.01, 1.67), (hx + tx, hy + ty, 1.69), P["charcoal"])  # hour hand
        p.box((-0.31, -0.31, 1.9), (0.31, 0.31, 1.96), P["white"])
        for x in (-0.22, 0.22):
            for y in (-0.22, 0.22):
                p.cyl((x, y, 1.96), 0.025, 0.24, P["white"], seg=8)
        p.box((-0.26, -0.26, 2.2), (0.26, 0.26, 2.25), P["white"])
        p.cyl((0, 0, 2.25), 0.3, 0.55, slate_blue, seg=4, r2=0.0, rot=math.pi / 4)
        p.sphere((0, 0, 2.82), 0.04, P["gold"], sub=1)

    def colonnade(p):  # giant-order columns in front of the centre bay
        wall(p)
        for x in (-0.36, 0.36):
            p.box((x - 0.06, FACE - 0.3, 0.0), (x + 0.06, FACE - 0.18, 0.05), P["white"])
            p.cyl((x, FACE - 0.24, 0.05), 0.045, 0.88, P["white"], seg=18, r2=0.04)
            p.box((x - 0.065, FACE - 0.305, 0.93), (x + 0.065, FACE - 0.175, 1.0), P["white"])
        p.box((-0.5, FACE - 0.32, 0.95), (0.5, FACE + 0.01, 1.0), P["white"])

    def balconette(p):
        slab(p, marble); band(p, slate_blue, 0, 0.03)
        door(p, P, 0, 0.06, 0.3, 0.62, P["glass"], double=True)
        balcony(p, P["white"], P["white"], -0.3, 0.3, depth=0.14)
        pilaster(p, -0.38, P["white"], w=0.03, cap=P["white"]); pilaster(p, 0.38, P["white"], w=0.03, cap=P["white"])

    def corner_urn(p):
        urn(p, P, (-0.46, -0.46, 1.17), P["white"])

    return dict(walls=marble, roof_mat=mat("Roof Slate", (0.3, 0.33, 0.38), rough=0.7), wall_alt=balconette, feature=colonnade, roof_corner=corner_urn, wall=wall, ground=ground, entrance=entrance, cornice=cornice, landmark=landmark,
                corner=lambda p: column(p, marble, r=0.06, cap=P["white"]),
                roof=lambda p: flat_roof(p, mat("Roof Slate", (0.3, 0.33, 0.38), rough=0.7)))


def cinema(P):
    plum, gold = mat("Deco Plum", (0.45, 0.2, 0.58)), P["gold"]
    cream = mat("Deco Cream", (0.96, 0.9, 0.76))
    posters = [mat(f"Poster {i}", c, emit=1.5) for i, c in enumerate(((0.95, 0.4, 0.2), (0.2, 0.6, 0.95), (0.95, 0.85, 0.3)))]

    def wall(p):
        slab(p, plum)
        for x in (-0.3, 0.3):
            p.box((x - 0.025, FACE - 0.03, 0.0), (x + 0.025, FACE + 0.02, 1.0), cream)
        window(p, P, 0, 0.35, 0.26, 0.26, kind="round", frame=gold, muntins=(0, 0), sill=False)
        for i in range(3):  # chevrons
            z = 0.82 + i * 0.05
            p.prism([(-0.15 + i * 0.03, z), (0, z + 0.05), (0.15 - i * 0.03, z), (0, z + 0.025)], FACE - 0.02, FACE + 0.01, gold)

    def front(p, has_door):
        slab(p, plum); band(p, gold, 0, 0.05, out=0.02)
        if has_door:
            door(p, P, 0, 0.0, 0.34, 0.55, P["glass"], double=True)
            p.cyl((0.36, FACE - 0.16, 0.0), 0.1, 0.5, P["glass_lit"], seg=20)
            p.cyl((0.36, FACE - 0.16, 0.5), 0.12, 0.06, gold, seg=20)
            p.text("TICKETS", (0, FACE - 0.03, 0.62), 0.05, 0.008, gold)
        else:
            for i, x in enumerate((-0.22, 0.22)):
                p.box((x - 0.15, FACE - 0.04, 0.12), (x + 0.15, FACE + 0.01, 0.6), gold)
                p.box((x - 0.12, FACE - 0.05, 0.15), (x + 0.12, FACE - 0.03, 0.57), posters[i % 3], bevel=False)
        p.box((-0.52, FACE - 0.42, 0.68), (0.52, FACE + 0.01, 0.84), cream)  # marquee
        p.box((-0.52, FACE - 0.43, 0.84), (0.52, FACE + 0.01, 0.87), gold)
        p.box((-0.52, FACE - 0.43, 0.65), (0.52, FACE + 0.01, 0.68), gold)
        for i in range(7):
            p.sphere((-0.45 + i * 0.15, FACE - 0.435, 0.665), 0.016, P["bulb"], sub=1)
        if has_door:
            p.text("NOW SHOWING", (0, FACE - 0.425, 0.76), 0.055, 0.008, plum)

    def cornice(p):
        p.box((-0.52, FACE - 0.03, 0.92), (0.52, FACE + 0.04, 1.02), gold)
        for i, (x0, x1, h) in enumerate(((-0.45, 0.45, 0.08), (-0.3, 0.3, 0.16), (-0.12, 0.12, 0.24))):
            p.box((x0, FACE - 0.0, 1.02), (x1, FACE + 0.08, 1.02 + h), plum if i % 2 == 0 else cream)
            p.box((x0 - 0.01, FACE - 0.01, 1.02 + h), (x1 + 0.01, FACE + 0.09, 1.04 + h), gold)

    def landmark(p):  # blade sign
        p.box((-0.06, -0.3, 1.0), (0.06, 0.3, 2.4), plum)
        p.box((-0.07, -0.32, 1.0), (0.07, 0.32, 1.04), gold); p.box((-0.07, -0.32, 2.36), (0.07, 0.32, 2.4), gold)
        for i, ch in enumerate("BIJOU"):
            z = 2.2 - i * 0.26
            p.text(ch, (-0.065, 0, z), 0.22, 0.015, P["bulb"], facing="-X")
            p.text(ch, (0.065, 0, z), 0.22, 0.015, P["bulb"], facing="+X")
        star = [(0.2 * (1 if i % 2 == 0 else 0.45) * math.cos(math.pi / 2 + i * math.pi / 5),
                 2.62 + 0.2 * (1 if i % 2 == 0 else 0.45) * math.sin(math.pi / 2 + i * math.pi / 5)) for i in range(10)]
        p.prism([(y, z) for y, z in star], -0.03, 0.03, gold)

    def blade(p):  # vertical deco fin with chevrons
        slab(p, plum)
        p.prism([(-0.04, FACE + 0.01), (0.04, FACE + 0.01), (0.03, FACE - 0.28), (-0.03, FACE - 0.28)], 0.0, 1.0, cream, plane="XY")
        for i in range(4):
            z = 0.15 + i * 0.22
            p.box((-0.045, FACE - 0.3, z), (0.045, FACE - 0.26, z + 0.1), gold)
        for x in (-0.3, 0.3):
            window(p, P, x, 0.2, 0.12, 0.6, frame=gold, muntins=(0, 4), sill=False, glass=P["glass_lit"])

    def sunburst(p):
        slab(p, plum)
        for i in range(9):
            a = math.pi * i / 8
            p.prism([(0, 0.25), (0.42 * math.cos(a - 0.08), 0.25 + 0.6 * math.sin(a - 0.08)),
                     (0.42 * math.cos(a + 0.08), 0.25 + 0.6 * math.sin(a + 0.08))], FACE - 0.03, FACE + 0.01,
                    gold if i % 2 == 0 else cream)
        p.cyl((0, FACE - 0.04, 0.25), 0.09, 0.05, gold, seg=20, axis="Y")

    return dict(walls=plum, wall_alt=blade, feature=sunburst, wall=wall, ground=lambda p: front(p, False), entrance=lambda p: front(p, True), cornice=cornice,
                landmark=landmark, corner=lambda p: column(p, gold, r=0.04),
                roof=lambda p: flat_roof(p, P["tar"]))


def school(P):
    brick = mat("Schoolhouse Brick", (0.8, 0.4, 0.2), brick=((0.9, 0.85, 0.75), 6.0))
    green = mat("Cupola Green", (0.2, 0.5, 0.35))
    concrete = mat("Base Concrete", (0.7, 0.68, 0.64))

    def wall(p):
        slab(p, brick); band(p, P["white"], 0, 0.035)
        window(p, P, 0, 0.22, 0.72, 0.52, muntins=(3, 1), sill=P["white"], lintel=P["white"])

    def ground(p):
        slab(p, brick); band(p, concrete, 0, 0.14, out=0.02)
        window(p, P, 0, 0.26, 0.72, 0.5, muntins=(3, 1), sill=P["white"], lintel=P["white"])

    def entrance(p):
        slab(p, brick); band(p, concrete, 0, 0.14, out=0.02)
        door(p, P, 0, 0.0, 0.4, 0.6, mat("School Door Blue", (0.15, 0.35, 0.7)), double=True)
        p.box((-0.34, FACE - 0.35, 0.66), (0.34, FACE + 0.01, 0.71), P["white"])
        for x in (-0.3, 0.3):
            p.cyl((x, FACE - 0.31, 0.0), 0.018, 0.66, P["white"], seg=10)
        p.text("SCHOOL", (0, FACE - 0.355, 0.685), 0.06, 0.01, brick)
        p.cyl((0, FACE - 0.03, 0.83), 0.1, 0.03, P["white"], seg=24, axis="Y")
        p.cyl((0, FACE - 0.035, 0.83), 0.085, 0.01, P["charcoal"], seg=24, axis="Y")
        p.cyl((0, FACE - 0.04, 0.83), 0.08, 0.01, mat("Clock Face", (0.98, 0.96, 0.88), emit=0.3), seg=24, axis="Y")

    def cornice(p):
        p.box((-0.52, FACE - 0.03, 0.9), (0.52, FACE + 0.02, 0.96), P["white"])
        p.box((-0.53, FACE - 0.08, 0.96), (0.53, FACE + 0.05, 1.02), P["white"])
        parapet(p, brick, P["white"], h=0.06)

    def landmark(p):  # bell cupola
        p.box((-0.25, -0.25, 1.0), (0.25, 0.25, 1.25), P["white"])
        for x in (-0.18, 0.18):
            for y in (-0.18, 0.18):
                p.box((x - 0.025, y - 0.025, 1.25), (x + 0.025, y + 0.025, 1.6), P["white"])
        p.cyl((0, 0, 1.35), 0.07, 0.14, P["gold"], seg=14, r2=0.03)
        p.box((-0.24, -0.24, 1.6), (0.24, 0.24, 1.65), P["white"])
        p.cyl((0, 0, 1.65), 0.3, 0.32, green, seg=4, r2=0.0, rot=math.pi / 4)
        p.cyl((0, 0, 1.97), 0.008, 0.2, P["charcoal"], seg=6)
        p.box((-0.08, -0.005, 2.1), (0.08, 0.005, 2.115), P["charcoal"])
        flag(p, P, (0.45, 0.4, 1.0), 0.9, mat("Flag Navy", (0.12, 0.2, 0.55)))

    def paired(p):
        slab(p, brick); band(p, P["white"], 0, 0.035)
        for x in (-0.2, 0.2):
            window(p, P, x, 0.22, 0.24, 0.52, muntins=(1, 2), sill=P["white"], lintel=P["white"])
        p.box((-0.06, FACE - 0.02, 0.08), (0.06, FACE + 0.01, 0.16), concrete)

    def stair_tower(p):  # tall glazed strip lighting the stair, projecting slightly
        p.box((-0.32, FACE - 0.12, 0.0), (0.32, FACE + 0.01, 1.0), brick, bevel=False)
        p.box((-0.18, FACE - 0.135, 0.06), (0.18, FACE - 0.115, 0.98), P["glass"], bevel=False)
        for z in (0.06, 0.36, 0.66, 0.96):
            p.box((-0.2, FACE - 0.15, z - 0.012), (0.2, FACE - 0.11, z + 0.012), P["white"])
        for x in (-0.2, 0.0, 0.2):
            p.box((x - 0.012, FACE - 0.15, 0.06), (x + 0.012, FACE - 0.11, 0.98), P["white"])

    return dict(walls=brick, roof_mat=green, wall_alt=paired, feature=stair_tower, wall=wall, ground=ground, entrance=entrance, cornice=cornice, landmark=landmark,
                corner=lambda p: column(p, brick, r=0.06, cap=P["white"]),
                roof=lambda p: flat_roof(p, P["gravel"]))


# name, role, motif, builder, cell (width, floor height), size ranges, massing (setback, height noise), roof height,
# lot weight
TYPES = [
    dict(name="Brownstone", role="Housing for families", motif="stoops, quoins, bracketed cornice, flower boxes",
         build=brownstone, cell=(3.0, 3.1), nx=(2, 3), ny=(3, 4), nz=(3, 5), setback=0.0, noise=0.0, weight=3,
         footprints=("rect", "L"), roofs=("flat",)),
    dict(name="Diner", role="Food and gathering", motif="chrome bands, ribbon windows, neon roof sign",
         build=diner, cell=(3.2, 3.8), nx=(4, 5), ny=(3, 3), nz=(1, 1), setback=0.0, noise=0.0, weight=1,
         footprints=("rect",), roofs=("flat",)),
    dict(name="Bakery", role="Neighbourhood shop", motif="striped awning, mansard with dormers, giant cupcake",
         build=bakery, cell=(3.0, 3.0), nx=(2, 3), ny=(3, 3), nz=(2, 3), setback=0.0, noise=0.0, weight=2,
         footprints=("rect", "L"), roofs=("hip",), pitch=1.6, rise=0.5),
    dict(name="Fire Station", role="Emergency services", motif="engine bays, arched windows, hose tower",
         build=fire_station, cell=(4.2, 3.8), nx=(3, 3), ny=(4, 4), nz=(2, 3), setback=0.0, noise=0.0, weight=1,
         footprints=("rect", "L", "T"), roofs=("gable", "hip"), pitch=0.5, rise=1.0),
    dict(name="Library", role="Learning and culture", motif="portico, pilasters, dentils, copper dome",
         build=library, cell=(3.6, 4.4), nx=(5, 7), ny=(5, 6), nz=(2, 3), setback=0.25, noise=0.0, weight=1,
         footprints=("U", "T", "courtyard"), roofs=("flat", "hip"), pitch=0.3, rise=0.5, wing=(0, 1)),
    dict(name="Office Tower", role="Commerce and finance", motif="curtain wall, setbacks, spire",
         build=office_tower, cell=(3.2, 3.4), nx=(4, 6), ny=(4, 6), nz=(9, 15), setback=0.55, noise=0.15, weight=2, roof_z=1.06,
         footprints=("rect", "L", "T"), roofs=("flat",), wing=(2, 5)),
    dict(name="Apartments", role="Housing for renters", motif="balconies, stucco, corner shop, water tower",
         build=apartments, cell=(3.2, 3.0), nx=(4, 6), ny=(4, 6), nz=(5, 8), setback=0.15, noise=0.25, weight=3,
         footprints=("L", "U", "courtyard"), roofs=("flat", "hip"), pitch=0.4, rise=1.0, wing=(0, 2)),
    dict(name="Town Hall", role="Local government", motif="symmetry, balustrade, flags, clock tower",
         build=town_hall, cell=(3.6, 4.2), nx=(5, 7), ny=(4, 4), nz=(3, 4), setback=0.35, noise=0.0, weight=1,
         footprints=("U", "T"), roofs=("hip",), pitch=0.35, rise=0.9, wing=(1, 1)),
    dict(name="Cinema", role="Entertainment", motif="art deco, bulb marquee, stepped parapet, blade sign",
         build=cinema, cell=(3.4, 4.2), nx=(4, 5), ny=(5, 5), nz=(2, 3), setback=0.0, noise=0.0, weight=1,
         footprints=("rect", "T"), roofs=("flat",)),
    dict(name="School", role="Education", motif="wide multi-pane windows, canopy, bell cupola, flagpole",
         build=school, cell=(3.6, 3.7), nx=(5, 7), ny=(4, 4), nz=(2, 3), setback=0.0, noise=0.0, weight=1,
         footprints=("L", "U", "T"), roofs=("gable", "hip"), pitch=0.45, rise=1.2, wing=(0, 1)),
]

SLOTS = ("ground", "garage", "entrance", "wall", "wall_alt", "feature", "attic", "corner", "cornice", "roof", "roof_corner",
         "landmark")
FALLBACK = {"garage": "ground", "wall_alt": "wall", "feature": "wall", "attic": "wall"}  # missing variants reuse the plain one


def build_modules(P, coll, types=None):
    """Create every type's module objects (city TYPES unless `types` is given, e.g. suburban or rural types).
    Returns {type name: {slot: object, "roof_mat", "gable_mat"}}."""
    out = {}
    for t in types or TYPES:
        fns = t["build"](P)
        mods = {}
        for slot in SLOTS:
            if slot in fns:
                p = Part()
                fns[slot](p)
                mods[slot] = p.obj(f"{t['name']} {slot.replace('_', ' ').title()}", coll)
            elif slot in FALLBACK:
                mods[slot] = mods[FALLBACK[slot]]
            else:  # nothing to place (e.g. no roof-corner ornament)
                mods[slot] = bpy.data.objects.new(f"{t['name']} {slot} (none)", bpy.data.meshes.new("empty"))
                coll.objects.link(mods[slot])
        mods["roof_mat"] = fns.get("roof_mat", P["tar"])
        # gable walls are built in building space (metres), so wall patterns are rescaled from unit cells
        mods["gable_mat"] = rescaled(fns["walls"], 1.0 / t["cell"][0])
        out[t["name"]] = mods
    return out
