import { matchPlace, isStale, LEVEL_COLORS, RADIUS } from './geo.js';
 
const $ = (s) => document.querySelector(s);
const KEY_PLACES = 'kabarin.places';
const KEY_SNAP = 'kabarin.snapshot';
const NEUTRAL = { bg: '#DCE5DE', fg: '#1B2320' };
 
let places = load(KEY_PLACES) || [];
let snap = load(KEY_SNAP);
let selected = places[0]?.id || null;
let map, layer;
 
function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }
function save(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
 
// Small DOM helper; text always goes in as textContent, so API or user text can never inject markup.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}
 
const wib = (iso) => iso?.length === 10 ? new Date(iso).toLocaleDateString('id-ID', { dateStyle: 'medium' }) : iso ? new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) + ' WIB' : 'waktu tidak diketahui';
const km = (n) => `${Math.round(n)} km`;
 
// ---------- data ----------
async function refresh() {
  try {
    const res = await fetch('/api/snapshot', { cache: 'no-store' });
    // Server reachable but has no data yet (e.g. just switched to live MAGMA): never keep showing old sample data.
    if (res.status === 503 && snap?.sample) { snap = null; localStorage.removeItem(KEY_SNAP); }
    if (!res.ok) throw new Error();
    const next = await res.json();
    if (snap && next.sample !== snap.sample) { // switched between sample and live data: zones must be fetched again
      places.forEach((p) => { delete p.zones; delete p.zonesAt; });
      save(KEY_PLACES, places);
    }
    snap = next;
    save(KEY_SNAP, snap);
  } catch { /* offline or server down: keep the last saved snapshot and show its age */ }
  render();
}
 
// ---------- render ----------
function render() {
  renderBanner();
  renderList();
  renderDetail();
}
 
function renderBanner() {
  const b = $('#banner');
  $('#updated').textContent = snap ? `Data diambil ${wib(snap.fetchedAt)}` : '';
  b.className = '';
  if (!snap) { b.hidden = false; b.textContent = 'Belum ada data. Sambungkan ke internet untuk mengambil status terbaru.'; return; }
  const msgs = [];
  if (!navigator.onLine) msgs.push('Kamu sedang offline.');
  if (isStale(snap.fetchedAt)) msgs.push(`Data terakhir dari ${wib(snap.fetchedAt)} dan mungkin sudah tidak terkini.`);
  if (snap.sample) { msgs.push('DATA CONTOH untuk uji coba, bukan status resmi.'); b.className = 'sample'; }
  b.hidden = msgs.length === 0;
  b.textContent = msgs.join(' ');
}
 
function band(m) {
  const v = m?.volcano;
  const c = v ? LEVEL_COLORS[v.level] || NEUTRAL : NEUTRAL;
  return { v, c, title: v ? v.status : `Tidak ada gunung api dalam ${RADIUS.volcanoKm} km`, sub: v ? `${v.name.replace('Gunung', 'G.')}, ${km(v.distanceKm)}` : '' };
}
 
function renderList() {
  const ul = $('#places');
  ul.replaceChildren();
  if (!places.length) {
    ul.append(h('li', { class: 'empty' }, 'Belum ada lokasi. Tambahkan rumah, sekolah anak, atau rumah orang tua untuk mulai memantau.'));
    return;
  }
  for (const p of places) {
    const b = band(snap && matchPlace(p, snap));
    ul.append(h('li', {}, h('button', { class: 'place', type: 'button', 'aria-pressed': String(p.id === selected), onclick: () => { selected = p.id; render(); if (innerWidth < 900) $('#detail').scrollIntoView(); } },
      h('div', { class: 'band', style: { background: b.c.bg, color: b.c.fg } }, h('b', {}, b.title), h('span', {}, b.sub)),
      h('div', { class: 'place-body' }, h('div', { class: 'place-name' }, p.name), h('div', { class: 'muted small' }, p.area || `${p.lat.toFixed(3)}, ${p.lon.toFixed(3)}`),
        b.v ? h('div', { class: 'muted small' }, `Berlaku sejak ${wib(b.v.since || b.v.publishedAt)}. Sumber: MAGMA Indonesia, PVMBG.`) : null))));
  }
}
 
const link = (url, text) => url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, text) : null;
const SRC = 'Sumber: MAGMA Indonesia, PVMBG.';
 
function renderDetail() {
  const p = places.find((x) => x.id === selected);
  $('#detail').hidden = !p;
  if (!p) return;
  const m = snap ? matchPlace(p, snap) : null;
  const b = band(m);
  const v = m?.volcano;
 
  $('#status').replaceChildren(
    h('div', { class: 'band', style: { background: b.c.bg, color: b.c.fg } }, h('span', {}, v ? `${v.name}, ${km(v.distanceKm)} dari ${p.name}` : p.name), h('b', {}, b.title)),
    h('div', { class: 'panel-body' },
      v ? [h('h2', {}, 'Rekomendasi resmi PVMBG'),
        v.recommendation ? h('blockquote', {}, v.recommendation) : h('p', {}, 'Laporan terbaru tidak memuat rekomendasi.'),
        h('div', { class: 'muted small' }, `${SRC} Status berlaku sejak ${wib(v.since)}. Laporan aktivitas ${wib(v.publishedAt)}. Ditampilkan apa adanya. `, link(v.reportUrl, 'Baca laporan lengkap'))]
        : h('p', { class: 'muted' }, snap ? 'Tidak ada gunung api yang dipantau MAGMA dalam radius ini.' : 'Data belum tersedia.'),
      m && m.volcanoes.length > 1 ? h('p', { class: 'muted small' }, 'Gunung api lain di sekitar: ' + m.volcanoes.slice(1).map((x) => `${x.name} ${x.status}, ${km(x.distanceKm)}`).join('; ') + '.') : null));
 
  renderZones(p);
 
  const q = m?.quakes[0];
  $('#quake').replaceChildren(...[h('h2', {}, `Kajian gempa ${RADIUS.quakeDays} hari terakhir, radius ${RADIUS.quakeKm} km`),
    q ? [h('strong', {}, `M ${q.magnitude}, ${km(q.distanceKm)} dari ${p.name}`),
      h('div', { class: 'muted small' }, `${q.location}. ${wib(q.time)}. Kedalaman ${q.depthKm} km.${q.tsunami ? ' Berpotensi tsunami.' : ''} `, link(q.reportUrl, 'Baca kajian'))]
      : h('strong', {}, 'Tidak ada'), h('div', { class: 'muted small' }, SRC)].flat());
 
  const g = m?.ground[0];
  $('#land').replaceChildren(...[h('h2', {}, `Tanggapan gerakan tanah ${RADIUS.groundDays} hari, radius ${RADIUS.groundKm} km`),
    g ? [h('strong', {}, g.title), h('div', { class: 'muted small' }, `${wib(g.time)}. `, link(g.reportUrl, 'Baca laporan'))]
      : h('strong', {}, 'Tidak ada'), h('div', { class: 'muted small' }, SRC)].flat());
 
  renderMap(p, m);
  renderNotify();
}
 
// Hazard zones at the exact point (MAGMA Geohazard Location Awareness), cached per place for offline use.
async function renderZones(p) {
  const box = $('#zones');
  const z = p.zones;
  const row = (title, val, desc) => h('div', { class: 'zone' }, h('h3', {}, title), h('strong', {}, val), desc ? h('p', { class: 'muted small' }, desc) : null);
  box.replaceChildren(h('h2', {}, 'Zona rawan bencana di titik ini'),
    !z ? h('p', { class: 'muted' }, navigator.onLine ? 'Memuat zona...' : 'Belum tersedia. Butuh internet untuk memuat zona.')
      : h('div', { class: 'zones' },
        row('Gunung api', z.volcano ? `Kawasan Rawan Bencana ${z.volcano.indga} ${z.volcano.namobj}` : 'Di luar kawasan rawan bencana', z.volcano?.remark),
        z.volcano_advisory ? row('Pemodelan gunung api (sementara)', z.volcano_advisory.namobj || 'Pemodelan', z.volcano_advisory.remark) : null,
        row('Gerakan tanah', z.ground_movement ? `Kerentanan ${z.ground_movement.unsur}` : 'Di luar zona kerentanan', z.ground_movement?.keterangan),
        row('Gempa bumi', z.earthquake ? z.earthquake.kelas : 'Di luar kawasan rawan', z.earthquake?.namobj),
        row('Tsunami', z.tsunami ? `${z.tsunami.unsur}${z.tsunami.wilayah ? `, ${z.tsunami.wilayah}` : ''}` : 'Di luar kawasan rawan', null)),
    h('p', { class: 'muted small' }, `${SRC} Peta kawasan rawan bencana${p.zonesAt ? `, diambil ${wib(p.zonesAt)}` : ''}.`));
  const old = !p.zonesAt || Date.now() - Date.parse(p.zonesAt) > 7 * 86400e3;
  if (!old || !navigator.onLine || p.zonesLoading) return;
  p.zonesLoading = true;
  try {
    const res = await fetch(`/api/location?lat=${p.lat}&lon=${p.lon}`);
    if (res.ok) { const d = await res.json(); p.zones = d.zones; p.zonesAt = d.fetchedAt; }
    else if (res.status === 400) { p.zones = {}; p.zonesAt = new Date().toISOString(); }
  } catch {} finally { delete p.zonesLoading; }
  save(KEY_PLACES, places);
  if (p.id === selected && p.zones) renderZones(p);
}
 
function renderMap(p, m) {
  if (!window.L) return; // Leaflet not loaded yet (or offline on first visit): cards still work
  if (!map) {
    map = L.map('map', { scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
    layer = L.layerGroup().addTo(map);
  }
  layer.clearLayers();
  const pts = [[p.lat, p.lon]];
  L.circleMarker([p.lat, p.lon], { radius: 9, color: '#fff', weight: 3, fillColor: '#1B2320', fillOpacity: 1 }).bindTooltip(p.name).addTo(layer);
  for (const v of m?.volcanoes || []) {
    const c = LEVEL_COLORS[v.level] || NEUTRAL;
    L.circleMarker([v.lat, v.lon], { radius: 10, color: '#1B2320', weight: 2, fillColor: c.bg, fillOpacity: 1 }).bindTooltip(`${v.name}: ${v.status}`).addTo(layer);
    pts.push([v.lat, v.lon]);
  }
  for (const g of m?.ground || []) {
    L.circleMarker([g.lat, g.lon], { radius: 6, color: '#6B4E16', weight: 2, fillColor: '#C9A86A', fillOpacity: .9 }).bindTooltip('Gerakan tanah').addTo(layer);
  }
  for (const q of m?.quakes || []) {
    L.circleMarker([q.lat, q.lon], { radius: 4 + q.magnitude, color: '#1B2320', weight: 1, fillOpacity: .15 }).bindTooltip(`Gempa M ${q.magnitude}`).addTo(layer);
  }
  map.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 12 });
  setTimeout(() => map.invalidateSize(), 0);
}
 
// ---------- notifications (anonymous Web Push) ----------
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window;
let pushKey = null;
 
async function currentSub() {
  if (!pushSupported) return null;
  return (await navigator.serviceWorker.ready).pushManager.getSubscription();
}
 
async function renderNotify() {
  const btn = $('#notify'), note = $('#notify-note');
  const sub = await currentSub().catch(() => null);
  btn.disabled = !pushSupported || !pushKey;
  btn.textContent = sub ? 'Matikan notifikasi' : 'Aktifkan notifikasi';
  note.textContent = !pushSupported ? 'Browser ini belum mendukung notifikasi web. Di iPhone, pasang Kabarin ke layar utama dulu.'
    : !pushKey ? 'Notifikasi belum diaktifkan di server ini.'
    : sub ? 'Notifikasi aktif untuk semua lokasimu. Tanpa akun: server hanya menyimpan titik koordinat, bukan nama lokasi.'
    : 'Dapatkan notifikasi saat status resmi berubah di sekitar lokasimu.';
}
 
const b64ToBytes = (s) => Uint8Array.from(atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const placesForServer = () => places.map(({ lat, lon }) => ({ lat, lon }));
 
async function syncSub(sub) {
  if (!sub) return;
  await fetch('/api/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: sub, places: placesForServer() }) });
}
 
$('#notify').addEventListener('click', async () => {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  try {
    if (sub) {
      await fetch('/api/unsubscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
      await sub.unsubscribe();
    } else {
      if (await Notification.requestPermission() !== 'granted') { $('#notify-note').textContent = 'Izin notifikasi ditolak. Ubah di pengaturan browser untuk mengaktifkannya.'; return; }
      await syncSub(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(pushKey) }));
    }
  } catch { $('#notify-note').textContent = 'Gagal mengubah notifikasi. Periksa koneksi lalu coba lagi.'; return; }
  renderNotify();
});
 
// ---------- places ----------
$('#remove').addEventListener('click', async () => {
  places = places.filter((p) => p.id !== selected);
  selected = places[0]?.id || null;
  save(KEY_PLACES, places);
  render();
  syncSub(await currentSub().catch(() => null)).catch(() => {});
});
 
const dlg = $('#add-dialog');
let picked = null;
 
function pick(r) {
  picked = r;
  $('#picked').textContent = `Titik dipilih: ${r.area || `${r.lat.toFixed(4)}, ${r.lon.toFixed(4)}`}`;
  $('#save').disabled = false;
}
 
// Nominatim (OpenStreetMap) turns an address into coordinates.
function fromNominatim(r) {
  return { lat: Number(r.lat), lon: Number(r.lon), area: String(r.display_name || '').split(', ').slice(0, 3).join(', ') };
}
 
async function nominatim(pathAndQuery) {
  const res = await fetch(`https://nominatim.openstreetmap.org/${pathAndQuery}&format=jsonv2&addressdetails=1&accept-language=id`);
  if (!res.ok) throw new Error();
  return res.json();
}
 
$('#add').addEventListener('click', () => {
  picked = null; $('#add-form').reset(); $('#results').replaceChildren(); $('#save').disabled = true;
  $('#picked').textContent = 'Belum ada titik lokasi dipilih.';
  dlg.showModal();
});
$('#cancel').addEventListener('click', () => dlg.close());
 
$('#search').addEventListener('click', async () => {
  const q = $('#place-q').value.trim();
  if (q.length < 3) { $('#picked').textContent = 'Tulis minimal 3 huruf untuk mencari.'; return; }
  $('#results').replaceChildren(h('li', { class: 'muted small' }, 'Mencari...'));
  try {
    const list = (await nominatim(`search?q=${encodeURIComponent(q)}&countrycodes=id&limit=5`)).map((r) => ({ ...fromNominatim(r), label: r.display_name }));
    $('#results').replaceChildren(...(list.length ? list.map((r) => h('li', {}, h('button', { type: 'button', 'aria-pressed': 'false', onclick: (e) => {
      $('#results').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      e.currentTarget.setAttribute('aria-pressed', 'true'); pick(r);
    } }, r.label))) : [h('li', { class: 'muted small' }, 'Tidak ditemukan. Coba nama kecamatan atau kota.')]));
  } catch { $('#results').replaceChildren(h('li', { class: 'muted small' }, 'Pencarian butuh internet. Coba lagi saat sinyal ada.')); }
});
 
$('#gps').addEventListener('click', () => {
  if (!navigator.geolocation) { $('#picked').textContent = 'Browser ini tidak mendukung lokasi.'; return; }
  $('#picked').textContent = 'Mengambil lokasimu...';
  navigator.geolocation.getCurrentPosition(async ({ coords }) => {
    const base = { lat: coords.latitude, lon: coords.longitude, area: '' };
    try { pick({ ...fromNominatim(await nominatim(`reverse?lat=${base.lat}&lon=${base.lon}&zoom=14`)), lat: base.lat, lon: base.lon }); }
    catch { pick(base); }
  }, () => { $('#picked').textContent = 'Lokasi tidak bisa diambil. Izinkan akses lokasi atau cari alamat.'; }, { enableHighAccuracy: true, timeout: 15000 });
});
 
$('#add-form').addEventListener('submit', async (e) => {
  const name = $('#place-name').value.trim();
  if (!picked || !name) { e.preventDefault(); return; }
  const place = { id: crypto.randomUUID(), name, lat: picked.lat, lon: picked.lon, area: picked.area };
  places = [...places, place].slice(0, 10);
  selected = place.id;
  save(KEY_PLACES, places);
  render();
  syncSub(await currentSub().catch(() => null)).catch(() => {});
});
 
// ---------- start ----------
addEventListener('online', refresh);
addEventListener('offline', renderBanner);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
fetch('/api/push-key').then((r) => r.json()).then((d) => { pushKey = d.publicKey; renderNotify(); }).catch(() => {});
render();
refresh();
setInterval(refresh, 5 * 60e3);
 