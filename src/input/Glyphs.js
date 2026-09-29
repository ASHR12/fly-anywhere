/**
 * Controller glyph sets. The game's bindings are written once, in PlayStation names (✕ ○ □ △ · L1 R1 L2 R2 · Options
 * Create · Mute — the DualSense is the reference pad); this module relabels them for the pad that is actually
 * connected, without touching a single binding:
 *
 *   playstation   DualSense / DualShock (WebHID or the Gamepad API): the names as written
 *   xbox          `gamepad.id` says Xbox / XInput / Microsoft, or any standard-mapping pad that is not a Sony one:
 *                 A B X Y · LB RB LT RT · Menu View (the Mute button has no Xbox counterpart: touching LT starts a cold
 *                 engine, so the engine-start row says LT)
 *   generic       a pad without the standard mapping and no recognisable vendor: positional names 1 2 3 4 (bottom ·
 *                 right · left · top face buttons, as printed on most generic pads) · LB RB LT RT · Start Select
 *
 * Two ways in: `padChip(name)` renders one `<span class="ps">` chip in the current set (the hint line, the cards'
 * hint lines, the loader prompt, the pre-brief card), and `padText(text)` relabels the names inside a plain string
 * (HUD messages, feed callouts, the objective panel, canvas text). `setGlyphSet(set)` switches the set and rewrites
 * every chip and every controller-tab row already in the document (each element remembers its canonical name in
 * `data-ps`; text nodes keep theirs on the node), so a pad plugged in after the controls card was built is still
 * described correctly. Without a pad the PlayStation names stay — they are what the documentation uses.
 */
export const GLYPH_SETS = ['playstation', 'xbox', 'generic'];

const LABELS = {
  playstation: {},
  xbox: { '✕': 'A', '○': 'B', '□': 'X', '△': 'Y', L1: 'LB', R1: 'RB', L2: 'LT', R2: 'RT', Options: 'Menu', Create: 'View', Mute: 'LT' },
  generic: { '✕': '1', '○': '2', '□': '3', '△': '4', L1: 'LB', R1: 'RB', L2: 'LT', R2: 'RT', Options: 'Start', Create: 'Select', Mute: 'LT' },
};

// the names as they appear in prose: the glyphs anywhere, the words as whole words (either case)
const WORDS = /[✕○□△]|\b(?:L1|R1|L2|R2|Options|OPTIONS|Create|CREATE|Mute|MUTE)\b/g;

let current = 'playstation';

/** The active set ('playstation' | 'xbox' | 'generic'). */
export function glyphSet() { return current; }

/** Which set a Gamepad API pad calls for, from its `id` and `mapping`. */
export function glyphSetFor(id = '', mapping = '') {
  if (/xbox|xinput|microsoft|045e/i.test(id)) return 'xbox'; // before Sony: an "Xbox Wireless Controller" is not a DualShock's "Wireless Controller"
  if (/sony|playstation|dualsense|dualshock|054c|^wireless controller/i.test(id)) return 'playstation';
  return mapping === 'standard' ? 'xbox' : 'generic';
}

/** The label of one PlayStation-named control in the set (`name` itself when the set has no other word for it). */
export function padLabel(name, set = current) {
  const map = LABELS[set] || LABELS.playstation;
  return map[name] ?? name;
}

/** One control chip in the current set; the canonical name rides along in `data-ps` for later relabelling. */
export function padChip(name) {
  return `<span class="ps" data-ps="${esc(name)}">${esc(padLabel(name))}</span>`;
}

/** Relabel the pad names inside a plain string for the set (a no-op for PlayStation). */
export function padText(text, set = current) {
  if (set === 'playstation' || text == null) return text;
  const map = LABELS[set];
  return String(text).replace(WORDS, (w) => {
    const upper = w === w.toUpperCase() && /[A-Z]{3,}/.test(w); // OPTIONS / CREATE / MUTE in a feed line
    const key = upper ? w[0] + w.slice(1).toLowerCase() : w;
    const label = map[key];
    if (label == null) return w;
    return upper ? label.toUpperCase() : label;
  });
}

/**
 * Switch the set: every `.ps` chip in the document takes the new label (its canonical name kept in `data-ps`), and
 * the plain-prose rows of the controller tabs (`.ps-keys dd`, `.ps-text`) are relabelled on their text nodes.
 */
export function setGlyphSet(set) {
  if (!GLYPH_SETS.includes(set)) set = 'playstation';
  current = set;
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.pad = set;
  for (const el of document.querySelectorAll('.ps')) {
    const key = el.dataset.ps || (el.dataset.ps = el.textContent.trim());
    const label = padLabel(key, set);
    if (el.textContent !== label) el.textContent = label;
  }
  const walker = (root) => {
    const it = document.createNodeIterator(root, NodeFilter.SHOW_TEXT);
    for (let n = it.nextNode(); n; n = it.nextNode()) {
      if (n.parentElement && n.parentElement.closest('.ps')) continue;
      if (n.__ps == null) n.__ps = n.nodeValue; // the canonical (PlayStation) wording
      const v = padText(n.__ps, set);
      if (n.nodeValue !== v) n.nodeValue = v;
    }
  };
  for (const el of document.querySelectorAll('.ps-keys dd, .ps-text')) walker(el);
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
