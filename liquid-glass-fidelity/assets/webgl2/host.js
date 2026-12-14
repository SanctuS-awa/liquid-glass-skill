/* Optional adapter for a transparent, borderless canvas over an owned image.
   Controls and fallbacks stay in HTML. All positions are in CSS pixels. */
(() => {
  'use strict';

  // Inverse of object-fit: cover with percentage object-position.
  function cover(sw, sh, w, h, x = .5, y = .5) {
    if (![sw, sh, w, h].every(v => Number.isFinite(v) && v > 0) ||
        !Number.isFinite(x) || !Number.isFinite(y)) {
      throw new RangeError('无效的源图尺寸、舞台尺寸或定位比例');
    }
    const s = Math.min(sw / w, sh / h);
    return [s, 0, 0, 0, s, 0, (sw - w * s) * x, (sh - h * s) * y, 1];
  }

  function create(canvas, { frame, onStatus, maxDpr = 2, outlineCacheSize = 8 } = {}) {
    if (typeof frame !== 'function') throw TypeError('需要 frame 回调');
    if (!(Number.isFinite(maxDpr) && maxDpr > 0)) throw RangeError('maxDpr 需要是正数');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const solid = matchMedia('(prefers-reduced-transparency: reduce)');
    const contrast = matchMedia('(prefers-contrast: more)');
    const forced = matchMedia('(forced-colors: active)');
    let renderer, source, dpi, state, last = null, raf = 0;
    let lost = false, disposed = false, dirty = false, failed = false;
    const listeners = new AbortController();
    function listen(target, type, fn) {
      target.addEventListener(type, fn, {signal: listeners.signal});
    }
    function setState(next, error) {
      if (state === next && !error) return;
      state = next;
      canvas.dataset.glass = state;
      onStatus?.(state, error);
    }
    function pause() {
      cancelAnimationFrame(raf);
      raf = 0;
      last = null;
    }
    function invalidate() {
      if (disposed || lost || failed || !source || document.hidden || raf) return;
      raf = requestAnimationFrame(paint);
    }
    // An application already in its own RAF can upload and draw without
    // delaying the overlay until the following animation frame.
    let painting = false;
    function renderNow(time = performance.now()) {
      if (disposed || lost || failed || !source || document.hidden || painting) return;
      if (!Number.isFinite(time)) throw TypeError('需要以毫秒为单位的帧时间');
      cancelAnimationFrame(raf);
      paint(time);
    }
    function paint(time) {
      painting = true;
      try { drawFrame(time); } finally { painting = false; }
    }
    function drawFrame(time) {
      raf = 0;
      if (solid.matches || contrast.matches || forced.matches) {
        last = null;
        setState('solid');
        return;
      }
      const {width, height, left, top} = canvas.getBoundingClientRect();
      if (!width || !height) { last = null; return; }
      const dpr = Math.min(devicePixelRatio, maxDpr);
      const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const dt = last == null ? 0 : Math.max(0, (time - last) / 1000);
      last = null;
      try {
        if (!renderer) renderer = createGlassRenderer(canvas, {outlineCacheSize});
        if (dirty) {
          renderer.setBackdrop(source);
          dirty = false;
        }
        const sw = source.videoWidth ?? source.naturalWidth ?? source.width;
        const sh = source.videoHeight ?? source.naturalHeight ?? source.height;
        const {passes, animate = false, position = [.5, .5]} = frame({
          width, height, left, top, time, dt, dpr, reducedMotion: reduced.matches
        });
        if (disposed || lost) return;
        const world = [0, 0, width, height];
        const transform = cover(sw, sh, width, height, ...position);
        const batches = passes.length ? passes : [{shapes: []}];
        for (const [i, pass] of batches.entries()) {
          renderer.draw(pass.shapes, pass.prefs, world, pass.matrix ?? transform,
            {clear: i === 0, mesh: pass.mesh});
        }
        if (canvas.getContext('webgl2')?.isContextLost()) return;
        setState('ready');
        if (animate) {
          last = time;
          invalidate();
        }
      } catch (error) {
        // Keep the page usable when the GPU or a source is unavailable.
        // A new source or an explicit retry can recover from this state.
        failed = true;
        pause();
        setState('fallback', error);
      }
    }
    function setBackdrop(image) {
      if (disposed) return;
      source = image;
      dirty = true;
      failed = false;
      if (!image) { pause(); setState('waiting'); }
      else invalidate();
    }
    function retry() {
      if (disposed || lost) return;
      failed = false;
      dirty = true;
      invalidate();
    }
    function watchDpi() {
      dpi?.removeEventListener('change', watchDpi);
      dpi = matchMedia('(resolution: ' + devicePixelRatio + 'dppx)');
      listen(dpi, 'change', watchDpi);
      invalidate();
    }
    function dispose() {
      if (disposed) return;
      disposed = true;
      pause();
      listeners.abort();
      size?.disconnect();
      renderer?.dispose();
      renderer = source = null;
      setState('disposed');
    }
    const size = window.ResizeObserver && new ResizeObserver(invalidate);
    if (size) size.observe(canvas);
    else listen(window, 'resize', invalidate);
    for (const query of [reduced, solid, contrast, forced]) listen(query, 'change', invalidate);
    watchDpi();
    listen(document, 'visibilitychange', () => document.hidden ? pause() : invalidate());
    listen(canvas, 'webglcontextlost', event => {
      event.preventDefault();
      lost = true;
      pause();
      renderer = null;
      setState('lost');
    });
    listen(canvas, 'webglcontextrestored', () => {
      lost = false;
      if (source) retry();
      else setState('waiting');
    });
    setState('waiting');
    return Object.freeze({invalidate, setBackdrop, renderNow, retry, dispose, get status() {return state;}});
  }
  window.GlassHost = Object.freeze({cover, create});
})();
