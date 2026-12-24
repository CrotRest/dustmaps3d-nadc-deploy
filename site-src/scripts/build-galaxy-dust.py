# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "scipy", "pillow"]
# ///
"""Bake the galaxy background's dust into the maps the renderer reads (public/galaxy/).

Face-on frame: kpc from the Galactic Centre, x along Sun -> GC (the Sun sits at x = -8.2),
y towards l = 90 deg. Three regions, blended smoothly:

  1. within ~3 kpc of the Sun: the 30 superbubbles of Wang et al. 2026 (Nature 660, 362),
     carved at their fitted position, size and orientation out of a filamentary layer whose
     large-scale column and mid-plane height follow the real 3-D dust map (dustmaps3d);
  2. elsewhere inside |x|, |y| < 8.5 kpc: the simulated gas of Davis et al. 2026
     (arXiv:2610.38607, Extended Data Fig. 7, Model 2, CC BY 4.0), read off the published
     800 x 800 raster (grey level is linear in log density);
  3. beyond that: procedural, rotated and enlarged copies of the same texture.

The grey level -> dust opacity mapping, the wall thickness and the star-forming knots are
display choices, not measurements.

Run:  uv run scripts/build-galaxy-dust.py [--cube cube.npy] [--preview dir]
      cube.npy (10 pc dustmaps3d grid, +-3.6 kpc x +-0.6 kpc) is only needed to refresh
      data/galaxy/near-dust.npz, the smoothed column and mid-plane it is reduced to.
"""
import argparse, json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as nd

ROOT = Path(__file__).resolve().parent.parent
SRC, OUT = ROOT / "data" / "galaxy", ROOT / "public" / "galaxy"
R_SUN = 8.2
N, HALF = 2048, 15.0          # inner map: pixels, half-width [kpc]
NO, HALF_O = 1024, 45.0       # outer map (infrared disk)
SIM_HALF = 8.5
RNG = np.random.default_rng(20261224)
RNG_F = np.random.default_rng(20261225)   # the filaments' own, so they don't reshuffle the rest

ap = argparse.ArgumentParser()
ap.add_argument("--cube")
ap.add_argument("--preview")
args = ap.parse_args()

smooth = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
gauss = lambda a, s: nd.gaussian_filter(a, s, mode="nearest").astype("f4")
unit = lambda a: (a - a.mean()) / a.std()


def grid(n, half):
    ax = ((np.arange(n) + 0.5) / n * 2 - 1) * half
    return np.meshgrid(ax, ax)          # [iy, ix]


def noise(n, scale_px, octaves=4, rng=RNG):
    """Smooth unit-variance noise, coarse to fine."""
    out = np.zeros((n, n), "f4")
    for o in range(octaves):
        s = scale_px / 2**o
        m = max(8, int(n / max(s, 1)) + 4)
        f = nd.zoom(rng.standard_normal((m, m)).astype("f4"), n / (m - 3) * 1.0, order=3)[:n, :n]
        out += unit(f) * 0.55**o
    return unit(out)


def ridge(a, s):
    """Crests of a map at scale s [px] (0 on blobs, slopes and plains), and the direction they
    run in, as cos and sin of twice the angle."""
    d = lambda o: nd.gaussian_filter(a, s, order=o, mode="nearest") * s * s
    yy, xx, xy = d((2, 0)), d((0, 2)), d((1, 1))
    m, q = (xx + yy) / 2, np.hypot((xx - yy) / 2, xy)
    across, along = np.maximum(q - m, 0), np.maximum(-m - q, 0)
    crest = across * (1 - 0.55 * np.clip(along / np.maximum(across, 1e-4), 0, 1))
    return crest, (xx - yy) / 2 / np.maximum(q, 1e-6), xy / np.maximum(q, 1e-6)


# The optical view's dust lanes: separate strands, each at its own height, on three decks so
# that they can pass over one another. z: height of the deck · sep: least distance between two
# strands of a deck · skew: how far they lean off the local grain, so decks cross [kpc, rad]
DECKS = [dict(z=0.25, sep=2.35, skew=0.42), dict(z=0.05, sep=2.15, skew=-0.05), dict(z=-0.12, sep=2.15, skew=-0.42)]
LANES_Z = 0.9                 # range of heights the map can hold, kpc
NL, NZ = 2048, 512            # pixels of a deck's density and height map


def wander(n, step):
    """Smooth 1-D noise, about -1..1, with a knot every `step` samples."""
    k = RNG_F.standard_normal(int(n / step) + 5)
    x = np.arange(n) / step + 1 + RNG_F.random()
    return nd.map_coordinates(k, [x], order=3, mode="reflect") * 0.8


def lanes(dust, base, w_out, cav, px):
    """Trace strands along the crests of the dust map: density (0..1) and height [kpc] per deck.

    They follow the map's own crests, except where one passes under a higher strand; the
    measured superbubbles stay empty. Which crests get a strand, where strands cross and how
    high they lie is a choice of display.
    """
    n = dust.shape[0]
    norm = lambda a: np.clip(a / np.percentile(a, 98.5), 0, 1.3)

    def crests(a, s1, s2):
        (c1, u1, v1), (c2, u2, v2) = ridge(a, s1 / px), ridge(a, s2 / px)
        c1, c2 = norm(c1), norm(c2)
        return 0.6 * c1 + 0.6 * c2, u1 * c1 + u2 * c2, v1 * c1 + v2 * c2

    inner, outer = crests(np.sqrt(dust), 0.06, 0.11), crests(base, 0.1, 0.17)
    C, u, v = (a * (1 - w_out) + b * w_out for a, b in zip(inner, outer))
    C = gauss(C, 0.03 / px)
    # direction to follow: the crest's own, steadied by the grain around it
    U = gauss(u, 0.08 / px) + 1.6 * gauss(u, 0.45 / px)
    V = gauss(v, 0.08 / px) + 1.6 * gauss(v, 0.45 / px)
    along = 0.5 * np.arctan2(V, U)
    patch = noise(n, 1.9 / px, 2, RNG_F)
    r = np.hypot(*grid(n, HALF))
    other = np.full((n, n), 9.0, "f4")          # distance to the strands of the decks above, kpc

    def trace(x, y, a, length, skew, taken, least):
        """Follow the crests from (x, y) for up to `length` px, without curling up."""
        path, poor, beside, a_from = [], 0, 0, a
        for k in range(int(length)):
            i, j = int(y), int(x)
            if not (3 < i < n - 4 and 3 < j < n - 4) or (k > 12 and taken is not None and taken[i, j]) or abs(a - a_from) > 1.3:
                break
            b = along[i, j] + skew
            b += np.pi * round((a - b) / np.pi)
            side = np.clip((-np.sin(a) * gx[i, j] + np.cos(a) * gy[i, j]) / slope, -1, 1)
            over = other[i, j] < 0.4                         # meeting a higher strand: keep going, pass under it
            a += (0.0 if over else 0.13 * (b - a) + 0.10 * side) + 0.035 * RNG_F.standard_normal()
            x, y = x + np.cos(a), y + np.sin(a)
            path.append((x, y))
            poor = poor if over else poor + 1 if C[i, j] < least else max(0, poor - 2)
            beside = beside + 1 if other[i, j] < 0.22 else 0
            if poor > 0.4 / px or beside > 1.1 / px:         # crossing it is fine, following it is not
                break
        return np.array(path).reshape(-1, 2), a

    out, high, above = [], [], []
    for deck in DECKS:
        strands, taken = [], np.zeros((n, n), bool)
        gy, gx = np.gradient(gauss(C, 0.05 / px))
        slope = np.percentile(np.hypot(gx, gy), 95)
        yy, xx = np.mgrid[0:n, 0:n]
        score = (C * (0.35 + smooth(-0.9, 1.1, patch + 0.5 * RNG_F.standard_normal())) * (r < 14.6) * (r > 1.0)).ravel()
        score *= smooth(0.12, 0.6, other).ravel()
        order = np.argsort(-score[::37])[:9000] * 37
        seeds = [(*divmod(int(o), n)[::-1], None) for o in order[score[order] > 0.3]]
        # some start right under a higher strand and cross it at a wide angle
        for line in above:
            if RNG_F.random() < 0.5:
                k = int(len(line) * RNG_F.uniform(0.3, 0.7))
                d = line[k + 5] - line[k - 5]
                seeds.insert(0, (int(line[k][0]), int(line[k][1]), np.arctan2(d[1], d[0]) + RNG_F.choice([-1, 1]) * RNG_F.uniform(0.7, 1.2)))
        for x0, y0, a0 in seeds:
            if taken[y0, x0] or (a0 is None and patch[y0, x0] < -0.75 - 0.35 * deck["z"]):
                continue
            a0 = along[y0, x0] + deck["skew"] if a0 is None else a0
            L = RNG_F.uniform(2.6, 6.0) * (0.75 + 0.05 * r[y0, x0]) / px
            (fwd, _), (bwd, _) = trace(x0, y0, a0, L, deck["skew"], taken, 0.16), trace(x0, y0, a0 + np.pi, L, deck["skew"], taken, 0.16)
            line = np.concatenate([bwd[::-1], fwd])
            if len(line) < 1.7 / px:
                continue
            strands.append((line, 1.0, None))
            # nothing else on this deck within `sep`
            sep = deck["sep"] * RNG_F.uniform(0.7, 1.3) * (0.62 + 0.05 * r[y0, x0]) / px
            for x, y in line[::12]:
                i, j, q = int(y), int(x), int(sep)
                box = (slice(max(0, i - q), i + q + 1), slice(max(0, j - q), j + q + 1))
                taken[box] |= (yy[box] - y) ** 2 + (xx[box] - x) ** 2 < q * q
        # side branches: short, thin, leaving at a shallow angle
        for k in range(len(strands)):
            line = strands[k][0]
            for at in range(int(0.4 / px), len(line) - 8, max(8, int(RNG_F.uniform(0.7, 1.6) / px))):
                d = line[at + 4] - line[at - 4]
                a0 = np.arctan2(d[1], d[0]) + RNG_F.choice([-1, 1]) * RNG_F.uniform(0.45, 0.95) + (np.pi if RNG_F.random() < 0.3 else 0)
                spur, _ = trace(*line[at], a0, RNG_F.uniform(0.35, 1.1) / px, 0, None, 0.05)
                if len(spur) > 0.2 / px:
                    strands.append((spur, 0.62, (k, at)))
        # draw them. A strand is a few fibres twisted together, each with its own knots, gaps
        # and height; it thins out to a thread at the ends
        D, Z, W = (np.zeros((n, n), "f4") for _ in range(3))
        levels = []

        def fibre(xs, ys, wid, dep, z):
            for x, y, w, q, h in zip(xs, ys, np.maximum(wid / px, 0.8), dep, z):
                if q < 0.02:
                    continue
                R = int(3.2 * w + 5) + 1
                i, j = int(y), int(x)
                box = (slice(max(0, i - R), i + R + 1), slice(max(0, j - R), j + R + 1))
                d2 = (yy[box] - y) ** 2 + (xx[box] - x) ** 2
                D[box] = np.maximum(D[box], q * np.exp(-d2 / (2 * w * w)))
                g = np.exp(-d2 / (2 * (1.3 * w + 1.5) ** 2)) * q
                Z[box] += g * h
                W[box] += g

        for line, scale, root in strands:
            m = len(line)
            t = np.arange(m) * px
            tip = 0.7 if root else min(1.7, 0.42 * m * px)                              # taper, never a blunt end
            fade = smooth(0, tip, t[::-1]) * (1 if root else smooth(0, tip, t))
            z = deck["z"] + 0.085 * wander(m, 1.3 / px)
            if root:
                z += levels[root[0]][root[1]] - z[0]
            else:
                z = deck["z"] * 0.35 + (z - deck["z"] * 0.35) * (0.3 + 0.7 * fade)      # ends sink back into the disk
            levels.append(z)
            d = np.gradient(line, axis=0)
            d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
            far = 1 + 0.04 * np.clip(r[int(line[0][1]), int(line[0][0])] - 5, 0, 10)     # broader further out
            strong = scale * RNG_F.choice([0.45, 0.8, 1.15], p=[0.25, 0.3, 0.45])
            swell = np.clip(1 + 0.55 * wander(m, 0.7 / px), 0.35, 2.2)
            for f in range(1 if root else 4):
                knots = np.clip(0.62 + 0.5 * wander(m, (0.16 if f else 0.3) / px) + 0.25 * wander(m, 0.9 / px), 0, 1.2)
                off = (0.0 if f == 0 else 1.0) * 0.085 * far * swell * wander(m, 0.75 / px) / px * (0.25 + 0.75 * fade)
                wid = (0.031 if f == 0 else RNG_F.uniform(0.014, 0.023)) * far * np.sqrt(swell) * (0.45 + 0.55 * fade) * (0.8 + 0.2 * scale)
                fibre(line[:, 0] - d[:, 1] * off, line[:, 1] + d[:, 0] * off, wid,
                      strong * knots * fade * (1 if f == 0 else 0.85), z + (0 if f == 0 else 1) * 0.03 * wander(m, 0.8 / px))
        # fray: bend the tubes, let creased noise eat into them, and wrap them in thin streaky
        # gauze, so that they dissolve into the disk instead of ending at an outline
        bend = lambda size, by, o: [yy + noise(n, size / px, o, RNG_F) * by / px, xx + noise(n, size / px, o, RNG_F) * by / px]
        D = nd.map_coordinates(D, bend(0.16, 0.02, 4), order=1, mode="nearest").astype("f4")
        halo = gauss(D, 0.045 / px)
        crease = 1 - np.abs(noise(n, 0.1 / px, 3, RNG_F))
        gauze = nd.map_coordinates(gauss(D, 0.075 / px) + 0.8 * gauss(D, 0.17 / px), bend(0.34, 0.075, 5), order=1, mode="nearest").astype("f4")
        gauze *= np.clip(0.25 + 1.1 * (1 - np.abs(noise(n, 0.17 / px, 5, RNG_F))) ** 2, 0, 1.4)
        D = np.clip((0.85 * D + 0.6 * halo) * (0.35 + 0.85 * crease) - 0.03, 0, 1)
        D = np.clip(D + 0.62 * gauze * (1 - D), 0, 1) * (1 - smooth(0.15, 0.6, cav))
        Z, W = gauss(Z, 1.5) + 0.02 * gauss(Z, 0.2 / px), gauss(W, 1.5) + 0.02 * gauss(W, 0.2 / px)
        # the next deck starts from crests of its own; it may cross this one, not run along it
        used = np.ones((n, n), bool)
        for line, _, root in strands:
            if not root:
                used[line[:, 1].astype(int), line[:, 0].astype(int)] = False
        other = np.minimum(other, nd.distance_transform_edt(used) * px).astype("f4")
        above += [line for line, _, root in strands if not root]
        out.append(D)
        high.append(np.where(W > 1e-4, Z / np.maximum(W, 1e-4), deck["z"]).astype("f4"))
        print(f"deck {deck['z']:+.2f} kpc: {sum(s[2] is None for s in strands)} strands, {sum(s[2] is not None for s in strands)} branches")
    return out, high


# ---------- the simulated gas, 0..1 in log density ----------
g = np.asarray(Image.open(SRC / "davis2026-edfig7-gas.png").convert("L"), "f4") / 255
sim = 1 - g                                   # row 0 is y = -8.5
# the raster is a particle histogram: average the shot noise away where it is sparse, keep
# the dense filaments sharp
soft, fine = gauss(sim, 2.4), gauss(sim, 0.75)
k = smooth(0.16, 0.42, gauss(sim, 1.3))
sim = soft * (1 - k) + fine * k
sim_hp = sim - gauss(sim, 9)                   # structure below ~200 pc


def sample_sim(x, y):
    px = (x / SIM_HALF + 1) * 400 - 0.5
    py = (y / SIM_HALF + 1) * 400 - 0.5
    return nd.map_coordinates(sim, [py, px], order=1, mode="reflect").astype("f4")


def procedural(x, y, r, th):
    """Log-spaced rings, each an enlarged, turned copy of the simulated annulus 4-7.6 kpc."""
    out, wsum = np.zeros_like(x), np.zeros_like(x) + 1e-6
    f = 1.62
    for i in range(5):
        lo = 4.0 * f ** (i + 1)
        u = np.log(np.maximum(r, 0.1) / lo) / np.log(7.6 / 4.0)
        w = smooth(-0.12, 0.2, u) * (1 - smooth(0.78, 1.12, u))
        s = f ** (i + 1)
        a = th + 2.2 + 2.4 * i
        out += w * sample_sim(np.clip(r / s, 0, 8.4) * np.cos(a), np.clip(r / s, 0, 8.4) * np.sin(a))
        wsum += w
    return out / wsum


def filaments(x, y):
    """The simulated filaments alone (small scales, about -0.3..0.5), tiled at their true size."""
    out = np.zeros_like(x)
    for ox, oy, a in ((0.0, 0.0, 0.7), (3.7, 5.1, 2.9)):
        u = x * np.cos(a) - y * np.sin(a) + ox
        v = x * np.sin(a) + y * np.cos(a) + oy
        t = lambda q: np.abs((q / 13 + 0.5) % 2 - 1) * 13 - 6.5            # mirror-tiled, +-6.5 kpc
        px, py = (t(u) / SIM_HALF + 1) * 400 - 0.5, (t(v) / SIM_HALF + 1) * 400 - 0.5
        out = np.maximum(out, nd.map_coordinates(sim_hp, [py, px], order=1, mode="reflect"))
    return out.astype("f4")


def base_field(x, y):
    r, th = np.hypot(x, y), np.arctan2(y, x)
    w_sim = 1 - smooth(6.9, 8.4, np.maximum(np.abs(x), np.abs(y)))
    return w_sim * sample_sim(x, y) + (1 - w_sim) * procedural(x, y, r, th)


# ---------- the real dust near the Sun, reduced to a smooth column and mid-plane ----------
near_file = SRC / "near-dust.npz"
if args.cube:
    cube = np.asarray(np.load(args.cube, mmap_mode="r"))
    z = (np.arange(cube.shape[2]) + 0.5) * 0.01 - 0.6
    col, mom = cube.sum(2) * 0.01, (cube @ z.astype("f4")) * 0.01
    s = 12
    np.savez_compressed(
        near_file, half=3.6,
        column=gauss(col, s)[4::8, 4::8].T.astype("f2"),                           # [iy, ix]
        midplane=(gauss(mom, 16) / np.maximum(gauss(col, 16), 1e-3))[4::8, 4::8].T.astype("f2"),
    )
near = np.load(near_file)
nc, nz, nhalf = near["column"].astype("f4"), near["midplane"].astype("f4"), float(near["half"])


def sample_near(a, hx, hy):
    m = a.shape[0]
    return nd.map_coordinates(a, [(hy / nhalf + 1) * m / 2 - 0.5, (hx / nhalf + 1) * m / 2 - 0.5], order=1, mode="nearest").astype("f4")


bubbles = json.loads((SRC / "superbubbles.json").read_text())
# the Local Bubble is not one of the 30; without it the camera would sit inside a cloud
LOCAL = dict(id=0, mark=3, shape="cylinder", x=0.03, y=-0.02, z=0.0, a=0.17, b=0.13, c=0.0, pa=70.0)


def carve(hx, hy, wob, fine_wob, lump, fil, dust_h=0.09):
    """Cavity (0..1 of the column removed) and swept-up wall for every real superbubble."""
    zs = np.linspace(-0.26, 0.26, 27)
    prof = np.exp(-0.5 * (zs / dust_h) ** 2)
    prof /= prof.sum()
    cav, core, wall, lift = (np.zeros_like(hx) for _ in range(4))
    for b in [LOCAL, *bubbles]:
        m = max(b["a"], b["b"])
        R = m * 1.7 + 0.25
        iy, ix = np.where((np.abs(hx - b["x"]) < R) & (np.abs(hy - b["y"]) < R))
        if not len(iy):
            continue
        box = (slice(iy.min(), iy.max() + 1), slice(ix.min(), ix.max() + 1))
        phi = np.radians(b["pa"])
        dx, dy = hx[box] - b["x"], hy[box] - b["y"]
        u, v = dx * np.cos(phi) + dy * np.sin(phi), -dx * np.sin(phi) + dy * np.cos(phi)
        # normalised radius in the plane; the edge is frayed (~10% rms) around the fitted
        # ellipse, so the outline isn't a drawn curve but position, size and angle hold
        size = np.sqrt(b["a"] * b["b"])
        e = np.hypot(u / b["a"], v / b["b"]) * (1 + 0.075 * wob[box] + min(0.05, 0.02 / size) * fine_wob[box])
        if b["shape"] == "cylinder" or b["c"] <= 0:
            inside, re = 1 - smooth(0.86, 1.04, e), 1.0
        else:
            inside = np.zeros_like(e)
            for zz, p in zip(zs, prof):
                q = 1 - ((zz + b["pz"] - b["z"]) / b["c"]) ** 2   # layer centred on the local mid-plane
                if q > 0:
                    inside += p * (1 - smooth(0.86, 1.04, e / np.sqrt(q)))
            inside = np.clip(inside, 0, 1) ** 0.6
            re = b["pa_a"] / b["a"]                           # published outline on that mid-plane
        out = (e / re - 1.0) * size * re                          # ~distance outside the edge [kpc]
        lum = lump[box] + 0.35 * np.cos(np.arctan2(v, u) * 2 + b["id"])
        width = 0.028 + 0.05 * smooth(-1.0, 1.8, lum) * min(1.0, 0.5 + size)
        ring = np.exp(-0.5 * ((out - 0.9 * width) / width) ** 2)
        skirt = np.exp(-np.clip(out, 0, 9) / (0.10 + 0.12 * size)) * (out > 0)
        broken = smooth(-1.2, 0.7, lum)
        w = ring * (0.12 + 0.88 * broken) * (0.55 + 1.5 * np.clip(fil[box] + 0.12, 0, 0.5)) + 0.3 * skirt * broken
        wall[box] = np.maximum(wall[box], w * min(1.0, 0.65 + 0.4 * m))
        lift[box] = np.maximum(lift[box], ring * broken * min(1.0, (b["c"] or 0.3) / 0.35))
        cav[box] = np.maximum(cav[box], inside)
        core[box] = np.maximum(core[box], 1 - smooth(0.72, 0.97, e / re))
    keep = (1 - 0.95 * cav) * (1 - 0.85 * core)                   # no wall inside a neighbour
    return cav, wall * keep, lift * keep


def compose(n, half):
    x, y = grid(n, half)
    x, y = x.astype("f4"), y.astype("f4")
    px = 2 * half / n
    r, hx, hy = np.hypot(x, y), x + R_SUN, y
    d = np.hypot(hx, hy)
    # fine domain warp, so the enlarged raster doesn't look like enlarged pixels
    wx, wy = noise(n, 0.5 / px, 3), noise(n, 0.5 / px, 3)
    base = base_field(x + 0.03 * wx, y + 0.03 * wy)
    fil = filaments(x + 0.02 * wy, y + 0.02 * wx)
    plain = base
    w_out = smooth(6.9, 8.4, np.maximum(np.abs(x), np.abs(y)))
    if px < 0.05:
        # the enlarged copies lack small structure: put it back, inside their dust only
        base = base + w_out * fil * 1.1 * smooth(0.06, 0.32, base)
    detail = noise(n, 0.22 / px, 4)
    lump = noise(n, 0.45 / px, 3)

    # near the Sun: keep the filaments, fill the texture's own holes so that only real
    # bubbles are left, and follow the real column on scales above ~250 pc
    s = 0.16 / px
    low = gauss(base, s)
    flat = np.clip(0.36 + (base - low) * 0.7 + np.clip(fil, -0.15, 0.5) * 1.15 + 0.035 * detail, 0, 1)
    real = sample_near(nc, np.clip(hx, -3.5, 3.5), np.clip(hy, -3.5, 3.5))
    real = np.clip(real / np.percentile(nc, 90), 0, 1.6) ** 0.5
    w_near = 1 - smooth(2.5, 3.7, d)
    w_real = 1 - smooth(2.8, 3.5, d)                              # near-dust.npz ends at 3.6 kpc
    flat = flat * (1 + w_real * (np.clip(0.28 + 0.95 * real, 0.34, 1.5) - 1))
    L = base * (1 - w_near) + flat * w_near

    # log density -> dust, 0..1
    # a diffuse carpet wherever there is gas at all, filaments standing on it, holes empty
    dust = 0.2 * smooth(0.03, 0.26, L) + 0.95 * np.clip((L - 0.16) / 0.6, 0, 1.2) ** 1.5
    dust *= 1 + 0.16 * detail * smooth(0.02, 0.3, dust)
    cav, wall, lift = carve(hx, hy, unit(wx + wy + 0.8 * detail), noise(n, 0.09 / px, 3), unit(lump + 0.6 * detail), fil)
    dust = dust * (1 - 0.975 * cav) + wall * (0.95 + 0.2 * detail)
    dust = np.clip(dust, 0, 1.3)

    # star-forming knots: the densest clumps and the outer walls, unevenly switched on
    on = smooth(0.9, 2.2, noise(n, 0.45 / px, 3) + 0.8 * detail)
    clump = smooth(0.6, 1.1, dust) * on
    heat = np.clip(gauss(clump, 0.01 / px) * 1.1 + gauss(clump, 0.05 / px) * 0.45, 0, 1)

    # vertical structure: mid-plane height [kpc] and half-thickness [kpc]
    wave = 0.022 * noise(n, 2.6 / px, 2) * smooth(1.5, 5, r) + 0.09 * smooth(11, 26, r) * np.sin(np.arctan2(y, x) + 0.6)
    zreal = np.clip(sample_near(nz, np.clip(hx, -3.5, 3.5), np.clip(hy, -3.5, 3.5)), -0.13, 0.13)
    z0 = wave * (1 - w_real) + zreal * w_real
    rim = np.clip(gauss(dust, 0.03 / px) - gauss(dust, 0.14 / px), 0, 0.5) * 2     # edges of any cavity
    h = 0.026 + 0.05 * np.maximum(rim, lift) + 0.03 * smooth(9, 18, r) + 0.08 * smooth(18, 40, r)
    h *= 0.45 + 0.55 * smooth(0.3, 3.0, r)
    return dict(dust=dust, heat=heat, z0=z0, h=h, cav=cav, r=r, plain=plain, w_out=w_out * (1 - w_near))


def save_grey(a, name, q):
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype("u1")).save(OUT / name, quality=q, method=6)


OUT.mkdir(parents=True, exist_ok=True)
inner, outer = compose(N, HALF), compose(NO, HALF_O)
enc = lambda f: np.sqrt(np.clip(f["dust"] / 1.3, 0, 1))
save_grey(enc(inner), "dust-inner.webp", 80)
save_grey(enc(outer), "dust-outer.webp", 78)
# the optical strands: three decks one below the other, their densities and their heights
deep, high = lanes(inner["dust"], inner["plain"], inner["w_out"], inner["cav"], 2 * HALF / N)
fit = lambda a, m: np.asarray(Image.fromarray(a.astype("f4")).resize((m, m), Image.BOX))
save_grey(np.sqrt(np.concatenate([fit(a, NL) for a in deep], 0)), "dust-lanes.webp", 82)
save_grey(np.concatenate([fit(a, NZ) for a in high], 0) / LANES_Z + 0.5, "dust-lanes-z.webp", 90)
# low-frequency companions, one grey strip: heat | mid-plane | thickness, 1024 px each
M = 1024
strip = [np.sqrt(inner["heat"]), inner["z0"] / 0.32 + 0.5, inner["h"] / 0.2]
strip = [np.asarray(Image.fromarray(a.astype("f4")).resize((M, M), Image.BOX)) for a in strip]
save_grey(np.concatenate(strip, 0), "dust-aux.webp", 86)

# clusters: where the young stars and HII regions sit (x, y, weight), on the densest knots
p = inner["heat"].astype("f8") * np.exp(-inner["r"] / 7) * (inner["r"] > 1.2) * (inner["r"] < 14.5)
pick = RNG.choice(p.size, 900, replace=False, p=(p / p.sum()).ravel())
X, Y = grid(N, HALF)
cl = np.stack([X.ravel()[pick], Y.ravel()[pick], RNG.pareto(1.6, 900).clip(0, 9) + 0.4], 1)
json.dump(dict(
    half=HALF, halfOuter=HALF_O, dustMax=1.3, zRange=0.32, hMax=0.2,
    lanesZ=LANES_Z, decks=[k["z"] for k in DECKS],
    clusters=[[round(float(v), 3) for v in c] for c in cl],
), open(OUT / "dust.json", "w"), separators=(",", ":"))

for f in sorted(OUT.iterdir()):
    print(f"{f.name:18s} {f.stat().st_size / 1024:8.0f} KB")
if args.preview:
    d = Path(args.preview); d.mkdir(parents=True, exist_ok=True)
    im = lambda a, hi: Image.fromarray((np.clip(a / hi, 0, 1) * 255).astype("u1")[::-1])
    im(inner["dust"], 1.1).save(d / "bake-inner.png")
    im(outer["dust"], 1.1).save(d / "bake-outer.png")
    Image.merge("RGB", [im(a, 1) for a in deep]).save(d / "bake-lanes.png")
    im(inner["heat"], 1).resize((768, 768)).save(d / "bake-heat.png")
    c = int((HALF - R_SUN) / (2 * HALF) * N); w = int(4 / (2 * HALF) * N)
    im(inner["dust"], 1.1).crop((c - w, N // 2 - w, c + w, N // 2 + w)).resize((1100, 1100), Image.LANCZOS).save(d / "bake-near.png")
