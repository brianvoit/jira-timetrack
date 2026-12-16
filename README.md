# Jira Time Helper

A Firefox, Chrome and Edge extension that starts the right **pm.plaudit.com** timer from a Jira ticket, with an AI-written note (Gemini or Claude) in the format:

```
Description of work done (TICKET-123)
```

Works on `/browse/` issue pages, `/projects/…/issues/…` views, and RapidBoard boards (with an issue selected).

### How the PM timer is chosen
1. **Existing entry** — if a PM entry's note already ends in `(TICKET-123)`, it is resumed.
2. **Listed on the ticket** — a PM project link (`viewProjects=<id>`) or exact project name in the ticket.
3. **Client match** — the Jira key / project name is matched to PM client and site names
   (e.g. `SMARTVEST` → `smartvest.com - Google Ads`), then the AI picks the best-fit timer
   for that client from the ticket's title and description.
4. **No client match** — the AI suggests a timer and you confirm it in a picker. The choice is remembered.

Every start says which timer it used and offers **Change timer**.

---

## Project Structure

```
jira-timetrack/
├── .github/
│   └── workflows/
│       └── release.yml       # Auto-signs and releases on version tag
├── extension/
│   ├── manifest.json
│   ├── background.js         # PM timer flow, toolbar badge
│   ├── content.js            # Jira: reads the issue (REST API), timer button in the board's filter bar
│   ├── gmail.js              # Gmail: reads the open thread, round timer button in the reply row, pause on send
│   ├── popup.html / popup.js # AI note, copy, Today panel, settings
│   ├── lib/
│   │   ├── jira.js           # URL → issue key (single source of truth)
│   │   ├── ai.js             # Gemini / Claude calls, note + project best-fit
│   │   ├── pm.js             # pm.plaudit.com client (Timers page, project tree)
│   │   ├── jira-copy.js      # Jira "Copy task": the whole issue as Markdown for Claude
│   │   └── widget.js         # the timer panel and the stopwatch button that Jira boards and Gmail share
│   └── icons/
│       ├── icon48.png
│       └── icon96.png
├── chrome/                   # Chrome/Edge only: service worker, offscreen page, API shims
├── scripts/
│   ├── build-chrome.mjs      # extension/ + chrome/ → dist/chrome and a zip (Manifest V3)
│   └── publish-chrome.mjs    # uploads the zip to the Chrome Web Store (used by CI)
├── updates.json              # Auto-updated by CI — Firefox polls this for updates
└── README.md
```

---

## One-Time Setup

### 1. Add AMO API secrets to GitHub

Go to **GitHub → Settings → Secrets and variables → Actions** and add:

| Secret name       | Where to get it |
|-------------------|-----------------|
| `AMO_JWT_ISSUER`  | [addons.mozilla.org/developers/addon/api/key](https://addons.mozilla.org/en-US/developers/addon/api/key/) |
| `AMO_JWT_SECRET`  | Same page — shown once at generation time |

`GITHUB_TOKEN` is provided automatically by GitHub Actions — no setup needed.

### 2. Chrome Web Store (Chrome and Edge)

Edge installs and updates from the Chrome Web Store too, so one listing covers both. Until this is
set up, releases still attach `jira-time-helper-chrome.zip` and skip the store.

1. Register at the [Developer Dashboard](https://chrome.google.com/webstore/devconsole) (one-time fee;
   2-step verification required).
2. Run `node scripts/build-chrome.mjs` and upload `dist/jira-time-helper-chrome.zip` by hand. Fill in the
   Store listing and Privacy tabs, set visibility to **Unlisted**, and publish. The API can't create an item.
3. In [Google Cloud](https://console.cloud.google.com), enable the **Chrome Web Store API**, create a
   **service account** (no roles needed) and a JSON key for it. Add its email under **Account** in the
   Developer Dashboard.
4. Add these GitHub secrets:

| Secret name           | Value |
|-----------------------|-------|
| `CWS_SERVICE_ACCOUNT` | The whole JSON key file |
| `CWS_PUBLISHER_ID`    | Developer Dashboard → Publisher → Settings |
| `CWS_EXTENSION_ID`    | The item's 32-character ID |

---

## Releasing a New Version

Every release is triggered by pushing a **version tag**. The workflow will:
1. Sign the extension via Mozilla AMO
2. Create a GitHub Release with the signed `.xpi` attached
3. Automatically update `updates.json` so existing installs update silently
4. Build the Chrome/Edge version, attach its zip, and submit it to the Chrome Web Store. Google reviews
   each version, so Chrome and Edge can get it later than Firefox.

### Steps

**1. Update the version in `extension/manifest.json`**

**2. Commit and tag:**
```bash
git add .
git commit -m "chore: bump version to X.X"
git tag vX.X
git push origin main --tags
```

That's it. GitHub Actions handles the rest. Check the **Actions** tab to watch it run.

---

## First Install

After the first release completes:

1. Go to the GitHub Release page
2. Download `jira-time-helper.xpi`
3. Drag and drop it into Firefox → click **Add**

Future updates are delivered automatically — Firefox polls `updates.json` and installs new versions silently.

---

## Usage

1. Be signed in to **pm.plaudit.com** in Firefox.
2. First time: click the toolbar icon → **···** and add an AI key
   - **Gemini:** key at [aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey)
   - **Claude:** key at [console.anthropic.com/settings/keys](https://console.anthropic.com/settings/keys)
3. Open a Jira issue and start its timer. On boards, click the stopwatch in the filter bar at the top, between copy link
   and expand/contract (while timing it turns green and shows the entry's time today, e.g. `1:05`; click again to pause; hover for the day's total). On issue pages, click
   **▶ Start timer** (bottom-right). **▶ Start PM timer** in the popup lets you edit the note first.
4. The toolbar badge shows the running timer's elapsed time, or **!** if a timer has been running too long.
5. The popup's **Today** panel shows hours logged today (every timer, billable or not) against your daily goal (default 6.5 h, set in **···**)
   and flags runaway timers and entries without notes.
6. **Blank PM timers get filled in.** Start timers straight in PM without a note if you like: at the end of
   the day (default 4:30 pm, set in **···**) the extension writes a note on each of today's blank entries
   from the Jira tickets you touched for that client (and timer) that aren't logged yet —
   `Description (MARY-53)`, or `Description (MARY-60, MARY-61)` when one entry covers several. Existing notes are
   never changed; blank entries with no matching ticket are left and listed. **Fill N blank timers** in the
   popup's Today card does it on demand. **Jira tickets today** lists what you touched with its PM time.
7. **Gmail:** open a client email and click the round **⏱** button next to Reply all / Reply / Forward (it turns green while timing; click again to pause). The client is matched from the
   email **addresses only** (domain → PM client/site names, choices remembered); the AI picks among that
   client's timers from the subject and latest message. The note is always
   `Correspondence with client about X, Y, and Z` (broad topics only). One PM entry per thread — coming
   back to the thread resumes it. Sending a reply pauses the thread's timer. Addresses are never sent to
   the AI; quoted history is dropped and emails/phones are redacted (turn off "Use the email's text" in
   **···** to send the subject only).
8. **End of day** (weekdays): fills blank timers, then one notification with what was filled, anything left
   blank, and today's hours vs your goal.
9. **Timers left running after hours get paused** (weekdays, default 5:00 pm, set in **···**). A timer that was already
   running before then is paused (PM's Pause button) once today's total reaches your daily goal, with a warning 5 minutes
   ahead. Click the warning to keep it running tonight. Timers you start after 5:00 are left alone. A timer still
   running from a past day is paused as soon as Firefox sees it, and the notification says how much to trim in PM.
10. **Copy a Jira task for Claude:** the copy icon in the issue header (left of ⋯ on boards; before Share/Export
   on issue pages) copies the whole task as Markdown — title and link, description, Smart Checklist, sub-tasks,
   linked issues (with a short excerpt of each), web links, attachments (names and links) and every comment,
   oldest first. Read from Jira as you; it only goes to your clipboard.

---

## Development

To test locally without releasing:

1. Open Firefox → go to `about:debugging`
2. Click **This Firefox** → **Load Temporary Add-on…**
3. Select `extension/manifest.json`

Changes to files take effect after clicking **Reload** in `about:debugging`.

### Chrome / Edge

1. `node scripts/build-chrome.mjs`
2. Open `chrome://extensions` (or `edge://extensions`) → turn on **Developer mode** → **Load unpacked** → `dist/chrome`

Rebuild and click the reload icon on the extension's card after changes. Edit `extension/`, never `dist/`.

How it differs from Firefox: Chrome's background is a service worker without a DOM, so `background.js` runs in
an offscreen page (`chrome/offscreen.html`) and `chrome/sw.js` relays browser events and API calls to it. It
runs only on `jira.plaudit.com` and `*.atlassian.net` (`JIRA_SITES` in `scripts/build-chrome.mjs`).
