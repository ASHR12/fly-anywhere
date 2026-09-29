/**
 * Place search on submit only, within the public services' fair-use policies: Nominatim (OSM Foundation) first, at
 * most one request per second, results cached for the session; Photon (Komoot) as the fallback when Nominatim is
 * unreachable or rate-limits us.
 */
const cache = new Map();
let lastRequest = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function politeFetch(url) {
  const wait = lastRequest + 1100 - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function shortName(parts) {
  const out = [];
  for (const p of parts) if (p && !out.includes(p)) out.push(p);
  return out.slice(0, 3).join(', ');
}

async function nominatim(q, lang) {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&addressdetails=1&accept-language=${encodeURIComponent(lang)}&q=${encodeURIComponent(q)}`;
  const list = await politeFetch(url);
  return list.map((r) => {
    const a = r.address || {};
    const locality = a.city || a.town || a.village || a.municipality || a.county || a.state;
    const bb = r.boundingbox ? r.boundingbox.map(Number) : null;
    return {
      name: r.name || (r.display_name || '').split(',')[0],
      detail: shortName([locality !== r.name ? locality : null, a.state !== locality ? a.state : null, a.country]),
      cc: a.country_code ? String(a.country_code).toUpperCase() : '',
      lat: +r.lat, lon: +r.lon, importance: r.importance || 0,
      extent: bb ? Math.max((bb[1] - bb[0]) * 111000, (bb[3] - bb[2]) * 111000 * Math.cos((+r.lat * Math.PI) / 180)) : 0,
      source: 'Nominatim',
    };
  });
}

async function photon(q, lang) {
  const l = ['en', 'de', 'fr', 'it'].includes(lang) ? lang : 'en';
  const url = `https://photon.komoot.io/api/?limit=5&lang=${l}&q=${encodeURIComponent(q)}`;
  const j = await politeFetch(url);
  return (j.features || []).map((f, i) => {
    const p = f.properties || {};
    const [lon, lat] = f.geometry.coordinates;
    return {
      name: p.name || p.city || p.state || q,
      detail: shortName([p.city !== p.name ? p.city : null, p.state !== p.name ? p.state : null, p.country]),
      cc: p.countrycode ? String(p.countrycode).toUpperCase() : '',
      lat, lon, importance: 1 - i * 0.15, extent: 0, source: 'Photon',
    };
  });
}

export async function geocode(q) {
  const key = q.trim().toLowerCase();
  if (!key) return [];
  if (cache.has(key)) return cache.get(key);
  const lang = (navigator.language || 'en').split('-')[0] || 'en';
  let res;
  try { res = await nominatim(q, lang); }
  catch (e) { console.info('Nominatim unavailable, trying Photon:', e.message); res = await photon(q, lang); }
  cache.set(key, res);
  return res;
}

/** True when the first hit clearly dominates the rest (fly straight there instead of offering a list). */
export function isClearWinner(list) {
  if (list.length <= 1) return true;
  return list[0].importance > 0 && list[1].importance < list[0].importance * 0.6;
}
