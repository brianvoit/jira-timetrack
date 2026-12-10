// lib/jira-copy.js — "Copy task" for Jira. Adds a copy button to the issue header (left of the
// ⋯ menu on boards; in the issue toolbar on issue pages) that copies the whole task as Markdown,
// ready to paste into Claude or anywhere else:
//   title + link, description, Smart Checklist, sub-tasks, linked issues (with a short excerpt
//   of each one's description), web links, attachments (names + links), all comments.
// Everything is read from Jira's REST API as the signed-in user and goes only to the clipboard.
(() => {
  if (globalThis.JiraCopy) return;

  const EXCERPT_CHARS = 500;  // per linked issue
  const MAX_LINKED = 20;      // linked issues that get an excerpt
  const TITLE = 'Copy task for Claude — title, description, checklist, links, attachments and comments';

  let opts = null; // { fetch, base: () => string, notify?: (text, kind) => void }

  // ── Jira REST ───────────────────────────────────────────────────
  async function getJson(path) {
    const res = await opts.fetch(`${opts.base()}${path}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!res.ok) {
      const e = new Error(res.status === 404 ? 'Jira couldn’t find this issue.' : `Jira returned ${res.status}.`);
      e.status = res.status;
      throw e;
    }
    return res.json();
  }

  async function allComments(key) {
    const list = [];
    for (let page = 0; page < 20; page++) {
      const res = await getJson(`/rest/api/2/issue/${encodeURIComponent(key)}/comment?expand=renderedBody&startAt=${list.length}&maxResults=100`);
      list.push(...(res.comments || []));
      if (!res.comments?.length || list.length >= (res.total ?? 0)) break;
    }
    return list;
  }

  // Short plain-text excerpts of the linked issues' descriptions, keyed by issue key.
  async function linkedExcerpts(keys) {
    if (!keys.length) return {};
    const out = {};
    const take = i => { out[i.key] = excerpt(i.renderedFields?.description, i.fields?.description); };
    try {
      const jql = encodeURIComponent(`issuekey in (${keys.join(',')})`);
      const res = await getJson(`/rest/api/2/search?jql=${jql}&fields=description&expand=renderedFields&maxResults=${keys.length}`);
      (res.issues || []).forEach(take);
    } catch {
      // One deleted or hidden issue fails the whole search — fetch them one by one instead.
      for (const k of keys) {
        try { take(await getJson(`/rest/api/2/issue/${encodeURIComponent(k)}?fields=description&expand=renderedFields`)); } catch { /* skip */ }
      }
    }
    return out;
  }

  // ── Smart Checklist (Railsware) ─────────────────────────────────
  // Read from Jira's data first (an issue property or a "Checklist" field), then from the
  // add-on's frame on the page. Text format: "- open", "+ done", "~ in progress", "x skipped",
  // "# header", "> details".
  async function checklist(key, issue) {
    try {
      const { keys = [] } = await getJson(`/rest/api/2/issue/${encodeURIComponent(key)}/properties`);
      for (const p of keys.filter(p => /checklist/i.test(p.key))) {
        const { value } = await getJson(`/rest/api/2/issue/${encodeURIComponent(key)}/properties/${encodeURIComponent(p.key)}`);
        const items = parseChecklist(value);
        if (items.length) return items;
      }
    } catch { /* no properties API or no access */ }
    for (const [id, name] of Object.entries(issue.names || {})) {
      if (!/checklist/i.test(name) || /progress|status/i.test(name)) continue;
      const items = parseChecklist(issue.fields?.[id]);
      if (items.length) return items;
    }
    return checklistFromFrame(key);
  }

  function parseChecklist(value, depth = 0) {
    if (value == null || depth > 3) return [];
    if (typeof value === 'string') {
      const s = value.trim();
      if (/^[[{]/.test(s)) { try { return parseChecklist(JSON.parse(s), depth + 1); } catch { /* plain text */ } }
      return parseChecklistText(s);
    }
    if (Array.isArray(value)) {
      return value.map(v => {
        if (typeof v === 'string') return { text: v, status: 'open' };
        const text = v.name || v.text || v.title || v.summary || v.label;
        if (!text) return null;
        const st = String(v.status?.name ?? v.status ?? v.state ?? '').toLowerCase();
        const done = v.checked === true || v.isChecked === true || v.done === true || v.completed === true || /done|checked|complete/.test(st);
        return { text: String(text), status: done ? 'done' : /skip|cancel/.test(st) ? 'skipped' : /progress/.test(st) ? 'in progress' : 'open' };
      }).filter(Boolean);
    }
    if (typeof value === 'object') {
      for (const k of ['items', 'checklist', 'checklistItems', 'value', 'text', 'markdown']) {
        const items = parseChecklist(value[k], depth + 1);
        if (items.length) return items;
      }
    }
    return [];
  }

  function parseChecklistText(text) {
    const STATUS = { '-': 'open', '*': 'open', '+': 'done', '~': 'in progress', x: 'skipped', X: 'skipped' };
    const out = [];
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.trimEnd();
      if (!line.trim()) continue;
      let m;
      if ((m = line.match(/^\s*#{1,6}\s+(.+)/))) out.push({ header: m[1].trim() });
      else if ((m = line.match(/^\s*([-*+~xX])\s+(.+)/))) out.push({ text: m[2].trim(), status: STATUS[m[1]] });
      else if ((m = line.match(/^\s*>\s?(.*)/)) && out.length && out[out.length - 1].text) (out[out.length - 1].details ||= []).push(m[1]);
      else out.push({ text: line.trim(), status: 'open' });
    }
    return out;
  }

  function checklistFromFrame(key) {
    const shown = document.querySelector('#ghx-detail-issue')?.dataset.issuekey || keyFromIssuePage();
    if (shown && shown !== key) return [];
    let doc = null;
    try { doc = document.querySelector('iframe#rw-checklist')?.contentDocument; } catch { return []; }
    return [...(doc?.querySelectorAll('#checklist-app .item') || [])].map(el => {
      const text = (el.querySelector('.item-text, .item-summary') || el).textContent.replace(/\s+/g, ' ').trim();
      const box = el.querySelector('input[type="checkbox"]');
      const cls = `${el.className} ${el.querySelector('.checkbox')?.className || ''}`;
      const done = box ? box.checked : /\b(checked|done|completed?)\b/i.test(cls);
      const details = el.querySelector('.item-details, .item-description')?.textContent.replace(/\s+/g, ' ').trim();
      return text ? { text, status: done ? 'done' : 'open', details: details ? [details] : undefined } : null;
    }).filter(Boolean);
  }

  function renderChecklist(items) {
    return items.map(i => {
      if (i.header) return `**${i.header}**`;
      const box = i.status === 'done' ? '[x]' : '[ ]';
      const text = i.status === 'skipped' ? `~~${i.text}~~ (skipped)` : i.status === 'in progress' ? `${i.text} (in progress)` : i.text;
      return `- ${box} ${text}` + (i.details || []).map(d => `\n  ${d}`).join('');
    }).join('\n');
  }

  // ── Jira's rendered HTML → Markdown ─────────────────────────────
  // topLevel: the Markdown level the text's biggest heading becomes (3 under "## Description").
  function toMarkdown(html, topLevel = 3) {
    const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
    const levels = [...doc.querySelectorAll('h1, h2, h3, h4, h5, h6')].map(h => Number(h.tagName[1]));
    const offset = levels.length ? topLevel - Math.min(...levels) : 0;
    return tidy(md(doc.body.firstChild, { offset }));
  }

  const tidy = s => s.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+\n/g, '\n\n').replace(/\n{3,}/g, '\n\n').trim();
  const absUrl = href => { try { return new URL(href, opts.base() + '/').href; } catch { return href; } };

  function md(node, ctx) {
    if (node.nodeType === Node.TEXT_NODE) return ctx.pre ? node.nodeValue : node.nodeValue.replace(/\s+/g, ' ');
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toLowerCase();
    const kids = (c = ctx) => [...node.childNodes].map(n => md(n, c)).join('');
    const wrap = (mark) => { const t = kids(); const s = t.trim(); return s ? t.replace(s, () => `${mark}${s}${mark}`) : t; };
    switch (tag) {
      case 'script': case 'style': case 'noscript': case 'button': return '';
      case 'br': return '\n';
      case 'p': case 'div': case 'section': case 'article': return `\n\n${kids().trim()}\n\n`;
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
        return `\n\n${'#'.repeat(Math.max(1, Math.min(6, Number(tag[1]) + ctx.offset)))} ${kids().replace(/\s+/g, ' ').trim()}\n\n`;
      case 'strong': case 'b': return wrap('**');
      case 'em': case 'i': case 'cite': return wrap('*');
      case 'del': case 's': case 'strike': return wrap('~~');
      case 'code': case 'tt': case 'kbd': return ctx.pre ? kids() : `\`${node.textContent.replace(/\s+/g, ' ').trim()}\``;
      case 'pre': return `\n\n\`\`\`\n${node.textContent.replace(/\n+$/, '')}\n\`\`\`\n\n`;
      case 'blockquote': return `\n\n${tidy(kids()).split('\n').map(l => `> ${l}`).join('\n')}\n\n`;
      case 'hr': return '\n\n---\n\n';
      case 'img': {
        if (node.classList.contains('emoticon')) return node.getAttribute('alt') || '';
        const src = node.getAttribute('src') || '';
        const name = node.getAttribute('alt') || decodeURIComponent(src.split('?')[0].split('/').pop() || 'image');
        return `[image: ${name}]`;
      }
      case 'a': {
        const text = kids().replace(/\s+/g, ' ').trim();
        const href = node.getAttribute('href');
        // @mentions → just the person's name.
        if (node.classList.contains('user-hover') || /ViewProfile\.jspa/i.test(href || '')) return text;
        if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return text;
        const url = absUrl(href);
        return !text || text === href || text === url ? url : `[${text}](${url})`;
      }
      case 'ul': case 'ol': return list(node, ctx);
      case 'table': return table(node, ctx);
      default: return kids();
    }
  }

  function list(node, ctx) {
    let n = 0;
    const ordered = node.tagName === 'OL';
    const items = [...node.children].filter(c => c.tagName === 'LI').map(li => {
      const body = tidy([...li.childNodes].map(c => md(c, ctx)).join('')).replace(/\n{2,}/g, '\n');
      const marker = ordered ? `${++n}.` : '-';
      const [first, ...rest] = body.split('\n');
      return `${marker} ${first}${rest.map(l => `\n${' '.repeat(marker.length + 1)}${l}`).join('')}`;
    });
    return `\n\n${items.join('\n')}\n\n`;
  }

  function table(node, ctx) {
    const rows = [...node.querySelectorAll('tr')].map(tr => [...tr.children].map(cell =>
      tidy([...cell.childNodes].map(c => md(c, ctx)).join('')).replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim()));
    if (!rows.length) return '';
    const width = Math.max(...rows.map(r => r.length));
    const line = r => `| ${[...r, ...Array(width - r.length).fill('')].join(' | ')} |`;
    return `\n\n${[line(rows[0]), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n')}\n\n`;
  }

  function excerpt(html, raw) {
    const text = (html ? new DOMParser().parseFromString(html, 'text/html').body.textContent : raw || '')
      .replace(/\s+/g, ' ').trim();
    if (text.length <= EXCERPT_CHARS) return text;
    const cut = text.slice(0, EXCERPT_CHARS);
    return `${cut.slice(0, cut.lastIndexOf(' ') > 300 ? cut.lastIndexOf(' ') : EXCERPT_CHARS).replace(/[\s,;:.–-]+$/, '')}…`;
  }

  // ── The Markdown ────────────────────────────────────────────────
  const pad2 = n => String(n).padStart(2, '0');
  function fmtDate(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return iso || '';
    const h = d.getHours();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${h % 12 || 12}:${pad2(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
  }
  function fmtSize(bytes) {
    if (!(bytes > 0)) return '';
    return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }
  const section = (title, body) => `## ${title}\n\n${body}`;

  async function buildTaskMarkdown(key) {
    const issue = await getJson(`/rest/api/2/issue/${encodeURIComponent(key)}?fields=*all&expand=renderedFields,names`);
    const f = issue.fields || {};
    const r = issue.renderedFields || {};
    const links = f.issuelinks || [];
    const linkedKeys = [...new Set(links.map(l => (l.outwardIssue || l.inwardIssue)?.key).filter(Boolean))].slice(0, MAX_LINKED);

    const [comments, remote, checks, excerpts] = await Promise.all([
      allComments(issue.key).catch(() => (f.comment?.comments || []).map((c, i) => ({ ...c, renderedBody: r.comment?.comments?.[i]?.body }))),
      getJson(`/rest/api/2/issue/${encodeURIComponent(issue.key)}/remotelink`).catch(() => []),
      checklist(issue.key, issue).catch(() => []),
      linkedExcerpts(linkedKeys).catch(() => ({})),
    ]);

    const parts = [`# ${issue.key}: ${(f.summary || '').trim()}`, `${opts.base()}/browse/${issue.key}`];

    const desc = r.description ? toMarkdown(r.description, 3) : (f.description || '').trim();
    parts.push(section('Description', desc || '_No description._'));

    if (checks.length) parts.push(section('Checklist', renderChecklist(checks)));

    if (f.subtasks?.length) {
      parts.push(section('Sub-tasks', f.subtasks.map(s =>
        `- ${s.key}: ${s.fields?.summary || ''}${s.fields?.status?.name ? ` (${s.fields.status.name})` : ''}`).join('\n')));
    }

    if (links.length) {
      parts.push(section('Linked issues', links.map(l => {
        const other = l.outwardIssue || l.inwardIssue;
        if (!other) return null;
        const rel = (l.outwardIssue ? l.type?.outward : l.type?.inward) || 'linked to';
        const status = other.fields?.status?.name;
        const ex = excerpts[other.key];
        return `- ${rel} ${other.key}: ${other.fields?.summary || ''}${status ? ` (${status})` : ''}${ex ? `\n  > ${ex}` : ''}`;
      }).filter(Boolean).join('\n')));
    }

    const web = (Array.isArray(remote) ? remote : []).map(l => {
      const url = l.object?.url;
      if (!url) return null;
      const title = (l.object?.title || '').trim();
      return `- ${title && title !== url ? `[${title}](${url})` : url}`;
    }).filter(Boolean);
    if (web.length) parts.push(section('Web links', web.join('\n')));

    if (f.attachment?.length) {
      parts.push(section('Attachments', f.attachment.map(a =>
        `- [${a.filename}](${a.content})${fmtSize(a.size) ? ` (${fmtSize(a.size)})` : ''}`).join('\n')));
    }

    if (comments.length) {
      parts.push(section(`Comments (${comments.length}, oldest first)`, comments.map(c => {
        const who = c.author?.displayName || c.author?.name || 'Someone';
        const body = c.renderedBody ? toMarkdown(c.renderedBody, 4) : (c.body || '').trim();
        return `### ${who}, ${fmtDate(c.created)}\n\n${body}`;
      }).join('\n\n')));
    }

    return `${parts.join('\n\n')}\n`;
  }

  // ── Clipboard ───────────────────────────────────────────────────
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return; } catch { /* the click's permission may have lapsed */ }
    const res = await browser.runtime.sendMessage({ type: 'COPY_TEXT', text }).catch(() => null);
    if (!res?.ok) throw new Error('Firefox blocked the copy — click the button again.');
  }

  // ── The button ──────────────────────────────────────────────────
  const NS = 'http://www.w3.org/2000/svg';
  function icon(kind) {
    const svg = document.createElementNS(NS, 'svg');
    Object.entries({ viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor',
      'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })
      .forEach(([k, v]) => svg.setAttribute(k, v));
    svg.style.verticalAlign = 'text-bottom';
    const add = (tag, attrs) => { const el = document.createElementNS(NS, tag); Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v)); svg.appendChild(el); };
    if (kind === 'ok') add('path', { d: 'M20 6 9 17l-5-5' });
    else if (kind === 'err') { add('circle', { cx: '12', cy: '12', r: '9' }); add('path', { d: 'M12 7v6M12 16.5v.5' }); }
    else { add('rect', { x: '9', y: '9', width: '12', height: '12', rx: '2' }); add('path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }); }
    return svg;
  }

  function setIcon(btn, kind, title) {
    btn.replaceChildren(icon(kind));
    btn.style.color = kind === 'ok' ? '#22a06b' : kind === 'err' ? '#c9372c' : '';
    btn.title = title || TITLE;
  }

  async function run(btn, key) {
    if (!key || btn.dataset.busy) return;
    btn.dataset.busy = '1';
    btn.style.opacity = '.55';
    btn.style.cursor = 'progress';
    try {
      const text = await buildTaskMarkdown(key);
      await copyText(text);
      setIcon(btn, 'ok', `Copied ${key} — paste it into Claude`);
      setTimeout(() => setIcon(btn, 'copy'), 2000);
    } catch (e) {
      const msg = `Couldn’t copy ${key}: ${e.message || e}`;
      setIcon(btn, 'err', msg);
      opts.notify?.(msg, 'err');
      setTimeout(() => setIcon(btn, 'copy'), 4000);
    } finally {
      delete btn.dataset.busy;
      btn.style.opacity = '';
      btn.style.cursor = '';
    }
  }

  function makeButton(className, getKey) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `${className} jth-copy`;
    btn.setAttribute('aria-label', 'Copy task for Claude');
    setIcon(btn, 'copy');
    btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); run(btn, getKey()); });
    return btn;
  }

  // Issue key on an issue page or in the issue navigator's detail view.
  function keyFromIssuePage() {
    const el = document.querySelector('#key-val');
    return (el?.dataset.issueKey || el?.textContent || '').trim().toUpperCase() || JiraUrl.issueKeyFromUrl(location.href);
  }

  // Put the button where it belongs, if it isn't there yet. Called every second, because Jira
  // redraws its headers when you move between issues. Returns true if a button is on the page.
  function ensure() {
    let placed = false;
    // Board detail panel: first in the controls, i.e. left of ⋯ and ✕.
    const controls = document.querySelector('#ghx-detail-head .ghx-controls');
    if (controls && document.querySelector('#ghx-detail-issue')?.dataset.issuekey) {
      if (!controls.querySelector('.jth-copy')) {
        controls.prepend(makeButton('aui-button aui-button-compact aui-button-subtle',
          () => document.querySelector('#ghx-detail-issue')?.dataset.issuekey));
      }
      placed = true;
    }
    // Issue page / issue navigator: start of the issue toolbar's right-hand group.
    document.querySelectorAll('.command-bar .aui-toolbar2-secondary, .command-bar .toolbar-split-right').forEach(group => {
      if (!keyFromIssuePage()) return;
      if (!group.querySelector('.jth-copy')) {
        const wrap = document.createElement('div');
        wrap.className = 'aui-buttons';
        wrap.appendChild(makeButton('aui-button toolbar-trigger', keyFromIssuePage));
        group.prepend(wrap);
      }
      placed = true;
    });
    return placed;
  }

  // For the floating panel's fallback button (when the header couldn't be found).
  function copyFrom(btn, key) { return run(btn, key); }
  function decorate(btn) { setIcon(btn, 'copy'); }

  function init(o) { opts = o; }

  globalThis.JiraCopy = { init, ensure, copyFrom, decorate, buildTaskMarkdown, toMarkdown, parseChecklistText, TITLE };
})();
