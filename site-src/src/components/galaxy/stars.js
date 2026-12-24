// The resolved stars: up to a million instanced quads, each drawn as a point-spread
// function of a few pixels. A star looks up the dust the volume pass found on its pixel
// (total optical depth, where along the ray it lies) and is dimmed and reddened by the
// share in front of it.
import { AddEquation, CustomBlending, InstancedBufferAttribute, InstancedBufferGeometry, BufferAttribute, Mesh, NodeMaterial, OneFactor } from 'three/webgpu';
import { Fn, If, abs, attribute, cameraProjectionMatrix, cameraViewMatrix, exp, float, log2, max, min, mix, positionGeometry, sin, smoothstep, sqrt, step, texture, varyingProperty, vec2, vec3, vec4 } from 'three/tsl';
import { EXT_BAND, EXT_IR, EXT_OPT } from './volume.js';
import { buildLayer } from './model.js';

// where: how a layer moves · arm: how strongly the spiral arms light it up · gain: overall
// brightness · ir: its colour and weight right of the infrared line
export const STAR_LAYERS = [
  { key: 'sky', where: 'sky', gain: 1, twinkle: 0.5, ir: [0.6, 0.78, 1], irGain: 0.9, spikes: true },
  { key: 'band', where: 'sky', gain: 1, twinkle: 0.3, ir: [0.6, 0.78, 1], irGain: 0.6 },
  { key: 'disk', where: 'orbit', gain: 1, arm: 0.35, ir: [0.42, 0.62, 1], irGain: 0.9 },
  { key: 'bulge', where: 'bar', gain: 0.8, arm: 0, ir: [0.92, 0.86, 0.94], irGain: 0.5 },
  { key: 'young', where: 'orbit', gain: 1.25, arm: 1, ir: [0.4, 0.6, 1], irGain: 0.35 },
  { key: 'hii', where: 'sun', gain: 0.5, arm: 0.9, ir: [1, 0.5, 0.1], irGain: 1, soft: true },
  { key: 'cluster', where: 'sun', gain: 1.4, arm: 0.85, ir: [1, 0.72, 0.34], irGain: 0.8 },
];

const corner = new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3);

function material(cfg, field, U, volume) {
  const mat = new NodeMaterial();
  mat.name = `galaxy-stars-${cfg.key}`;
  mat.transparent = true;
  mat.depthTest = mat.depthWrite = false;
  mat.blending = CustomBlending;
  mat.blendEquation = AddEquation;
  mat.blendSrc = mat.blendDst = OneFactor;

  const vCol = varyingProperty('vec3', 'vStarCol');
  const vSpike = varyingProperty('float', 'vStarSpike');
  const vCorner = varyingProperty('vec2', 'vStarCorner');

  mat.vertexNode = Fn(() => {
    const a = attribute('iPos', 'vec3').toVar();
    const c = attribute('iCol', 'vec4').toVar();
    const F = attribute('iFlux', 'float').toVar();
    const seed = c.a;

    let p;
    if (cfg.where === 'orbit') {
      // ω(r): the same rotation curve as omegaAt() in model.js
      const r = max(a.x, 0.05);
      const om = float(0.082).mul(float(1).sub(exp(r.div(-1.2)))).div(r);
      const th = a.z.add(om.mul(U.time));
      p = vec3(a.x.mul(th.cos()), a.y, a.x.mul(th.sin()));
    } else if (cfg.where === 'sun') {
      // map coordinates (x: Sun → GC, y: l = 90°) → world
      p = vec3(a.x.negate().mul(field.uSun.x).sub(a.z.mul(field.uSun.y)), a.y, a.x.negate().mul(field.uSun.y).add(a.z.mul(field.uSun.x)));
    } else if (cfg.where === 'bar') {
      p = vec3(a.x.mul(field.uPat.x).sub(a.z.mul(field.uPat.y)), a.y, a.x.mul(field.uPat.y).add(a.z.mul(field.uPat.x)));
    } else {
      p = a;
    }
    p = p.toVar();

    const mv = cameraViewMatrix.mul(vec4(p, 1)).toVar();
    const dist = mv.z.negate().toVar();
    const clip = cameraProjectionMatrix.mul(mv).toVar();
    const uv = vec2(clip.x.div(clip.w).mul(0.5).add(0.5), float(0.5).sub(clip.y.div(clip.w).mul(0.5))).toVar();
    // off screen: nothing to look up, nothing to draw
    const out = vec4(2, 2, 2, 1).toVar();
    const margin = clip.w.mul(1.06).add(cfg.soft ? 0.12 : 0);
    If(dist.greaterThan(0.02).and(abs(clip.x).lessThan(margin)).and(abs(clip.y).lessThan(margin)), () => {
      const ir = step(0.5, U.irAt(uv.x)).toVar();

      // dust in front of the star
      const tau = texture(volume.light, uv).level(float(0)).a.toVar();
      const dep = texture(volume.depth, uv).level(float(0)).rg.toVar();
      let front;
      if (cfg.where === 'sky') front = cfg.key === 'band' ? mix(float(0.15), float(1), seed) : float(1);
      else front = float(1).div(exp(dist.sub(dep.x).div(dep.y.max(0.03)).mul(-1.8)).add(1));
      const ext = mix(mix(vec3(...EXT_OPT), vec3(...EXT_BAND), U.inside), vec3(...EXT_IR), ir);
      const T = exp(ext.mul(tau).mul(front).negate());

      const col = mix(c.rgb, vec3(...cfg.ir), ir.mul(cfg.key === 'cluster' || cfg.soft ? 1 : 0.8)).toVar();
      let gain = mix(float(cfg.gain), float(cfg.gain * cfg.irGain), ir).toVar();
      if (cfg.arm) gain = gain.mul(mix(float(1), min(field.arms(p).b.mul(1.3), 1.4), mix(float(cfg.arm), float(cfg.arm * 0.5), ir)));
      if (cfg.twinkle) gain = gain.mul(float(1).sub(float(cfg.twinkle).mul(sin(U.time.mul(seed.mul(1.7).add(0.6)).add(seed.mul(40))).mul(0.5).add(0.5))));

      const px = float(0).toVar(); // radius on screen, drawing-buffer px
      const lum = float(0).toVar();
      if (cfg.soft) {
        px.assign(F.mul(U.pxPerUnit).div(dist.max(0.05)).clamp(U.dpr.mul(1.5), U.dpr.mul(70)));
        lum.assign(gain.mul(U.bright).mul(0.55).mul(smoothstep(0.3, 1.6, dist)));
      } else {
        // inverse-square with a soft knee, so near shots don't blow out; the PSF grows a
        // little with brightness, as on a photograph
        const near = cfg.where === 'sky' ? float(1) : float(300).div(dist.mul(dist).add(18)).pow(0.66).mul(1.25);
        const f = F.mul(gain).mul(near).mul(mix(U.bright, float(1), cfg.key === 'sky' ? 0.7 : 0)).mul(cfg.key === 'band' ? U.band : 1).mul(U.starGain).toVar();
        px.assign(U.dpr.mul(log2(f.mul(1.5).add(1)).mul(0.75).add(1.15)).min(U.dpr.mul(6.5)));
        lum.assign(f.div(px.div(U.dpr).mul(0.42).pow(1.35)).min(5));
        if (cfg.where !== 'sky') lum.mulAssign(smoothstep(0.12, 0.5, dist));
      }
      const spike = cfg.spikes ? smoothstep(2.0, 3.0, lum) : float(0);
      if (cfg.spikes) px.mulAssign(spike.mul(3.2).add(1));

      vCol.assign(col.mul(T).mul(lum));
      vSpike.assign(spike);
      vCorner.assign(positionGeometry.xy);
      // too faint to see: dropped before it costs any pixels
      If(lum.mul(max(T.r, T.g)).greaterThan(0.0025), () => {
        out.assign(vec4(clip.xy.add(positionGeometry.xy.mul(px).div(U.res).mul(2).mul(clip.w)), clip.w.mul(0.5), clip.w));
      });
    });
    return out;
  })();

  mat.fragmentNode = Fn(() => {
    const q = vCorner;
    const d2 = q.dot(q);
    const edge = float(1).sub(d2).max(0);
    let fall;
    if (cfg.soft) {
      fall = exp(d2.mul(-2.6)).mul(edge);
    } else {
      fall = exp(d2.mul(-6)).add(exp(d2.mul(-1.8)).mul(0.12)).mul(edge);
      if (cfg.spikes) {
        // the few brightest foreground stars carry a telescope's cross
        const s = exp(d2.mul(-75)).add(exp(d2.mul(-9)).mul(0.05));
        const arm = exp(abs(q.x).mul(-46)).mul(exp(abs(q.y).mul(-4.2))).add(exp(abs(q.y).mul(-46)).mul(exp(abs(q.x).mul(-4.2))));
        fall = mix(fall, s.add(arm.mul(0.42)).mul(sqrt(edge)), vSpike);
      }
    }
    return vec4(vCol.mul(fall), 1);
  })();
  return mat;
}

/** Add the star layers to `scene`, one per task slice so the page stays responsive. */
export async function createStars(scene, field, U, volume, q, breathe) {
  const layers = [];
  for (const cfg of STAR_LAYERS) {
    const L = buildLayer(cfg.key, q, field.meta.clusters);
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', corner);
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('iPos', new InstancedBufferAttribute(L.pos, 3));
    g.setAttribute('iCol', new InstancedBufferAttribute(L.col, 4, true));
    g.setAttribute('iFlux', new InstancedBufferAttribute(L.flux, 1));
    g.instanceCount = L.i;
    const mesh = new Mesh(g, material(cfg, field, U, volume));
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    scene.add(mesh);
    layers.push({ key: cfg.key, mesh, n: L.i });
    await breathe();
  }
  return {
    byKey: Object.fromEntries(layers.map((l) => [l.key, l.mesh])),
    count: layers.reduce((s, l) => s + l.n, 0),
    /** Draw only this share of every layer (slow devices). */
    setFraction(f) {
      layers.forEach((l) => (l.mesh.geometry.instanceCount = Math.max(1, Math.floor(l.n * (l.key === 'sky' || l.key === 'hii' ? 1 : f)))));
    },
    dispose() {
      layers.forEach((l) => {
        l.mesh.geometry.dispose();
        l.mesh.material.dispose();
      });
    },
  };
}
