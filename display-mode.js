/* A virtual desktop viewport for casting. No reload, storage or database changes
 * other than the display preference. Browser/OS rotation remains user controlled. */
(() => {
  const key = "mfp-display-mode-v1";
  const viewport = document.querySelector('meta[name="viewport"]');
  const mobile = "width=device-width,initial-scale=1";
  const desktop = "width=1280";
  let mode = "mobile";
  try { if (localStorage.getItem(key) === "desktop") mode = "desktop"; } catch {}
  function apply() {
    document.documentElement.dataset.mfpDisplay = mode;
    viewport?.setAttribute("content", mode === "desktop" ? desktop : mobile);
  }
  apply();
  window.MFPDisplayMode = Object.freeze({
    get: () => mode,
    set: value => {
      if (value !== "mobile" && value !== "desktop") return;
      mode = value;
      try { localStorage.setItem(key, mode); } catch {}
      apply();
      // Let existing grid resize listeners respond after layout has settled.
      requestAnimationFrame(() => requestAnimationFrame(() => window.dispatchEvent(new Event("resize"))));
    }
  });
})();
