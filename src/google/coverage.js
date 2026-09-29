/**
 * Where Google serves Photorealistic 3D Tiles: the countries and regions marked for 3D in the "Map Tiles 2D / 3D"
 * column of Google's coverage table, https://developers.google.com/maps/coverage (55 of them, as of 2026-09).
 * Everywhere else (India, the UAE, China, Russia, Indonesia, Saudi Arabia, Egypt, Turkey, Iceland, South Korea, ...)
 * the tiles are satellite photos draped on the terrain: buildings photographed at an angle look as if they lie on the
 * ground. ISO 3166-1 alpha-2 codes (XK: Kosovo).
 */
export const PHOTOREALISTIC_3D = new Set([
  'AL', 'AR', 'AT', 'AU', 'BA', 'BE', 'BG', 'BR', 'BS', 'CA', 'CH', 'CL', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GB',
  'GR', 'HK', 'HR', 'HU', 'IE', 'IT', 'JP', 'LT', 'LU', 'LV', 'ME', 'MK', 'MT', 'MX', 'MY', 'NL', 'NO', 'NZ', 'PF', 'PH',
  'PL', 'PR', 'PT', 'RO', 'RS', 'SE', 'SG', 'SI', 'SK', 'SM', 'TN', 'TW', 'US', 'XK', 'ZA',
]);
// names that read with "the" in a sentence ("in the United Arab Emirates")
const THE = new Set(['AE', 'CD', 'CF', 'CG', 'DO', 'FK', 'FO', 'GM', 'KM', 'KY', 'MH', 'MV', 'SB', 'SC', 'TC', 'VA', 'VG', 'VI']);
const regionNames = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();

const code = (cc) => (typeof cc === 'string' && /^[a-z]{2}$/i.test(cc) ? cc.toUpperCase() : '');

/** The country's English name, with "the" where the sentence needs it. */
export function countryName(cc) {
  const c = code(cc);
  if (!c) return '';
  let n = c;
  try { n = (regionNames && regionNames.of(c)) || c; } catch { /* unknown code */ }
  return THE.has(c) ? `the ${n}` : n;
}

/** True / false where the country is known, null where it isn't (the in-flight check decides then). */
export function has3D(cc) {
  const c = code(cc);
  return c ? PHOTOREALISTIC_3D.has(c) : null;
}

/** The note before flying (search results, loading screen): '' where Google has 3D or the country is unknown. */
export function flatNote(cc) {
  return has3D(cc) === false ? `Flat photos only · Google has no 3D buildings in ${countryName(cc)} yet` : '';
}

/** The banner on arrival for a country without 3D. */
export function flatBanner(cc) {
  return `Google has no 3D buildings in ${countryName(cc)} yet - you're flying over real satellite photos, so buildings look flat.`;
}

/** The banner on arrival there when Google's 2D satellite photos (the Maps app's) are laid on the terrain (google/Satellite2D.js). */
export function flatBanner2D(cc) {
  return `Google has no 3D buildings in ${countryName(cc)} yet - you're flying over Google's latest satellite photos, so buildings look flat.`;
}

/** The banner on arrival where the country has 3D (or is unknown) but this area has none. */
export const FLAT_AREA_BANNER = 'Google has no 3D buildings for this area - you\'re flying over real satellite photos, so buildings look flat.';
