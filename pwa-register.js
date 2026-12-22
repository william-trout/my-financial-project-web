/* Installation is enhancement-only: never reload or interrupt an open budget. */
(() => {
  if (!("serviceWorker" in navigator)) return;
  const workerURL = new URL("sw.js", document.currentScript.src);
  const scope = new URL("./", workerURL);
  let installPrompt = null;
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    installPrompt = event;
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    navigator.storage?.persist?.().catch(() => {});
  });
  window.MFPPwa = Object.freeze({
    updateURL: new URL("update.html", scope).href,
    canInstall: () => Boolean(installPrompt),
    install: async () => {
      const prompt = installPrompt;
      if (!prompt) return;
      installPrompt = null;
      await prompt.prompt();
    }
  });
  navigator.serviceWorker.register(workerURL, {
    scope: scope.href,
    updateViaCache: "none"
  }).catch(error => console.warn("MFP offline setup failed:", error));
})();
