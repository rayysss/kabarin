// Shared by the browser and the server: matches a saved place against the MAGMA snapshot.
// No status is computed here: levels and texts are passed through exactly as MAGMA publishes them.

export const LEVEL_COLORS = {
  1: { bg: '#2E7D4F', fg: '#FFFFFF' }, // Normal
  2: { bg: '#F2C200', fg: '#1B2320' }, // Waspada
  3: { bg: '#E8771A', fg: '#1B2320' }, // Siaga
  4: { bg: '#C62828', fg: '#FFFFFF' }  // Awas
};

export const RADIUS = { volcanoKm: 100, quakeKm: 300, quakeDays: 7, groundKm: 25, groundDays: 30 };
export const STALE_MINUTES = 60;

export function distanceKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const near = (place, list, km, days, now) => (list || [])
  .map((x) => ({ ...x, distanceKm: distanceKm(place, x) }))
  .filter((x) => x.distanceKm <= km && (days == null || now - Date.parse(x.time) <= days * 86400e3))
  .sort((a, b) => (a.time ? Date.parse(b.time) - Date.parse(a.time) : 0) || a.distanceKm - b.distanceKm);

export function matchPlace(place, snap, now = Date.now()) {
  const volcanoes = near(place, snap.volcanoes, RADIUS.volcanoKm, null, now).sort((a, b) => b.level - a.level || a.distanceKm - b.distanceKm);
  return {
    volcano: volcanoes[0] || null,
    volcanoes,
    quakes: near(place, snap.quakes, RADIUS.quakeKm, RADIUS.quakeDays, now),
    ground: near(place, snap.ground, RADIUS.groundKm, RADIUS.groundDays, now)
  };
}

export function isStale(fetchedAt, now = Date.now()) {
  return !fetchedAt || now - Date.parse(fetchedAt) > STALE_MINUTES * 60e3;
}
