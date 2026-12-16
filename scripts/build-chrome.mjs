// Builds the Chrome/Edge extension from the Firefox one: copies extension/, adds chrome/, and
// derives a Manifest V3 manifest, so the version and scripts always match Firefox.
// Usage: node scripts/build-chrome.mjs  →  dist/chrome/ and dist/jira-time-helper-chrome.zip
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const out = join(root, 'dist', 'chrome');
const zip = join(root, 'dist', 'jira-time-helper-chrome.zip');
const SHIM = 'lib/browser-shim.js';

// Jira sites the Chrome/Edge version runs on (Firefox matches any site with Jira-style URLs).
const JIRA_SITES = ['https://jira.plaudit.com/*', 'https://*.atlassian.net/*'];
const JIRA_PATHS = ['/browse/*', '/jira/*', '/secure/RapidBoard.jspa*', '/projects/*/issues/*', '/issues/*'];

rmSync(join(root, 'dist'), { recursive: true, force: true });
const noJunk = { recursive: true, filter: src => !src.endsWith('.DS_Store') };
cpSync(join(root, 'extension'), out, noJunk);
cpSync(join(root, 'chrome'), out, noJunk);

const ff = JSON.parse(readFileSync(join(root, 'extension', 'manifest.json'), 'utf8'));
const isHost = p => p.includes('://');

const manifest = {
  manifest_version: 3,
  name: ff.name,
  version: ff.version,
  description: ff.description,
  minimum_chrome_version: '116',
  icons: { ...ff.icons, 128: 'icons/icon128.png' },
  action: ff.browser_action,
  background: { service_worker: 'sw.js' },
  // "tabs" isn't needed: host access covers Jira/PM tab URLs, activeTab covers the popup.
  permissions: [...ff.permissions.filter(p => !isHost(p) && p !== 'tabs'), 'offscreen', 'scripting'],
  host_permissions: [
    ...JIRA_SITES,
    ...ff.permissions.filter(p => isHost(p) && !p.includes('raw.githubusercontent.com')), // updates come from the store
  ],
  content_scripts: ff.content_scripts.map(cs => ({
    ...cs,
    matches: cs.js.includes('content.js')
      ? JIRA_SITES.flatMap(site => JIRA_PATHS.map(path => site.replace(/\/\*$/, path)))
      : cs.matches,
    js: [SHIM, ...cs.js],
  })),
};
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const popupPath = join(out, 'popup.html');
const popup = readFileSync(popupPath, 'utf8');
const withShim = popup.replace('<script src=', `<script src="${SHIM}"></script>\n<script src=`);
if (withShim === popup) throw new Error('popup.html has no <script src> to put the shim before.');
writeFileSync(popupPath, withShim);

// background.js runs in offscreen.html; its script list must match Firefox's.
const offscreen = readFileSync(join(out, 'offscreen.html'), 'utf8');
const loaded = [...offscreen.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]).slice(1);
if (loaded.join() !== ff.background.scripts.join()) {
  throw new Error(`chrome/offscreen.html loads [${loaded}] but manifest.json lists [${ff.background.scripts}].`);
}
for (const f of manifest.content_scripts.flatMap(cs => cs.js)) {
  if (!existsSync(join(out, f))) throw new Error(`Missing file: ${f}`);
}

execFileSync('zip', ['-qr', '-X', zip, '.'], { cwd: out });
console.log(`Built v${manifest.version}: dist/chrome and dist/jira-time-helper-chrome.zip`);
