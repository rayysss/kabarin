// Kabarin server: serves the PWA, caches the MAGMA snapshot, and sends anonymous Web Push alerts.
// MAGMA credentials stay here (server side) as required by the hackathon rules.
import http from 'node:http';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import webpush from 'web-push';
import { fetchSnapshot, fetchLocation, LOCATION_RANGE } from './lib/magma.js';
import { diffSnapshots, concerns } from './lib/changes.js';
import { parseSubscribe, parseEndpoint } from './lib/validate.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url)); // fileURLToPath: correct drive paths on Windows
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || 'var');
const PORT = Number(process.env.PORT || 3000);
const REFRESH_MS = Math.max(1, Number(process.env.REFRESH_MINUTES || 10)) * 60e3; // rules: no polling under 3 s
const MAX_SUBSCRIPTIONS = 50000;
const zoneCache = new Map(); // "lat,lon" rounded to ~100 m -> { at, data }; hazard maps change rarely
const ZONE_TTL = 24 * 3600e3;
let zoneCalls = { second: 0, count: 0 }; // shortcut: flat JSON file; move to SQLite past this size

const STATIC = [
  ['/vendor/leaflet/', path.join(ROOT, 'node_modules/leaflet/dist')],
  ['/vendor/font/', path.join(ROOT, 'node_modules/@fontsource/plus-jakarta-sans')],
  ['/', path.join(ROOT, 'public')]
];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const CSP = "default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; connect-src 'self' https://nominatim.openstreetmap.org; " +
  "style-src 'self'; script-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

const pushReady = Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
if (pushReady) webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.org', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);

let snapshot = await readJson('snapshot.json');
let subs = (await readJson('subscriptions.json')) || {};

async function readJson(name) {
  try { return JSON.parse(await readFile(path.join(DATA_DIR, name), 'utf8')); } catch { return null; }
}
async function writeJson(name, value) {
  await mkdir(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, name);
  await writeFile(file + '.tmp', JSON.stringify(value), { mode: 0o600 });
  await rename(file + '.tmp', file); // atomic swap so a crash never leaves half a file
}

async function refresh() {
  try {
    const next = await fetchSnapshot();
    const events = diffSnapshots(snapshot, next);
    snapshot = next;
    await writeJson('snapshot.json', snapshot);
    if (events.length) await notify(events);
  } catch (err) {
    console.error('[refresh]', err.message); // keep serving the last snapshot; clients see its age
  }
}

async function notify(events) {
  if (!pushReady) return;
  let changed = false;
  for (const [id, { subscription, places }] of Object.entries(subs)) {
    for (const e of events.filter((ev) => concerns(ev, places))) {
      try {
        await webpush.sendNotification(subscription, JSON.stringify({ title: e.title, body: e.body, url: '/' }), { TTL: 6 * 3600 });
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) { delete subs[id]; changed = true; break; }
        console.error('[push]', err.statusCode || err.message);
      }
    }
  }
  if (changed) await writeJson('subscriptions.json', subs);
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

async function readBody(req) {
  let size = 0; const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 16 * 1024) throw Object.assign(new Error('Data terlalu besar.'), { status: 413 });
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Data harus berupa JSON.'), { status: 400 }); }
}

const subId = (endpoint) => createHash('sha256').update(endpoint).digest('hex');

async function location(res, query) {
  const num = (k) => (query.get(k) ? Number(query.get(k)) : NaN);
  const lat = num('lat'), lon = num('lon');
  const inRange = (n, [a, b]) => Number.isFinite(n) && n >= a && n <= b;
  if (!inRange(lat, LOCATION_RANGE.lat) || !inRange(lon, LOCATION_RANGE.lon)) {
    return send(res, 400, { error: 'Koordinat di luar wilayah Indonesia.' });
  }
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const hit = zoneCache.get(key);
  if (hit && Date.now() - hit.at < ZONE_TTL) return send(res, 200, { fetchedAt: new Date(hit.at).toISOString(), zones: hit.data });
  // Documented limit is 60 requests/second per IP; stay well under it for the whole server.
  const sec = Math.floor(Date.now() / 1000);
  if (zoneCalls.second !== sec) zoneCalls = { second: sec, count: 0 };
  if (++zoneCalls.count > 30) return send(res, 503, { error: 'Server sedang sibuk. Coba lagi sebentar.' });
  const data = await fetchLocation(+lat.toFixed(3), +lon.toFixed(3));
  if (zoneCache.size > 20000) zoneCache.clear(); // shortcut: crude cap; use an LRU if memory matters
  zoneCache.set(key, { at: Date.now(), data });
  send(res, 200, { fetchedAt: new Date().toISOString(), zones: data });
}

async function api(req, res, pathname, query) {
  if (req.method === 'GET' && pathname === '/api/snapshot') {
    return snapshot ? send(res, 200, snapshot) : send(res, 503, { error: 'Data MAGMA belum tersedia. Coba lagi sebentar.' });
  }
  if (req.method === 'GET' && pathname === '/api/location') return location(res, query);
  if (req.method === 'GET' && pathname === '/api/push-key') {
    return send(res, 200, { publicKey: pushReady ? process.env.VAPID_PUBLIC_KEY : null });
  }
  if (req.method === 'POST' && pathname === '/api/subscribe') {
    if (!pushReady) return send(res, 503, { error: 'Notifikasi belum diaktifkan di server.' });
    const { subscription, places } = parseSubscribe(await readBody(req));
    const id = subId(subscription.endpoint);
    if (!subs[id] && Object.keys(subs).length >= MAX_SUBSCRIPTIONS) return send(res, 503, { error: 'Kapasitas notifikasi penuh.' });
    subs[id] = { subscription, places };
    await writeJson('subscriptions.json', subs);
    return send(res, 200, { ok: true });
  }
  if (req.method === 'POST' && pathname === '/api/unsubscribe') {
    delete subs[subId(parseEndpoint(await readBody(req)))];
    await writeJson('subscriptions.json', subs);
    return send(res, 200, { ok: true });
  }
  send(res, 404, { error: 'Tidak ditemukan.' });
}

async function serveStatic(res, pathname) {
  for (const [prefix, dir] of STATIC) {
    if (!pathname.startsWith(prefix)) continue;
    const rel = pathname === '/' ? 'index.html' : pathname.slice(prefix.length);
    const file = path.join(dir, rel);
    if (!file.startsWith(dir + path.sep)) break; // path traversal
    try {
      const body = await readFile(file);
      const cache = prefix === '/' ? 'no-cache' : 'public, max-age=604800';
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': cache });
      return res.end(body);
    } catch { break; }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Tidak ditemukan.');
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
  try {
    const { pathname, searchParams } = new URL(req.url, 'http://x');
    if (pathname.startsWith('/api/')) return await api(req, res, pathname, searchParams);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Metode tidak didukung.' });
    await serveStatic(res, decodeURIComponent(pathname));
  } catch (err) {
    if (err instanceof URIError) err.status = 400;
    if (!err.status) console.error('[server]', err); // internal detail stays in the log, not in the response
    if (!res.headersSent) send(res, err.status || 500, { error: err.status ? err.message : 'Terjadi kesalahan di server.' });
  }
});

await refresh();
setInterval(refresh, REFRESH_MS);
server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.error(`Port ${PORT} sudah dipakai program lain. Tutup program itu, atau isi PORT=3001 di .env.`);
  process.exit(1);
});
server.listen(PORT, () => console.log(`Kabarin berjalan di http://localhost:${PORT}`));
