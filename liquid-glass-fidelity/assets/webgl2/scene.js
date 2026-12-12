(() => {
  "use strict";
  const get = id => document.getElementById(id);
  const backdrop = get("backdrop"), canvas = get("glass");
  const ctx = backdrop.getContext("2d", { alpha: false });
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const forced = matchMedia("(forced-colors: active)");
  const lessTransparency = matchMedia("(prefers-reduced-transparency: reduce)");
  const moreContrast = matchMedia("(prefers-contrast: more)");
  const store = window.GlassPreferences;
  let prefs = store.initial;
  function syncSettings() {
    get("variant").value = prefs.variant;
    get("strength").value = prefs.strength;
    get("interactive").checked = prefs.interactive;
    get("pressure").disabled = !prefs.interactive;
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
  let active, lastFrame, lastExpand, lastEnabled;
  const pads = Array.from(document.querySelectorAll("#stage button"), button => ({
    button, pressure: {value: 0, velocity: 0}, pointer: null,
  }));

  function release() {
    if (!active) return;
    const {pad, id, timer} = active;
    active = null;
    clearTimeout(timer);
    if (id != null && pad.button.hasPointerCapture(id)) pad.button.releasePointerCapture(id);
    queue();
  }
  function reset() {
    release();
    for (const pad of pads) {
      pad.pressure.value = pad.pressure.velocity = 0;
      pad.pointer = null;
    }
    lastFrame = undefined;
  }
  for (const pad of pads) {
    const {button} = pad;
    button.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0 || active) return;
      button.setPointerCapture(event.pointerId);
      active = {pad, id: event.pointerId};
      pad.pointer = new GlassContact(event);
      queue();
    });
    button.addEventListener("pointermove", event => {
      if (active?.pad !== pad || active.id !== event.pointerId) return;
      pad.pointer.move(event);
      queue();
    });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
      button.addEventListener(name, event => {
        if (active?.pad === pad && active.id === event.pointerId) release();
      });
    }
    button.addEventListener("keydown", event => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (event.repeat || active) return;
      active = {pad, key: event.key};
      pad.pointer = null;
      queue();
    });
    button.addEventListener("keyup", event => {
      if (active?.key === event.key) release();
    });
    button.addEventListener("blur", () => { if (active?.pad === pad && active.key) release(); });
    // Assistive activation can send a click without a physical key or pointer.
    button.addEventListener("click", event => {
      if (event.detail || active) return;
      active = {pad, timer: setTimeout(release, 360)};
      pad.pointer = null;
      queue();
    });
  }
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      reset();
      cancelAnimationFrame(frame);
      frame = 0;
    } else queue();
  });

  function placeButton(button, shape) {
    const horizontal = n => 100 * n / backdrop.width + "%";
    const vertical = n => 100 * n / backdrop.height + "%";
    Object.assign(button.style, {
      left: horizontal(shape.x), top: vertical(shape.y),
      width: horizontal(shape.width), height: vertical(shape.height),
      borderRadius: (100 * shape.radius / shape.width) + "% / " + (100 * shape.radius / shape.height) + "%",
    });
  }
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
  function draw(now) {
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
    const dt = lastFrame == null ? 1 / 60 : Math.max(0, (now - lastFrame) / 1000);
    const enabled = get("visible").checked && prefs.interactive;
    const still = reduced.matches || lessTransparency.matches || forced.matches;
    if (!enabled) reset();
    let running = false;
    const expand = get("expand").valueAsNumber;
    const baseline = get("pressure").valueAsNumber;
    const shapes = restingShapes.map((rest, i) => {
      const width = rest.width + (200 - rest.width) * expand;
      const height = rest.height + (244 - rest.height) * expand;
      const pad = pads[i], target = Number(active?.pad === pad);
      if (still) {
        pad.pressure.value = target;
        pad.pressure.velocity = 0;
      } else if (GlassMotion.step(pad.pressure, target, dt, 24, 1)) running = true;
      if (!target && pad.pressure.value === 0) pad.pointer = null;
      const contact = pad.pointer?.sample(now, canvas, backdrop.width, backdrop.height, still);
      if (contact?.progress < 1) running = true;
      const shape = {
        x: rest.x + (rest.width - width) / 2, y: rest.y + (rest.height - height) / 2,
        width, height, restArea: rest.width*rest.height, radius: rest.radius + (42 - rest.radius) * expand,
        press: baseline + (1 - baseline) * pad.pressure.value, contact,
      };
      if (enabled !== lastEnabled) pad.button.hidden = !enabled;
      if (expand !== lastExpand) placeButton(pad.button, shape);
      return shape;
    });
    lastExpand = expand;
    lastEnabled = enabled;
    renderer.draw(get("visible").checked ? shapes : [], {
      ...prefs,
      reducedTransparency: lessTransparency.matches || forced.matches, increasedContrast: moreContrast.matches,
    });
    lastFrame = running ? now : undefined;
    if (running) queue();
  }
  function queue() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(draw);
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
    reset();
    for (const pad of pads) pad.button.hidden = true;
    lastEnabled = false;
    renderer = null;
    get("status").textContent = "图形上下文已丢失，正在等待恢复。";
  });
  canvas.addEventListener("webglcontextrestored", boot);
  document.querySelector(".controls").addEventListener("input", event => {
    if (event.target.id === "scene" || event.target.id === "offset") dirty = true;
    if (["variant", "tint", "strength", "interactive"].includes(event.target.id)) {
      prefs = {variant: get("variant").value, tint: get("tint").value || null,
        strength: get("strength").valueAsNumber, interactive: get("interactive").checked};
      store.save(prefs);
      syncSettings();
    }
    queue();
  });
  window.addEventListener("storage", event => {
    if (!event.key || event.key === store.key) { prefs = store.read(); syncSettings(); queue(); }
  });
  for (const query of [lessTransparency, moreContrast, reduced, forced]) query.addEventListener("change", queue);
  new ResizeObserver(queue).observe(canvas);
  window.addEventListener("resize", queue);
  syncSettings();
  boot();
})();
