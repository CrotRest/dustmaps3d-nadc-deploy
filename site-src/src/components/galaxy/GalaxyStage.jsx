import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../../hooks/motion.js';
import { useTools } from '../../state/ToolsContext.jsx';
import './GalaxyStage.css';

/**
 * Fixed full-screen Milky Way behind the whole page. The camera follows the
 * scroll position from section to section; see shots.js for the storyboard.
 */
export default function GalaxyStage() {
  const glRef = useRef(null);
  const mapRef = useRef(null);
  const hudRef = useRef(null);
  const engineRef = useRef(null);
  const reduced = useReducedMotion();
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  const { state } = useTools();
  const pausedRef = useRef(false);
  pausedRef.current = Boolean(state.modal);
  // 0: WebGPU, or WebGL 2 where there is none · 1: something broke, once more on WebGL 2 ·
  // 2: that broke too, painted picture
  const [attempt, setAttempt] = useState(0);
  const failed = attempt === 2;

  useEffect(() => {
    // three.js is loaded on demand so the page text paints first
    if (failed) return undefined;
    let engine = null;
    let cancelled = false;
    const canvas = glRef.current;
    const next = () => !cancelled && setAttempt(attempt + 1); // this run's cleanup disposes the engine
    const onLost = (e) => {
      e.preventDefault();
      next();
    };
    import('./engine.js')
      .then(({ createGalaxyEngine }) => {
        if (cancelled) return null;
        return createGalaxyEngine({
          canvas,
          mapCanvas: mapRef.current,
          hudCanvas: hudRef.current,
          reduced: reducedRef.current,
          webgl: attempt === 1,
          onLost: next,
        });
      })
      .then((built) => {
        if (!built) return;
        if (cancelled) {
          built.dispose();
          return;
        }
        engine = built;
        engine.setReduced(reducedRef.current);
        engine.setPaused(pausedRef.current);
        engineRef.current = engine;
        if (import.meta.env.DEV) window.__galaxy = engine;
        canvas.addEventListener('webglcontextlost', onLost);
      })
      .catch((err) => {
        if (import.meta.env.DEV) console.error(err);
        next();
      });
    return () => {
      cancelled = true;
      canvas.removeEventListener('webglcontextlost', onLost);
      engine?.dispose();
      engineRef.current = null;
    };
  }, [attempt, failed]);

  useEffect(() => {
    engineRef.current?.setReduced(reduced);
  }, [reduced]);

  // nothing to see behind an open tool, so stop drawing
  useEffect(() => {
    engineRef.current?.setPaused(Boolean(state.modal));
  }, [state.modal]);

  return (
    <div className={`galaxy-stage${failed ? ' galaxy-stage--fallback' : ''}`} aria-hidden="true">
      {/* a canvas keeps its first kind of context for life, so a new attempt needs new ones */}
      <canvas key={`gl${attempt}`} ref={glRef} className="galaxy-stage__gl" />
      <canvas key={`map${attempt}`} ref={mapRef} className="galaxy-stage__map" />
      <div className="galaxy-stage__scrim" />
      <canvas key={`hud${attempt}`} ref={hudRef} className="galaxy-stage__hud" />
    </div>
  );
}
