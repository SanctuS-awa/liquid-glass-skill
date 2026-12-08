/* Paste in DevTools. Call measureGlassDemo() on the bundled page or pass your own synchronous draw. */
async function measureGlassGPU(gl, draw, {samples = 120, warmup = 20} = {}) {
  if (!Number.isInteger(samples) || samples < 1 || !Number.isInteger(warmup) || warmup < 0)
    throw Error("samples must be positive and warmup non-negative");
  const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  if (!timer) throw Error("GPU timer unavailable on this device/browser");
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const pending = [], elapsed = [];
  const rendererInfo = gl.getExtension("WEBGL_debug_renderer_info");
  if (gl.getQuery(timer.TIME_ELAPSED_EXT, gl.CURRENT_QUERY))
    throw Error("Another GPU timer is already active");
  try {
    for (let frame = 0; frame < warmup; frame++) {
      await nextFrame();
      draw(frame);
    }
    gl.getParameter(timer.GPU_DISJOINT_EXT); // Clear any pre-existing notification before sampling.
    for (let frame = 0; elapsed.length < samples; frame++) {
      await nextFrame();
      if (gl.isContextLost() || gl.getParameter(timer.GPU_DISJOINT_EXT))
        throw Error("GPU timing interrupted; discard this run");
      while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
        const query = pending.shift();
        elapsed.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
        gl.deleteQuery(query);
      }
      if (frame > samples + 300) throw Error("GPU queries did not resolve");
      if (elapsed.length + pending.length >= samples || pending.length >= 8) continue;
      const query = gl.createQuery();
      pending.push(query);
      gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      try { draw(frame + warmup); }
      finally { gl.endQuery(timer.TIME_ELAPSED_EXT); }
    }
    if (gl.getParameter(timer.GPU_DISJOINT_EXT)) throw Error("GPU timer disjoint; discard this run");
    const sorted = [...elapsed].sort((a, b) => a - b);
    const percentile = p => sorted[Math.ceil(p * sorted.length) - 1];
    return {
      renderer: gl.getParameter(rendererInfo ? rendererInfo.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
      buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], samples: elapsed.length,
      p50_ms: percentile(.5), p95_ms: percentile(.95), p99_ms: percentile(.99),
    };
  } finally {
    for (const query of pending) gl.deleteQuery(query);
  }
}

async function measureGlassDemo({upload = false, samples = 120} = {}) {
  const backdrop = document.getElementById("backdrop");
  const live = document.getElementById("glass");
  if (!backdrop || !live || !window.createGlassRenderer) throw Error("Open assets/webgl2/index.html first");
  const output = document.createElement("canvas");
  output.width = live.width;
  output.height = live.height;
  const renderer = window.createGlassRenderer(output);
  const gl = output.getContext("webgl2");
  const shapes = [
    { x: 71, y: 117, width: 146, height: 146, radius: 73 },
    { x: 290, y: 125, width: 262, height: 130, radius: 65 },
    { x: 628, y: 71, width: 194, height: 238, radius: 42 },
  ];
  try {
    renderer.setBackdrop(backdrop);
    const stats = await measureGlassGPU(gl, frame => {
      for (const shape of shapes) shape.press = .5 - .5 * Math.cos(frame / 20);
      if (upload) renderer.setBackdrop(backdrop);
      renderer.draw(shapes);
    }, {samples});
    return {scope: upload ? "upload, field and three surfaces" : "three surfaces, cached field", ...stats};
  } finally {
    renderer.dispose();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
