/* Test preview only. Path scopes don't isolate origin-wide storage. Prefix every
 * browser storage key before any app JS loads. Worker OPFS has a separate pool. */
(() => {
  const prefix = "mfp-pwa-test-v612:";
  for (const method of ["getItem", "setItem", "removeItem"]) {
    const original = Storage.prototype[method];
    Storage.prototype[method] = function(key, ...args) {
      return original.call(this, prefix + String(key), ...args);
    };
  }
  for (const method of ["open", "deleteDatabase"]) {
    const original = IDBFactory.prototype[method];
    IDBFactory.prototype[method] = function(name, ...args) {
      return original.call(this, prefix + String(name), ...args);
    };
  }
})();
