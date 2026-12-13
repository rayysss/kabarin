// Validation for the only user input the server accepts: an anonymous push subscription plus place coordinates.

const MAX_PLACES = 10;
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const isNum = (n, min, max) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;

export function parseSubscribe(body) {
  if (!body || typeof body !== 'object') throw bad('Body harus berupa objek JSON.');
  const sub = body.subscription;
  let url;
  try { url = new URL(sub?.endpoint); } catch { throw bad('Endpoint langganan tidak valid.'); }
  if (url.protocol !== 'https:') throw bad('Endpoint langganan harus HTTPS.');
  const { p256dh, auth } = sub.keys || {};
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100 ||
      !/^[A-Za-z0-9_-]+={0,2}$/.test(p256dh) || !/^[A-Za-z0-9_-]+={0,2}$/.test(auth)) {
    throw bad('Kunci langganan tidak valid.');
  }
  if (!Array.isArray(body.places) || body.places.length > MAX_PLACES) {
    throw bad(`Daftar lokasi harus berisi 0 sampai ${MAX_PLACES} lokasi.`);
  }
  // Only coordinates are kept; place names stay on the device.
  const places = body.places.map((p) => {
    if (!isNum(p?.lat, -90, 90) || !isNum(p?.lon, -180, 180)) throw bad('Koordinat lokasi tidak valid.');
    return { lat: p.lat, lon: p.lon };
  });
  return { subscription: { endpoint: url.href, keys: { p256dh, auth } }, places };
}

export function parseEndpoint(body) {
  try {
    const url = new URL(body?.endpoint);
    if (url.protocol === 'https:') return url.href;
  } catch {}
  throw bad('Endpoint langganan tidak valid.');
}
