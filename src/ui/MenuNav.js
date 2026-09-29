/**
 * MenuNav — the one focus / navigation layer every card registers with.
 *
 * A card is any element whose `[data-nav]` descendants are its controls (the host's overlays, the arcade modes' own
 * debrief cards, the loader gate, the stand-alone pages' cards). `open(root)` pushes it on the stack and focuses its
 * primary item (`opts.primary`, `[data-nav-primary]`, or the first control); `close(root)` pops it and restores the
 * focus of the card underneath. The focused control carries `.nav-focus` (the cyan ring in styles.css), is scrolled
 * into view, and is remembered per card (`opts.remember` / `restore` bring it back on a re-open).
 *
 * Movement is spatial: ↑ ↓ pick the nearest control in the next row that overlaps the current one (a `_anchorX` keeps
 * the column while passing through wide items), ← → the nearest in the same row; with nothing in that direction the
 * move falls back to document order (wrapping), so ↓ alone reaches every control. On an adjustable control
 * (`data-type` range | seg | toggle | tabs) ← → adjust instead: sliders step 1/20 of their range (held = continuous),
 * choices cycle, toggles flip. Everything is done through the controls' own DOM (clicks, `input` events), so the card
 * owner's listeners keep working unchanged and MenuNav knows nothing about settings.
 *
 * `navigate(frame, dt)` drives it from an input frame:
 *   navUpHeld / navDownHeld / navLeftHeld / navRightHeld   D-pad, left stick or arrow keys held — the first frame
 *                                                         moves at once, then repeats with acceleration
 *   confirm (✕ / Enter) activate · cancel (○ / Esc) back (`opts.onBack` or the card's `[data-nav-back]`) ·
 *   view (△ tap) secondary (`opts.secondary` or `[data-nav-secondary]`) · tabPrev / tabNext (L1 / R1) switch the
 *   card's tab bar · focusPrev / focusNext (Shift+Tab / Tab) step in document order.
 * A direction already held when a card opens does nothing until it is released and pressed again.
 *
 * Each card's `.nav-hint` line (created when the card has none) lists the bindings for the last-used device
 * (`setDevice('pad' | 'keyboard')`); `opts.hint` adjusts the wording (`{ select: 'fly', back: 'resume', secondary:
 * 'retry', options: 'pause', move: false }`) or hides it (`hint: false`).
 */
import { padChip } from '../input/Glyphs.js';

const REPEAT_DELAY = 0.38, REPEAT_SLOW = 0.14, REPEAT_MID = 0.085, REPEAT_FAST = 0.05;
const ADJUSTABLE = new Set(['range', 'seg', 'toggle', 'tabs']);
const DIRS = ['up', 'down', 'left', 'right'];

const isVisible = (el) => !!el && !el.hidden && !el.disabled && el.getClientRects().length > 0;
const isTabBar = (el) => el.dataset.type === 'tabs' || el.getAttribute('role') === 'tablist';

export class MenuNav {
  constructor() {
    this.stack = [];              // open cards, bottom → top: { root, opts, focused }
    this.memory = new WeakMap();  // card root → the control focused last
    this.device = 'keyboard';
    this._held = {};              // per direction: null | { t, next } | { wait: true }
    this._fresh = false;          // the stack changed: snapshot the held directions before repeating anything
    this._anchorX = null;         // column memory for vertical moves
    // a mouse click on a control moves the focus there too, so the pad carries on from where the mouse left off
    document.addEventListener('pointerdown', (e) => {
      const card = this.top;
      if (!card || !(e.target instanceof Element)) return;
      const el = e.target.closest('[data-nav]');
      if (el && card.root.contains(el) && isVisible(el)) this._focus(card, el, { anchor: true });
    }, true);
  }

  get top() { return this.stack[this.stack.length - 1] || null; }
  get isOpen() { return this.stack.length > 0; }
  /** The active card's root element (null when no card is up). */
  get active() { return this.top ? this.top.root : null; }
  get focused() { return this.top ? this.top.focused : null; }
  has(root) { return this.stack.some((c) => c.root === root); }

  /* ------------------------------------------------------------------ stack */
  /**
   * Register an open card (or bring an already registered one back to the top, dropping whatever sat above it).
   * @param opts { primary, remember, restore, flow: 'dom' (↑ ↓ in document order), onBack, onActivate, secondary, hint }
   */
  open(root, opts = {}) {
    if (!root) return;
    const restore = !!(opts.restore || opts.remember);
    let card = this.stack.find((c) => c.root === root);
    if (card) {
      for (const c of this.stack.splice(this.stack.indexOf(card) + 1)) this._unring(c);
      card.opts = { ...card.opts, ...opts };
    } else {
      if (this.top) this._unring(this.top);
      card = { root, opts, focused: null };
      this.stack.push(card);
    }
    this._activate(card, restore);
  }

  /** Remove a card (wherever it sits in the stack); when it was the active one, the card underneath takes over. */
  close(root) {
    const i = this.stack.findIndex((c) => c.root === root);
    if (i < 0) return;
    const wasTop = i === this.stack.length - 1;
    const [card] = this.stack.splice(i, 1);
    this._unring(card);
    this._fresh = true; this._held = {};
    if (wasTop && this.top) this._activate(this.top, true);
  }

  closeAll() { while (this.top) this.close(this.top.root); }

  _activate(card, restore) {
    this._fresh = true; this._held = {};
    const items = this._items(card.root);
    let el = null;
    if (restore) { const m = this.memory.get(card.root); if (m && items.includes(m)) el = m; }
    if (!el && card.opts.primary && items.includes(card.opts.primary)) el = card.opts.primary;
    if (!el) el = items.find((it) => it.hasAttribute('data-nav-primary')) || items[0] || null;
    this._focus(card, el, { anchor: true });
    this._renderHint(card);
  }

  _unring(card) {
    card.root.querySelectorAll('.nav-focus').forEach((el) => el.classList.remove('nav-focus'));
  }

  /* ------------------------------------------------------------------ focus */
  _items(root) { return Array.from(root.querySelectorAll('[data-nav]')).filter(isVisible); }
  /** The active card's controls in document order (hidden ones left out). */
  items() { return this.top ? this._items(this.top.root) : []; }

  _focus(card, el, { anchor = false } = {}) {
    if (card.focused && card.focused !== el) card.focused.classList.remove('nav-focus');
    card.focused = el;
    if (!el) return;
    el.classList.add('nav-focus');
    this.memory.set(card.root, el);
    if (anchor) { const r = el.getBoundingClientRect(); this._anchorX = (r.left + r.right) / 2; }
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch { /* no smooth scrolling support */ }
  }

  /** Focus a control of the active card (no activation). */
  focus(el) {
    const card = this.top;
    if (card && el && this._items(card.root).includes(el)) this._focus(card, el, { anchor: true });
  }

  /**
   * Spatial move: the nearest control in that direction whose span overlaps the current one (rows for ↑ ↓, the row
   * for ← →); with none there, the next / previous control in document order (wrapping).
   */
  move(dir) {
    const card = this.top;
    if (!card) return false;
    const items = this._items(card.root);
    if (!items.length) return false;
    const cur = card.focused;
    if (!cur || !items.includes(cur)) { this._focus(card, items[0], { anchor: true }); return true; }
    const vertical = dir === 'up' || dir === 'down';
    // `flow: 'dom'` (Settings: every row adjusts with ← →, so ↑ ↓ are the only way between its columns): ↑ ↓ read the
    // card in document order — column one top to bottom, then column two, then the footer — instead of spatially
    if (vertical && card.opts.flow === 'dom') return this.step(dir === 'down' ? 1 : -1);
    const r = cur.getBoundingClientRect(), cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
    const ax = this._anchorX ?? cx;
    let best = null, bestScore = Infinity;
    for (const el of items) {
      if (el === cur) continue;
      const q = el.getBoundingClientRect(), qx = (q.left + q.right) / 2, qy = (q.top + q.bottom) / 2;
      let score;
      if (vertical) {
        const ahead = dir === 'down' ? qy > cy && q.top >= cy : qy < cy && q.bottom <= cy;
        if (!ahead || !(q.right > r.left && q.left < r.right)) continue;
        score = Math.abs(dir === 'down' ? q.top - r.bottom : r.top - q.bottom) + Math.abs(qx - ax) * 0.3;
      } else {
        const ahead = dir === 'right' ? qx > cx && q.left >= cx : qx < cx && q.right <= cx;
        if (!ahead || !(q.bottom > r.top && q.top < r.bottom)) continue;
        score = Math.abs(dir === 'right' ? q.left - r.right : r.left - q.right) + Math.abs(qy - cy) * 0.3;
      }
      if (score < bestScore) { bestScore = score; best = el; }
    }
    let fallback = false;
    if (!best) {
      const n = items.length, i = items.indexOf(cur);
      best = items[(i + (dir === 'down' || dir === 'right' ? 1 : -1) + n) % n];
      fallback = true;
    }
    this._focus(card, best, { anchor: !vertical || fallback });
    return true;
  }

  /** Document-order step (Tab / Shift+Tab). */
  step(dir) {
    const card = this.top;
    if (!card) return false;
    const items = this._items(card.root);
    if (!items.length) return false;
    const i = items.indexOf(card.focused), n = items.length;
    this._focus(card, items[i < 0 ? 0 : (i + dir + n) % n], { anchor: true });
    return true;
  }

  /* ---------------------------------------------------------------- actions */
  /** ✕ / Enter: click the focused control (choices and tab bars cycle, toggles flip, sliders are ← → only). */
  activate() {
    const card = this.top, el = card && card.focused;
    if (!el) return false;
    const type = el.dataset.type;
    if (type === 'range') return true;
    if (ADJUSTABLE.has(type) || isTabBar(el)) return this.adjust(1);
    if (card.opts.onActivate) { card.opts.onActivate(el); return true; }
    el.click();
    return true;
  }

  /** ○ / Esc: the card's back action (`opts.onBack`, else its `[data-nav-back]` control); nothing on cards without one. */
  back() {
    const card = this.top;
    if (!card) return false;
    if (card.opts.onBack) { card.opts.onBack(); return true; }
    const b = card.root.querySelector('[data-nav-back]');
    if (isVisible(b)) { b.click(); return true; }
    return false;
  }

  /** △: the card's secondary action (`opts.secondary`, else its `[data-nav-secondary]` control). */
  secondary() {
    const card = this.top;
    if (!card) return false;
    const b = card.opts.secondary || card.root.querySelector('[data-nav-secondary]');
    if (isVisible(b)) { b.click(); return true; }
    return false;
  }

  /** L1 / R1: previous / next tab of the card's tab bar. */
  tab(dir) {
    const card = this.top;
    if (!card) return false;
    const bar = card.root.querySelector('[data-type="tabs"], [role="tablist"]');
    return isVisible(bar) ? this._cycle(bar, dir) : false;
  }

  /**
   * ← → on an adjustable control: sliders step 1/20 of their range (`repeat` = a held direction, continuous), a
   * choice / tab bar cycles and a toggle flips once per press. Returns false when the focused control is not adjustable.
   */
  adjust(dir, { repeat = false } = {}) {
    const el = this.focused;
    if (!el) return false;
    const type = el.dataset.type;
    if (type === 'range') return this._range(el, dir);
    if (!ADJUSTABLE.has(type) && !isTabBar(el)) return false;
    if (repeat) return true;
    if (type === 'toggle') { (el.querySelector('.toggle, [role="switch"]') || el).click(); return true; }
    return this._cycle(el, dir);
  }

  _cycle(el, dir) {
    const btns = Array.from(el.querySelectorAll(isTabBar(el) ? '[role="tab"], .tab' : 'button[data-value]')).filter(isVisible);
    if (!btns.length) return false;
    const on = btns.findIndex((b) => b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-selected') === 'true');
    btns[((on < 0 ? 0 : on) + dir + btns.length) % btns.length].click();
    return true;
  }

  _range(el, dir) {
    const input = el.querySelector('input[type="range"]');
    if (!input) return false;
    const min = parseFloat(input.min) || 0, max = parseFloat(input.max) || 1, step = parseFloat(input.step) || 0.01;
    const inc = Math.max(step, Math.round((max - min) / 20 / step) * step);
    const dec = (String(step).split('.')[1] || '').length;
    const v = Math.min(max, Math.max(min, parseFloat(input.value) + dir * inc)).toFixed(dec);
    if (parseFloat(v) === parseFloat(input.value)) return true;
    input.value = v;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  /* ------------------------------------------------------------ input frame */
  /** Drive the active card from an input frame; returns true when a card consumed it. */
  navigate(f, dt = 1 / 60) {
    if (!this.isOpen) return false;
    const held = { up: !!f.navUpHeld, down: !!f.navDownHeld, left: !!f.navLeftHeld, right: !!f.navRightHeld };
    if (this._fresh) { this._fresh = false; for (const d of DIRS) this._held[d] = held[d] ? { wait: true } : null; }
    for (const d of DIRS) {
      const h = this._held[d];
      if (!held[d]) { this._held[d] = null; continue; }
      if (!h) { this._held[d] = { t: 0, next: REPEAT_DELAY }; this._fire(d, false); continue; }
      if (h.wait) continue;
      h.t += dt;
      if (h.t >= h.next) { h.next = h.t + (h.t > 1.6 ? REPEAT_FAST : h.t > 0.9 ? REPEAT_MID : REPEAT_SLOW); this._fire(d, true); }
    }
    if (f.focusNext) this.step(1); else if (f.focusPrev) this.step(-1);
    if (f.tabNext) this.tab(1); else if (f.tabPrev) this.tab(-1);
    if (f.confirm) this.activate();
    else if (f.cancel) this.back();
    else if (f.view) this.secondary();
    return true;
  }

  _fire(dir, repeat) {
    if ((dir === 'left' || dir === 'right') && this.adjust(dir === 'right' ? 1 : -1, { repeat })) return;
    this.move(dir);
  }

  /* -------------------------------------------------------------------- hint */
  /** Last-used device: the hint lines switch between pad glyphs and key names. */
  setDevice(device) {
    if (this.device === device) return;
    this.device = device;
    if (this.top) this._renderHint(this.top);
  }

  _renderHint(card) {
    if (card.opts.hint === false) return;
    const root = card.root, spec = Object.assign(this._deriveHint(root), card.opts.hint || {});
    let el = root.querySelector('.nav-hint');
    if (!el) { el = document.createElement('div'); el.className = 'card-foot nav-hint'; (root.querySelector('.card') || root).appendChild(el); }
    el.innerHTML = this._hintHtml(spec, this.device === 'pad');
  }

  _deriveHint(root) {
    const back = root.querySelector('[data-nav-back]'), sec = root.querySelector('[data-nav-secondary]');
    return {
      move: true,
      adjust: !!root.querySelector('[data-nav][data-type="range"], [data-nav][data-type="seg"], [data-nav][data-type="toggle"]'),
      tabs: !!root.querySelector('[data-type="tabs"], [role="tablist"]'),
      select: 'select',
      back: back ? back.dataset.navBack || 'back' : null,
      secondary: sec ? sec.dataset.navSecondary || 'secondary' : null,
      options: null,
    };
  }

  _hintHtml(s, pad) {
    const P = padChip, K = (t) => `<kbd>${t}</kbd>`; // the chips carry the connected pad's names (Glyphs.js)
    const parts = [];
    if (pad) {
      if (s.move) parts.push(`${P('D-pad')} move`);
      if (s.adjust) parts.push(`${P('◀ ▶')} adjust`);
      if (s.tabs) parts.push(`${P('L1')} ${P('R1')} tabs`);
      parts.push(`${P('✕')} ${s.select}`);
      if (s.secondary) parts.push(`${P('△')} ${s.secondary}`);
      if (s.back) parts.push(`${P('○')} ${s.back}`);
      if (s.options) parts.push(`${P('Options')} ${s.options}`);
    } else {
      if (s.move) parts.push(`${K('↑')} ${K('↓')} ${K('←')} ${K('→')} move`, `${K('Tab')} next`);
      if (s.adjust) parts.push(`${K('←')} ${K('→')} adjust`);
      parts.push(`${K('Enter')} ${s.select}`);
      if (s.back) parts.push(`${K('Esc')} ${s.back}`);
      else if (s.options) parts.push(`${K('Esc')} ${s.options}`);
    }
    return parts.join(' · ');
  }

  /** Compact state for the harness: the active card, its focused control and the stack depth. */
  state() {
    const c = this.top;
    if (!c) return null;
    const el = c.focused;
    return { card: c.root.id || c.root.className, focused: el ? el.id || el.dataset.mode || el.dataset.setting || el.className : null, depth: this.stack.length };
  }
}
