// sw.js — Chrome/Edge only. A thin relay around offscreen.html, where background.js runs
// (see lib/offscreen-shim.js for why). It keeps that page open, passes browser events and
// messages to it, and makes the extension API calls it isn't allowed to make itself.

const OFFSCREEN = 'offscreen.html';

let opening = null;
function ensureOffscreen() {
  opening = opening || (async () => {
    if (await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({
      url: OFFSCREEN,
      reasons: ['DOM_PARSER', 'CLIPBOARD'],
      justification: 'Reads PM’s Timers page (HTML forms) and copies task text to the clipboard.',
    });
  })().finally(() => { opening = null; });
  return opening;
}

// Chrome stops an idle worker after 30 s; API calls reset that while a reply is pending
// (a timer start can involve several PM and AI requests).
async function whileAwake(promise) {
  const id = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  try { return await promise; } finally { clearInterval(id); }
}

// Runs inside a PM tab, so the request carries that page's session.
async function pageRequest(url, init) {
  const r = await fetch(url, { credentials: 'include', ...init });
  return { url: r.url, status: r.status, html: await r.text() };
}

const API = {
  'storage.local.get': keys => chrome.storage.local.get(keys),
  'storage.local.set': items => chrome.storage.local.set(items),
  'tabs.query': q => chrome.tabs.query(q),
  'tabs.create': o => chrome.tabs.create(o),
  'tabs.reload': id => chrome.tabs.reload(id),
  'tabs.sendMessage': (id, msg) => chrome.tabs.sendMessage(id, msg),
  'alarms.create': (name, info) => chrome.alarms.create(name, info),
  'alarms.clear': name => chrome.alarms.clear(name),
  'notifications.create': (id, o) => chrome.notifications.create(id, o),
  'notifications.clear': id => chrome.notifications.clear(id),
  'action.setBadgeText': o => chrome.action.setBadgeText(o),
  'action.setBadgeBackgroundColor': o => chrome.action.setBadgeBackgroundColor(o),
  'action.setTitle': o => chrome.action.setTitle(o),
  fetchInTab: async (tabId, url, init) => {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId }, func: pageRequest, args: [url, init || {}],
    });
    return res?.result ?? null;
  },
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.__jth === 'api') {
    // Only our own offscreen page may use this; content scripts share the message channel.
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL(OFFSCREEN)) return;
    const fn = Object.hasOwn(API, msg.path) ? API[msg.path] : null;
    Promise.resolve()
      .then(() => { if (!fn) throw new Error(`Unsupported call: ${msg.path}`); return fn(...msg.args); })
      .then(value => reply({ value }), e => reply({ error: e?.message || String(e) }));
    return true;
  }
  if (msg?.__jth) return;
  whileAwake(ensureOffscreen().then(() => chrome.runtime.sendMessage({ __jth: 'request', msg })))
    .then(reply, e => reply({ error: e?.message || String(e) }));
  return true;
});

function forward(name, ...args) {
  ensureOffscreen()
    .then(() => chrome.runtime.sendMessage({ __jth: 'event', name, args }))
    .catch(() => {}); // events need no answer
}

chrome.tabs.onUpdated.addListener((id, info) => { if (info.url) forward('tabs.onUpdated', id, info); });
chrome.storage.onChanged.addListener((changes, area) => forward('storage.onChanged', changes, area));
chrome.alarms.onAlarm.addListener(alarm => forward('alarms.onAlarm', alarm));
chrome.notifications.onClicked.addListener(id => forward('notifications.onClicked', id));

// Having these listeners is what starts the worker with the browser and after an update.
chrome.runtime.onStartup.addListener(() => { ensureOffscreen().catch(() => {}); });
chrome.runtime.onInstalled.addListener(() => { ensureOffscreen().catch(() => {}); });
ensureOffscreen().catch(() => {});
