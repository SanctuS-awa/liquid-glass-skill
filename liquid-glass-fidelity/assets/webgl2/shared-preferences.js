(() => {
  "use strict";
  const key = "liquid-glass-web.material.v1";
  const defaults = Object.freeze({variant: "regular", tint: null, strength: 1, interactive: true});
  function normalize(value) {
    return {
      variant: value?.variant === "clear" ? "clear" : "regular",
      tint: typeof value?.tint === "string" && /^#[\da-f]{6}$/i.test(value.tint) ? value.tint.toLowerCase() : null,
      strength: Number.isFinite(value?.strength) ? Math.max(0, Math.min(2, value.strength)) : 1,
      interactive: value?.interactive !== false,
    };
  }
  function read() {
    try { return normalize(JSON.parse(localStorage.getItem(key))); }
    catch { return defaults; }
  }
  function save(value) {
    try { localStorage.setItem(key, JSON.stringify(normalize(value))); } catch {}
  }
  // Browsers may isolate storage for each file: URL. Carry only material settings across local links.
  const address = new URL(location.href);
  let initial = read();
  if (address.protocol === "file:" && address.searchParams.has("material")) {
    try {
      initial = normalize(JSON.parse(address.searchParams.get("material")));
      save(initial);
      address.searchParams.delete("material");
      history.replaceState(null, "", address);
    } catch {}
  }
  function updateLinks(value) {
    if (location.protocol !== "file:") return;
    for (const link of document.querySelectorAll("a[data-glass-link]")) {
      const dest = new URL(link.href);
      dest.searchParams.set("material", JSON.stringify(normalize(value)));
      link.href = dest.href;
    }
  }
  window.GlassPreferences = {key, initial, read, save, updateLinks};
})();
