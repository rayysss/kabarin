// The one place that talks to the MAGMA API ("MAGMA - OPEN API v2" Postman documentation).
// Only documented endpoints are called. Everything else uses the normalized snapshot built here
// (shape: see data/sample.json). Official texts are passed through; HTML tags are only stripped for display.
//
// With MAGMA_BASE_URL unset, the app serves data/sample.json, flagged as sample data.

import { readFile } from 'node:fs/promises';

const SAMPLE = new URL('../data/sample.json', import.meta.url);
const LOGIN_MIN_INTERVAL = 60 * 60e3; // documented: 1 successful login per hour per app_id

let token = process.env.MAGMA_TOKEN || null; // the token lasts the whole subscription; set it to skip logins on restart
let lastLogin = 0;

export const isLive = () => Boolean(process.env.MAGMA_BASE_URL);

async function api(path, opts = {}) {
  const res = await fetch(new URL(path, process.env.MAGMA_BASE_URL), { ...opts, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw Object.assign(new Error(`MAGMA ${path.split('?')[0]} menjawab HTTP ${res.status}`), { status: res.status });
  return res.json();
}

async function getToken() {
  if (token) return token;
  if (Date.now() - lastLogin < LOGIN_MIN_INTERVAL) throw new Error('Login MAGMA dibatasi 1 kali per jam; tunggu atau isi MAGMA_TOKEN.');
  const { MAGMA_APP_ID: appId, MAGMA_SECRET_KEY: secretKey } = process.env;
  if (!appId || !secretKey) throw new Error('MAGMA_APP_ID dan MAGMA_SECRET_KEY belum diisi di .env.');
  lastLogin = Date.now();
  // Documented: POST /api/login/stakeholder?app_id=&secret_key= -> { token, type, days_remaining, expired_at }
  const res = await api(`/api/login/stakeholder?${new URLSearchParams({ app_id: appId, secret_key: secretKey })}`, { method: 'POST' });
  if (!res.token) throw new Error('Login MAGMA tidak mengembalikan token.');
  return (token = res.token);
}

// HTML from MAGMA rendered as plain text; the words are left exactly as published.
const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', deg: '°', hellip: '…' };
export function htmlToText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m)
    .replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n\s*\n+/g, '\n').trim();
}

const wibIso = (local) => (local ? local.replace(' ', 'T') + '+07:00' : null); // documented: local_datetime is always WIB

export function normalize({ vars, byLevel, quakes, ground }) {
  if (!Array.isArray(vars) || !Array.isArray(byLevel?.latest)) throw new Error('Format respons gunung api MAGMA tidak dikenali.');
  const official = new Map(); // volcano name -> { level, status, date } exactly as MAGMA publishes it
  for (const l of byLevel.latest) for (const g of l.daftar_gunungapi || []) official.set(g.name, { level: l.level, status: l.status, date: g.date });
  const labels = new Map(byLevel.latest.map((l) => [l.level, l.status]));
  return {
    volcanoes: vars.map(({ gunung_api: g = {}, laporan_terakhir: r = {}, share }) => {
      const o = official.get(g.nama);
      return {
        id: g.code, name: `G. ${g.nama}`, lat: Number(g.koordinat?.latitude), lon: Number(g.koordinat?.longitude),
        level: o?.level ?? g.status, status: o?.status ?? labels.get(g.status) ?? `Level ${g.status}`,
        since: o?.date ?? null, recommendation: htmlToText(r.rekomendasi) || null,
        publishedAt: r.tanggal ?? null, reportUrl: share?.url ?? null
      };
    }).filter((v) => v.id && Number.isFinite(v.lat) && Number.isFinite(v.lon)),
    quakes: (quakes?.data || []).map((q) => ({
      id: q.id, title: q.judul, magnitude: q.magnitude, depthKm: q.kedalaman, lat: Number(q.latitude), lon: Number(q.longitude),
      time: wibIso(q.local_datetime || q.date), location: q.kota_terdekat || q.lokasi, tsunami: q.berpotensi_tsunami === true,
      recommendation: htmlToText(q.rekomendasi) || null, reportUrl: q.share?.url ?? null
    })).filter((q) => Number.isFinite(q.lat) && Number.isFinite(q.lon)),
    ground: (ground?.data || []).map((g) => ({
      id: g.id, title: g.judul, lat: Number(g.latitude), lon: Number(g.longitude), time: g.iso_datetime || wibIso(g.local_datetime),
      area: [g.kecamatan, g.kabupaten_kota].filter(Boolean).join(', '), reportUrl: g.share?.url ?? null
    })).filter((g) => Number.isFinite(g.lat) && Number.isFinite(g.lon))
  };
}

export async function fetchSnapshot() {
  if (!isLive()) return loadSample();
  try {
    const headers = { Authorization: `Bearer ${await getToken()}`, Accept: 'application/json' };
    const [vars, byLevel, quakes, ground] = await Promise.all([
      api('/api/v2/volcano/var', { headers }),              // latest VAR per volcano: level + rekomendasi
      api('/api/v2/volcano/list/status-date', { headers }), // official status label and effective date
      api('/api/v2/earthquake-tsunami', { headers }),       // latest earthquake studies (page 1, 15 items)
      api('/api/v2/ground-movement', { headers })           // latest ground-movement responses (page 1, 15 items)
    ]);
    return { source: 'MAGMA Indonesia, PVMBG', sample: false, fetchedAt: new Date().toISOString(), ...normalize({ vars, byLevel, quakes, ground }) };
  } catch (err) {
    if (err.status === 401 || err.status === 403) token = null; // revoked or expired: log in again next round (still max 1/hour)
    throw err;
  }
}

// Documented, no token: GET /api/public/geohazard/my-location?lat=&lng= (hazard zones at a point).
export const LOCATION_RANGE = { lat: [-11.5, 6.5], lon: [94.5, 141.5] };
export async function fetchLocation(lat, lon) {
  if (!isLive()) return (await loadSample()).location;
  const res = await api(`/api/public/geohazard/my-location?${new URLSearchParams({ lat, lng: lon })}`);
  if (!res.success) throw new Error('MAGMA tidak mengembalikan data zona.');
  return res.data;
}

async function loadSample() {
  const s = JSON.parse(await readFile(SAMPLE, 'utf8'));
  const now = Date.now();
  // Sample events are stored as "minutes ago" so the time-window filters keep showing them.
  const ago = (list) => list.map(({ minutesAgo, ...x }) => ({ ...x, time: new Date(now - minutesAgo * 60e3).toISOString() }));
  return { ...s, quakes: ago(s.quakes), ground: ago(s.ground), sample: true, fetchedAt: new Date(now).toISOString() };
}
