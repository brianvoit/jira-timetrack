// content.js — runs on Jira pages. Reads the open issue (via Jira's REST API, with a
// DOM fallback) and shows a small "Start timer" button that starts the matching
// PM timer with an AI-written note.
(() => {
  if (window.__jiraTimeHelper) return; // guard against double injection
  window.__jiraTimeHelper = true;

  const DESC_LIMIT = 1400;

  // ── Reading the issue ─────────────────────────────────────────
  function jiraBase() {
    const meta = document.querySelector('meta[name="ajs-base-url"]');
    return (meta?.content || location.origin).replace(/\/$/, '');
  }

  // Firefox: content.fetch sends the request as the page (with the Jira session).
  const pageFetch = (typeof content !== 'undefined' && content.fetch) ? content.fetch.bind(content) : fetch;

  function trimDescription(text) {
    if (!text) return null;
    const t = text.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    return t.length > DESC_LIMIT ? t.slice(0, DESC_LIMIT) + '…' : t;
  }

  async function issueFromApi(key) {
    const fields = 'summary,description,project,issuetype,status';
    const resp = await pageFetch(`${jiraBase()}/rest/api/2/issue/${encodeURIComponent(key)}?fields=${fields}`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) throw new Error(`Jira API ${resp.status}`);
    const json = await resp.json();
    const f = json.fields || {};
    return {
      key: json.key || key,
      projectKey: f.project?.key || JiraUrl.projectKeyOf(key),
      projectName: f.project?.name || null,
      issueType: f.issuetype?.name || null,
      summary: f.summary || null,
      description: trimDescription(typeof f.description === 'string' ? f.description : null),
      source: 'api',
    };
  }

  // Fallback when the REST API isn't reachable: read what the page shows.
  function issueFromDom(key) {
    const onBoard = JiraUrl.isBoardUrl(location.href);
    const pick = (sels) => { for (const s of sels) { const el = document.querySelector(s); if (el) return el; } return null; };
    const summaryEl = onBoard
      ? pick(['#ghx-detail-issue-title', '.ghx-detail-issue-title', 'input#summary', '.issue-title',
              '[data-field-id="summary"] .value', 'h1[data-testid="issue.views.issue-base.foundation.summary.heading"]',
              '#summary-val'])
      : pick(['h1[data-testid="issue.views.issue-base.foundation.summary.heading"]', '[data-testid*="summary"] h1',
              '#summary-val', 'h1[class*="Summary"]', 'h1']);
    const summary = summaryEl
      ? ((summaryEl.tagName === 'INPUT' || summaryEl.tagName === 'TEXTAREA') ? summaryEl.value : summaryEl.textContent).trim()
      : null;
    const descEl = pick(['.ghx-detail-description .ghx-description', '#ghx-detail-contents .description .value',
      '[data-field-id="description"] .value', '.gh-detail-description',
      '[data-testid="issue.views.issue-base.foundation.description.rendered-field"]',
      '#description-val', '#description .user-content-block']);
    const projectName = document.querySelector('#project-name-val')?.textContent.trim() || null;
    return {
      key,
      projectKey: JiraUrl.projectKeyOf(key),
      projectName,
      summary,
      description: trimDescription(descEl?.innerText || null),
      source: 'page',
    };
  }

  async function readIssue() {
    const key = JiraUrl.issueKeyFromUrl(location.href);
    if (!key) return { key: null };
    try {
      return await issueFromApi(key);
    } catch {
      return issueFromDom(key);
    }
  }

  // ── Today's issues (for the end-of-day list) ─────────────────
  async function searchJira(jql, max = 50) {
    const fields = 'summary,description,project,status';
    const url = `${jiraBase()}/rest/api/2/search?jql=${encodeURIComponent(jql)}&fields=${fields}&maxResults=${max}`;
    const resp = await pageFetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!resp.ok) throw new Error(`Jira search ${resp.status}`);
    const json = await resp.json();
    return (json.issues || []).map(i => ({
      key: i.key,
      projectKey: i.fields?.project?.key || JiraUrl.projectKeyOf(i.key),
      projectName: i.fields?.project?.name || null,
      summary: i.fields?.summary || null,
      description: trimDescription(typeof i.fields?.description === 'string' ? i.fields.description : null),
      status: i.fields?.status?.name || null,
      base: jiraBase(),
    }));
  }

  // Issues viewed today, or assigned to me and updated today, plus any keys the
  // extension saw opened today (so titles show for those too).
  async function jiraToday(keys = []) {
    const queries = [
      'lastViewed >= startOfDay() OR (assignee = currentUser() AND updated >= startOfDay()) ORDER BY lastViewed DESC',
      'assignee = currentUser() AND updated >= startOfDay() ORDER BY updated DESC', // if lastViewed isn't searchable
    ];
    let issues = [];
    for (const q of queries) {
      try { issues = (await searchJira(q)).map(i => ({ ...i, source: 'jira' })); break; } catch { /* next */ }
    }
    const missing = keys.filter(k => !issues.some(i => i.key === k));
    if (missing.length) {
      try {
        issues.push(...(await searchJira(`issuekey in (${missing.join(',')})`, missing.length)).map(i => ({ ...i, source: 'visited' })));
      } catch {
        // One deleted/moved key fails the whole query — fetch individually instead.
        for (const k of missing) {
          try { issues.push({ ...(await issueFromApi(k)), base: jiraBase(), source: 'visited' }); } catch { /* skip */ }
        }
      }
    }
    return { ok: true, issues, base: jiraBase() };
  }

  // ── Messages from the popup / background ──────────────────────
  browser.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'SCRAPE_JIRA') return readIssue();
    if (msg.type === 'JIRA_TODAY') return jiraToday(msg.keys);
    if (msg.type === 'WIDGET_START') { widget.start({ note: msg.note }); return Promise.resolve({ ok: true }); }
  });

  // ── Copy task (lib/jira-copy.js) ──────────────────────────────
  // A copy button in the issue header; if the header can't be found, the floating panel gets one.
  let copyPlaced = false;
  JiraCopy.init({ fetch: pageFetch, base: jiraBase, notify: (text, kind) => widget.notify(text, kind) });
  const placeCopy = () => { try { copyPlaced = JiraCopy.ensure(); } catch { copyPlaced = false; } };
  placeCopy();
  setInterval(placeCopy, 1000);

  // ── Timer button in the board's filter header ─────────────────
  // The pill-shaped bar at the top of a board ends with: … bookmark, copy link, expand/contract.
  // The timer goes between copy link and expand/contract. The bar redraws itself, so this runs
  // every second. Pages without that bar (issue pages) keep the floating panel in the corner.
  const CLICKABLE = 'button, a, [role="button"]';
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const midY = r => r.top + r.height / 2;
  const sameRow = (a, b) => Math.abs(midY(a) - midY(b)) < 14;

  let timerBtn = null;               // { host, btn } from TimerWidget.createButton
  let spot = null;                   // { link, toggle } the button was last placed between
  let headerSeen = Date.now();       // last time the button was in the header (starts as a grace period)

  function boardLinkButton() {
    return [...document.querySelectorAll(CLICKABLE)].find(el =>
      /^copy a link to this board/i.test((el.getAttribute('aria-label') || el.title || el.textContent || '').trim()) && shown(el)) || null;
  }

  // Expand/contract: the nearest control to the right of "copy link", on the same line.
  function expandToggle(link) {
    const l = link.getBoundingClientRect();
    return [...document.querySelectorAll(CLICKABLE)]
      .map(el => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ el, r }) => el !== link && !link.contains(el) && !el.contains(link) && shown(el)
        && sameRow(r, l) && r.left >= l.right - 2 && r.left - l.right < 120)
      .sort((a, b) => a.r.left - b.r.left)[0]?.el || null;
  }

  // Is the button visible, on the bar's line, right of "copy link" and left of expand/contract?
  function sitsRight({ link, toggle }) {
    const b = timerBtn.host.getBoundingClientRect(), l = link.getBoundingClientRect();
    if (!b.width || !sameRow(b, l) || b.left < l.right - 1) return false;
    return !toggle || b.right <= toggle.getBoundingClientRect().left + 1;
  }

  // Same size, colour and spacing as the copy-link button next to it.
  function matchHeader({ link, toggle }, gap) {
    const s = timerBtn.host.style;
    const r = link.getBoundingClientRect();
    s.setProperty('--size', `${Math.round(Math.max(22, Math.min(36, r.height)))}px`);
    s.setProperty('--fg', getComputedStyle(link).color);
    const icon = link.querySelector('svg, img, .aui-icon')?.getBoundingClientRect();
    s.setProperty('--icon', `${Math.round(Math.max(14, Math.min(22, icon?.width || 16)))}px`);
    s.margin = '0';
    const b = timerBtn.host.getBoundingClientRect();
    const fix = have => `${Math.max(0, Math.min(24, Math.round(gap - have)))}px`;
    s.marginLeft = fix(b.left - link.getBoundingClientRect().right); // measured again: sizing the button moved it
    if (toggle) s.marginRight = fix(toggle.getBoundingClientRect().left - b.right);
  }

  function placeTimer() {
    const link = boardLinkButton();
    if (!link) return;
    if (timerBtn?.host.isConnected && spot?.link === link && spot.toggle?.isConnected !== false && sitsRight(spot)) {
      headerSeen = Date.now();
      return;
    }
    if (!timerBtn) {
      timerBtn = TimerWidget.createButton(widget, {
        className: 'jira-time-helper-header',
        what: s => s.key,
        hint: 'Open a task to start its PM timer',
        showTime: true,
        css: HEADER_CSS,
      });
    }
    timerBtn.host.remove();
    const next = { link, toggle: expandToggle(link) };
    const gap = next.toggle ? next.toggle.getBoundingClientRect().left - link.getBoundingClientRect().right : 8;
    // Beside expand/contract if it's part of the bar's line-up, else directly after copy link.
    const tries = [next.toggle && (() => next.toggle.before(timerBtn.host)), () => link.after(timerBtn.host)].filter(Boolean);
    // With the running time first; if the bar is too narrow for that, the icon alone.
    for (const iconOnly of [false, true]) {
      timerBtn.setIconOnly(iconOnly);
      for (const put of tries) {
        put();
        matchHeader(next, gap);
        if (sitsRight(next)) { spot = next; headerSeen = Date.now(); return; }
      }
    }
    timerBtn.host.remove(); // no clean spot: the floating panel comes back
  }

  // A resized window may have room for the time again.
  window.addEventListener('resize', () => { spot = null; });

  const HEADER_CSS = `
    :host { flex: none; }
    button {
      --pad: calc((var(--size) - var(--icon, 16px)) / 2);
      display: inline-flex; align-items: center; justify-content: flex-end; width: auto; padding: 0 var(--pad);
      background: transparent; border-radius: 6px; transition: background-color 120ms, color 120ms;
    }
    button:hover:not(.off) { filter: none; background: color-mix(in srgb, currentColor 10%, transparent); }
    svg { flex: none; width: var(--icon, 16px); height: var(--icon, 16px); }
    button.running { background: #1a7f37; box-shadow: none; }
    button.running:hover:not(.off) { background: #166b2e; }
    /* Running: the green shape grows to the left to show the time, "1:05". */
    .time {
      display: block; max-width: 0; overflow: hidden; white-space: nowrap;
      font: 500 13px/1 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-variant-numeric: tabular-nums;
      transition: max-width 250ms ease, margin 250ms ease;
    }
    button.timed .time { max-width: 60px; margin: 0 5px 0 3px; }
    @media (prefers-reduced-motion: reduce) { .time { transition: none; } }`;

  // ── The Start timer button (shared widget, lib/widget.js) ─────
  const widget = TimerWidget.createWidget({
    extraButton: {
      title: JiraCopy.TITLE,
      init: btn => JiraCopy.decorate(btn),
      onClick: btn => JiraCopy.copyFrom(btn, JiraUrl.issueKeyFromUrl(location.href)),
      visible: () => !copyPlaced && !!JiraUrl.issueKeyFromUrl(location.href),
    },
    currentKey: () => JiraUrl.issueKeyFromUrl(location.href),
    label: key => key,
    read: async () => {
      const issue = await readIssue();
      if (!issue.key) throw new Error('Open an issue first.');
      return issue;
    },
    startMessage: (issue, opts) => ({ type: 'PM_START', issue, ...opts }),
    runningFor: (status, key) => status.running.find(r => JiraUrl.keysInNote(r.note).includes(key)),
    remember: issue => ({ type: 'jira', projectKey: issue?.projectKey }),
    // Boards: the header button replaces the corner panel (a few seconds' grace while the bar draws).
    compact: () => JiraUrl.isBoardUrl(location.href) && Date.now() - headerSeen < 5000,
    anchor: () => (timerBtn?.host.isConnected ? timerBtn.host : null),
  });

  // Opened from the popup's end-of-day list with "▶": start the timer right away.
  if (location.hash === '#jth-start') {
    history.replaceState(null, '', location.pathname + location.search);
    widget.start();
  }

  browser.storage.local.get('showJiraButton').then(({ showJiraButton }) => {
    if (showJiraButton === false) return;
    const tick = () => {
      try { if (JiraUrl.isBoardUrl(location.href)) placeTimer(); } catch { /* corner panel takes over */ }
      widget.sync();
      timerBtn?.paint();
    };
    tick();
    setInterval(tick, 1000);
    // Keep "today" and the running timer fresh while the page is open. The background
    // caches PM's status for a few minutes, so this is cheap.
    setInterval(() => { if (document.visibilityState === 'visible') widget.refreshStatus(); }, 60 * 1000);
  });
})();
