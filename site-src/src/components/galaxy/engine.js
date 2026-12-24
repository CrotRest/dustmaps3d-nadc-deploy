// Three.js scene behind the whole page. One fixed canvas, one camera; the
// camera is driven by the scroll position (see shots.js) while the galaxy keeps
// turning. A 2-D canvas on top carries the HUD graphics (hud.js).
// WebGPU where the browser has it, the same scene on WebGL 2 elsewhere (three.js compiles
// the shaders for either). Each frame: volume.js marches the diffuse light and dust,
// stars.js adds the resolved stars, post.js turns the HDR result into the picture.
import { LinearSRGBColorSpace, PerspectiveCamera, Scene, Vector2, Vector3, WebGPURenderer } from 'three/webgpu';
import { select, uniform } from 'three/tsl';
import { SUN_OMEGA, SUN_THETA0, galDir } from './model.js';
import { RED_LOCK_S, RED_ZOOM_S, cameraAt, effectsAt, measureAnchors, mollRect, shotAt, smooth } from './shots.js';
import { loadField } from './field.js';
import { createVolume } from './volume.js';
import { createStars } from './stars.js';
import { createPost } from './post.js';
import { createDustSky } from './dustSky.js';
import { demoBus } from './demoBus.js';
import { createHud } from './hud.js';

const DEG = Math.PI / 180;
const DEV = import.meta.env.DEV ? new URLSearchParams(window.location.search) : new URLSearchParams();
// dev only: ?nodust hides the section-02 map (storyboard screenshots), ?webgl forces the
// WebGL 2 path, ?film hands the clock and the camera to engine.filmFrame()
const DEV_NODUST = DEV.has('nodust');
const DEV_FILM = DEV.has('film');
const STATIC_T = 2.85; // reduced motion: a frame where the lock-on read-out is showing

// q: share of the desktop star count · vol: size of the ray-marched layer relative to the
// drawing buffer · steps: samples per ray
const MAX_PX = 4.7e6; // drawing buffer, however large the window: a 4K display at 1.5 px
const MAX_VOL_PX = 1.25e6; // ray-marched layer: the costliest pass by far
function detectTier(webgpu) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  const px = window.devicePixelRatio || 1;
  if (coarse && Math.min(w, h) < 700) return { q: 0.14, dpr: Math.min(px, 1.25), vol: 0.5, steps: 30 };
  if (coarse || Math.min(w, h) < 700) return { q: 0.3, dpr: Math.min(px, 1.25), vol: 0.5, steps: 34 };
  if (!webgpu) return { q: 0.45, dpr: Math.min(px, 1.5), vol: 0.5, steps: 38 };
  return { q: 1, dpr: Math.min(px, 1.5), vol: px > 1.2 ? 0.56 : 0.8, steps: 40 };
}

const breathe = () => new Promise((r) => setTimeout(r, 0));

/** `onLost` is called once, when the GPU can no longer draw the galaxy: device lost, or a
 *  shader the browser refuses. `webgl` skips WebGPU. */
export async function createGalaxyEngine({ canvas, mapCanvas, hudCanvas, reduced: reducedInit = false, webgl = false, onLost }) {
  const renderer = new WebGPURenderer({
    canvas,
    antialias: false,
    alpha: false,
    depth: false,
    powerPreference: 'high-performance',
    forceWebGL: webgl || DEV.has('webgl'),
    trackTimestamp: DEV.has('gpu'),
  });
  // section 02's map needs neither the GPU device nor the galaxy's textures, so it starts now
  const dust = createDustSky(mapCanvas);
  dust.load();
  let lost = false;
  const lose = () => {
    if (lost) return;
    lost = true;
    onLost?.();
  };
  renderer.onDeviceLost = lose;
  renderer.onError = (info) => {
    if (import.meta.env.DEV) console.error('GPU error', info.type, info.message);
    lose();
  };
  // the WebGL 2 path reports a refused shader here instead
  renderer.debug.onShaderError = (gl, program) => {
    if (import.meta.env.DEV) console.error('GPU error', gl.getProgramInfoLog(program));
    lose();
  };
  const ready = renderer.init();
  let field;
  try {
    [field] = await Promise.all([loadField(), ready]);
  } catch (err) {
    dust.dispose();
    // three only frees a renderer that has finished starting
    ready.catch(() => {}).then(() => renderer.dispose());
    throw err;
  }
  renderer.outputColorSpace = LinearSRGBColorSpace; // post.js encodes sRGB itself
  renderer.setClearColor(0x000000, 1);

  const tier = detectTier(renderer.backend.isWebGPUBackend === true);
  let dpr = tier.dpr; // as drawn, set by resize()
  let volScale = tier.vol;
  let cut = 1; // what watchPerf() takes off them on a slow device
  let volCut = 1;

  const uWipe = uniform(1);
  const uIRAmt = uniform(0);
  const U = {
    time: uniform(0),
    bright: uniform(1),
    band: uniform(0),
    inside: uniform(0), // 1 in the disk, 0 well above it
    dpr: uniform(dpr),
    res: uniform(new Vector2(1, 1)),
    pxPerUnit: uniform(500), // drawing-buffer px per kpc at 1 kpc
    starGain: uniform(Math.pow(1 / tier.q, 0.35)),
    tauOpt: uniform(3.6),
    tauIR: uniform(2.0),
    irGain: uniform(0.46),
    /** 1 right of the infrared line at screen position x (0 … 1), else 0. */
    irAt: (x) => select(x.greaterThan(uWipe), uIRAmt, 0),
  };

  const scene = new Scene();
  const volume = createVolume(field, U, { steps: tier.steps });
  const post = createPost(renderer, U, volume);
  const stars = await createStars(scene, field, U, volume, tier.q, breathe);
  const bandLayer = stars.byKey.band;

  const camera = new PerspectiveCamera(40, 1, 0.01, 3000);
  camera.coordinateSystem = renderer.coordinateSystem;
  const hud = createHud(hudCanvas);

  // ---------- sizing ----------
  let W = 1;
  let H = 1;
  let mob = 0;
  let drawnS = NaN; // what still mode last drew
  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    const full = Math.min(tier.dpr, Math.sqrt(MAX_PX / (W * H)));
    dpr = Math.max(Math.min(full, cut < 0.6 ? 0.75 : 1), full * cut);
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    hud.resize(W, H, Math.min(window.devicePixelRatio || 1, 2));
    dust.resize(W, H);
    const db = renderer.getDrawingBufferSize(new Vector2());
    U.res.value.copy(db);
    U.dpr.value = dpr;
    volScale = Math.min(tier.vol, Math.sqrt(MAX_VOL_PX / (db.x * db.y))) * volCut;
    const vw = Math.round(db.x * volScale);
    const vh = Math.round(db.y * volScale);
    volume.setSize(vw, vh);
    post.setSize(db.x, db.y, vw, vh);
    camera.aspect = W / H;
    mob = Math.min(1, Math.max(0, (1.15 - W / H) / 0.55));
    drawnS = NaN; // a resized canvas is empty: draw again, also in still mode
  }

  // ---------- scroll ----------
  let stops = [0, 1, 2, 3, 4, 5, 6];
  let scrollY = window.scrollY;
  const measure = () => {
    stops = measureAnchors();
  };
  const onScroll = () => {
    scrollY = window.scrollY;
  };
  const onResize = () => {
    resize();
    measure();
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize);
  const ro = new ResizeObserver(measure);
  ro.observe(document.body);
  document.fonts?.ready.then(measure);

  function aimCamera(cam, rig) {
    cam.position.set(rig.pos[0], rig.pos[1], rig.pos[2]);
    cam.up.set(0, 1, 0);
    target.set(rig.target[0], rig.target[1], rig.target[2]);
    cam.lookAt(target);
    cam.rotateZ(rig.roll * DEG);
    cam.fov = rig.fov;
    cam.aspect = camera.aspect;
    cam.updateProjectionMatrix();
    cam.projectionMatrix.elements[8] = -rig.shift[0];
    cam.projectionMatrix.elements[9] = -rig.shift[1];
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld();
  }
  // 02's map grows out of / folds into the Sun as seen before the fly-in along the disk:
  // the live Sun slides down and off screen as the camera pushes in, which would drag a
  // part-folded map down with it
  const originCam = new PerspectiveCamera(40, 1, 0.01, 3000);

  // ---------- projection helpers for the HUD ----------
  const tmp = new Vector3();
  const project = (x, y, z, cam = camera) => {
    tmp.set(x, y, z).applyMatrix4(cam.matrixWorldInverse);
    const inFront = tmp.z < -0.02;
    tmp.applyMatrix4(cam.projectionMatrix);
    return {
      x: ((tmp.x + 1) / 2) * W,
      y: ((1 - tmp.y) / 2) * H,
      visible: inFront && Math.abs(tmp.x) < 3 && Math.abs(tmp.y) < 3,
    };
  };
  function helpers(f) {
    const [sx, sy, sz] = f.sun;
    const X = [-f.rhat[0], 0, -f.rhat[2]];
    const Y = f.that;
    const cam = camera.position;
    const sunP = project(sx, sy, sz);
    return {
      sun: sunP,
      galPoint(l, b, d) {
        const v = galDir(l, b, f);
        return project(sx + v[0] * d, sy + v[1] * d, sz + v[2] * d);
      },
      /** A direction on the sky, given as a Galactic unit vector, seen from the camera. */
      skyPoint(v) {
        const dx = X[0] * v[0] + Y[0] * v[1];
        const dy = v[2];
        const dz = X[2] * v[0] + Y[2] * v[1];
        return project(cam.x + dx * 60, cam.y + dy * 60, cam.z + dz * 60);
      },
      pxPerDeg() {
        return (H / 2 / Math.tan((camera.fov * DEG) / 2)) * DEG;
      },
    };
  }

  // ---------- adaptive quality ----------
  // When frames come too slowly, step down: resolution, particle count, resolution, particle
  // count, and finally stop the spin and redraw the galaxy only when the scroll
  // moves (the 2-D overlay keeps going, see the loop).
  const perf = { wall: 0, frames: 0, acc: 0, level: 0, cooldown: 0, first: 0, capped: false, asked: false };
  let lowPower = false;
  function applyFrac(f) {
    stars.setFraction(f);
    U.starGain.value = Math.pow(1 / (tier.q * f), 0.35);
  }
  function watchPerf(realDt) {
    // a long gap is mostly the page coming back from being hidden (other tab, window
    // or pane) or a one-off hitch, not a slow GPU, so it counts as one slow frame only;
    // a device that is slow frame after frame still steps down
    const d = Math.min(realDt, 0.25);
    perf.wall += d;
    if (perf.wall < 2 || perf.level >= 5) return;
    if (perf.cooldown > 0) {
      perf.cooldown -= d;
      return;
    }
    perf.frames++;
    perf.acc += d;
    if (perf.acc < 1.5) return;
    const fps = perf.frames / perf.acc;
    perf.frames = 0;
    perf.acc = 0;
    // the first two steps cost little to look at, so take them early to keep things smooth.
    // The others wait for less than 27: battery savers cap pages at 30
    const early = perf.level < 2 && !perf.capped;
    const ask = perf.level === 2 && !perf.asked;
    if (ask) perf.asked = true; // once, straight after the second step
    if (ask && perf.first > 27 && perf.first < 33 && Math.abs(fps - perf.first) < 1.5) {
      // 30 before and 30 after both steps: the display is capped, not the GPU slow
      perf.capped = true;
      perf.level = 0;
      cut = volCut = 1;
      applyFrac(1);
      resize();
      return;
    }
    if (fps >= (early ? 45 : 27)) return;
    if (perf.level === 0) perf.first = fps;
    perf.level++;
    perf.cooldown = 0.8;
    if (perf.level === 1 || perf.level === 3) {
      cut *= 0.75;
      volCut *= 0.8;
      resize();
    } else if (perf.level === 5) {
      lowPower = true;
    } else applyFrac(perf.level === 2 ? 0.6 : 0.35);
  }

  // ---------- loop ----------
  let reduced = reducedInit;
  let paused = false;
  let raf = 0;
  let last = performance.now();
  // dev only: ?t0=<seconds> starts the clock elsewhere (used for screenshots)
  let time = import.meta.env.DEV ? Number(new URLSearchParams(window.location.search).get('t0')) || 0 : 0;
  // clock for the 2-D overlay: unlike `time` it keeps running in low-power mode
  let hudTime = time;
  let sCur = shotAt(scrollY, stops);
  const target = new Vector3();

  let drawnAt = 0;
  let drawnZoom = 0;
  // 04: seconds spent at the section (drives the lock-on) and the zoom it leads to
  const red = { t: 0, zoom: 0 };
  // still mode only redraws on scroll, so a hover on an 01 row has to ask for a frame
  const offDemo = demoBus.subscribe(() => {
    drawnS = NaN;
  });

  // an error in one frame must not stop the loop (the galaxy would freeze for good)
  function frame(now) {
    raf = 0;
    if (lost || DEV_FILM) return;
    try {
      step(now);
    } finally {
      if (!paused && !raf) raf = requestAnimationFrame(frame);
    }
  }

  let irViewShown = -1;
  function step(now, film = null) {
    const realDt = (now - last) / 1000;
    const dt = film ? film.dt || 0 : Math.min(0.1, realDt);
    last = now;
    const still = reduced || lowPower;
    if (!still) time += dt;
    if (!reduced) hudTime += dt;
    if (film) {
      time = film.t;
      hudTime = film.t;
    }
    const t = reduced ? STATIC_T : time;

    const sTarget = shotAt(scrollY, stops);
    sCur = still ? sTarget : sCur + (sTarget - sCur) * (1 - Math.exp(-dt * 5));
    if (reduced) sCur = Math.round(sTarget);
    if (Math.abs(sTarget - sCur) < 1e-4) sCur = sTarget;
    if (film) sCur = film.s;
    const atRed = Math.abs(sCur - 4) < 0.2;
    red.t = atRed ? red.t + dt : 0;
    if (reduced) red.zoom = atRed ? 1 : 0;
    else if (atRed) {
      const z = Math.min(1, Math.max(0, (red.t - RED_LOCK_S) / RED_ZOOM_S));
      red.zoom = Math.max(red.zoom, z * z * (3 - 2 * z));
    } else red.zoom = red.zoom < 1e-3 ? 0 : red.zoom * Math.exp(-dt * 7);
    // still mode: redraw the galaxy when the scroll position or size changes, plus a
    // slow refresh so sprite sheets that arrive later still get shown; in between,
    // low power still animates the cheap 2-D overlay (01 demos, Sun pulse, grids)
    const hold = !film && still && sCur === drawnS && red.zoom === drawnZoom && now - drawnAt < 500;
    if (hold && reduced) return;
    if (!hold) {
      drawnS = sCur;
      drawnAt = now;
      drawnZoom = red.zoom;
    }
    const fx = effectsAt(sCur);
    // the distance sweep drives a gentle dolly towards the Galactic Centre in section 02
    // the 02 map streams in from the start (nearest slice first), so it is there on arrival
    dust.load();
    // the distance sweep waits at its nearest slice until the map has bloomed out of the Sun
    if (fx.sky > 0.001 || (sCur > 1.3 && sCur < 2.7)) dust.tick(dt, still, fx.bloom);
    // the fly-in along the disk scales with the bloom, so the camera is back behind the Sun
    // (and the Sun on screen) whenever the map grows out of it or folds back in
    if (film?.fx) Object.assign(fx, film.fx);
    let rig = cameraAt(sCur, t, mob, { push: dust.progress * fx.bloom, zoom: red.zoom });

    if (film?.cam) rig = film.cam(rig);
    aimCamera(camera, rig);

    // the data credit in 03's corner shows while the infrared view fills most of the screen
    const irView = Math.round(Math.min(1, Math.max(0, (fx.ir * (1 - fx.wipe) - 0.6) / 0.3)) * 50) / 50;
    if (irView !== irViewShown) {
      irViewShown = irView;
      document.documentElement.style.setProperty('--ir-view', String(irView));
    }

    U.time.value = t;
    U.bright.value = rig.bright;
    post.read.value.set(...rig.read);
    uWipe.value = fx.wipe;
    uIRAmt.value = fx.ir;
    U.band.value = fx.band;
    U.inside.value = 1 - smooth(0.4, 1.7, Math.abs(camera.position.y));
    bandLayer.visible = fx.band > 0.001;
    U.pxPerUnit.value = U.res.value.y / (2 * Math.tan((rig.fov * DEG) / 2));
    field.setTime(t, SUN_THETA0 + SUN_OMEGA * t);

    const mr = mollRect(W, H, mob);
    // 02's map is centred on the Sun: it blooms out of the Sun's place on screen (seen
    // from the camera without the fly-in, so the map holds still while the distance sweeps)
    aimCamera(originCam, cameraAt(sCur, t, mob, { push: 0, zoom: red.zoom }));
    const sunP = project(rig.frame.sun[0], rig.frame.sun[1], rig.frame.sun[2], originCam);
    const origin = sunP.visible ? sunP : { x: mr.cx, y: mr.cy };
    const e = fx.bloom * fx.bloom * (3 - 2 * fx.bloom);
    const grown = { cx: origin.x + (mr.cx - origin.x) * e, cy: origin.y + (mr.cy - origin.y) * e, a: mr.a * e, b: mr.b * e };
    const mapOn = dust.ready && !DEV_NODUST ? fx.sky * Math.min(1, fx.bloom * 4) : 0;
    post.mapAmt.value = mapOn;
    post.mapEll.value.set(grown.cx / W, grown.cy / H, Math.max(1e-3, grown.a / W), Math.max(1e-3, grown.b / H));
    if (!hold) {
      volume.render(renderer, camera);
      post.render(scene, camera);
      // the map grows with the HUD graticule (the same ellipse), so the two stay locked
      dust.render({
        rect: [(grown.cx / W) * 2 - 1, 1 - (grown.cy / H) * 2, (grown.a / W) * 2, (grown.b / H) * 2],
        opacity: mapOn,
        leftFade: 1 - mob,
      });
    }
    const lock = reduced ? 1 : Math.min(1, red.t / RED_LOCK_S);
    hud.draw({ fx, t: reduced ? t : hudTime, P: helpers(rig.frame), map: { ...grown, grow: e, ready: dust.ready && !DEV_NODUST, kpc: dust.kpc }, red: { lock, zoom: red.zoom, since: red.t - RED_LOCK_S - RED_ZOOM_S }, frozen: reduced });

    if (!reduced && !film) watchPerf(realDt);
  }

  resize();
  measure();
  raf = requestAnimationFrame(frame);

  return {
    /** dev only (?film): draw one frame for the given { t, s, fx, cam } synchronously. */
    filmFrame(film) {
      step(performance.now(), film);
    },
    /** dev only: what the tests and the storyboard scripts look at. */
    info: () => ({ webgpu: renderer.backend.isWebGPUBackend === true, stars: stars.count, dpr, volScale, level: perf.level, s: sCur }),
    dev: { renderer, U, post, volume, scene },
    setReduced(v) {
      reduced = v;
      drawnS = NaN;
      if (!raf) raf = requestAnimationFrame(frame);
    },
    setPaused(v) {
      paused = v;
      if (!v && !raf) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    },
    remeasure: measure,
    dispose() {
      lost = true;
      cancelAnimationFrame(raf);
      offDemo();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      ro.disconnect();
      dust.dispose();
      document.documentElement.style.removeProperty('--ir-view');
      stars.dispose();
      volume.dispose();
      post.dispose();
      field.dispose();
      renderer.dispose();
    },
  };
}
