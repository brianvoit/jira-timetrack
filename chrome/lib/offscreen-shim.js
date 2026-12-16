// lib/offscreen-shim.js — Chrome/Edge only. Runs before background.js in offscreen.html.
//
// Chrome's background is a service worker: no DOMParser, no DOM, and it is shut down when idle.
// The PM client needs all three, so background.js runs unchanged in an offscreen page instead.
// That page may only use chrome.runtime, so this file provides the rest of `browser` by asking
// the service worker (sw.js) to make each call, and receives browser events from it.
(() => {
  const listeners = {};
  const event = name => ({ addListener: fn => { (listeners[name] = listeners[name] || []).push(fn); } });
  let onMessage = null;

  const call = path => async (...args) => {
    const r = await chrome.runtime.sendMessage({ __jth: 'api', path, args });
    if (!r) throw new Error('The extension’s background worker did not answer.');
    if (r.error) throw new Error(r.error);
    return r.value;
  };
  // Fire-and-forget in the original API, so a failure must not become an unhandled rejection.
  const quiet = path => { const c = call(path); return (...args) => { c(...args).catch(() => {}); }; };

  const sendToTab = call('tabs.sendMessage');
  const api = {
    runtime: {
      getURL: path => chrome.runtime.getURL(path),
      onMessage: { addListener: fn => { onMessage = fn; } },
    },
    storage: {
      local: { get: call('storage.local.get'), set: call('storage.local.set') },
      onChanged: event('storage.onChanged'),
    },
    tabs: {
      query: call('tabs.query'),
      create: call('tabs.create'),
      reload: call('tabs.reload'),
      sendMessage: async (...args) => {
        const r = await sendToTab(...args);
        if (r?.__jthError) throw new Error(r.__jthError);
        return r;
      },
      onUpdated: event('tabs.onUpdated'),
    },
    alarms: { create: quiet('alarms.create'), clear: call('alarms.clear'), onAlarm: event('alarms.onAlarm') },
    notifications: {
      create: call('notifications.create'),
      clear: call('notifications.clear'),
      onClicked: event('notifications.onClicked'),
    },
    browserAction: {
      setBadgeText: quiet('action.setBadgeText'),
      setBadgeBackgroundColor: quiet('action.setBadgeBackgroundColor'),
      setTitle: quiet('action.setTitle'),
    },
  };
  Object.defineProperty(globalThis, 'browser', { value: api, configurable: true, writable: true });

  // pm.js uses this to send a request from inside an open PM tab.
  globalThis.fetchInTab = call('fetchInTab');

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.__jth === 'event') {
      (listeners[msg.name] || []).forEach(fn => fn(...msg.args));
      return;
    }
    if (msg?.__jth !== 'request') return; // the service worker relays everything meant for us
    const result = onMessage?.(msg.msg);
    if (typeof result?.then !== 'function') { reply(null); return; }
    result.then(v => reply(v ?? null), e => reply({ __jthError: e?.message || String(e) }));
    return true;
  });
})();
