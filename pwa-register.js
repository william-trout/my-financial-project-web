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
  const registration = navigator.serviceWorker.register(workerURL, {
    scope: scope.href, updateViaCache: "none"
  });
  registration.catch(error => console.warn("MFP offline setup failed:", error));
  const waitForInstall = worker => new Promise(resolve => {
    if (!worker) {resolve();return;}
    let timer;
    const done = () => {
      if (!["installed","activated","redundant"].includes(worker.state)) return;
      clearTimeout(timer);worker.removeEventListener("statechange",done);resolve();
    };
    timer=setTimeout(()=>{worker.removeEventListener("statechange",done);resolve();},60000);
    worker.addEventListener("statechange",done);done();
  });
  window.MFPPwa = Object.freeze({
    updateURL: new URL("update.html", scope).href,
    canInstall: () => Boolean(installPrompt),
    checkForUpdate: async () => {
      const reg=await registration;
      const probe=new URL(workerURL);probe.searchParams.set("check",Date.now());
      const response=await fetch(probe,{cache:"no-store",credentials:"omit"});
      if(!response.ok)throw Error("The update server is unavailable.");
      const published=(await response.text()).match(/const BUILD = "(\d+)"/)?.[1];
      if(!published)throw Error("The server release could not be identified.");
      if(!reg.installing)await reg.update();
      if(reg.installing)await waitForInstall(reg.installing);
      if(reg.installing)throw Error("The download is still in progress. Try again shortly.");
      const current=document.querySelector(".mfp-app-version")?.textContent.match(/v(\d+)/)?.[1];
      if(!reg.waiting&&current&&Number(published)>Number(current))throw Error("v"+published+" is published, but its download is not ready. Try again shortly.");
      return {ready:Boolean(reg.waiting),published};
    },
    install: async () => {
      const prompt = installPrompt;
      if (!prompt) return;
      installPrompt = null;
      await prompt.prompt();
    }
  });
})();
