// HDR scene → screen: bloom, the astronomers' asinh stretch, and a little grain against
// banding. The dimming behind section 02's dust map happens here too.
import { HalfFloatType, NodeMaterial, NoBlending, QuadMesh, RenderPipeline, RenderTarget, Vector2, Vector3, Vector4 } from 'three/webgpu';
import { Fn, asinh, dot, float, interleavedGradientNoise, max, mix, pow, screenCoordinate, screenUV, select, smoothstep, texture, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

export function createPost(renderer, U, volume) {
  const hdr = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  hdr.texture.generateMipmaps = false;

  // the volume, scaled up to full size, is the backdrop the stars are added to
  const texel = uniform(new Vector2(1, 1));
  const back = new NodeMaterial();
  back.name = 'galaxy-backdrop';
  back.fragmentNode = Fn(() => {
    // a 3 x 3 filter irons out the ray-march jitter, whose pattern averages to nothing over
    // nine pixels; inside the disk, where rays are long and samples sparse, it weighs evenly
    const s = (x, y) => texture(volume.light, screenUV.add(vec2(x, y).mul(texel))).level(float(0)).rgb;
    const side = mix(float(0.12), float(0.1111), U.band);
    const diag = mix(float(0.04), float(0.1111), U.band);
    const c = s(0, 0)
      .mul(float(1).sub(side.add(diag).mul(4)))
      .add(s(1, 0).add(s(-1, 0)).add(s(0, 1)).add(s(0, -1)).mul(side))
      .add(s(1, 1).add(s(-1, 1)).add(s(1, -1)).add(s(-1, -1)).mul(diag));
    return vec4(c.mul(U.bright), 1);
  })();
  back.blending = NoBlending;
  back.depthTest = back.depthWrite = false;
  const backQuad = new QuadMesh(back);

  const mapEll = uniform(new Vector4(0, 0, 1, 1)); // 02's ellipse: centre + semi-axes, in screen uv
  const mapAmt = uniform(0);
  const exposure = uniform(1);
  const read = uniform(new Vector3(1, 0, 1)); // see `read` in shots.js

  const src = texture(hdr.texture);
  const glow = bloom(src, 0.2, 0.35, 0.75);
  glow.setResolutionScale(0.5);

  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  pipeline.outputNode = Fn(() => {
    const c = src.sample(screenUV).rgb.add(glow.rgb).mul(exposure).toVar();
    // inside the disk there is light in every direction; take the pedestal off, as one
    // subtracts the sky from a photograph
    const sky = dot(c, vec3(0.3, 0.5, 0.2)).max(1e-5);
    c.mulAssign(sky.sub(U.band.mul(0.013)).max(sky.mul(0.12)).div(sky));
    c.mulAssign(mix(read.x, float(1), smoothstep(read.y, read.z, screenUV.x)));
    const q = screenUV.sub(mapEll.xy).div(mapEll.zw);
    c.mulAssign(float(1).sub(mapAmt.mul(mix(float(0.22), float(0.8), float(1).sub(smoothstep(0.85, 1.05, dot(q, q)))))));
    // Lupton et al. 2004: stretch the intensity, keep the hue; the very brightest go white
    const I = max(dot(c, vec3(0.3, 0.5, 0.2)), 1e-5).toVar();
    const f = asinh(I.mul(5.5)).div(3.05);
    c.mulAssign(f.div(I));
    const m = max(c.r, max(c.g, c.b));
    c.assign(select(m.greaterThan(1), mix(c.div(m), vec3(1, 0.965, 0.9), smoothstep(1, 2.4, m)), c));
    // on top of the page's own black (#03040b)
    c.assign(max(c, 0).add(vec3(0.00091, 0.00121, 0.0033)));
    const srgb = mix(c.mul(12.92), pow(c, vec3(1 / 2.4)).mul(1.055).sub(0.055), c.greaterThan(0.0031308));
    const grain = interleavedGradientNoise(screenCoordinate.xy.add(U.time.mul(60).floor().mod(64).mul(5.588))).sub(0.5).mul(2.2 / 255);
    return vec4(srgb.add(grain).clamp(0, 1), 1);
  })();

  return {
    hdr,
    mapEll,
    mapAmt,
    exposure,
    read,
    setSize(w, h, vw, vh) {
      hdr.setSize(w, h);
      texel.value.set(1 / vw, 1 / vh);
    },
    render(scene, camera) {
      renderer.setRenderTarget(hdr);
      renderer.autoClear = true;
      backQuad.render(renderer);
      renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = true;
      renderer.setRenderTarget(null);
      pipeline.render();
    },
    dispose() {
      hdr.dispose();
      back.dispose();
      glow.dispose();
      pipeline.dispose();
    },
  };
}
