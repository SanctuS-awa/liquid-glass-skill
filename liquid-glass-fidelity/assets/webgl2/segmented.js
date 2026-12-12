(() => {
  "use strict";
  const group = document.getElementById("choices");
  const radios = Array.from(group.querySelectorAll("input"));
  const art = document.getElementById("art");
  const sheet = art.parentElement;
  const overlay = document.getElementById("lens");
  const source = document.createElement("canvas");
  const colors = {
    sea: ["#153F50", "#367783", "#84B6B2", "#DCE6CC"],
    sand: ["#664935", "#AC7852", "#DCA878", "#EED6AA"],
    clay: ["#622E3A", "#B1534D", "#DE8962", "#F0C3A0"],
    night: ["#252F51", "#485480", "#8B84B2", "#C8ADC3"],
  };
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const opaque = matchMedia("(prefers-reduced-transparency: reduce)");
  const contrast = matchMedia("(prefers-contrast: more)");
  const forced = matchMedia("(forced-colors: active)");
  const store = window.GlassPreferences;
  let prefs = store.initial;
  let selected = Math.max(0, radios.findIndex(radio => radio.checked));
  let target = selected, gesture = null, pointer, suppressClick = false;
  let renderer, layout, pending = 0, previousTime = 0, dirty = true;
  const travel = {position: selected, velocity: 0};
  const lift = {position: 0, velocity: 0};
  const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
  const canAnimate = () => renderer && prefs.interactive && !opaque.matches && !forced.matches;

  function updatePalette() {
    const palette = colors[radios[selected].value];
    document.getElementById("title").textContent = radios[selected].nextElementSibling.textContent;
    sheet.style.background = "linear-gradient(140deg," + palette.join(",") + ")";
    document.getElementById("swatches").replaceChildren(...palette.map(color => {
      const swatch = document.createElement("li");
      swatch.style.setProperty("--color", color);
      swatch.textContent = color;
      return swatch;
    }));
    dirty = true;
  }

  // Artwork is shared by the visible sheet and the source sampled through the lens.
  function paintArt(ctx, w, h, palette) {
    const base = ctx.createLinearGradient(w * .2, 0, w * .8, h);
    palette.forEach((color, i) => base.addColorStop(i / (palette.length - 1), color));
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < palette.length; i++) {
      const x = w * (.06 + .24 * i);
      const curve = ctx.createLinearGradient(x, 0, x + w * .2, h);
      curve.addColorStop(0, palette[Math.min(i + 1, 3)]);
      curve.addColorStop(1, palette[i]);
      ctx.fillStyle = curve;
      ctx.beginPath();
      ctx.moveTo(x + w * .13, 0);
      ctx.bezierCurveTo(x + w * .29, h * .43, x - w * .24, h * .65, x - w * .12, h);
      ctx.lineTo(x + w * .08, h);
      ctx.bezierCurveTo(x + w * .05, h * .62, x + w * .42, h * .36, x + w * .19, 0);
      ctx.fill();
    }
  }
  function prepareScene() {
    const stage = sheet.getBoundingClientRect(), row = group.getBoundingClientRect();
    const pad = Math.ceil(row.height);
    const x = Math.max(0, Math.floor(row.left - stage.left - pad));
    const y = Math.max(0, Math.floor(row.top - stage.top - pad));
    const w = Math.ceil(Math.min(stage.width, row.right - stage.left + pad)) - x;
    const h = Math.ceil(Math.min(stage.height, row.bottom - stage.top + pad)) - y;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const rects = radios.map(radio => radio.parentElement.getBoundingClientRect());
    layout = {centers: rects.map(r => r.left + r.width / 2 - stage.left - x),
      width: rects[0].width, height: rects[0].height, centerY: row.top - stage.top - y + row.height / 2,
      firstClientX: rects[0].left + rects[0].width / 2, step: rects[1].left - rects[0].left};
    const ctx = art.getContext("2d", {alpha: false});
    if (!ctx) return;
    const aw = Math.max(1, Math.round(stage.width * dpr)), ah = Math.max(1, Math.round(stage.height * dpr));
    if (art.width !== aw) art.width = aw;
    if (art.height !== ah) art.height = ah;
    ctx.setTransform(art.width / stage.width, 0, 0, art.height / stage.height, 0, 0);
    paintArt(ctx, stage.width, stage.height, colors[radios[selected].value]);
    if (!renderer) return;
    // One source texel per logical unit. The display canvas can independently use high DPR.
    if (source.width !== w) source.width = w;
    if (source.height !== h) source.height = h;
    const field = source.getContext("2d", {alpha: false});
    if (!field) { renderer.dispose(); renderer = null; return; }
    field.drawImage(art, -x, -y, stage.width, stage.height);
    field.fillStyle = getComputedStyle(group).backgroundColor;
    field.beginPath();
    field.roundRect(row.left - stage.left - x, row.top - stage.top - y, row.width, row.height, row.height / 2);
    field.fill();
    for (const radio of radios) {
      const text = radio.nextElementSibling, style = getComputedStyle(text);
      const bounds = text.getBoundingClientRect(), baseline = text.querySelector("i").getBoundingClientRect();
      field.font = style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
      field.fillStyle = style.color;
      field.fillText(text.textContent, bounds.left - stage.left - x, baseline.top - stage.top - y);
    }
    overlay.style.left = x + "px";
    overlay.style.top = y + "px";
    overlay.style.width = w + "px";
    overlay.style.height = h + "px";
    const ow = Math.round(w * dpr), oh = Math.round(h * dpr);
    if (overlay.width !== ow) overlay.width = ow;
    if (overlay.height !== oh) overlay.height = oh;
    renderer.setBackdrop(source);
  }

  // Exact critically damped step; settling time is independent of display refresh.
  function advance(spring, end, frequency, dt) {
    const delta = spring.position - end;
    const b = spring.velocity + frequency * delta;
    const falloff = Math.exp(-frequency * dt);
    spring.position = end + (delta + b * dt) * falloff;
    spring.velocity = (spring.velocity - b * frequency * dt) * falloff;
    if (Math.abs(spring.position - end) < .001 && Math.abs(spring.velocity) < .02) {
      spring.position = end;
      spring.velocity = 0;
    }
    return spring.position !== end;
  }
  function queue() {
    if (!pending && !document.hidden) pending = requestAnimationFrame(draw);
  }
  function clearMotion() {
    travel.position = target;
    travel.velocity = lift.position = lift.velocity = 0;
    pointer = null;
    group.removeAttribute("data-glass");
  }
  function draw(now) {
    pending = 0;
    const dt = previousTime ? Math.min(.06, (now - previousTime) / 1000) : 1 / 60;
    previousTime = 0;
    if (dirty) {
      dirty = false;
      prepareScene();
    }
    if (!canAnimate() || !layout) { clearMotion(); return; }
    let moving = false, opening = false;
    if (motion.matches) {
      travel.position = target;
      lift.position = gesture ? 1 : 0;
      travel.velocity = lift.velocity = 0;
    } else {
      moving = advance(travel, target, gesture ? 36 : 19, dt);
      opening = advance(lift, gesture || moving ? 1 : 0, 24, dt);
    }
    let contact;
    if (lift.position > 0 || moving) {
      const t = clamp(travel.position, 0, radios.length - 1);
      const i = Math.min(Math.floor(t), radios.length - 2);
      const cx = layout.centers[i] + (layout.centers[i + 1] - layout.centers[i]) * (t - i);
      const pressure = clamp(lift.position, 0, 1);
      const width = layout.width * (1 + .07 * pressure);
      const height = layout.height * (1 + .15 * pressure);
      if (!group.hasAttribute("data-glass")) group.setAttribute("data-glass", "");
      contact = pointer?.sample(now, overlay, source.width, source.height, motion.matches);
      renderer.draw([{x: cx - width / 2, y: layout.centerY - height / 2,
        width, height, restArea: layout.width*layout.height, radius: height / 2, press: pressure, contact}], {...prefs, increasedContrast: contrast.matches});
    } else clearMotion();
    if (moving || opening || contact?.progress < 1) { previousTime = now; queue(); }
  }
  function pointIndex(clientX) {
    return clamp((clientX - layout.firstClientX) / layout.step, 0, radios.length - 1);
  }
  function setSelection(index) {
    if (selected === index) return;
    radios[index].checked = true;
    radios[index].dispatchEvent(new Event("input", {bubbles: true}));
    radios[index].dispatchEvent(new Event("change", {bubbles: true}));
  }
  group.addEventListener("change", event => {
    const index = radios.indexOf(event.target);
    if (index < 0 || !event.target.checked) return;
    selected = index;
    target = index;
    updatePalette();
    queue();
  });
  group.addEventListener("keydown", () => { if (!gesture) pointer = null; });
  group.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || !layout || gesture) return;
    const index = pointIndex(event.clientX);
    pointer = new GlassContact(event);
    gesture = {id: event.pointerId, x: event.clientX, start: index, dragged: false};
    suppressClick = false;
    group.setPointerCapture(event.pointerId);
    target = Math.round(index);
    queue();
  });
  group.addEventListener("pointermove", event => {
    if (gesture?.id !== event.pointerId || !layout) return;
    pointer?.move(event);
    if (Math.abs(event.clientX - gesture.x) > 3) gesture.dragged = true;
    if (gesture.dragged) target = pointIndex(event.clientX);
    queue();
  });
  function finish(event, commit) {
    if (!gesture || (event && gesture.id !== event.pointerId)) return;
    const id = gesture.id;
    const index = commit ? Math.round(gesture.dragged ? pointIndex(event.clientX) : gesture.start) : selected;
    gesture = null;
    if (group.hasPointerCapture(id)) group.releasePointerCapture(id);
    suppressClick = Boolean(commit);
    if (commit) {
      setSelection(index);
      radios[index].focus({preventScroll: true});
    }
    target = selected;
    queue();
  }
  group.addEventListener("pointerup", event => finish(event, true));
  for (const name of ["pointercancel", "lostpointercapture"])
    group.addEventListener(name, event => finish(event, false));
  group.addEventListener("click", event => {
    if (event.detail && suppressClick) { event.preventDefault(); suppressClick = false; }
  }, true);
  window.addEventListener("blur", () => finish(null, false));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      finish(null, false);
      cancelAnimationFrame(pending);
      previousTime = pending = 0;
      clearMotion();
    } else queue();
  });
  function boot() {
    try { renderer = window.createGlassRenderer(overlay); }
    catch { renderer = null; }
    dirty = true;
    queue();
  }
  overlay.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    finish(null, false);
    renderer = null;
    clearMotion();
  });
  overlay.addEventListener("webglcontextrestored", boot);
  function settingsChanged() {
    store.updateLinks(prefs);
    group.style.setProperty("--selection", prefs.tint ? "color-mix(in srgb, " + prefs.tint + " 25%, white)" : "#ffffffdc");
    queue();
  }
  window.addEventListener("storage", event => {
    if (!event.key || event.key === store.key) { prefs = store.read(); settingsChanged(); }
  });
  for (const query of [motion, opaque, forced, contrast]) query.addEventListener("change", settingsChanged);
  const resize = () => { dirty = true; queue(); };
  const observer = new ResizeObserver(resize);
  observer.observe(sheet);
  observer.observe(group);
  document.fonts?.ready.then(resize);
  window.addEventListener("resize", resize);
  updatePalette();
  settingsChanged();
  boot();
})();
