// The galaxy's diffuse light and dust, ray-marched. Infrared (right of the 03 wipe): the dust
// map glowing, holes and all. Optical: unresolved starlight behind a thin veil of that dust and
// the strands traced along its ridges (dust-lanes*.webp), which absorb blue more than red.
//
// Two targets come out: (light rgb, total optical depth) and (mean depth, spread) of that
// dust along the ray. The stars read the second one to know whether they sit in front of
// the dust or behind it (stars.js), so a million of them redden for one texture read each.
import { HalfFloatType, LinearFilter, Matrix3, NodeMaterial, NoBlending, QuadMesh, RenderTarget, Vector3, Vector4 } from 'three/webgpu';
import { Break, Fn, If, Loop, abs, exp, float, interleavedGradientNoise, mix, outputStruct, property, screenCoordinate, screenUV, select, smoothstep, sqrt, uniform, vec2, vec3, vec4 } from 'three/tsl';

/** Extinction relative to the green channel: dust reddens what it dims. */
// From outside, lanes lose red at about half the rate of green, and green and blue as 1 : 1.5:
// a quiet brown. Standing in the disk one looks through far more dust; the usual law keeps
// that from going crimson.
export const EXT_OPT = [0.45, 1.0, 1.5];
export const EXT_BAND = [0.7, 1.0, 1.42];
export const EXT_IR = [0.55, 1.0, 1.5];

const SLAB = 1.05; // half-height of the marched slab, kpc
const SLAB_IR = 0.62; // the infrared view is all thin layer, so it needs less, and fewer steps
const IR_STEPS = 0.78;
const VEIL = 0.42; // share of the dust left as a veil between the optical lanes …
const LANES = 0.34; // … and the weight of the lanes
const LANE_H = 0.02; // half their thickness, kpc
const GLINT = 0.1; // starlight they send back: rust, not black
const DUST_TOP = 0.38; // no dust, gas or young stars above this height

export function createVolume(field, U, { steps = 44 } = {}) {
  const target = new RenderTarget(1, 1, { count: 2, type: HalfFloatType, depthBuffer: false });
  target.textures.forEach((t, i) => {
    t.name = ['light', 'depth'][i];
    t.minFilter = t.magFilter = LinearFilter;
    t.generateMipmaps = false;
  });

  const uCam = uniform(new Vector3());
  const uRot = uniform(new Matrix3());
  const uProj = uniform(new Vector4(1, 1, 0, 0)); // P[0], P[5], P[8], P[9]
  const uPix = uniform(0.001); // kpc per pixel at 1 kpc
  const N = steps;

  const depthOut = property('vec4', 'galaxyDepth');
  const march = Fn(() => {
    const ndc = vec2(screenUV.x.mul(2).sub(1), float(1).sub(screenUV.y.mul(2)));
    // z = -1 in view space, so t is the view depth, the same distance the stars use
    const d = uRot.mul(vec3(ndc.x.add(uProj.z).div(uProj.x), ndc.y.add(uProj.w).div(uProj.y), -1)).toVar();
    const len = d.length().toVar();
    const ro = uCam;
    const ir = U.irAt(screenUV.x).toVar();

    // slab ∩ cylinder
    const dy = select(abs(d.y).lessThan(1e-4), float(1e-4).mul(select(d.y.lessThan(0), float(-1), float(1))), d.y).toVar();
    const top = mix(float(SLAB), float(SLAB_IR), ir).toVar();
    const n = float(N).mul(mix(float(1), float(IR_STEPS), ir)).round().toVar();
    const ta = top.negate().sub(ro.y).div(dy);
    const tb = top.sub(ro.y).div(dy);
    const R = mix(float(18), float(44), ir);
    const A = d.x.mul(d.x).add(d.z.mul(d.z)).max(1e-6);
    const B = ro.x.mul(d.x).add(ro.z.mul(d.z));
    const C = ro.x.mul(ro.x).add(ro.z.mul(ro.z)).sub(R.mul(R));
    const disc = B.mul(B).sub(A.mul(C));
    const sq = sqrt(disc.max(0));
    const tn = ta.min(tb).max(B.negate().sub(sq).div(A)).max(0.02).toVar();
    const te = ta.max(tb).min(sq.sub(B).div(A)).toVar();

    const light = vec3(0).toVar();
    const tau = float(0).toVar();
    const wt = float(0).toVar();
    const wtt = float(0).toVar();
    const tl = [0, 1, 2].map(() => float(0).toVar()); // where the ray meets the deck …
    const al = [0, 1, 2].map(() => float(0).toVar()); // … the optical depth there …
    const gl = [0, 1, 2].map(() => float(0).toVar()); // … how much light it sends back …
    const fl = [0, 1, 2].map(() => float(0).toVar()); // … and through how much other dust

    If(disc.greaterThan(0).and(te.greaterThan(tn)), () => {
      // samples crowd where the ray crosses the mid-plane, or round the camera when it
      // stands inside the disk
      const inside = abs(ro.y).lessThan(top);
      const cross = ro.y.negate().div(dy);
      const tf = select(inside, tn, cross.clamp(tn, te)).toVar();
      const near = tf.sub(tn);
      const far = te.sub(tf);
      const split = select(near.greaterThan(0.01), select(far.greaterThan(0.01), float(0.5), float(1)), float(0)).toVar();
      const jit = interleavedGradientNoise(screenCoordinate.xy).sub(0.5).mul(0.7).toVar();
      const ext = mix(mix(vec3(...EXT_OPT), vec3(...EXT_BAND), U.inside), vec3(...EXT_IR), ir).toVar();

      // ---- the optical dust lanes: single strands hung at three heights, each found where the
      // ray meets its surface. Starlight fills the space between them (in the loop below), so a
      // high strand is dark and crisp and hides what it crosses, a low one is pale behind the
      // stars in front of it
      const slant = abs(d.y).div(len).toVar();
      If(ir.lessThan(0.5).and(U.inside.lessThan(0.99)).and(slant.greaterThan(0.03)), () => {
        const spot = (t) => field.toMap(ro.add(d.mul(t)));
        field.meta.decks.forEach((z0, k) => {
          const c = 'xyz'[k];
          const t = float(z0).sub(ro.y).div(dy).toVar();
          for (let n = 0; n < 3; n++) t.assign(field.lanesZ(spot(t.max(0)))[c].sub(ro.y).div(dy));
          const m = spot(t).toVar();
          const r = m.length().toVar();
          If(t.greaterThan(tn).and(t.lessThan(te)).and(r.lessThan(14.8)), () => {
            const foot = t.mul(uPix).div(sqrt(slant.max(0.15))).toVar();
            // a strand is as deep as it is wide: take its upper and its lower half
            const half = float(LANE_H).div(slant.max(0.15)).div(len);
            const upper = field.lanes(spot(t.sub(half)), foot)[c].toVar();
            const deep = upper.add(field.lanes(spot(t.add(half)), foot)[c]).mul(0.5).toVar();
            // most of the disk has none
            If(deep.greaterThan(0.003), () => {
              const close = float(1).sub(smoothstep(8, 26, t));
              const eat = field.noise(vec3(m.x, z0, m.y).mul(2.1)).toVar();
              deep.mulAssign(mix(float(1), smoothstep(0.2, 0.85, eat.y.mul(0.7).add(eat.x.mul(0.35))).mul(1.7), close.mul(0.6)));
              // next to the camera the map runs out of detail; shred it further
              const by = float(1).sub(smoothstep(3, 10, t)).toVar();
              If(by.greaterThan(0.01), () => {
                const shred = field.noise(vec3(m.x, z0, m.y).mul(6.1).add(eat.xyx.mul(0.3)));
                deep.mulAssign(mix(float(1), smoothstep(0.22, 0.8, shred.y.mul(0.65).add(eat.y.mul(0.4))).mul(1.8), by.mul(0.85)));
              });
              // the bulge lights the side that faces it, which makes the strand look round
              const inward = field.lanes(m.sub(m.div(r.max(0.1)).mul(0.05)), foot)[c];
              const lit = upper.sub(inward).mul(smoothstep(6, 16, t).mul(1.6)).add(0.42).clamp(0.08, 1.2);
              al[k].assign(deep.mul(smoothstep(0.9, 2.6, r)).mul(float(1).sub(smoothstep(12, 14.8, r))).mul(float(1).sub(U.inside)).mul(U.tauOpt).mul(LANES).mul(smoothstep(14, 40, t).mul(1.1).add(1)).mul(smoothstep(2, 10, t).mul(0.58).add(0.42)).div(slant.clamp(0.5, 1))); // far off, the thin ones would drown
              gl[k].assign(lit.mul(exp(r.div(-11))).mul(smoothstep(4, 15, t).mul(0.85).add(0.15))); // next door they are silhouettes
              tl[k].assign(t);
            });
          });
        });
      });

      Loop(N, ({ i }) => {
        If(float(i).greaterThan(n.sub(0.5)), () => Break());
        const u = float(i).add(0.5).add(jit).div(n).toVar();
        const nearSide = u.lessThan(split);
        const s = select(nearSide, split.sub(u).div(split.max(1e-3)), u.sub(split).div(float(1).sub(split).max(1e-3))).toVar();
        const L = select(nearSide, near, far);
        const share = select(nearSide, split, float(1).sub(split)).max(1e-3);
        const pw = select(inside, float(2.3), float(2));
        const t = tf.add(select(nearSide, float(-1), float(1)).mul(s.pow(pw)).mul(L)).toVar();
        const dt = pw.mul(s.max(1e-4).pow(pw.sub(1))).mul(L).div(share).div(n).toVar();
        const ds = dt.mul(len).toVar();
        const p = ro.add(d.mul(t)).toVar();
        const r = p.xz.length().toVar();
        const h = abs(p.y).toVar();
        const foot = t.mul(uPix).max(ds.mul(0.18)).toVar();

        // ---- dust
        const sigma = float(0).toVar();
        const heat = float(0).toVar();
        const dustAmt = float(0).toVar();
        const arm = vec4(0).toVar();
        If(h.lessThan(DUST_TOP), () => {
          arm.assign(field.arms(p));
          const m = field.toMap(p).toVar();
          const outside = smoothstep(12.5, 14.5, r).toVar(); // 1: outer map only
          const a = vec3(0, 0, 0.11).toVar(); // heat, mid-plane height, half-thickness
          If(outside.lessThan(0.999), () => {
            a.assign(field.aux(m));
            a.z.assign(mix(a.z, 0.11, outside));
          });
          heat.assign(a.x.mul(float(1).sub(outside)));
          const hz = a.z.max(0.014).toVar();
          const y = p.y.sub(a.y).div(hz).toVar();
          const rim = float(1).sub(smoothstep(12.5, 16.5, r)).toVar();
          const optical = smoothstep(4.0, 6.0, r).mul(0.94).add(0.06).mul(rim).mul(arm.g.mul(0.8).add(0.34));
          const infra = float(1).sub(smoothstep(28, 43, r)).mul(smoothstep(0.1, 0.9, r));
          const amount = mix(optical, infra, ir).toVar();
          // most samples miss the layer; only the others pay for its texture
          If(abs(y).lessThan(3.1).and(amount.greaterThan(0.002)), () => {
            const fine = field.noise(vec3(m.x, p.y.mul(1.6), m.y).mul(0.62).add(vec3(0, U.time.mul(0.0016), 0))).toVar();
            // the maps resolve ~20 pc; below that, warp and fray them with ridged noise. The
            // outer map is four times coarser, so it needs the noise at any distance, larger
            const near = float(1).sub(smoothstep(7, 26, t)).max(outside.mul(0.9)).toVar();
            const fray = vec2(0).toVar();
            const amt = float(0).toVar();
            If(outside.lessThan(0.999), () => {
              fray.assign(field.noise(vec3(m.x, p.y.mul(1.3), m.y).mul(2.35).add(fine.xyx.mul(0.35))));
            });
            If(outside.greaterThan(0.001), () => {
              fray.assign(mix(fray, field.noise(vec3(m.x, p.y, m.y).mul(0.97)), outside));
            });
            m.addAssign(fine.sub(0.5).mul(outside.mul(0.3).add(0.05)).add(fray.sub(0.5).mul(outside.mul(0.12).add(0.028))));
            If(outside.lessThan(0.999), () => {
              amt.assign(field.dustInner(m, foot));
            });
            If(outside.greaterThan(0.001), () => {
              amt.assign(mix(amt, field.dustOuter(m, foot), outside));
            });
            const worn = fray.y.mul(0.62).add(fine.y.mul(0.38)).toVar();
            amt.assign(amt.sub(float(1).sub(worn).mul(0.2)).max(0).mul(worn.mul(1.5).add(0.38)).mul(near).add(amt.mul(float(1).sub(near))));
            // standing in the disk, the clouds next door need detail of a few parsecs
            If(U.inside.greaterThan(0.01), () => {
              const tiny = field.noise(p.mul(vec3(5.3, 8.5, 5.3)).add(fray.xyx.mul(0.4)));
              amt.mulAssign(mix(float(1), smoothstep(0.18, 0.8, tiny.y.mul(0.5).add(fray.y.mul(0.35)).add(tiny.x.mul(0.25))).mul(1.55), U.inside.mul(float(1).sub(smoothstep(0.6, 7, t)))));
            });
            const prof = exp(y.mul(y).mul(-0.5)).div(hz.mul(2.507));
            // wisps: erode the layer in 3-D, more where it is thin and high
            const wisp = mix(float(1), smoothstep(0.12, 0.85, fine.x.mul(0.55).add(fine.y.mul(0.6))).mul(1.6), near.mul(0.45).add(0.3));
            // seen from outside, only a veil of it shows in the optical; the lanes stand out below
            dustAmt.assign(amt.mul(amount).mul(mix(mix(float(VEIL), float(1), U.inside), float(1), ir)));
            sigma.assign(dustAmt.mul(prof).mul(wisp).mul(mix(U.tauOpt, U.tauIR, ir)));
          });
        });

        // ---- light
        const j = vec3(0).toVar();
        const q = field.toBar(p).toVar();
        const bar = exp(abs(q.x).div(-1.9)).mul(float(1).sub(smoothstep(4.2, 5.4, abs(q.x)))).mul(exp(q.y.mul(q.y).div(-0.34))).mul(exp(h.div(-0.17)));
        const bul = exp(sqrt(q.x.mul(q.x).mul(1.2).add(q.y.mul(q.y).mul(3.6)).add(h.mul(h).mul(7)).add(0.02)).mul(-2.35));
        const old = exp(r.div(-2.9)).mul(exp(h.div(-0.24)));
        If(ir.greaterThan(0.5), () => {
          // dust emission: deep red where thin, orange in the filaments, yellow-white where
          // young stars heat it; starlight stays as a dim blue haze in the holes
          const lit = heat.mul(1.3).add(dustAmt.mul(0.72)).add(exp(r.div(-1.6)).mul(0.5)).toVar();
          const c = mix(vec3(0.5, 0.036, 0.008), vec3(1.0, 0.2, 0.024), smoothstep(0.1, 0.72, lit)).toVar();
          c.assign(mix(c, vec3(1.3, 0.62, 0.12), smoothstep(0.7, 1.55, lit)));
          j.assign(c.mul(sigma).mul(lit.mul(0.95).add(heat.mul(1.1)).add(0.36)).mul(U.irGain));
          j.addAssign(vec3(0.3, 0.52, 1.0).mul(old.mul(0.05).add(exp(r.div(-9)).mul(exp(h.div(-0.3))).mul(0.016))));
          j.addAssign(vec3(0.86, 0.8, 0.9).mul(bul).mul(0.3));
        }).Else(() => {
          const patch = arm.a.mul(1.25).add(0.35).toVar();
          const warm = mix(vec3(1.0, 0.66, 0.36), vec3(0.88, 0.82, 0.76), smoothstep(1.5, 7, r));
          j.assign(warm.mul(old).mul(0.5));
          // the smooth beige light the filaments are seen against
          j.addAssign(vec3(0.86, 0.79, 0.64).mul(exp(r.mul(r).div(-46))).mul(exp(h.div(-0.2))).mul(0.09).mul(patch.mul(0.45).add(0.56)).mul(float(1).sub(U.inside)));
          j.addAssign(vec3(1.0, 0.66, 0.31).mul(bar).mul(1.25));
          j.addAssign(vec3(1.0, 0.76, 0.47).mul(bul).mul(4.6));
          const thin = exp(h.div(-0.075));
          const yng = arm.r.mul(0.8).add(arm.b.mul(0.7)).mul(exp(r.div(-7.5))).mul(patch.mul(patch)).mul(thin);
          j.addAssign(mix(vec3(0.6, 0.7, 0.86), vec3(0.4, 0.58, 0.95), smoothstep(5, 12, r)).mul(yng).mul(1.6));
          // faint blue-grey disk between the arms
          j.addAssign(vec3(0.5, 0.62, 0.86).mul(exp(r.div(-6))).mul(smoothstep(3, 6, r)).mul(patch).mul(exp(h.div(-0.16))).mul(0.13));
          // HII: hydrogen glow around the star-forming knots
          j.addAssign(mix(vec3(1.0, 0.24, 0.34).mul(heat.mul(heat).mul(1.5)), vec3(1.0, 0.13, 0.27).mul(heat), U.inside).mul(arm.b.mul(0.9).add(0.12)).mul(thin).mul(2.6));
          // dust scatters a little of the light around it, so lanes are brown, not black
          j.addAssign(mix(vec3(0.58, 0.3, 0.12), vec3(0.5, 0.27, 0.13), U.inside).mul(sigma).mul(exp(r.div(-6))).mul(mix(float(0.09), float(0.02), U.inside)));
          j.mulAssign(float(1).sub(smoothstep(14, 17.5, r)));
        });

        const dTau = sigma.mul(ds).toVar();
        // the lanes this ray has passed by now, and the thinner dust in front of each of them
        const passed = float(0).toVar();
        tl.forEach((at, k) => {
          const past = t.sub(at).div(dt).add(0.5).clamp(0, 1).toVar();
          passed.addAssign(al[k].mul(past));
          fl[k].addAssign(dTau.mul(float(1).sub(past)));
        });
        const T = exp(ext.mul(tau.add(dTau.mul(0.5)).add(passed)).negate());
        light.addAssign(j.mul(T).mul(ds));
        tau.addAssign(dTau);
        wt.addAssign(dTau.mul(t));
        wtt.addAssign(dTau.mul(t).mul(t));
        // nothing shines through this much dust
        If(tau.greaterThan(9), () => Break());
      });
      // the light a lane sends back, dimmed by whatever lies in front of it
      tl.forEach((at, k) => {
        const front = fl[k].add(al[k].mul(0.5)).toVar();
        tl.forEach((other, i) => i !== k && front.addAssign(select(other.lessThan(at), al[i], float(0))));
        light.addAssign(vec3(0.56, 0.38, 0.22).mul(al[k].mul(gl[k]).mul(GLINT)).mul(exp(ext.mul(front).negate())));
      });
    });

    tl.forEach((at, k) => {
      tau.addAssign(al[k]);
      wt.addAssign(al[k].mul(at));
      wtt.addAssign(al[k].mul(at).mul(at));
    });
    const mean = wt.div(tau.max(1e-5)).toVar();
    const spread = sqrt(wtt.div(tau.max(1e-5)).sub(mean.mul(mean)).max(1e-5));
    depthOut.assign(vec4(mean, spread, 0, 1));
    return vec4(light, tau);
  });

  const mat = new NodeMaterial();
  mat.name = 'galaxy-volume';
  mat.fragmentNode = outputStruct(march(), depthOut);
  mat.blending = NoBlending;
  mat.depthTest = mat.depthWrite = false;
  const quad = new QuadMesh(mat);

  return {
    light: target.textures[0],
    depth: target.textures[1],
    setSize(w, h) {
      target.setSize(Math.max(2, Math.round(w)), Math.max(2, Math.round(h)));
    },
    render(renderer, camera) {
      uCam.value.copy(camera.position);
      uRot.value.setFromMatrix4(camera.matrixWorld);
      const P = camera.projectionMatrix.elements;
      uProj.value.set(P[0], P[5], P[8], P[9]);
      uPix.value = 2 / P[5] / target.height;
      renderer.setRenderTarget(target);
      quad.render(renderer);
      renderer.setRenderTarget(null);
    },
    dispose() {
      target.dispose();
      mat.dispose();
    },
  };
}
