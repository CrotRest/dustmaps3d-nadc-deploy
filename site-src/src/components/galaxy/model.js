// Procedural Milky Way used by the page background. Units are kpc and seconds.
// The disk lies in the XZ plane with +Y towards the North Galactic Pole, so the
// galaxy turns clockwise seen from above, like the real one. Every star sits on
// a circular orbit whose angular speed falls with radius (differential
// rotation); the bar and the spiral arms turn rigidly together at the bar's
// pattern speed, so stars, gas and dust light up as they drift through the arms
// instead of the arms winding up.
//
// The bar follows the measured Milky Way: long-bar half-length 5.0 kpc at ~29°
// from the Sun–GC line, near end at positive l, thin (scale height ~180 pc), with
// a boxy/peanut bulge of ~2 kpc half-length inside it (axis ratios ~1:0.5:0.4).
// It turns as a solid body at Ωp ≈ 40 km/s/kpc, faster than the Sun's ~29, which
// puts corotation at ~6 kpc (Wegg+2015, Portail+2017, Sanders+2019). Dust has been
// cleared out of the bar region in the optical.
//
// This file holds the kinematics and the resolved stars. The diffuse starlight and the
// dust, in the optical and in the infrared, are fields (field.js) marched by volume.js.

export const R_SUN = 8.2;
export const R_DISK = 15;
export const ARM_K = 3.3; // 1 / tan(pitch ≈ 17°), a little more open than the real arms so they read as spirals
export const BAR_ANGLE = (29 * Math.PI) / 180;
export const BAR_HALF = 5.0;
// the two main arms leave from the bar ends
export const ARM_R_REF = BAR_HALF * Math.exp(BAR_ANGLE / ARM_K);

/** Angular speed of a circular orbit: rising-then-flat rotation curve, 0.010 rad/s at the Sun. */
export const omegaAt = (r) => (0.082 * (1 - Math.exp(-Math.max(r, 0.05) / 1.2))) / Math.max(r, 0.05);
export const SUN_OMEGA = omegaAt(R_SUN);
/** Bar (and arm) pattern speed: corotation at 6 kpc, i.e. ~1.35× the Sun's angular speed. */
export const PATTERN_SPEED = omegaAt(6.0);
export const SUN_THETA0 = 0;

/** Sun position at time t, plus the Galactic basis at the Sun (x → GC, y → rotation, z → NGP). */
export function sunFrame(t, out = {}) {
  const th = SUN_THETA0 + SUN_OMEGA * t;
  const c = Math.cos(th);
  const s = Math.sin(th);
  out.sun = [R_SUN * c, 0, R_SUN * s];
  out.rhat = [c, 0, s]; // GC → Sun
  out.that = [-s, 0, c]; // direction of rotation (l = 90°)
  out.up = [0, 1, 0]; // NGP
  return out;
}

/** World-space unit vector of Galactic (l, b) seen from the Sun at time t. */
export function galDir(l, b, frame) {
  const L = (l * Math.PI) / 180;
  const B = (b * Math.PI) / 180;
  const cx = Math.cos(B) * Math.cos(L);
  const cy = Math.cos(B) * Math.sin(L);
  const cz = Math.sin(B);
  return [
    -frame.rhat[0] * cx + frame.that[0] * cy,
    cz,
    -frame.rhat[2] * cx + frame.that[2] * cy,
  ];
}

function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.gauss = () => {
    const u = Math.max(next(), 1e-9);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
  };
  return next;
}

const lerp = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Exponential-disk radius sample, truncated to [rmin, rmax]. */
function expRadius(rand, scale, rmin, rmax) {
  for (;;) {
    // area-weighted exponential disk: p(r) ∝ r e^{-r/h} = Gamma(2, h)
    const r = -scale * Math.log(Math.max(rand() * rand(), 1e-12));
    if (r >= rmin && r <= rmax) return r;
  }
}

/** Instance data of one star layer: position (3 floats), colour + seed (4 bytes), flux. */
class Layer {
  constructor(n) {
    this.n = n;
    this.i = 0;
    this.pos = new Float32Array(n * 3); // orbit: (r, height, θ0) · Sun frame: (x, height, y) · bar/sky: (x, y, z)
    this.col = new Uint8Array(n * 4);
    this.flux = new Float32Array(n);
  }

  push(a, b, c, rgb, flux, seed) {
    const i = this.i++;
    this.pos[i * 3] = a;
    this.pos[i * 3 + 1] = b;
    this.pos[i * 3 + 2] = c;
    this.col[i * 4] = rgb[0] * 255;
    this.col[i * 4 + 1] = rgb[1] * 255;
    this.col[i * 4 + 2] = rgb[2] * 255;
    this.col[i * 4 + 3] = seed * 255;
    this.flux[i] = flux;
  }

  get full() {
    return this.i >= this.n;
  }
}

// Star colours, linear light. Most resolved stars are giants (orange) or hot young ones (blue).
const RED = [1, 0.36, 0.12];
const ORANGE = [1, 0.56, 0.25];
const YELLOW = [1, 0.78, 0.5];
const WHITE = [1, 0.95, 0.9];
const BLUE = [0.55, 0.72, 1];
const HOT = [0.34, 0.52, 1];

/** Power-law brightness, N(>F) ∝ F^-slope: a few bright stars over a sea of faint ones. */
const powerLaw = (rand, slope, max) => Math.min(max, Math.pow(Math.max(rand(), 1e-7), -1 / slope));

const LAYERS = {
  // far background stars
  sky(L, rand) {
    while (!L.full) {
      const u = rand() * 2 - 1;
      const ph = rand() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const t = rand();
      const rgb = t < 0.25 ? mix3(ORANGE, YELLOW, rand()) : t < 0.6 ? mix3(YELLOW, WHITE, rand()) : mix3(WHITE, BLUE, rand());
      L.push(600 * s * Math.cos(ph), 600 * u, 600 * s * Math.sin(ph), rgb, 0.05 * powerLaw(rand, 1.15, 60), rand());
    }
  },
  // the Milky Way's own stars as seen from inside, at infinity: only while the camera
  // stands at the Sun (02, 04, 05). The dust in front of them comes from the volume.
  band(L, rand) {
    while (!L.full) {
      const lon = rand() * Math.PI * 2;
      const wide = rand() < 0.3;
      const lat = (rand.gauss() * (wide ? 22 : 7) * Math.PI) / 180;
      const t = rand();
      const rgb = t < 0.35 ? mix3(ORANGE, YELLOW, rand()) : t < 0.7 ? mix3(YELLOW, WHITE, rand()) : mix3(WHITE, HOT, rand());
      L.push(600 * Math.cos(lat) * Math.cos(lon), 600 * Math.sin(lat), 600 * Math.cos(lat) * Math.sin(lon), rgb, 0.035 * powerLaw(rand, 1.2, 70), rand());
    }
  },
  // old disk stars, resolved ones only
  disk(L, rand) {
    while (!L.full) {
      const r = expRadius(rand, 3.4, 0.8, 16.8);
      const y = rand.gauss() * (0.1 + 0.012 * r);
      const t = rand();
      const rgb = t < 0.12 ? RED : t < 0.5 ? mix3(ORANGE, YELLOW, rand()) : t < 0.85 ? mix3(YELLOW, WHITE, rand()) : mix3(WHITE, BLUE, rand());
      L.push(r, y, rand() * Math.PI * 2, rgb, 0.03 * powerLaw(rand, 1.35, 60), rand());
    }
  },
  // young stars strewn along the arms in loose associations; they shine as the arm passes
  young(L, rand) {
    while (!L.full) {
      const r0 = expRadius(rand, 4.4, 4.6, 16);
      const th0 = rand() * Math.PI * 2;
      const x0 = r0 * Math.cos(th0);
      const z0 = r0 * Math.sin(th0);
      const k = 3 + Math.floor(Math.pow(rand(), 2) * 60);
      const spread = 0.05 + rand() * 0.3;
      for (let j = 0; j < k && !L.full; j++) {
        const x = x0 + rand.gauss() * spread;
        const z = z0 + rand.gauss() * spread;
        const rgb = rand() < 0.05 ? RED : rand() < 0.75 ? mix3(HOT, BLUE, rand()) : mix3(BLUE, WHITE, rand());
        L.push(Math.hypot(x, z), rand.gauss() * 0.045, Math.atan2(z, x), rgb, 0.045 * powerLaw(rand, 1.15, 90), rand());
      }
    }
  },
  // clusters on the star-forming knots of the dust maps, so blue stars, pink gas and the
  // infrared hot spots all sit in the same places
  cluster(L, rand, clusters) {
    const total = clusters.reduce((s, c) => s + c[2], 0);
    for (const [x, y, w] of clusters) {
      const k = Math.ceil((w / total) * L.n);
      const spread = 0.02 + 0.03 * Math.sqrt(w) + rand() * 0.05;
      for (let j = 0; j < k && !L.full; j++) {
        // a tight core in a loose halo
        const f = spread * (rand() < 0.35 ? 0.45 : 1.6);
        const rgb = rand() < 0.06 ? RED : mix3(HOT, WHITE, Math.pow(rand(), 1.6));
        L.push(x + rand.gauss() * f, rand.gauss() * f * 0.6, y + rand.gauss() * f, rgb, 0.06 * powerLaw(rand, 1.05, 120), rand());
      }
    }
    L.n = L.i;
  },
  // glowing hydrogen round the clusters: soft discs with a real size (flux = radius, kpc)
  hii(L, rand, clusters) {
    const per = L.n / clusters.length;
    for (const [x, y, w] of clusters) {
      const k = Math.max(1, Math.round(per * (0.4 + 0.6 * rand())));
      const R = 0.03 + 0.035 * Math.sqrt(w);
      for (let j = 0; j < k && !L.full; j++) {
        L.push(x + rand.gauss() * R, rand.gauss() * 0.02, y + rand.gauss() * R, mix3([1, 0.09, 0.2], [1, 0.3, 0.42], rand()), R * (0.35 + rand() * 0.95), rand());
      }
    }
    L.n = L.i;
  },
  // the long bar and the boxy/peanut bulge (turn with the pattern)
  bulge(L, rand) {
    const cb = Math.cos(BAR_ANGLE);
    const sb = Math.sin(BAR_ANGLE);
    const endFall = 1 - Math.exp(-BAR_HALF / 1.9);
    while (!L.full) {
      const pick = rand();
      let x;
      let y; // vertical
      let z; // in-plane, across the bar
      if (pick < 0.6) {
        // thin long bar: exponential along its length, cut at 5 kpc; 30% in the superthin layer
        x = (rand() < 0.5 ? -1 : 1) * -1.9 * Math.log(1 - rand() * endFall);
        const f = Math.abs(x) / BAR_HALF;
        z = rand.gauss() * 0.5 * (1 - 0.35 * f);
        y = rand.gauss() * (rand() < 0.3 ? 0.045 : 0.16) * (1 - 0.3 * f);
      } else {
        // boxy/peanut bulge, ~2 kpc half-length, 1 : 0.5 : 0.4; thicker towards its ends (the X shape)
        x = rand.gauss() * 0.9;
        const f = Math.min(1, Math.abs(x) / 1.2);
        z = rand.gauss() * 0.45;
        y = rand.gauss() * (0.24 + 0.14 * f);
      }
      const t = rand();
      const rgb = t < 0.2 ? RED : t < 0.65 ? mix3(ORANGE, YELLOW, rand()) : mix3(YELLOW, WHITE, rand());
      L.push(x * cb - z * sb, y, x * sb + z * cb, rgb, 0.04 * powerLaw(rand, 1.4, 50), rand());
    }
  },
};

/** Desktop star counts at quality 1. */
export const STAR_COUNTS = { sky: 9000, band: 80000, disk: 210000, young: 170000, cluster: 80000, hii: 4200, bulge: 95000 };

function shuffle(L, rand) {
  const swap = (a, w, i, j) => {
    for (let k = 0; k < w; k++) [a[i * w + k], a[j * w + k]] = [a[j * w + k], a[i * w + k]];
  };
  for (let i = L.i - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    swap(L.pos, 3, i, j);
    swap(L.col, 4, i, j);
    swap(L.flux, 1, i, j);
  }
}

/** Build one star layer; `q` scales its size. Layers have random streams of their own. */
export function buildLayer(key, q, clusters) {
  const n = Math.max(key === 'hii' ? 900 : 400, Math.round(STAR_COUNTS[key] * (key === 'hii' || key === 'sky' ? Math.max(q, 0.5) : q)));
  const L = new Layer(n);
  const rand = rng(20250701 + Object.keys(LAYERS).indexOf(key) * 101);
  LAYERS[key](L, rand, clusters);
  // these are written group by group; mixed, a slow device that draws only the first part of
  // the list thins every cluster instead of losing some of them
  if (key === 'cluster' || key === 'young') shuffle(L, rand);
  return L;
}
