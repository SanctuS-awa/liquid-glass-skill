(() => {
  "use strict";
  // A normalized control channel. Velocity is in channel units per second.
  // Solve x'' + 2*damping*omega*x' + omega²*(x-target) = 0 for this interval.
  function step(state, target, seconds, omega = 16, damping = .6) {
    if (seconds > 0) {
      const delta = state.value - target;
      const v = state.velocity;
      const rate = damping * omega;
      let next, velocity;
      if (Math.abs(damping - 1) < 1e-5) {
        const b = v + omega * delta;
        const decay = Math.exp(-omega * seconds);
        next = (delta + b * seconds) * decay;
        velocity = (v - omega * b * seconds) * decay;
      } else if (damping < 1) {
        const w = omega * Math.sqrt(1 - damping * damping);
        const phase = w * seconds, decay = Math.exp(-rate * seconds);
        const s = Math.sin(phase), c = Math.cos(phase);
        next = decay * (delta * c + (v + rate * delta) * s / w);
        velocity = decay * (v * c - (rate * v + omega * omega * delta) * s / w);
      } else {
        const w = omega * Math.sqrt(damping * damping - 1);
        const slow = -omega * omega / (rate + w), fast = -rate - w;
        const a = (v - fast * delta) / (slow - fast), b = delta - a;
        const aNow = a * Math.exp(slow * seconds), bNow = b * Math.exp(fast * seconds);
        next = aNow + bNow;
        velocity = slow * aNow + fast * bNow;
      }
      state.value = target + next;
      state.velocity = velocity;
    }
    if (Math.abs(state.value - target) < .001 && Math.abs(state.velocity) < .01) {
      state.value = target;
      state.velocity = 0;
      return false;
    }
    return true;
  }
  function follow(value, target, seconds, rate = 30) {
    return value + (target - value) * -Math.expm1(-rate * Math.max(0, seconds));
  }
  window.GlassMotion = Object.freeze({step, follow});
})();
