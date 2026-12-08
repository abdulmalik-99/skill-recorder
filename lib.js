// Pure helpers: filtering, redaction, SKILL.md generation, and a tiny zip writer.
// Loaded by panel.html; also requirable from Node for testing.
const SR = (() => {
  const NOISE_HOSTS = [
    'google-analytics', 'googletagmanager', 'doubleclick', 'googlesyndication', 'googleadservices',
    'adservice', 'facebook', 'fbcdn', 'connect.facebook', 'hotjar', 'clarity.ms', 'sentry',
    'segment', 'mixpanel', 'amplitude', 'analytics.tiktok', 'snapchat', 'sc-static', 'criteo',
    'newrelic', 'nr-data', 'bugsnag', 'cloudflareinsights', 'intercom', 'onesignal', 'branch.io',
    'appsflyer', 'adjust.com', 'linkedin', 'twitter', 'bing.com', 'yandex', 'datadog', 'fullstory',
    'optimizely', 'firebaselogging', 'app-measurement', 'recaptcha', 'gstatic',
  ];
  const NOISE_PATH = /\/(collect|track|tracking|events?|log|logs|pixel|beacon|metrics|telemetry|analytics|ping)(\/|\?|$)/i;
  const SECRET_HEADERS = /^(cookie|set-cookie|authorization|proxy-authorization|x-csrf-token|x-xsrf-token|x-api-key|x-auth-token)$/i;
  const SECRET_PARAMS = /^(access_?token|refresh_?token|id_?token|token|session(id)?|sid|api_?key|password|passwd|otp)$/i;
  const KEEP_TYPES = new Set(['XHR', 'Fetch', 'Document']);
  const MAX_BODY = 60_000;

  const isNoise = (r) => {
    let u;
    try { u = new URL(r.url); } catch { return true; }
    if (!/^https?:$/.test(u.protocol)) return true;
    if (!KEEP_TYPES.has(r.type)) return true;
    if (NOISE_HOSTS.some((h) => u.hostname.includes(h))) return true;
    if (NOISE_PATH.test(u.pathname)) return true;
    if (r.method === 'OPTIONS') return true;
    return false;
  };

  const redactHeaders = (h = {}) => {
    const out = {};
    for (const [k, v] of Object.entries(h)) out[k] = SECRET_HEADERS.test(k) ? '[redacted]' : v;
    return out;
  };

  const redactUrl = (url) => {
    try {
      const u = new URL(url);
      for (const k of [...u.searchParams.keys()]) if (SECRET_PARAMS.test(k)) u.searchParams.set(k, '[redacted]');
      return u.toString();
    } catch { return url; }
  };

  const redactBody = (body) => {
    if (!body) return body;
    try {
      const j = JSON.parse(body);
      const walk = (o) => {
        if (o && typeof o === 'object') for (const k of Object.keys(o)) {
          if (SECRET_PARAMS.test(k)) o[k] = '[redacted]'; else walk(o[k]);
        }
      };
      walk(j);
      return JSON.stringify(j);
    } catch {
      return body.replace(/((?:^|&)(?:password|passwd|otp|token|access_token)=)[^&]*/gi, '$1[redacted]');
    }
  };

  const shapePath = (url) => {
    try {
      const u = new URL(url);
      return u.origin + u.pathname.replace(/\/\d+(?=\/|$)/g, '/{id}').replace(/\/[0-9a-f]{16,}(?=\/|$)/gi, '/{hash}');
    } catch { return url; }
  };

  const fmtTime = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  const slugify = (s) =>
    (s || 'recorded-site').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'recorded-site';

  // rec = { name, startUrl, startedAt, endedAt, requests: [...], actions: [...], notes: [...] }
  function buildRecording(rec) {
    const t0 = rec.startedAt;
    const requests = rec.requests
      .filter((r) => !isNoise(r))
      .map((r, i) => ({
        id: `r${i + 1}`,
        t: fmtTime(r.at - t0),
        method: r.method,
        url: redactUrl(r.url),
        endpoint: shapePath(r.url),
        type: r.type,
        requestHeaders: redactHeaders(r.requestHeaders),
        postData: redactBody(r.postData),
        status: r.status,
        mimeType: r.mimeType,
        responseBody: r.responseBody ? String(r.responseBody).slice(0, MAX_BODY) : undefined,
        responseTruncated: r.responseBody ? String(r.responseBody).length > MAX_BODY : undefined,
        _at: r.at,
      }));
    const actions = rec.actions.map((a) => ({ t: fmtTime(a.at - t0), kind: a.kind, url: redactUrl(a.url), target: a.target, value: a.value, _at: a.at }));
    const notes = rec.notes.map((n) => ({ t: fmtTime(n.at - t0), text: n.text, _at: n.at }));
    return { requests, actions, notes };
  }

  // Interleave notes, actions and API requests into one ordered timeline.
  function timeline({ requests, actions, notes }) {
    const items = [
      ...notes.map((n) => ({ at: n._at, line: `- **[${n.t}] 🗣 ${n.text}**` })),
      ...actions.map((a) => {
        const tg = a.target || {};
        const what = tg.text || tg.label || tg.name || tg.id || tg.tag || '';
        const v = a.value !== undefined ? ` = "${a.value}"` : '';
        return { at: a._at, line: `  - [${a.t}] ${a.kind}: ${what}${v}` };
      }),
      ...requests
        .filter((r) => r.type !== 'Document' || r.method !== 'GET' || true)
        .map((r) => ({ at: r._at, line: `  - [${r.t}] \`${r.id}\` ${r.method} ${r.endpoint} → ${r.status ?? '?'}` })),
    ];
    return items.sort((a, b) => a.at - b.at).map((x) => x.line).join('\n');
  }

  function endpointTable(requests) {
    const groups = new Map();
    for (const r of requests) {
      if (r.type === 'Document') continue;
      const key = `${r.method} ${r.endpoint}`;
      const g = groups.get(key) || { key, ids: [], statuses: new Set(), mime: r.mimeType };
      g.ids.push(r.id);
      g.statuses.add(r.status);
      groups.set(key, g);
    }
    const rows = [...groups.values()].map(
      (g) => `| \`${g.key}\` | ${g.ids.length} | ${[...g.statuses].join(', ')} | ${g.mime || ''} | ${g.ids.slice(0, 5).join(', ')} |`,
    );
    return ['| Endpoint | Calls | Status | Type | Request ids |', '|---|---|---|---|---|', ...rows].join('\n');
  }

  function buildSkillMd(rec, data, slug) {
    const host = (() => { try { return new URL(rec.startUrl).hostname; } catch { return rec.startUrl; } })();
    const typed = data.actions.filter((a) => a.kind === 'input' && a.value && a.value !== '[redacted]').map((a) => a.value);
    const goal = data.notes[0]?.text || (typed.length ? `the workflow the user recorded (they searched/entered: ${[...new Set(typed)].slice(0, 5).join(', ')})` : 'the workflow the user recorded');
    const date = new Date(rec.startedAt).toISOString().slice(0, 10);
    const origin = (() => { try { return new URL(rec.startUrl).origin; } catch { return rec.startUrl; } })();
    const desc = `Use when the user wants to do this on ${host}: ${goal}`.replace(/\s+/g, ' ').replace(/[<>]/g, '').slice(0, 300);
    return `---
name: ${slug}
description: ${JSON.stringify(desc)}
---

# ${rec.name || host}

A workflow recorded by the user in their own browser on **${host}** (${date}).
The user showed the steps once; your job is to repeat them for new inputs —
by calling the site's own requests, not by clicking through pages.

## What the user did

Their clicks, typed values and page navigations, in order, with the API
requests the page fired at each moment. There is no narration: infer what the
user was doing from what they clicked and typed and from the responses.

${timeline(data) || '- (nothing recorded)'}

## Endpoints seen (noise and tracking removed)

${endpointTable(data.requests)}

Full requests and responses are in \`recording.json\` (look them up by id).

## How to use this skill

1. **Map the request to the user's goal.** Using the timeline, pick the
   request(s) that return the data or perform the action the user wants.
   Typed values in the timeline (e.g. a city or price) usually appear in that
   request's query string or body — those are the parameters. Read the full
   request and its recorded response in \`recording.json\` by id.
2. **Pick how to run it — prefer the browser.**
   - **Browser (preferred).** If you have a browser tool (Claude in Chrome,
     the built-in browser, or similar), open a tab on ${origin}, wait for it
     to load, then run the request from inside the page with the browser's
     JavaScript tool, e.g.
     \`await fetch(url, { method, headers, body, credentials: 'include' }).then(r => r.json())\`.
     The request then leaves from the user's own machine and network with
     their signed-in session, so it works even where your sandbox can't reach
     the site. Copy the recorded headers that matter (content-type, accept,
     custom x-* headers) but never cookies — the page sends its own. Return
     only the fields you need, not the whole response.
   - **Code (fallback).** If you can run Node 18+ with network access to
     ${host}, use \`node replay.mjs <id> --set key=value\` to resend a
     recorded request with new values. A 403 or connection error on every
     request, even ones that worked when recorded, usually means your sandbox
     is blocked from the site — switch to the browser, or tell the user.
3. **Chain requests** when one response feeds the next (ids, tokens,
   cursors, pagination), and compare your first result with the recorded
   response to confirm you rebuilt the request correctly.
4. **Save the work when you can.** If you can write files next to this one,
   save a \`tool.mjs\` (Node) or \`tool.js\` (browser snippet) that takes the
   parameters and returns clean results, and update this file's \`name\` and
   \`description\` to say what the skill really does (e.g. "search rental
   listings on aqar by district and price"). Next time, run that directly.
5. **Answer the user** with the results in a short, readable form.

## Notes

- Cookies, auth headers, tokens and passwords were removed before export. In
  the browser the user's own session is used automatically. In code, a 401 or
  a redirect to login means the user must sign in: ask them to copy their
  cookie into the \`SITE_COOKIE\` env var (\`replay.mjs\` sends it) — never
  invent credentials.
- Respect the site's terms and rate limits; don't hammer endpoints.
`;
  }

  const REPLAY_MJS = `#!/usr/bin/env node
// Resend a recorded request with optional overrides.
//   node replay.mjs r12 --set city=Riyadh --set page=2 [--raw]
// --set changes a query-string param, a JSON body key (dot.path ok), or a
// form body field — whichever exists in the recorded request.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const rec = JSON.parse(readFileSync(join(here, 'recording.json'), 'utf8'));
const [id, ...rest] = process.argv.slice(2);
if (!id) {
  console.log('usage: node replay.mjs <requestId> [--set key=value ...] [--raw]');
  for (const r of rec.requests) console.log(r.id, r.method, r.endpoint, r.status);
  process.exit(0);
}
const req = rec.requests.find((r) => r.id === id);
if (!req) throw new Error('no request ' + id);
const sets = [];
let raw = false;
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === '--set') { const [k, ...v] = rest[++i].split('='); sets.push([k, v.join('=')]); }
  if (rest[i] === '--raw') raw = true;
}
const url = new URL(req.url);
let body = req.postData;
let json;
try { json = body ? JSON.parse(body) : undefined; } catch {}
const form = !json && body && body.includes('=') ? new URLSearchParams(body) : undefined;
for (const [k, v] of sets) {
  const val = /^-?\\d+(\\.\\d+)?$/.test(v) ? Number(v) : v;
  if (url.searchParams.has(k)) url.searchParams.set(k, v);
  else if (json) { const p = k.split('.'); let o = json; while (p.length > 1) o = o[p.shift()] ??= {}; o[p[0]] = val; }
  else if (form) form.set(k, v);
  else url.searchParams.set(k, v);
}
if (json) body = JSON.stringify(json); else if (form) body = form.toString();
const headers = Object.fromEntries(
  Object.entries(req.requestHeaders || {}).filter(([k, v]) => v !== '[redacted]' && !k.startsWith(':') && !/^(host|content-length|accept-encoding|connection)$/i.test(k)),
);
if (process.env.SITE_COOKIE) headers.cookie = process.env.SITE_COOKIE;
const res = await fetch(url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
const text = await res.text();
console.error(res.status, req.method, url.toString());
if (raw) { console.log(text); process.exit(0); }
try { console.log(JSON.stringify(JSON.parse(text), null, 2).slice(0, 20000)); }
catch { console.log(text.slice(0, 5000)); }
`;

  // ---- minimal zip writer (store, no compression) ----
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

  function zip(files) {
    const enc = new TextEncoder();
    const chunks = [];
    const central = [];
    let offset = 0;
    const d = new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
      const name = enc.encode(f.name);
      const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      chunks.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true); ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((s, c) => s + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    const parts = [...chunks, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let p = 0;
    for (const part of parts) { out.set(part, p); p += part.length; }
    return out;
  }

  function buildSkillZip(rec) {
    const slug = slugify(rec.name);
    const data = buildRecording(rec);
    const strip = (arr) => arr.map(({ _at, ...x }) => x);
    const recording = {
      site: rec.startUrl,
      recordedAt: new Date(rec.startedAt).toISOString(),
      durationSec: Math.round((rec.endedAt - rec.startedAt) / 1000),
      notes: strip(data.notes),
      actions: strip(data.actions),
      requests: strip(data.requests),
    };
    const files = [
      { name: `${slug}/SKILL.md`, data: buildSkillMd(rec, data, slug) },
      { name: `${slug}/recording.json`, data: JSON.stringify(recording, null, 2) },
      { name: `${slug}/replay.mjs`, data: REPLAY_MJS },
    ];
    return { slug, bytes: zip(files), stats: { requests: data.requests.length, actions: data.actions.length, notes: data.notes.length } };
  }

  return { isNoise, buildRecording, buildSkillMd, buildSkillZip, zip, crc32, slugify };
})();
if (typeof module !== 'undefined') module.exports = SR;
