(() => {
  "use strict";

  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const lerp = (start, end, progress) => start + (end - start) * progress;
  // Relative dimensions and press lead follow the public Web RangeSlider geometry.
  const trackThickness = 12 * .75;
  const metrics = Object.freeze({
    trackThickness,
    restWidth: trackThickness * 4.125,
    restHeight: trackThickness * 2.125,
    heldWidth: trackThickness * 7.65625,
    heldHeight: trackThickness * 3.75,
  });

  function stretchAt(speed, secondsSinceMovement) {
    if (secondsSinceMovement >= .08) return 0;
    return .04 * clamp(speed / (10 * metrics.restWidth), -1, 1);
  }

  function geometry(track, displayFraction, state, reduced = false) {
    const unit = track.height / trackThickness;
    const value = clamp(displayFraction, 0, 1);
    const press = clamp(state.open, 0, 1);
    const shape = reduced ? 0 : clamp(state.open, 0, 1.15);
    const stretch = reduced ? 0 : state.stretch * press;
    const width = lerp(metrics.restWidth, metrics.heldWidth, shape) * unit * (1 + Math.abs(stretch));
    const height = lerp(metrics.restHeight, metrics.heldHeight, shape) * unit * (1 - .45 * Math.abs(stretch));
    const center = lerp(track.x1, track.x2, value);
    const lead = reduced ? 0 : 22 / 32 * track.height * press;
    return {
      x: center - lead - .4 * metrics.restWidth * unit * stretch - width / 2,
      y: track.y - height / 2,
      width,
      height,
      radius: height / 2,
      fillWidth: center - track.x1,
      glassAlpha: press * press * (3 - 2 * press),
    };
  }

  function createMotion() {
    const spring = { value: 0, velocity: 0 };
    const state = { open: 0, press: 0, light: 0, stretch: 0 };

    function reset(open = 0, press = 0, light = 0) {
      spring.value = open;
      spring.velocity = 0;
      Object.assign(state, { open, press, light, stretch: 0 });
    }

    function update(target, seconds, reduced) {
      if (reduced) {
        reset(target.open, target.press, target.light);
        return false;
      }

      let running = GlassMotion.step(spring, target.open, seconds);
      state.open = spring.value;
      for (const key of ["press", "light", "stretch"]) {
        const rate = key === "stretch" ? 1 / .045 : 25;
        const tolerance = key === "stretch" ? .0001 : .002;
        state[key] = GlassMotion.follow(state[key], target[key], seconds, rate);
        if (Math.abs(state[key] - target[key]) < tolerance) state[key] = target[key];
        else running = true;
      }
      return running || target.stretch !== 0;
    }

    return { state, reset, update };
  }

  window.GlassRail = { metrics, stretchAt, geometry, createMotion };
})();
