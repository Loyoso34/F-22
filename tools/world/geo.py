"""World geography of PROJECT RAPTOR: an original, fictional island continent.

Coordinates are kilometres: x east, z south, origin at downtown Solana Bay. Heights are metres.
Everything downstream (terrain rasters, roads, buildings, runtime data) reads this file.
"""
import numpy as np

MACRO_N, MACRO_CELL = 2048, 0.2                       # 409.6 km square
MACRO_X0, MACRO_Z0 = -262.0, -196.0                   # north-west corner
METRO_N, METRO_CELL = 2048, 0.025                     # 51.2 km square, natural terrain around the city
METRO_X0, METRO_Z0 = -26.0, -28.0
CANYON_N, CANYON_CELL = 2048, 0.020                   # 41 km square around Redstone Canyon
CANYON_X0, CANYON_Z0 = -206.0, -24.0

# ---------------------------------------------------------------- mainland outline, clockwise from the north cape
MAINLAND = np.array([
    # north-east coast, rugged
    (26, -172), (34, -162), (31, -150), (20, -143), (12, -131), (15, -118), (8, -108), (16, -98), (25, -90), (23, -78), (12, -70), (5, -61), (8, -50),
    (11.5, -40), (12.4, -31), (12.6, -24), (14.6, -20.4), (16.6, -17.6), (17.2, -15.2), (16.4, -13.0), (13.6, -11.6), (10.2, -11.0), (7.6, -11.4), (5.4, -10.9), (3.6, -9.4),
    # bay front, downtown, south shore
    (2.35, -7.0), (1.75, -4.8), (1.35, -2.4), (1.25, 0.2), (1.05, 2.2), (0.35, 4.2), (-0.9, 6.6), (-1.6, 9.2), (-1.3, 12.0), (-2.6, 15.4), (-4.8, 19.5), (-8.0, 26.0),
    # long natural peninsula running south-east
    (-8.4, 31), (-4.5, 36.5), (0.8, 43), (5.8, 50.5), (10.2, 59), (12.6, 66.5), (12.0, 69.5), (9.8, 68), (6.6, 60.5), (1.8, 53), (-4.2, 46.5), (-10.5, 42), (-16, 41),
    # wetland delta and south coast
    (-20, 46), (-27, 52), (-31, 60), (-41, 64), (-50, 72), (-62, 74), (-70, 84), (-86, 88), (-96, 99), (-112, 102), (-124, 113), (-141, 114), (-156, 124), (-176, 122),
    # west coast, desert
    (-193, 112), (-207, 104), (-214, 88), (-226, 74), (-229, 58), (-238, 42), (-236, 24), (-243, 6), (-239, -14), (-246, -34), (-238, -55), (-240, -76), (-229, -94), (-222, -114), (-206, -128),
    # north coast with inlets
    (-190, -134), (-176, -147), (-158, -148), (-146, -160), (-128, -158), (-112, -170), (-94, -166), (-78, -177), (-58, -170), (-46, -181), (-24, -176), (-8, -184), (10, -178)], float)

# deep inlets cut into the coast: (points, half width km at mouth and head)
INLETS = [
    (np.array([(30, -150), (14, -147), (0, -152), (-12, -149)]), 1.9, .55),
    (np.array([(20, -118), (4, -121), (-8, -117), (-16, -121)]), 1.7, .45),
    (np.array([(14, -69), (3, -76), (-6, -74)]), 1.6, .5),
    (np.array([(-94, -172), (-92, -156), (-98, -144)]), 1.8, .5),
    (np.array([(-146, -166), (-141, -150), (-146, -138)]), 1.9, .5)]

# offshore islands: (x, z, length km, width km, angle deg, peak m, kind)
ISLANDS = [
    # Halcyon archipelago, 18 to 62 km east of the city
    (24.0, 3.5, 5.6, 2.6, 25, 95, 'lush'), (29.5, 8.0, 2.6, 1.3, 60, 38, 'lush'), (21.5, 10.5, 1.7, .8, -20, 14, 'cay'), (33.5, 1.0, 1.9, 1.0, 10, 30, 'cay'),
    (38.0, 7.0, 8.8, 4.2, -30, 410, 'volcanic'), (45.5, 13.5, 3.0, 1.7, 20, 120, 'lush'), (43.0, -1.5, 2.3, 1.2, 70, 55, 'lush'), (50.5, 4.0, 4.4, 2.0, 5, 210, 'volcanic'),
    (56.0, 11.0, 2.6, 1.5, -45, 85, 'lush'), (52.0, 19.5, 6.2, 2.4, 35, 160, 'lush'), (61.0, 2.0, 1.6, .9, 15, 20, 'cay'), (34.0, 16.5, 2.2, .7, 40, 9, 'cay'),
    (39.5, 20.5, 1.5, .6, 10, 7, 'cay'), (27.0, 15.0, 1.0, .5, 80, 6, 'cay'), (31.0, -6.0, 1.3, .6, -30, 8, 'cay'), (47.0, -8.0, 1.8, .8, 25, 24, 'cay'), (64.0, 17.0, 2.4, 1.2, 60, 60, 'lush'),
    # keys continuing the line of the peninsula
    (15.8, 73.5, 3.2, .9, 48, 5, 'key'), (19.6, 78.0, 2.4, .8, 45, 5, 'key'), (23.4, 81.6, 3.0, .9, 40, 5, 'key'), (28.0, 84.6, 2.2, .7, 30, 4, 'key'), (32.4, 87.4, 3.4, 1.0, 32, 6, 'key'),
    (37.4, 90.2, 2.0, .7, 25, 4, 'key'), (42.0, 92.0, 4.0, 1.5, 20, 7, 'key'),
    # northern skerries and an outer mountain island
    (42, -121, 9.5, 5.0, 60, 760, 'rock'), (36, -112, 2.2, 1.2, 20, 140, 'rock'), (33.5, -99, 1.7, .9, -20, 90, 'rock'), (50, -110, 3.0, 1.6, 10, 220, 'rock'), (39, -168, 2.6, 1.5, 0, 180, 'rock'),
    # west coast stacks and a southern desert island
    (-254, 30, 2.2, 1.1, 80, 120, 'rock'), (-251, -48, 3.0, 1.4, 70, 160, 'rock'), (-150, 138, 7.5, 3.4, 10, 240, 'rock')]

# ---------------------------------------------------------------- relief: ridge axes (points, uplift, half width km)
RANGES = [
    (np.array([(-52, -160), (-66, -128), (-80, -96), (-90, -62), (-97, -28), (-104, 6), (-114, 40), (-128, 74), (-146, 100)]), 1.00, 26),
    (np.array([(-66, -128), (-98, -132), (-128, -128), (-160, -122)]), .62, 18),
    (np.array([(-90, -62), (-70, -48), (-55, -40)]), .42, 13), (np.array([(-97, -28), (-76, -14), (-60, -10)]), .36, 12), (np.array([(-104, 6), (-84, 22), (-70, 28)]), .33, 12),
    (np.array([(-52, -160), (-28, -148), (-6, -134)]), .48, 15), (np.array([(-80, -96), (-52, -92), (-26, -98), (-4, -92)]), .40, 14),
    (np.array([(-196, -100), (-205, -70), (-214, -40)]), .40, 13), (np.array([(-198, 66), (-206, 40), (-216, 18)]), .30, 11)]
DESERT_C = np.array([(-172, 12), (-168, -48), (-176, 62)]), 58         # centres and radius of the arid basin
PLATEAU_H = 1120.0
DRY_LAKE = (-168.0, 52.0, 8.4, 5.0, 24.0, 842.0)       # x, z, semi axes, angle, level m
CANYON = np.array([(-150.5, -13.5), (-155, -9.5), (-157.2, -4.6), (-161.8, -2.4), (-165.4, -6.4), (-169.6, -5.2), (-171.6, -.4), (-170.4, 4.2), (-174.2, 7.0), (-179.4, 5.2), (-182.6, .8), (-187.4, 1.6), (-190.2, 6.0), (-196.0, 7.4), (-203, 4.6), (-214, 5.5), (-228, 4.0), (-243, 6.0)], float)
CANYON_SIDE = [np.array([(-172.5, -20), (-170.2, -14.6), (-171.6, -9.8), (-169.6, -5.2)]), np.array([(-160.5, 11.5), (-163.8, 7.2), (-161.2, 2.2), (-161.8, -2.4)]), np.array([(-184.5, 15.0), (-181.0, 10.5), (-179.4, 5.2)]), np.array([(-193.5, -10.0), (-189.4, -5.2), (-187.4, 1.6)])]
LAKES = [(-41.0, -30.0, 5.2, 2.6, 35, 16.0), (-47.5, 16.0, 3.4, 1.9, -20, 20.0), (-62.0, -112.0, 4.6, 2.2, 60, 960.0)]       # x, z, semi axes, angle, level; same list in src/world/design.ts


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def spline(P, n=24, closed=False):
    """Centripetal-ish Catmull-Rom through points."""
    P = np.asarray(P, float); N = len(P); out = []
    rng = range(N) if closed else range(N - 1)
    for i in rng:
        if closed:
            a, b, c, d = P[(i - 1) % N], P[i], P[(i + 1) % N], P[(i + 2) % N]
        else:
            b, c = P[i], P[i + 1]; a = P[i - 1] if i > 0 else 2 * b - c; d = P[i + 2] if i + 2 < N else 2 * c - b
        t = np.linspace(0, 1, n, endpoint=False)[:, None]
        out.append(.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    if not closed:
        out.append(P[-1:])
    return np.concatenate(out)
