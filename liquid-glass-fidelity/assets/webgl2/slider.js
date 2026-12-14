(() => {
  "use strict";
  const stage = document.getElementById("stage");
  const control = document.getElementById("brightness");
  const reading = document.getElementById("reading");
  const backdrop = document.getElementById("backdrop");
  const glass = document.getElementById("glass");
  const thumb = document.getElementById("thumb");
  const focus = document.getElementById("focus");
  const status = document.getElementById("status");
  const material = document.getElementById("material");
  const variant = document.getElementById("variant");
  const tint = document.getElementById("tint");
  const strength = document.getElementById("strength");
  const interactive = document.getElementById("interactive");
  const store = window.GlassPreferences;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const opaque = matchMedia("(prefers-reduced-transparency: reduce)");
  const contrast = matchMedia("(prefers-contrast: more)");
  const forced = matchMedia("(forced-colors: active)");
  const context = backdrop.getContext("2d", {alpha: false});
  const rail = window.GlassRail;
  function updateReading() {
    if (reading.value !== control.value) reading.value = control.value;
  }
  control.addEventListener("input", updateReading);
  if (!context || !rail || !store) {
    window.addEventListener("pageshow", () => requestAnimationFrame(updateReading));
    return;
  }

  const metrics = rail.metrics;
  const motion = rail.createMotion();
  let prefs = store.initial;
  let renderer, layout, gesture, pointer;
  let frame = 0, lastFrame, needsLayout = true, lastFillWidth, needsUpload = true;
  stage.style.setProperty("--rest-width", metrics.restWidth + "px");
  stage.style.setProperty("--rest-height", metrics.restHeight + "px");
  stage.setAttribute("data-enhanced", "");

  function queue() {
    if (frame || document.hidden) return;
    lastFrame ??= performance.now();
    frame = requestAnimationFrame(draw);
  }

  function measure() {
    const stageBox = stage.getBoundingClientRect();
    if (!stageBox.width || !stageBox.height) return null;
    const inputBox = control.getBoundingClientRect();
    const {width, height} = stageBox;
    const dpr = devicePixelRatio || 1;
    const x1 = inputBox.left - stageBox.left + metrics.restWidth / 2;
    const x2 = Math.max(x1, inputBox.right - stageBox.left - metrics.restWidth / 2);
    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(height * dpr));
    for (const canvas of [backdrop, glass]) {
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    }
    const sx = pixelWidth / width, sy = pixelHeight / height;
    context.setTransform(sx, 0, 0, sy, 0, 0);
    const sourceFromStage = new Float32Array([sx, 0, 0, 0, sy, 0, 0, 0, 1]);
    const style = getComputedStyle(stage);
    const palette = ["background", "track", "fill"].map(part => style.getPropertyValue("--rail-" + part).trim());
    lastFillWidth = undefined;
    return {width, height, sourceFromStage, palette, track: {x1, x2, y: height / 2, height: metrics.trackThickness}};
  }

  function paintTrack(scene, fillWidth) {
    const {width, height, track, palette: [background, trackColor, fill]} = scene;
    const thickness = track.height, radius = thickness / 2;
    const left = track.x1 - radius, top = track.y - radius;
    context.fillStyle = forced.matches ? "Canvas" : background;
    context.fillRect(0, 0, width, height);
    context.fillStyle = forced.matches ? "ButtonBorder" : trackColor;
    context.beginPath();
    context.roundRect(left, top, track.x2 - track.x1 + thickness, thickness, radius);
    context.fill();
    context.fillStyle = forced.matches ? "Highlight" : contrast.matches ? "#0062cc" : fill;
    context.beginPath();
    context.roundRect(left, top, fillWidth + thickness, thickness, radius);
    context.fill();
  }

  function place(element, x, y, width, height) {
    Object.assign(element.style, {left: x + "px", top: y + "px", width: width + "px",
      height: height + "px", borderRadius: height / 2 + "px"});
  }

  function draw(now) {
    frame = 0;
    const seconds = Math.max(0, (now - lastFrame) / 1000);
    lastFrame = now;
    if (needsLayout) {
      // History traversal may restore the native range after pageshow without input.
      updateReading();
      layout = measure();
      needsLayout = false;
    }
    if (!layout) { lastFrame = undefined; return; }
    const min = Number(control.min), max = Number(control.max);
    const fraction = (control.valueAsNumber - min) / (max - min);
    const held = Boolean(gesture);
    const animating = Boolean(renderer && !control.matches(":disabled") && prefs.interactive &&
      !opaque.matches && !forced.matches && !reduced.matches);
    const stretch = animating && held && gesture.sampleTime
      ? rail.stretchAt(gesture.speed, Math.max(0, now - gesture.sampleTime) / 1000) : 0;
    const running = animating && motion.update({open: Number(held), press: Number(held),
      light: Number(held), stretch}, seconds, false);
    if (!animating) motion.reset();
    const state = motion.state;
    if (!animating || (!held && !state.press)) pointer = null;
    const contact = pointer?.sample(now, stage, layout.width, layout.height);
    const {x, y, width, height, radius, fillWidth, glassAlpha: alpha} = rail.geometry(layout.track, fraction, state);
    if (lastFillWidth !== fillWidth) {
      paintTrack(layout, fillWidth);
      lastFillWidth = fillWidth;
      needsUpload = true;
    }
    if (alpha > .0001) {
      if (needsUpload) { renderer.setBackdrop(backdrop); needsUpload = false; }
      renderer.draw([{x, y, width, height, radius, restArea: metrics.restWidth*metrics.restHeight, press: state.press, lightOffset: 12 * state.light, contact}],
        {...prefs, increasedContrast: contrast.matches}, [0, 0, layout.width, layout.height], layout.sourceFromStage);
    }
    glass.style.opacity = alpha;
    thumb.style.opacity = 1 - alpha;
    stage.style.setProperty("--rest-color", held && !animating && prefs.interactive ? "#e1efff" : "#fff");
    place(thumb, layout.track.x1 + fillWidth, layout.track.y, metrics.restWidth, metrics.restHeight);
    place(focus, x + width / 2, y + height / 2, width, height);
    if (running || contact?.progress < 1) queue();
    else lastFrame = undefined;
  }

  function finish(event, canceled) {
    if (!gesture || (event && gesture.id !== event.pointerId)) return;
    const {touch, dragged, initialValue} = gesture;
    gesture = null;
    if (canceled && touch && !dragged && control.value !== initialValue) {
      control.value = initialValue;
      control.dispatchEvent(new Event("input", {bubbles: true}));
    }
    queue();
  }

  control.addEventListener("pointerdown", event => {
    if (gesture) { if (gesture.id !== event.pointerId) event.preventDefault(); return; }
    if (!event.isPrimary || event.button !== 0 || control.matches(":disabled")) return;
    stage.setAttribute("data-pointer", "");
    pointer = new GlassContact(event);
    gesture = {id: event.pointerId, touch: event.pointerType === "touch", initialValue: control.value,
      startX: event.clientX, startY: event.clientY, x: event.clientX, time: event.timeStamp,
      speed: 0, dragged: false, sampleTime: 0};
    queue();
  });
  // The browser's range thumb owns dragging and capture. Observe the input stream.
  window.addEventListener("pointermove", event => {
    if (gesture?.id !== event.pointerId) return;
    pointer?.move(event);
    queue();
    if (!gesture.dragged) {
      const dx = Math.abs(event.clientX - gesture.startX), dy = Math.abs(event.clientY - gesture.startY);
      gesture.dragged = dx >= 4 && (!gesture.touch || dx > dy);
    }
    if (!gesture.dragged) return;
    const seconds = (event.timeStamp - gesture.time) / 1000;
    if (seconds > 0 && event.clientX !== gesture.x) {
      gesture.speed = GlassMotion.follow(gesture.sampleTime && seconds < .08 ? gesture.speed : 0,
        (event.clientX - gesture.x) / seconds, seconds, 35);
      gesture.sampleTime = event.timeStamp;
    }
    gesture.x = event.clientX;
    gesture.time = event.timeStamp;
  });
  window.addEventListener("pointerup", event => finish(event, false));
  for (const name of ["pointercancel", "lostpointercapture"])
    window.addEventListener(name, event => finish(event, true));
  control.addEventListener("input", queue);
  new MutationObserver(() => {
    if (control.matches(":disabled")) finish(null, true);
    queue();
  }).observe(control, {attributes: true, attributeFilter: ["disabled"]});
  control.addEventListener("keydown", () => stage.removeAttribute("data-pointer"));
  window.addEventListener("keydown", event => {
    if (event.key === "Tab") stage.removeAttribute("data-pointer");
  });
  window.addEventListener("blur", () => finish(null, true));
  function suspend() {
    finish(null, true);
    cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = undefined;
    pointer = null;
    motion.reset();
    stage.removeAttribute("data-pointer");
    glass.style.opacity = 0;
    thumb.style.opacity = 1;
  }
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", refresh);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) suspend();
    else refresh();
  });

  function syncPreferences() {
    variant.value = prefs.variant;
    if (prefs.tint && !Array.from(tint.options).some(option => option.value === prefs.tint)) {
      tint.add(new Option(prefs.tint, prefs.tint));
    }
    tint.value = prefs.tint ?? "";
    strength.value = prefs.strength;
    interactive.checked = prefs.interactive;
    store.updateLinks(prefs);
    queue();
  }
  material.addEventListener("input", () => {
    prefs = {variant: variant.value, tint: tint.value || null,
      strength: strength.valueAsNumber, interactive: interactive.checked};
    store.save(prefs);
    store.updateLinks(prefs);
    queue();
  });
  window.addEventListener("storage", event => {
    if (!event.key || event.key === store.key) { prefs = store.read(); syncPreferences(); }
  });
  function refresh() { needsLayout = true; queue(); }
  for (const query of [reduced, opaque, contrast, forced]) query.addEventListener("change", refresh);
  new ResizeObserver(refresh).observe(stage);
  window.addEventListener("resize", refresh);

  function bootRenderer() {
    try { renderer = window.createGlassRenderer(glass, {dynamicCapsules: true, outlineCacheSize: 8}); }
    catch { renderer = null; }
    status.textContent = renderer ? "" : "当前使用基础滑块外观。";
    needsUpload = true;
    queue();
  }
  glass.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    finish(null, true);
    pointer = null;
    motion.reset();
    renderer = null;
    status.textContent = "当前使用基础滑块外观。";
    queue();
  });
  glass.addEventListener("webglcontextrestored", bootRenderer);
  syncPreferences();
  bootRenderer();
})();
