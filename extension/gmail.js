// gmail.js — runs on mail.google.com. Adds the shared "Start timer" button to an open
// email thread (one PM entry per thread) and pauses that timer when you send a reply.
//
// Privacy: the client is matched from email ADDRESSES only (in the background, no AI).
// The AI only sees the subject and the latest message, with quoted history removed,
// email addresses / phone numbers redacted, and length capped — or the subject alone
// if "Use email text" is off in settings.
(() => {
  if (window.__jiraTimeHelperGmail) return;
  window.__jiraTimeHelperGmail = true;

  const BODY_LIMIT = 1500;

  // The open conversation is found on the page, not in the URL: with Gmail's reading pane
  // (split view) the URL stays "#inbox" while a thread is open beside the list.
  const visible = el => el.offsetParent !== null;

  function subjectEl() {
    return [...document.querySelectorAll('h2.hP, h2[data-thread-perm-id], h2[data-legacy-thread-id]')].find(visible) || null;
  }

  // Smallest container holding the subject and the message bodies — the conversation only,
  // never the email list next to it (whose sender addresses must not be read).
  function threadRoot() {
    let el = subjectEl();
    while (el && el !== document.body && !el.querySelector('div.a3s')) el = el.parentElement;
    return el && el !== document.body ? el : null;
  }

  // Thread id: Gmail's own id on the subject, else the last URL segment (#inbox/FMfcgzQ…).
  function threadIdFromUrl() {
    const parts = location.hash.replace(/^#/, '').split('?')[0].split('/');
    const last = parts[parts.length - 1];
    return parts.length >= 2 && /^[A-Za-z0-9_-]{16,}$/.test(last) ? last : null;
  }

  function openThreadId() {
    const h2 = subjectEl();
    if (!h2) return null;
    const own = h2.getAttribute('data-thread-perm-id') || h2.getAttribute('data-legacy-thread-id');
    return (own && own.replace(/^#/, '')) || threadIdFromUrl();
  }

  function ownAddress() {
    // Page title: "Subject - you@company.com - Company Mail"
    return (document.title.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [])[0] || null;
  }

  function redact(text) {
    return text
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
      .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, '[phone]')
      .replace(/https?:\/\/\S+/g, '[link]');
  }

  // Text of the latest expanded message, without quoted history or signature.
  function latestMessageText() {
    const bodies = [...(threadRoot()?.querySelectorAll('div.a3s') || [])].filter(visible);
    const last = bodies[bodies.length - 1];
    if (!last) return '';
    const clone = last.cloneNode(true);
    clone.querySelectorAll('.gmail_quote, blockquote, .gmail_signature, .gmail_extra').forEach(n => n.remove());
    // A detached copy has no layout, so innerText won't add line breaks — add them for <br> and blocks.
    clone.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
    clone.querySelectorAll('div, p, li, tr').forEach(el => el.append('\n'));
    let text = clone.textContent || '';
    text = text.split(/\n\s*On .{5,200}wrote:\s*\n/)[0];       // "On Mon, … wrote:" reply header
    text = text.split(/\n-{2,}\s*Original Message\s*-{2,}/i)[0];
    text = redact(text.replace(/\n{3,}/g, '\n\n').trim());
    return text.length > BODY_LIMIT ? text.slice(0, BODY_LIMIT) + '…' : text;
  }

  async function readEmail() {
    const threadId = openThreadId();
    if (!threadId) throw new Error('Open an email thread first.');
    const m = threadRoot();
    if (!m) throw new Error('Open an email thread first.');
    const subject = (subjectEl()?.textContent || document.title.split(' - ')[0]).trim();
    const addresses = [...new Set([...m.querySelectorAll('[email]')].map(el => el.getAttribute('email')).filter(Boolean))];
    const own = ownAddress();
    const { emailUseBody } = await browser.storage.local.get('emailUseBody');
    return {
      threadId,
      subject,
      addresses,
      ownDomain: own ? own.split('@')[1].toLowerCase() : null,
      body: emailUseBody === false ? '' : latestMessageText(),
    };
  }

  // ── Round timer button in Gmail's Reply all / Reply / Forward row ──────
  // Gmail shows that row once, under the last message of the thread. The button copies the
  // Forward button's size and colours so it fits whatever theme (or Stylist restyle) is on.
  // If the row can't be found, the floating panel stays as the way to start the timer.
  let inline = null;      // { host, btn } from TimerWidget.createButton
  let inlineThread = null; // thread whose reply row has had the button (→ compact panel)
  let seenThread = null, seenAt = 0; // when the current thread was first seen

  function replyRow() {
    let root = threadRoot();
    if (!root) return null;
    // The reply row can sit just outside the messages' container: look a few levels up,
    // but never as far as a container that also holds the email list (tr.zA rows).
    for (let i = 0; i < 4 && root; i++, root = root.parentElement) {
      if (root.querySelector('tr.zA')) break;
      // Gmail also has an empty .amn inside each message; only the one with buttons counts.
      const rows = [...root.querySelectorAll('.amn')].filter(r => visible(r) && r.querySelector('.ams, [role="link"], [role="button"]'));
      if (rows.length) return rows[rows.length - 1];
    }
    root = threadRoot();
    // Fallback: the parent of the last visible "Forward" control that also holds "Reply".
    const fwd = [...root.querySelectorAll('[role="link"], [role="button"], button')]
      .filter(el => visible(el) && /^forward$/i.test(el.textContent.trim()));
    const last = fwd[fwd.length - 1];
    return last && /reply/i.test(last.parentElement?.textContent || '') ? last.parentElement : null;
  }

  function buildInline() {
    return TimerWidget.createButton(widget, { className: 'jira-time-helper-inline', what: () => 'this email' });
  }

  // Match the row's buttons: size from Forward, colours from Forward (a secondary button).
  function matchRow(row) {
    const kids = [...row.children].filter(el => el !== inline.host && el.offsetParent !== null);
    const fwd = kids.find(el => /^forward$/i.test(el.textContent.trim())) || kids[kids.length - 1];
    if (!fwd) return;
    const cs = getComputedStyle(fwd);
    const r = fwd.getBoundingClientRect();
    const h = inline.host.style;
    h.setProperty('--size', `${Math.round(Math.max(28, Math.min(48, r.height)))}px`);
    h.setProperty('--bg', cs.backgroundColor);
    h.setProperty('--fg', cs.color);
    h.setProperty('--border', `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`);
    h.setProperty('--shadow', cs.boxShadow);
    // Same spacing as between Reply and Forward (unless the row already uses a flex gap).
    const prev = fwd.previousElementSibling;
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    const space = prev ? Math.round(r.left - prev.getBoundingClientRect().right) : 8;
    h.marginLeft = gap ? '0' : `${Math.max(4, Math.min(24, space))}px`;
  }

  function ensureInline() {
    const threadId = openThreadId();
    const row = threadId ? replyRow() : null;
    if (!row) return;
    if (!inline) inline = buildInline();
    if (inline.host.parentElement !== row) {
      row.appendChild(inline.host);
      matchRow(row);
    }
    inlineThread = threadId;
  }

  const widget = TimerWidget.createWidget({
    // Give Gmail a few seconds to draw the reply row before falling back to the floating panel.
    compact: () => {
      const id = openThreadId();
      if (!id) return false;
      if (id !== seenThread) { seenThread = id; seenAt = Date.now(); }
      return inlineThread === id || Date.now() - seenAt < 3000;
    },
    currentKey: openThreadId,
    label: () => 'this email',
    read: readEmail,
    startMessage: (email, opts) => ({ type: 'PM_START_EMAIL', email, ...opts }),
    runningFor: (status, threadId, ctx) => {
      const entryId = ctx?.emailEntries?.[threadId]?.entryId;
      return entryId ? status.running.find(r => r.id === entryId) : null;
    },
    remember: email => ({
      type: 'email', threadId: email?.threadId, addresses: email?.addresses || [], ownDomain: email?.ownDomain,
    }),
  });

  // ── Pause on send ─────────────────────────────────────────────
  let lastSent = 0;
  async function onSent() {
    const threadId = openThreadId();
    if (!threadId || Date.now() - lastSent < 3000) return;
    lastSent = Date.now();
    const res = await browser.runtime.sendMessage({ type: 'PM_EMAIL_SENT', threadId }).catch(e => ({ error: String(e) }));
    if (res?.paused) widget.notify('Reply sent — paused this email’s timer.', 'ok', res);
    else if (res?.error) widget.notify(res.error, 'err');
  }

  // Gmail's Send button: role=button with a tooltip/label starting "Send" (e.g. "Send ‪(⌘Enter)‬").
  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.('[role="button"]');
    if (!btn) return;
    const label = (btn.getAttribute('data-tooltip') || btn.getAttribute('aria-label') || '').trim();
    if (/^send\b/i.test(label) && !/feedback/i.test(label)) onSent();
  }, true);
  // ⌘/Ctrl+Enter in a compose box.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.closest?.('[contenteditable="true"], [role="textbox"]')) onSent();
  }, true);

  browser.storage.local.get('showGmailButton').then(({ showGmailButton }) => {
    if (showGmailButton === false) return;
    const tick = () => { ensureInline(); widget.sync(); };
    tick();
    setInterval(tick, 1000);
    setInterval(() => { if (document.visibilityState === 'visible') widget.refreshStatus(); }, 60 * 1000);
  });
})();
