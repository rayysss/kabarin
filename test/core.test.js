import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, matchPlace, isStale } from '../public/geo.js';
import { diffSnapshots, concerns } from '../lib/changes.js';
import { parseSubscribe } from '../lib/validate.js';
import { normalize } from '../lib/magma.js';

const now = Date.parse('2026-12-13T12:00:00Z');
const snap = {
  volcanoes: [
    { id: 'MER', name: 'G. Merapi', lat: -7.5407, lon: 110.4457, level: 3, status: 'Level III (Siaga)' },
    { id: 'MRB', name: 'G. Merbabu', lat: -7.455, lon: 110.44, level: 1, status: 'Level I (Normal)' },
    { id: 'SIN', name: 'G. Sinabung', lat: 3.17, lon: 98.392, level: 2, status: 'Level II (Waspada)' }
  ],
  quakes: [
    { id: 'Q1', magnitude: 5.1, lat: -8.3, lon: 110.2, time: '2026-12-12T08:00:00Z', location: 'A' },
    { id: 'Q0', magnitude: 6, lat: -8.3, lon: 110.2, time: '2026-11-01T08:00:00Z', location: 'B' }
  ],
  ground: [{ id: 'G1', title: 'Tanggapan', lat: -7.62, lon: 110.45, time: '2026-12-01T08:00:00Z' }]
};
const home = { lat: -7.70, lon: 110.41 };

test('distance Yogyakarta to Merapi is about 18 km', () => {
  assert.ok(Math.abs(distanceKm(home, snap.volcanoes[0]) - 18) < 2);
});

test('match picks the highest official level nearby, recent quake studies and nearby ground events', () => {
  const m = matchPlace(home, snap, now);
  assert.equal(m.volcano.id, 'MER');
  assert.equal(m.volcano.status, 'Level III (Siaga)'); // passed through unchanged
  assert.deepEqual(m.volcanoes.map((v) => v.id), ['MER', 'MRB']);
  assert.deepEqual(m.quakes.map((q) => q.id), ['Q1']); // Q0 is older than 7 days
  assert.deepEqual(m.ground.map((g) => g.id), ['G1']);
});

test('stale after 60 minutes', () => {
  assert.equal(isStale('2026-12-13T11:30:00Z', now), false);
  assert.equal(isStale('2026-12-13T10:30:00Z', now), true);
});

test('diff alerts on status change and new reports, only for places nearby', () => {
  assert.deepEqual(diffSnapshots(null, snap), []);
  const next = structuredClone(snap);
  next.volcanoes[0].status = 'Level IV (Awas)'; next.volcanoes[0].level = 4; next.volcanoes[0].since = '2026-12-13';
  next.quakes.push({ id: 'Q2', magnitude: 4.5, lat: -8, lon: 110, time: '2026-12-13T11:00:00Z', location: 'X' });
  next.ground.push({ id: 'G2', title: 'Baru', lat: -7.7, lon: 110.4, time: '2026-12-13T11:00:00Z' });
  const ev = diffSnapshots(snap, next);
  assert.equal(ev.length, 3);
  assert.match(ev[0].title, /Level IV \(Awas\)/);
  assert.ok(ev.every((e) => /bukan kanal peringatan resmi/.test(e.body)));
  assert.ok(ev.every((e) => concerns(e, [home])));
  assert.ok(!concerns(ev[0], [{ lat: 3.1, lon: 98.4 }]));
});

test('subscribe validation keeps only coordinates and rejects bad input', () => {
  const ok = parseSubscribe({ subscription: { endpoint: 'https://push.example/abc', keys: { p256dh: 'BAbc_-1', auth: 'xyz' } },
    places: [{ lat: -7.7, lon: 110.4, name: 'Rumah' }] });
  assert.deepEqual(ok.places, [{ lat: -7.7, lon: 110.4 }]);
  const bad = (b) => assert.throws(() => parseSubscribe(b));
  bad(null);
  bad({ subscription: { endpoint: 'http://push.example/abc', keys: { p256dh: 'a', auth: 'b' } }, places: [] });
  bad({ subscription: { endpoint: 'https://p.example', keys: { p256dh: '<script>', auth: 'b' } }, places: [] });
  bad({ subscription: { endpoint: 'https://p.example', keys: { p256dh: 'a', auth: 'b' } }, places: [{ lat: 200, lon: 0 }] });
  bad({ subscription: { endpoint: 'https://p.example', keys: { p256dh: 'a', auth: 'b' } }, places: Array(11).fill({ lat: 0, lon: 0 }) });
});

test('normalize maps the documented MAGMA responses and keeps official text', () => {
  const s = normalize({
    vars: [{ gunung_api: { code: 'KRA', nama: 'Anak Krakatau', status: 2, koordinat: { latitude: -6.102, longitude: 105.423 } },
      laporan_terakhir: { tanggal: '2026-12-04', rekomendasi: '1. Satu.\r\n2. Dua &deg;C' }, share: { url: 'https://magma.esdm.go.id/x' } }],
    byLevel: { latest: [{ level: 2, status: 'Level II (Waspada)', daftar_gunungapi: [{ name: 'Anak Krakatau', date: '2026-07-15' }] }] },
    quakes: { data: [{ id: 'q', judul: 'J', magnitude: 5.5, kedalaman: 130, latitude: -7.08, longitude: 130.07, local_datetime: '2026-11-02 07:53:11',
      kota_terdekat: '169 km BaratLaut TANIMBAR', berpotensi_tsunami: false, rekomendasi: '<p>1. Tenang.</p>\n<p>&nbsp;</p>' }] },
    ground: { data: [{ id: 'g', judul: 'Laporan', latitude: 0.347, longitude: 99.19, iso_datetime: '2026-11-25T12:21:00+07:00', kecamatan: 'BATAHAN', kabupaten_kota: 'KAB' }] }
  });
  assert.deepEqual([s.volcanoes[0].status, s.volcanoes[0].since, s.volcanoes[0].recommendation], ['Level II (Waspada)', '2026-07-15', '1. Satu.\n2. Dua °C']);
  assert.equal(s.quakes[0].time, '2026-11-02T07:53:11+07:00');
  assert.equal(s.quakes[0].recommendation, '1. Tenang.');
  assert.equal(s.ground[0].area, 'BATAHAN, KAB');
  assert.throws(() => normalize({ vars: {}, byLevel: {} }));
});
