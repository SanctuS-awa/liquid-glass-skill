(() => {
  "use strict";
  const get = id => document.getElementById(id);
  const backdrop = get("backdrop"), canvas = get("glass");
  const ctx = backdrop.getContext("2d", { alpha: false });
  const lessTransparency = matchMedia("(prefers-reduced-transparency: reduce)");
  const moreContrast = matchMedia("(prefers-contrast: more)");
  const store = window.GlassPreferences;
  let prefs = store.initial;
  function syncSettings() {
    get("variant").value = prefs.variant;
    get("strength").value = prefs.strength;
    const selectedTint = prefs.tint || "";
    if (!Array.from(get("tint").options).some(option => option.value === selectedTint))
      get("tint").add(new Option(selectedTint, selectedTint));
    get("tint").value = selectedTint;
    store.updateLinks(prefs);
  }
  const restingShapes = [
    { x: 71, y: 117, width: 146, height: 146, radius: 73 },
    { x: 290, y: 125, width: 262, height: 130, radius: 65 },
    { x: 628, y: 71, width: 194, height: 238, radius: 42 },
  ];
  let renderer, frame = 0, dirty = true;
  function paintBackdrop() {
    const { width: w, height: h } = backdrop;
    const offset = Number(get("offset").value);
    const scene = get("scene").value;
    if (scene === "split") {
      ctx.fillStyle = "#e5e6e8";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#08090a";
      ctx.fillRect(0, h * (.5 + .36 * offset), w, h);
    } else if (scene === "rail") {
      const ambient = ctx.createLinearGradient(0, 0, w, h);
      ambient.addColorStop(0, "#a2a3ad");
      ambient.addColorStop(1, "#dad9df");
      ctx.fillStyle = ambient;
      ctx.fillRect(0, 0, w, h);
      ctx.lineCap = "round";
      ctx.lineWidth = 24;
      const y = h * (.5 + .29 * offset);
      for (const [end, color] of [[w + 24, "#b6b7bd"], [w * (.5 + .36 * offset), "#096ab1"]]) {
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(-24, y);
        ctx.lineTo(end, y);
        ctx.stroke();
      }
    } else {
      const colors = ["#29455c", "#43888e", "#8bc1ad", "#e8c896", "#e6a078", "#a45756", "#513b4c"];
      ctx.fillStyle = colors[0];
      ctx.fillRect(0, 0, w, h);
      for (let i = 1; i < colors.length; i++) {
        const y = 12 + 56 * i + 90 * offset;
        ctx.fillStyle = colors[i];
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(.30*w, y-194, .57*w, y+88, w, y-62);
        ctx.lineTo(w, h + 190);
        ctx.lineTo(0, h + 190);
        ctx.fill();
      }
    }
  }
  function draw() {
    frame = 0;
    if (dirty) {
      paintBackdrop();
      renderer?.setBackdrop(backdrop);
      dirty = false;
    }
    if (!renderer) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    // Each shape can be scrubbed into the same panel, with its original center fixed.
    // Only geometry changes here. All shapes share the same material and source field.
    const expand = get("expand").valueAsNumber;
    const pressure = get("pressure").valueAsNumber;
    const shapes = restingShapes.map(rest => {
      const width = rest.width + (200 - rest.width) * expand;
      const height = rest.height + (244 - rest.height) * expand;
      return {
        x: rest.x + (rest.width - width) / 2, y: rest.y + (rest.height - height) / 2,
        width, height, radius: rest.radius + (42 - rest.radius) * expand, press: pressure,
      };
    });
    renderer.draw(get("visible").checked ? shapes : [], {
      ...prefs,
      reducedTransparency: lessTransparency.matches, increasedContrast: moreContrast.matches,
    });
  }
  function queue() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function boot() {
    try {
      renderer = window.createGlassRenderer(canvas);
      get("status").textContent = "";
    } catch (error) {
      get("status").textContent = "无法显示此 WebGL 2 示例。" + error.message;
    }
    dirty = true;
    queue();
  }
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    renderer = null;
    get("status").textContent = "图形上下文已丢失，正在等待恢复。";
  });
  canvas.addEventListener("webglcontextrestored", boot);
  document.querySelector(".controls").addEventListener("input", event => {
    if (event.target.id === "scene" || event.target.id === "offset") dirty = true;
    if (["variant", "tint", "strength"].includes(event.target.id)) {
      prefs = {...prefs, variant: get("variant").value, tint: get("tint").value || null, strength: get("strength").valueAsNumber};
      store.save(prefs);
      store.updateLinks(prefs);
    }
    queue();
  });
  window.addEventListener("storage", event => {
    if (!event.key || event.key === store.key) { prefs = store.read(); syncSettings(); queue(); }
  });
  for (const query of [lessTransparency, moreContrast]) query.addEventListener("change", queue);
  new ResizeObserver(queue).observe(canvas);
  window.addEventListener("resize", queue);
  syncSettings();
  boot();
})();
