// Uploads dist/jira-time-helper-chrome.zip to the Chrome Web Store and submits it for review.
// Env: CWS_SERVICE_ACCOUNT (the service account's JSON key), CWS_PUBLISHER_ID, CWS_EXTENSION_ID.
// API: https://developer.chrome.com/docs/webstore/using-api
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const { CWS_SERVICE_ACCOUNT, CWS_PUBLISHER_ID, CWS_EXTENSION_ID } = process.env;
const HOST = 'https://chromewebstore.googleapis.com';
const ITEM = `v2/publishers/${CWS_PUBLISHER_ID}/items/${CWS_EXTENSION_ID}`;

async function call(url, init) {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`${new URL(url).pathname} → HTTP ${res.status}: ${text}`);
  return JSON.parse(text || '{}');
}

async function accessToken() {
  const key = JSON.parse(CWS_SERVICE_ACCOUNT);
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/chromewebstore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url');
  const res = await call('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
  });
  return res.access_token;
}

const headers = { Authorization: `Bearer ${await accessToken()}` };
const body = readFileSync(new URL('../dist/jira-time-helper-chrome.zip', import.meta.url));

const upload = await call(`${HOST}/upload/${ITEM}:upload`, { method: 'POST', headers, body });
let state = upload.uploadState;
for (let i = 0; /IN_PROGRESS/.test(state) && i < 30; i++) {
  await new Promise(r => setTimeout(r, 5000));
  state = (await call(`${HOST}/${ITEM}:fetchStatus`, { headers })).lastAsyncUploadState;
}
if (!/SUCCEEDED|SUCCESS/.test(state)) throw new Error(`Upload did not succeed (${state}): ${JSON.stringify(upload)}`);

const published = await call(`${HOST}/${ITEM}:publish`, { method: 'POST', headers });
console.log(`Submitted to the Chrome Web Store: ${JSON.stringify(published)}`);
