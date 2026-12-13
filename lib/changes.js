// Turns two snapshots into push events, and picks which subscribers each event concerns.
import { distanceKm, RADIUS } from '../public/geo.js';

const FOOTER = 'Sumber: MAGMA Indonesia, PVMBG. Kabarin bukan kanal peringatan resmi.';
const wib = (iso) => !iso ? 'waktu tidak diketahui' : iso.length === 10
  ? new Date(iso).toLocaleDateString('id-ID', { dateStyle: 'medium' })
  : new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) + ' WIB';

export function diffSnapshots(prev, next) {
  if (!prev) return []; // first run: nothing to compare, so no alerts
  const events = [];
  const before = new Map((prev.volcanoes || []).map((v) => [v.id, v]));
  for (const v of next.volcanoes || []) {
    const old = before.get(v.id);
    if (old && old.status !== v.status) {
      events.push({ lat: v.lat, lon: v.lon, radiusKm: RADIUS.volcanoKm, title: `${v.name}: ${v.status}`,
        body: `Sebelumnya ${old.status}. Berlaku ${wib(v.since || v.publishedAt)}. ${FOOTER}` });
    }
  }
  const seen = new Set([...(prev.quakes || []), ...(prev.ground || [])].map((x) => x.id));
  for (const q of next.quakes || []) {
    if (!seen.has(q.id)) events.push({ lat: q.lat, lon: q.lon, radiusKm: RADIUS.quakeKm,
      title: `Kajian gempa M ${q.magnitude}, ${q.location}`, body: `${wib(q.time)}. ${FOOTER}` });
  }
  for (const g of next.ground || []) {
    if (!seen.has(g.id)) events.push({ lat: g.lat, lon: g.lon, radiusKm: RADIUS.groundKm,
      title: 'Tanggapan gerakan tanah di dekat lokasimu', body: `${g.title}. ${wib(g.time)}. ${FOOTER}` });
  }
  return events;
}

export const concerns = (event, places) => places.some((p) => distanceKm(p, event) <= event.radiusKm);
