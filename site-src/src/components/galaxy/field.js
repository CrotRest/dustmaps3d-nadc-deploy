// The galaxy's gas and light as GPU-readable fields, shared by the volume and the stars.
//
// Dust comes from the maps baked by scripts/build-galaxy-dust.py (real superbubbles near
// the Sun, simulated gas elsewhere). They are fixed in the frame that turns with the Sun,
// so the real bubbles always sit where they are measured to be. The spiral arms and the bar
// are analytic and turn with the pattern speed; dust shows in the optical as it passes
// through them.
import { ClampToEdgeWrapping, Data3DTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RGBAFormat, RGFormat, RedFormat, RepeatWrapping, UnsignedByteType, Vector2, Vector4 } from 'three/webgpu';
import { Fn, float, texture, texture3D, uniform, vec2, vec3 } from 'three/tsl';
import { ARM_K, ARM_R_REF, BAR_ANGLE, PATTERN_SPEED } from './model.js';

const DIR = `${import.meta.env.BASE_URL}galaxy/`;
const ARM_HALF = 17.5;

function greyTexture(data, w, h, format = RedFormat) {
  const tex = new DataTexture(data, w, h, format, UnsignedByteType);
  tex.colorSpace = NoColorSpace;
  tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 1;
  tex.needsUpdate = true;
  return tex;
}

/** One dropped request must not cost the page its galaxy, so try three times. */
async function get(name) {
  for (let tries = 1; ; tries++) {
    try {
      const r = await fetch(`${DIR}${name}`);
      if (!r.ok) throw new Error(`${name}: ${r.status}`);
      return r;
    } catch (err) {
      if (tries === 3) throw err;
      await new Promise((done) => setTimeout(done, 700 * tries));
    }
  }
}

async function decode(name) {
  const r = await get(name);
  const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  bmp.close?.();
  const px = ctx.getImageData(0, 0, c.width, c.height).data;
  const out = new Uint8Array(c.width * c.height);
  for (let i = 0; i < out.length; i++) out[i] = px[i * 4];
  return { data: out, w: c.width, h: c.height };
}

/** Three grey maps baked one below the other → the R, G and B of one texture. */
function stacked({ data, w }) {
  const n = w * w;
  const px = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    px[i * 4] = data[i];
    px[i * 4 + 1] = data[n + i];
    px[i * 4 + 2] = data[2 * n + i];
    px[i * 4 + 3] = 255;
  }
  return greyTexture(px, w, w, RGBAFormat);
}

/** Tileable 64³ noise: R smooth billows, G finer wisps. */
function noiseTexture() {
  const N = 64;
  let seed = 7;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const octave = (m) => {
    const g = Float32Array.from({ length: m * m * m }, rnd);
    const out = new Float32Array(N * N * N);
    const idx = new Int32Array(N);
    const idx1 = new Int32Array(N);
    const w = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const x = (i / N) * m;
      idx[i] = Math.floor(x);
      idx1[i] = (idx[i] + 1) % m;
      const f = x - idx[i];
      w[i] = f * f * (3 - 2 * f);
    }
    for (let z = 0, o = 0; z < N; z++) {
      const z0 = idx[z] * m * m;
      const z1 = idx1[z] * m * m;
      for (let y = 0; y < N; y++) {
        const y0 = idx[y] * m;
        const y1 = idx1[y] * m;
        for (let x = 0; x < N; x++, o++) {
          const x0 = idx[x];
          const x1 = idx1[x];
          const a = w[x];
          const c00 = g[z0 + y0 + x0] * (1 - a) + g[z0 + y0 + x1] * a;
          const c10 = g[z0 + y1 + x0] * (1 - a) + g[z0 + y1 + x1] * a;
          const c01 = g[z1 + y0 + x0] * (1 - a) + g[z1 + y0 + x1] * a;
          const c11 = g[z1 + y1 + x0] * (1 - a) + g[z1 + y1 + x1] * a;
          const c0 = c00 * (1 - w[y]) + c10 * w[y];
          const c1 = c01 * (1 - w[y]) + c11 * w[y];
          out[o] = c0 * (1 - w[z]) + c1 * w[z];
        }
      }
    }
    return out;
  };
  const o = [4, 8, 16, 32].map(octave);
  const data = new Uint8Array(N * N * N * 2);
  for (let i = 0; i < N * N * N; i++) {
    const soft = o[0][i] * 0.5 + o[1][i] * 0.3 + o[2][i] * 0.2;
    // ridged: thin bright creases, reads as wisps
    const ridge = 1 - Math.abs(o[1][i] * 2 - 1) * 0.45 - Math.abs(o[2][i] * 2 - 1) * 0.35 - Math.abs(o[3][i] * 2 - 1) * 0.2;
    data[i * 2] = Math.max(0, Math.min(255, (soft - 0.5) * 2.1 * 127 + 128));
    data[i * 2 + 1] = Math.max(0, Math.min(255, (ridge - 0.12) * 1.3 * 255));
  }
  const tex = new Data3DTexture(data, N, N, N);
  tex.format = RGFormat;
  tex.type = UnsignedByteType;
  tex.wrapS = tex.wrapT = tex.wrapR = RepeatWrapping;
  tex.magFilter = tex.minFilter = LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

/** Smooth 2-D value noise, mean 0.5, features of ~1 kpc and smaller. */
function patchNoise() {
  let seed = 11;
  const g = Float32Array.from({ length: 4096 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  });
  const at = (x, y) => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const u = x - i;
    const v = y - j;
    const a = u * u * (3 - 2 * u);
    const b = v * v * (3 - 2 * v);
    const h = (p, q) => g[(p & 63) + (q & 63) * 64];
    return (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) + (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b;
  };
  return (x, y) => at(x * 0.85, y * 0.85) * 0.5 + at(x * 1.7 + 9, y * 1.7) * 0.3 + at(x * 3.4, y * 3.4 + 5) * 0.2;
}

/** Spiral arms in the pattern frame: R starlight, G dust (leading edge), B young stars,
 *  A patchiness of that light. */
function armTexture() {
  const N = 512;
  const data = new Uint8Array(N * N * 4);
  const patch = patchNoise();
  const sm = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const weight = (r, ang, shift, sharp) => {
    const psi = ang + ARM_K * Math.log(Math.max(r, 0.3) / ARM_R_REF) + shift;
    const w2 = Math.exp((Math.cos(2 * psi) - 1) * sharp);
    const w4 = Math.exp((Math.cos(4 * psi + 1.1) - 1) * sharp * 1.6) * 0.5;
    return Math.max(w2, w4) * sm(4.4, 5.6, r) * (1 - sm(13.5, 17, r)); // arms start at the bar ends (5 kpc)
  };
  for (let j = 0, o = 0; j < N; j++) {
    for (let i = 0; i < N; i++, o += 4) {
      const x = (((i + 0.5) / N) * 2 - 1) * ARM_HALF;
      const z = (((j + 0.5) / N) * 2 - 1) * ARM_HALF;
      const r = Math.hypot(x, z);
      const ang = Math.atan2(z, x);
      // a slow wander off the perfect logarithmic spiral, so the arms look grown, not drawn
      const wob = 0.1 * Math.sin(3 * ang + r * 1.1) + 0.07 * Math.sin(7 * ang - r * 0.9 + 1.3);
      data[o] = 255 * weight(r, ang, wob, 2.2);
      data[o + 1] = 255 * weight(r, ang, wob - 0.22, 2.0);
      data[o + 2] = 255 * weight(r, ang, wob, 3.6);
      data[o + 3] = Math.max(0, Math.min(255, (patch(x, z) - 0.5) * 2.1 * 127 + 128));
    }
  }
  return greyTexture(data, N, N, RGBAFormat);
}

/** Load the baked maps; resolves to the field object used by volume.js and stars.js. */
export async function loadField() {
  const [meta, inner, outer, aux, lanes, lanesZ] = await Promise.all([
    get('dust.json').then((r) => r.json()),
    decode('dust-inner.webp'),
    decode('dust-outer.webp'),
    decode('dust-aux.webp'),
    decode('dust-lanes.webp'),
    decode('dust-lanes-z.webp'),
  ]);
  const tInner = greyTexture(inner.data, inner.w, inner.h);
  const tOuter = greyTexture(outer.data, outer.w, outer.h);
  const tAux = stacked(aux);
  const tLanes = stacked(lanes);
  const tLanesZ = stacked(lanesZ);
  const tArms = armTexture();
  const tNoise = noiseTexture();

  // cos/sin of the Sun's angle, and of the pattern's
  const uSun = uniform(new Vector2(1, 0));
  const uPat = uniform(new Vector4(1, 0, 1, 0));
  const texel = (2 * meta.half) / inner.w;
  const texelO = (2 * meta.halfOuter) / outer.w;
  const texelL = (2 * meta.half) / lanes.w;

  /** World position → face-on map coordinates (x: Sun → GC, y: l = 90°), kpc. */
  const toMap = Fn(([p]) => vec2(p.x.mul(uSun.x).add(p.z.mul(uSun.y)).negate(), p.z.mul(uSun.x).sub(p.x.mul(uSun.y))));

  return {
    meta,
    toMap,
    /** Dust amount (0 … ~1.3) in the inner map; `foot` = sampling footprint in kpc. */
    dustInner: (m, foot) => {
      const v = texture(tInner, m.div(2 * meta.half).add(0.5)).level(foot.div(texel).max(1).log2()).r;
      return v.mul(v).mul(meta.dustMax);
    },
    dustOuter: (m, foot) => {
      const v = texture(tOuter, m.div(2 * meta.halfOuter).add(0.5)).level(foot.div(texelO).max(1).log2()).r;
      return v.mul(v).mul(meta.dustMax);
    },
    /** The optical view's dust lanes on their three decks: how dense (0 … 1) … */
    lanes: (m, foot) => {
      const v = texture(tLanes, m.div(2 * meta.half).add(0.5)).level(foot.div(texelL).max(1).log2()).rgb;
      return v.mul(v);
    },
    /** … and at what height [kpc]. */
    lanesZ: (m) => texture(tLanesZ, m.div(2 * meta.half).add(0.5)).level(float(0)).rgb.sub(0.5).mul(meta.lanesZ),
    /** x star-forming heat, y mid-plane height [kpc], z half-thickness [kpc]. */
    aux: (m) => {
      const v = texture(tAux, m.div(2 * meta.half).add(0.5)).level(float(0));
      return vec3(v.r.mul(v.r), v.g.sub(0.5).mul(meta.zRange), v.b.mul(meta.hMax));
    },
    /** r starlight, g dust, b young stars: how much of a spiral arm passes through p;
     *  a: patchiness, 0 … 1. */
    arms: (p) => {
      const q = vec2(p.x.mul(uPat.x).add(p.z.mul(uPat.y)), p.z.mul(uPat.x).sub(p.x.mul(uPat.y)));
      return texture(tArms, q.div(2 * ARM_HALF).add(0.5)).level(float(0));
    },
    /** Coordinates along / across the bar. */
    toBar: (p) => vec2(p.x.mul(uPat.z).add(p.z.mul(uPat.w)), p.z.mul(uPat.z).sub(p.x.mul(uPat.w))),
    noise: (p) => texture3D(tNoise, p).level(float(0)).rg,
    setTime(t, sunAngle) {
      uSun.value.set(Math.cos(sunAngle), Math.sin(sunAngle));
      const a = PATTERN_SPEED * t;
      uPat.value.set(Math.cos(a), Math.sin(a), Math.cos(a + BAR_ANGLE), Math.sin(a + BAR_ANGLE));
    },
    uSun,
    uPat,
    dispose() {
      [tInner, tOuter, tAux, tLanes, tLanesZ, tArms, tNoise].forEach((t) => t.dispose());
    },
  };
}
