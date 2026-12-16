// lib/browser-shim.js — Chrome/Edge only. Gives content scripts and the popup the Firefox-style
// `browser` API the extension is written against: promises everywhere, message listeners that
// may return a promise, and tabs.executeScript.
(() => {
  if (globalThis.__jthShim) return;
  globalThis.__jthShim = true;

  // A listener's rejection travels back as { __jthError } so the sender's promise rejects too.
  const unwrap = r => { if (r?.__jthError) throw new Error(r.__jthError); return r ?? undefined; };

  function onMessage(listener) {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (msg?.__jth) return; // service worker <-> offscreen traffic
      const result = listener(msg, sender);
      if (typeof result?.then !== 'function') return;
      result.then(reply, e => reply({ __jthError: e?.message || String(e) }));
      return true; // the reply comes later
    });
  }

  const api = {
    runtime: {
      // async, so that a page left over from before an extension update rejects instead of throwing
      sendMessage: async msg => unwrap(await chrome.runtime.sendMessage(msg)),
      getManifest: () => chrome.runtime.getManifest(),
      getURL: path => chrome.runtime.getURL(path),
      onMessage: { addListener: onMessage },
    },
    storage: {
      local: {
        get: async keys => chrome.storage.local.get(keys),
        set: async items => chrome.storage.local.set(items),
      },
    },
    tabs: { // popup only
      query: async q => chrome.tabs.query(q),
      create: async o => chrome.tabs.create(o),
      sendMessage: async (id, msg) => unwrap(await chrome.tabs.sendMessage(id, msg)),
      executeScript: async (id, { file }) =>
        chrome.scripting.executeScript({ target: { tabId: id }, files: ['lib/browser-shim.js', file] }),
    },
  };
  Object.defineProperty(globalThis, 'browser', { value: api, configurable: true, writable: true });
})();
