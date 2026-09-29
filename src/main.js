import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import './ui/style.css';
import { PhotoWorld, SHIPPED } from './google/PhotoWorld.js';
import { Sky } from './google/Sky.js';
import { EngineAudio } from './audio/EngineAudio.js';
import { Flight, KT, throttleFor } from './game/Flight.js';
import { Input } from './input/Input.js';
import { glyphSet, setGlyphSet, padChip } from './input/Glyphs.js';
import { MenuNav } from './ui/MenuNav.js';
import { ChaseCamera, VIEWS, viewName } from './game/ChaseCamera.js';
import { Jet } from './game/Jet.js';
import { geocode, isClearWinner } from './ui/geocode.js';
import { NameTiles } from './earth/names/NameTiles.js';
import { RoadNames } from './ui/RoadNames.js';
import { has3D, flatNote, flatBanner, flatBanner2D, FLAT_AREA_BANNER } from './google/coverage.js';
import { Satellite2D } from './google/Satellite2D.js';

// (cc: the country, ISO 3166-1 alpha-2: whether Google has 3D there, google/coverage.js)
const PLACES = [
  { label: 'Dubai', name: 'Dubai Marina', detail: 'Dubai, United Arab Emirates', cc: 'AE', lat: 25.0805, lon: 55.1403 },
  { label: 'New York', name: 'Midtown Manhattan', detail: 'New York, United States', cc: 'US', lat: 40.7549, lon: -73.984 },
  { label: 'Paris', name: 'Paris', detail: 'Île-de-France, France', cc: 'FR', lat: 48.8566, lon: 2.34 },
  { label: 'Tokyo', name: 'Tokyo', detail: 'Chiyoda, Japan', cc: 'JP', lat: 35.6812, lon: 139.7671 },
  { label: 'Rio de Janeiro', name: 'Rio de Janeiro', detail: 'Rio de Janeiro, Brazil', cc: 'BR', lat: -22.9519, lon: -43.2105 },
  { label: 'Swiss Alps', name: 'Jungfrau Region', detail: 'Bernese Oberland, Switzerland', cc: 'CH', lat: 46.558, lon: 7.98 },
  { label: 'Grand Canyon', name: 'Grand Canyon', detail: 'Arizona, United States', cc: 'US', lat: 36.085, lon: -112.11 },
];
const RECENT_KEY = 'fly-anywhere.recent';
const $ = (id) => document.getElementById(id);
const FT = 3.28084;
const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const D2R = Math.PI / 180;
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const OSK_ROWS = ['1234567890', 'QWERTYUIOP', "ASDFGHJKL'", 'ZXCVBNM,.-'];
// the jet starts this far from the place, from the south-west, heading at it
const SPAWN_DIST = 1200, SPAWN_BEARING = 225;
// the sightseeing start: 50 kt at idle, which holds it (see game/Flight.js)
const SPAWN_KT = 50, SPAWN_THROTTLE = 0;
// the start height: 1 000 ft over the ground; 150 m over anything taller in the first 2 km ahead
const START_AGL = 304.8, CLEAR_OVER = 150, CLEAR_AHEAD = 2000;
// the radar altimeter's reach (the ray down from the jet)
const BELOW_FAR = 3000;
const NO_KEY = 'Google key missing: add GOOGLE_MAPS_KEY to .env.local and restart the server.';

const fmtLat = (v) => `${Math.abs(v).toFixed(4)}° ${v >= 0 ? 'N' : 'S'}`;
const fmtLon = (v) => `${Math.abs(v).toFixed(4)}° ${v >= 0 ? 'E' : 'W'}`;
const K = (t) => `<kbd>${t}</kbd>`;

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,250,235,1)'); grd.addColorStop(0.25, 'rgba(255,190,110,0.9)'); grd.addColorStop(0.6, 'rgba(200,80,20,0.35)'); grd.addColorStop(1, 'rgba(60,20,5,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

class App {
  constructor() {
    this.canvas = $('view');
    const r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance', stencil: false, logarithmicDepthBuffer: true });
    r.outputColorSpace = THREE.SRGBColorSpace;
    // ACES for the jet (the photo tiles are not tone-mapped)
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    const q = new URLSearchParams(location.search);
    // ?trailer: filming the trailer (no coordinates or fps on screen, larger attributions, the resolution pinned; the
    // cine / auto / studio hooks below)
    this.trailer = q.has('trailer');
    document.body.classList.toggle('trailer', this.trailer);
    // full resolution on a 2x screen (the tiles' detail is chosen per rendered pixel); stepped down in flight if the
    // frame rate can't hold it (_adaptDpr); ?dpr= caps it
    this.maxDpr = +q.get('dpr') || (SHIPPED ? 1.5 : 2);
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.maxDpr));
    this._slowT = 0;
    this.renderer = r;
    this.camera = new THREE.PerspectiveCamera(60, 1, 1.0, 300000);
    this.state = 'boot';
    this.paused = false;

    // studio (start screen)
    this.studio = new THREE.Scene();
    this.studio.background = new THREE.Color(0x07090c);
    const pm = new THREE.PMREMGenerator(r);
    this.studio.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.studio.environmentIntensity = 0.32;
    pm.dispose();
    const key = new THREE.DirectionalLight(0xfff0dc, 3.2); key.position.set(-8, 10, 14);
    const rim = new THREE.DirectionalLight(0x9cc8ff, 3.4); rim.position.set(10, 6, -14);
    const fill = new THREE.HemisphereLight(0x6f8096, 0x0b0c0e, 0.8);
    this.studio.add(key, rim, fill);
    this.pivot = new THREE.Group();
    this.studio.add(this.pivot);
    this.studioU = { uGlow: { value: new THREE.Color(0.05, 0.075, 0.09) }, uTop: { value: new THREE.Color(0.006, 0.008, 0.011) }, uLow: { value: new THREE.Color(0.030, 0.040, 0.052) } };
    const back = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: this.studioU,
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 uGlow, uTop, uLow; varying vec3 vP; void main(){ float h = vP.y; vec3 c = mix(uLow, uTop, smoothstep(-0.1, 0.6, h)); c += uGlow * pow(max(0.0, 1.0 - abs(h + 0.02) * 4.0), 3.0); gl_FragColor = vec4(c, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
    }));
    this.studio.add(back);

    // the world: Google's photorealistic tiles (created on the first place: one root session per page load), the sky
    this.scene = new THREE.Scene();
    this.sky = new Sky(r);
    this.sky.addTo(this.scene);
    this.photo = null;
    this.jet = new Jet();
    this.flight = new Flight();
    this.chase = new ChaseCamera(this.camera);
    this.chase.setZoom((() => { try { return parseFloat(localStorage.getItem('fly-anywhere.topzoom')); } catch { return NaN; } })());
    // the top-down zoom on the mouse wheel / trackpad (the scroll amount, so a trackpad glides and a notch steps)
    window.addEventListener('wheel', (e) => {
      if (this.state !== 'fly' || this.paused || this.chase.view !== 'top') return;
      const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
      this._zoomBy(Math.exp(Math.max(-300, Math.min(300, px)) * 0.0012));
    }, { passive: true });
    this.ctl = { pitch: 0, roll: 0, yaw: 0, throttle: SPAWN_THROTTLE, airbrake: 0, dragKt: 0, lookYaw: 0, lookPitch: 0 };
    this.look = { padYaw: 0, padPitch: 0, dragYaw: 0, dragPitch: 0 };
    this.throttle = SPAWN_THROTTLE; this.thrHold = false;
    this.place = null;
    this.below = null; this.camGround = null; this._camT = 0;
    this._prev = new THREE.Vector3(); this._mv = new THREE.Vector3(); this._hitP = new THREE.Vector3(); this._ll = {};
    this._camGroundAt = () => this.camGround;
    // sound: on by default, the volume remembered; the context itself waits for the first key / click / pad button
    this.audio = new EngineAudio();
    this.soundOn = (() => { try { return localStorage.getItem('fly-anywhere.sound') !== '0'; } catch { return true; } })();
    this.volume = (() => { try { const v = parseFloat(localStorage.getItem('fly-anywhere.volume')); return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8; } catch { return 0.8; } })();
    this.audio.muted = !this.soundOn; this.audio.volume = this.volume;
    // road names on the ground and the location line (OpenStreetMap names; the data follows the photo world's frame)
    this.nameTiles = null;
    this.roadNamesOn = (() => { try { return localStorage.getItem('fly-anywhere.roadnames') !== '0'; } catch { return true; } })();
    this.qualityMode = (() => { try { return localStorage.getItem('fly-anywhere.quality') === 'sharpest' ? 'sharpest' : 'balanced'; } catch { return 'balanced'; } })();
    this.roadNames = new RoadNames({ hud: $('hud'), where: $('hud-where'), credit: $('osm-credit'), photo: null });
    this.fx = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    this.fx.visible = false; this.fx.renderOrder = 30;
    this.scene.add(this.fx);
    this.crash = null;
    this.frameTimes = []; this.fps = 0; this.hudTimer = 0; this.flyTime = 0;
    this._eye = new THREE.Vector3();

    // input: the game's stack (keyboard + Gamepad API + DualSense WebHID) and its menu layer
    this.input = new Input(this.canvas);
    this.nav = new MenuNav();
    this.input.onStatusChange = () => this.refreshPadStatus();

    this._ui();
    this._resize();
    window.addEventListener('resize', () => this._resize());
    window.addEventListener('pagehide', () => this.input.dispose());
    document.addEventListener('visibilitychange', () => { this.last = performance.now(); });
    this.refreshPadStatus();
    this.input.autoConnect().catch(() => {});
    this.last = performance.now();
    this.clock = 0;
    requestAnimationFrame((t) => this._loop(t));
    this._boot();
  }

  /* ------------------------------------------------------------------ boot */
  async _boot() {
    await this.jet.build((label, f) => { $('boot').textContent = `${label}… ${Math.round(f * 100)}%`; });
    this.jet.setPixelRatio(this.renderer.getPixelRatio());
    const box = new THREE.Box3().setFromObject(this.jet.group);
    this.jetCentre = box.getCenter(new THREE.Vector3());
    this._toStudio();
    this._daylight();
    this.state = 'start';
    this._enableStart(true);
    this._openStart();
    $('q').focus();
    $('boot').textContent = 'Ready · search a place or pick one below';
  }

  /** The jet in daylight under the sky: its reflections baked from the sky, the day skin and plume. */
  _daylight() {
    this._jetEnv(this.sky.envMap);
    this.jet.f35.materials.setDaylight(1);
    if (this.jet.f35.parts.exhaust.setDaylight) this.jet.f35.parts.exhaust.setDaylight(1);
    this.renderer.toneMappingExposure = this.userExposure || 1;
  }

  _toStudio() {
    const g = this.jet.group;
    g.position.set(-this.jetCentre.x, -this.jetCentre.y, -this.jetCentre.z);
    g.quaternion.identity();
    this.pivot.add(g);
    this.pivot.rotation.set(0, 0.9, 0);
    this.jet.clean();
    this.jet.setCockpitView(false);
  }
  _toWorld() { this.scene.add(this.jet.group); }

  /* ------------------------------------------------------------------ UI + menu cards */
  _ui() {
    const chips = $('chips');
    for (const p of PLACES) {
      const b = document.createElement('button');
      b.className = 'chip'; b.textContent = p.label; b.disabled = true; b.dataset.nav = '';
      b.addEventListener('click', () => { $('q').value = p.label; this._choose(p); });
      chips.appendChild(b);
    }
    this._renderRecent();
    $('sound-toggle').addEventListener('click', () => this._setSound(!this.soundOn));
    $('roadnames-toggle').addEventListener('click', () => this._setRoadNames(!this.roadNamesOn));
    this._setRoadNames(this.roadNamesOn);
    for (const b of $('quality-seg').querySelectorAll('button[data-value]')) b.addEventListener('click', () => this._setQuality(b.dataset.value));
    this._setQuality(this.qualityMode);
    $('volume').addEventListener('input', (e) => { this._setVolume(parseFloat(e.target.value)); this.audio.tick(); });
    this._setSound(this.soundOn); this._setVolume(this.volume);
    // Esc and the modifiers (Shift / Ctrl: the throttle) are no user gesture to the browser: the sound waits for another key
    const unlock = (e) => { if (!/^(Escape|Shift|Control|Alt|Meta|CapsLock)$/.test(e.key || '')) this._unlockAudio(true); };
    window.addEventListener('keydown', unlock, true); window.addEventListener('pointerdown', unlock, true);
    // a soft tick for every menu choice (mouse, keys or pad: MenuNav clicks the control)
    document.addEventListener('click', (e) => { if (e.target instanceof Element && e.target.closest('button, #results li')) this.audio.select(); }, true);
    $('search').addEventListener('submit', (e) => { e.preventDefault(); this._search(); });
    $('q').addEventListener('keydown', (e) => {
      const items = [...$('results').children];
      if (!items.length) return;
      const i = items.findIndex((li) => li.classList.contains('sel'));
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = e.key === 'ArrowDown' ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1);
        items.forEach((li, k) => li.classList.toggle('sel', k === n));
      } else if (e.key === 'Enter' && i >= 0) { e.preventDefault(); items[i].click(); }
      else if (e.key === 'Escape') { $('q').blur(); }
    });
    document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => this._openPanel(b.dataset.open)));
    document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => this._closePanel()));
    document.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
      const a = b.dataset.act;
      if (a === 'resume') this._setMenu(false);
      else if (a === 'elsewhere') this._elsewhere();
      else if (a === 'pad') this.onPadChip();
    }));
    $('pad-chip').addEventListener('click', () => this.onPadChip());
    $('load-cancel').addEventListener('click', () => this._cancelLoading());
    // on-screen keyboard (pad search)
    const keys = $('osk-keys');
    const rows = [...OSK_ROWS.map((r) => [...r]), ['Space', 'Delete', 'Clear', 'Search']];
    for (const row of rows) {
      const div = document.createElement('div'); div.className = 'osk-row';
      for (const k of row) {
        const b = document.createElement('button');
        b.className = 'key' + (k === 'Search' ? ' go' : k.length > 1 ? ' wide' : '');
        b.textContent = k; b.dataset.key = k; b.dataset.nav = '';
        if (k === 'Delete') b.dataset.navSecondary = 'delete';
        if (k === 'Q') b.dataset.navPrimary = '';
        b.addEventListener('click', () => this._oskKey(k));
        div.appendChild(b);
      }
      keys.appendChild(div);
    }
  }
  _enableStart(on) { document.querySelectorAll('#chips .chip, #recent .chip').forEach((b) => { b.disabled = !on; }); }
  _status(text, err = false) { const s = $('status'); s.textContent = text || ''; s.classList.toggle('err', !!err); }

  _openStart() {
    this.nav.closeAll();
    this.nav.open($('start'), {
      primary: $('search-field'), remember: true,
      onActivate: (el) => {
        if (el !== $('search-field')) { el.click(); return; }
        if (this.input.lastDevice === 'pad') this._openOsk(); else $('q').focus();
      },
      onBack: () => { if ($('results').children.length) { $('results').innerHTML = ''; this._status(''); this.nav.focus($('search-field')); } },
    });
  }
  _openOsk() {
    $('osk').classList.remove('hidden');
    $('osk-text').textContent = $('q').value;
    this.nav.open($('osk'), { remember: true, onBack: () => this._closeOsk(), hint: { select: 'type', back: 'done', secondary: 'delete' } });
  }
  _closeOsk() {
    $('osk').classList.add('hidden');
    this.nav.close($('osk'));
  }
  _oskKey(k) {
    const q = $('q');
    if (k === 'Search') { this._closeOsk(); this._search(); return; }
    if (k === 'Delete') q.value = q.value.slice(0, -1);
    else if (k === 'Clear') q.value = '';
    else if (k === 'Space') q.value += ' ';
    else q.value += q.value.length && !/[\s-]$/.test(q.value) ? k.toLowerCase() : k;
    $('osk-text').textContent = q.value;
  }

  _openPanel(id) {
    this.panelReturn = this.state === 'fly' ? 'menu' : null;
    if (this.panelReturn) $('menu').classList.add('hidden');
    $(id).classList.remove('hidden');
    this.openPanel = id;
    this.nav.open($(id), {});
  }
  _closePanel() {
    if (!this.openPanel) return;
    const el = $(this.openPanel);
    el.classList.add('hidden');
    this.nav.close(el);
    this.openPanel = null;
    if (this.panelReturn === 'menu') { $('menu').classList.remove('hidden'); this.nav.open($('menu'), { restore: true, onBack: () => this._setMenu(false), hint: { back: 'resume' } }); }
  }

  _recent() { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon)); } catch { return []; } }
  _remember(p) {
    const list = this._recent().filter((r) => Math.abs(r.lat - p.lat) > 1e-4 || Math.abs(r.lon - p.lon) > 1e-4);
    list.unshift({ name: p.name, detail: p.detail || '', cc: p.cc || '', lat: p.lat, lon: p.lon });
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 6))); } catch { /* private mode */ }
    this._renderRecent();
  }
  _renderRecent() {
    const list = this._recent(), el = $('recent');
    el.innerHTML = '';
    $('recent-wrap').classList.toggle('hidden', !list.length);
    for (const p of list) {
      const b = document.createElement('button');
      b.className = 'chip recent'; b.textContent = p.name; b.title = p.detail; b.dataset.nav = '';
      b.disabled = this.state !== 'start';
      b.addEventListener('click', () => { $('q').value = p.name; this._choose(p); });
      el.appendChild(b);
    }
  }

  /** The search results to pick from; a place where Google has no 3D says so under its name. */
  _showResults(res) {
    $('results').innerHTML = '';
    for (const p of res.slice(0, 5)) {
      const li = document.createElement('li');
      li.dataset.nav = '';
      li.innerHTML = `<span><span class="rn"></span><span class="rc"></span><span class="rf"></span></span><span class="rd"></span>`;
      li.querySelector('.rn').textContent = p.name;
      li.querySelector('.rc').textContent = `${fmtLat(p.lat)}  ${fmtLon(p.lon)}`;
      li.querySelector('.rf').textContent = flatNote(p.cc);
      li.querySelector('.rd').textContent = p.detail;
      li.addEventListener('click', () => this._choose(p));
      $('results').appendChild(li);
    }
  }

  async _search() {
    const q = $('q').value.trim();
    if (!q || this.state !== 'start') return;
    const preset = PLACES.find((p) => p.label.toLowerCase() === q.toLowerCase());
    if (preset) return this._choose(preset);
    if (this.searching) return;
    this.searching = true;
    this._status('Searching…');
    $('results').innerHTML = '';
    try {
      const res = await geocode(q);
      if (!res.length) { this._status(`No place called “${q}” found. Try another name.`, true); return; }
      if (isClearWinner(res)) { this._status(''); this._choose(res[0]); return; }
      this._status(`${res.length} places match. Pick one:`);
      this._showResults(res);
      if (this.input.lastDevice === 'pad') this.nav.focus($('results').firstElementChild);
    } catch (e) {
      this._status('Search is unavailable right now. Try again in a moment, or pick a place below.', true);
      console.warn('search failed', e);
    } finally { this.searching = false; }
  }

  /* ------------------------------------------------------------------ place -> world */
  _choose(p) {
    if (this.state !== 'start' || !p) return;
    if (this.noKey) { this._status(NO_KEY, true); return; }
    if (!this.photo) {
      this.photo = new PhotoWorld({ renderer: this.renderer, camera: this.camera, scene: this.scene, onRootFail: (f) => this._tilesFailed(f) });
      this.photo.setBrightness(this.userExposure || 1);
      this.nameTiles = new NameTiles(this.photo);
      this.roadNames.photo = this.photo;
      this.sat2d = new Satellite2D(this.photo, this.renderer);
    }
    // Google's 2D satellite photos (the Maps app's) on the terrain, only where it has no 3D (never over its 3D)
    if (has3D(p.cc) === false) this.sat2d.start(p.cc); else this.sat2d.stop();
    this.roadNames.reset();
    this.place = { name: p.name, detail: p.detail || '', cc: p.cc || '', lat: p.lat, lon: p.lon };
    const note = flatNote(p.cc);
    $('load-note').textContent = note;
    $('load-note').classList.toggle('hidden', !note);
    this._remember(this.place);
    this.state = 'loading';
    $('results').innerHTML = ''; this._status('');
    $('osk').classList.add('hidden');
    $('start').classList.add('hidden');
    $('loading').classList.remove('hidden');
    this.nav.closeAll();
    this.nav.open($('loading'), { primary: $('load-cancel') });
    $('load-name').textContent = p.name;
    $('load-coords').textContent = `${fmtLat(p.lat)}   ${fmtLon(p.lon)}${p.detail ? '   ·   ' + p.detail : ''}`;
    // the start screen's Quality, for this whole flight
    this.flightQuality = this.qualityMode;
    this.photo.setProfile(this.flightQuality);
    $('load-quality').textContent = `Quality · ${this.flightQuality === 'sharpest' ? 'Sharpest' : 'Balanced'}`;
    $('load-bar').style.width = '0%';
    $('load-text').textContent = 'Opening the 3D map…';
    this.photo.setOrigin(p.lat, p.lon);
    this.photo.setLean(false);
    this.photo.setLoading(true);
    this._setDpr(Math.min(window.devicePixelRatio || 1, this.maxDpr));
    const b = SPAWN_BEARING * D2R;
    this.spawn = { x: Math.sin(b) * SPAWN_DIST, z: -Math.cos(b) * SPAWN_DIST, heading: (b + Math.PI) % (Math.PI * 2) };
    this.load = { t0: performance.now(), probe: 0, ground: null, target: null, view: null, alt: null, calm: 0, bar: 0, checked: false, raised: 0 };
    this.below = null; this.camGround = null;
    this.camera.clearViewOffset();
    // high above any ground on Earth while the first tiles come (from 1 500 m the view started inside the plateau of
    // Mexico City, 2 240 m, looked away from the surface and never found it)
    this.camera.position.set(this.spawn.x, 9000, this.spawn.z);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 0, 0);
    this.camera.fov = 60; this.camera.near = 1.0; this.camera.updateProjectionMatrix();
    this._toWorld();
    this.jet.group.visible = false;
  }

  _cancelLoading() {
    if (this.state !== 'loading') return;
    $('loading').classList.add('hidden');
    this._backToStart();
  }

  /** The root session could not be opened (after its one retry) or a tile was refused for quota / access. */
  _tilesFailed(f) {
    if (f.reason === 'no-key') {
      this.noKey = true;
      if (this.state === 'loading') { $('loading').classList.add('hidden'); this._backToStart(); }
      this._status(NO_KEY, true);
      return;
    }
    this.broken = true;
    this.roadNames.reset();
    for (const id of ['start', 'osk', 'loading', 'hud', 'menu', 'controls', 'credits']) $(id).classList.add('hidden');
    this.openPanel = null; this.panelReturn = null;
    this.nav.closeAll();
    this.crash = null; this.fx.visible = false; this.paused = false;
    this.input.resetOutputs();
    this.chase.view = 'chase';
    this._toStudio();
    this.jet.group.visible = true;
    this.state = 'break';
    $('break').classList.remove('hidden');
  }

  /**
   * The highest surface (roof, mast, ridge) over a corridor ahead: 0-2 km along the heading, 240 m either side,
   * every 60 x 80 m (a tower is 30-60 m across), and around the point itself; null before any tile answers.
   */
  _highestAhead(x, z, heading) {
    const P = this.photo, fx = Math.sin(heading), fz = -Math.cos(heading), info = {};
    let top = null, err = null, hits = 0;
    for (let a = -120; a <= CLEAR_AHEAD; a += 60) {
      for (let l = -240; l <= 240; l += 80) {
        const h = P.surfaceBelow(x + fx * a - fz * l, z + fz * a + fx * l, undefined, undefined, info);
        if (h === null) continue;
        hits++;
        if (top === null || h > top) { top = h; err = info.error; }
      }
    }
    this._survey = { top, error: err, hits };
    return top;
  }

  /**
   * Does Google have 3D around a point? Its 3D (photogrammetry) has walls and tree edges: the surface jumps metres
   * within a few metres. Satellite photos on the terrain are smooth, hills and slopes included (the earlier spread
   * test took Bangalore's and Hampi's hills and trees for buildings). Over +-900 m, every 150 m (169 spots): the
   * share of spots whose surface steps more than 6 m within 6 m east or south; `flat` under 2 %. Water is smooth in
   * every photo, 3D or not: a spot over water (OpenStreetMap's, from the name tiles) counts only when it steps (a
   * bridge, a ship), and `flat` needs 60 counted spots, so a bay, a coast or open sea is never called flat. Spots whose
   * water tile has not come are left out (`unknown`). Null before tiles.
   */
  _area3D(x, z) {
    const P = this.photo, W = this.nameTiles, ll = this._areaLL || (this._areaLL = {});
    let seen = 0, spots = 0, steps = 0, water = 0, unknown = 0;
    for (let i = -900; i <= 900; i += 150) for (let j = -900; j <= 900; j += 150) {
      const h = P.surfaceBelow(x + i, z + j);
      if (h === null) continue;
      seen++;
      const he = P.surfaceBelow(x + i + 6, z + j), hs = P.surfaceBelow(x + i, z + j + 6);
      const step = (he !== null && Math.abs(he - h) > 6) || (hs !== null && Math.abs(hs - h) > 6);
      if (!step) {
        P.toLatLon(x + i, h, z + j, ll);
        const wet = W.waterAt(ll.lat, ll.lon);
        if (wet === null) { unknown++; continue; }
        if (wet) { water++; continue; }
      }
      spots++;
      if (step) steps++;
    }
    if (seen < 60) return null;
    const share = spots ? steps / spots : 0;
    return { share: +share.toFixed(3), spots, water, unknown, flat: spots >= 60 && share < 0.02 };
  }

  /** A calm banner over the view for `secs` (arrival notes); `tip` = a second, smaller line (HTML: key / pad chips). */
  _banner(text, secs = 8, tip = '') {
    const el = $('hud-banner');
    el.textContent = text;
    if (tip) { const t = document.createElement('span'); t.className = 'hud-banner-tip'; t.innerHTML = tip; el.append(t); }
    el.classList.add('on');
    clearTimeout(this._bannerT);
    this._bannerT = setTimeout(() => el.classList.remove('on'), secs * 1000);
  }

  /**
   * The start (and respawn) height, the same everywhere: 1 000 ft (300 m) over the ground under the start point. The
   * one exception, for safety: when something in the first 2 km ahead (a tower, a ridge) stands higher than that, 150 m
   * over it instead (`_safety`).
   */
  _spawnAltitude(x, z, heading) {
    const L = this.load;
    const g = this.photo.surfaceBelow(x, z) ?? (L && (L.ground ?? L.target));
    const top = this._highestAhead(x, z, heading);
    // nothing known at all (no tile answered): high over any ground rather than under it
    if (g == null && top == null) return 9000;
    const base = (g ?? top) + START_AGL;
    this._safety = top != null && top + CLEAR_OVER > base;
    return this._safety ? top + CLEAR_OVER : base;
  }

  _placeJet(x, y, z, heading) {
    this.flight.reset(new THREE.Vector3(x, y, z), heading, SPAWN_KT, SPAWN_THROTTLE);
    this.throttle = SPAWN_THROTTLE; this.thrHold = false;
    this.input.keyboard.throttle = SPAWN_THROTTLE;
    this.jet.clean();
    this.chase.reset();
    this.look.padYaw = this.look.padPitch = this.look.dragYaw = this.look.dragPitch = 0;
    this.jet.group.visible = true;
    this.flyTime = 0;
    this.below = null; this.camGround = null; this._camT = 0;
  }

  _startFlying() {
    const s = this.spawn, L = this.load;
    // the start height the loading view was framed at (set on the sharp tiles), unless that check never ran
    if (!L.checked) { L.alt = this._spawnAltitude(s.x, s.z, s.heading); L.safety = this._safety; }
    this._placeJet(s.x, L.alt, s.z, s.heading);
    // in flight every level loads: a finer one replaces the coarser as soon as it is there (lean loading kept a coarse
    // tile on screen until all the tiles under it had come, a smear for seconds low between towers)
    this.photo.setLean(SHIPPED);
    this.photo.setLoading(false);
    this._flightT = 0;
    this.state = 'fly';
    $('loading').classList.add('hidden');
    this.nav.closeAll();
    $('hud').classList.remove('hidden');
    $('hud-name').textContent = this.place.name + (this.place.detail ? `  ·  ${this.place.detail.split(',').slice(-1)[0].trim()}` : '');
    $('hud-hint').style.opacity = '1';
    this._hintKey = null;
    this.input.setThrottleFeel('detent');
    this.canvas.focus();
    this._arrivalBanner();
  }

  /**
   * Where Google has no 3D, say why the world looks flat: by country (google/coverage.js), with the tip that flat photos
   * read best from straight above; else from the area itself.
   */
  _arrivalBanner() {
    const country3d = has3D(this.place.cc), L = this.load;
    $('hud-banner').classList.remove('on');
    if (country3d === false) {
      const tip = `Tip: press ${this.input.lastDevice === 'pad' ? padChip('△') : K('V')} for the top-down view`;
      this._banner(this.sat2d.active ? flatBanner2D(this.place.cc) : flatBanner(this.place.cc), 8, tip);
    } else if (L && L.area3d !== undefined) {
      // (water tiles that came in after the view was checked)
      if (L.area3d === null || L.area3d.unknown) L.area3d = this._area3D(0, 0) ?? L.area3d;
      if (this.loadInfo) this.loadInfo.area3d = L.area3d;
      if (L.area3d && L.area3d.flat) this._banner(FLAT_AREA_BANNER, 8);
    }
  }

  _backToStart() {
    this.roadNames.reset();
    this.crash = null; this.fx.visible = false;
    this.paused = false;
    this.input.resetOutputs();
    this.chase.view = 'chase';
    this._toStudio();
    this.jet.group.visible = true;
    this.state = 'start';
    this._renderRecent();
    this._enableStart(true);
    $('start').classList.remove('hidden');
    this._openStart();
    $('q').value = '';
    if (this.input.lastDevice !== 'pad') $('q').focus();
  }
  _elsewhere() {
    $('menu').classList.add('hidden'); $('controls').classList.add('hidden'); $('credits').classList.add('hidden');
    this.openPanel = null; this.panelReturn = null;
    $('hud').classList.add('hidden');
    this._backToStart();
  }

  _setMenu(on) {
    if (this.state !== 'fly') return;
    this.paused = on;
    $('menu').classList.toggle('hidden', !on);
    if (on) {
      this.input.resetOutputs();
      this.nav.open($('menu'), { onBack: () => this._setMenu(false), hint: { back: 'resume' } });
    } else {
      for (const id of ['controls', 'credits']) $(id).classList.add('hidden');
      this.openPanel = null; this.panelReturn = null;
      this.nav.closeAll();
      this.input.setThrottleFeel('detent');
      this.input.keyboard.clear();
      this.input.keyboard.throttle = this.throttle;
    }
  }

  /* ------------------------------------------------------------------ sound */
  /** Start the audio (browsers need a gesture): the display jet's engine lights with its ignition thump. */
  _unlockAudio(gesture = false) {
    if (this.audio.running || (this._unlocking && !gesture)) return;
    this._unlocking = true;
    // without a gesture (a pad button) Chrome leaves resume() pending until one comes: stop waiting on it
    const wait = setTimeout(() => { this._unlocking = false; }, 800);
    this.audio.unlock().then((state) => {
      clearTimeout(wait);
      this._unlocking = false;
      if (state !== 'running') { this._soundHint('♪ Press a key or click once for sound'); return; }
      if (this._soundStarted) return;
      this._soundStarted = true;
      this._soundHint(this.soundOn ? '♪ Sound on · volume in the Esc menu' : '♪ Sound is off · Esc menu in flight', 4);
      if (this.jet.ready && this.state !== 'fly') { this.jet.f35.engine.rpm = 0.12; this.audio.ignition(); }
    });
  }
  _soundHint(text, hideAfter = 0) {
    const el = $('sound-hint');
    el.textContent = text; el.classList.remove('gone');
    clearTimeout(this._hintT);
    if (hideAfter) this._hintT = setTimeout(() => el.classList.add('gone'), hideAfter * 1000);
  }
  /** Road names on / off (Esc / Options menu), remembered across visits; the location line stays. */
  _setRoadNames(on) {
    this.roadNamesOn = !!on;
    try { localStorage.setItem('fly-anywhere.roadnames', on ? '1' : '0'); } catch { /* private mode */ }
    $('roadnames-toggle').setAttribute('aria-checked', String(this.roadNamesOn));
    $('roadnames-state').textContent = this.roadNamesOn ? 'On' : 'Off';
    this.roadNames.setEnabled(this.roadNamesOn);
  }
  /**
   * Quality (the start screen's choice), remembered; a flight loads with it (_choose) and keeps it: Balanced steps
   * the resolution down to hold 60 fps (_adaptDpr); Sharpest keeps the full resolution and asks for finer tiles, more
   * of them kept (PhotoWorld's profiles): fps and memory.
   */
  _setQuality(mode) {
    this.qualityMode = mode === 'sharpest' ? 'sharpest' : 'balanced';
    try { localStorage.setItem('fly-anywhere.quality', this.qualityMode); } catch { /* private mode */ }
    for (const b of $('quality-seg').querySelectorAll('button[data-value]')) b.setAttribute('aria-pressed', String(b.dataset.value === this.qualityMode));
  }
  _setSound(on) {
    this.soundOn = !!on;
    try { localStorage.setItem('fly-anywhere.sound', on ? '1' : '0'); } catch { /* private mode */ }
    $('sound-toggle').setAttribute('aria-checked', String(this.soundOn));
    $('sound-state').textContent = this.soundOn ? 'On' : 'Off';
    this.audio.setMuted(!this.soundOn);
  }
  _setVolume(v) {
    this.volume = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0.8));
    try { localStorage.setItem('fly-anywhere.volume', String(this.volume)); } catch { /* private mode */ }
    $('volume').value = String(this.volume);
    $('volume-v').textContent = String(Math.round(this.volume * 100));
    this.audio.setVolume(this.volume);
  }
  /** Once a frame: the engine from the F-35's engine state, the wind from the flight, ducked off the flight screen. */
  _audioFrame() {
    const A = this.audio;
    if (!A.ready || !this.jet.ready) return;
    const flying = this.state === 'fly', crashed = flying && !!this.crash;
    const presence = !flying ? 0.3 : this.paused ? 0.28 : 1;
    if (presence !== A.presence) A.setPresence(presence);
    const E = this.jet.f35.engine;
    if (crashed) A.update(0, 0, 0, 0);
    else A.update(E.rpm, E.throttle, E.glow, this.jet.afterburner);
    if (flying && !this.paused && !this.hold) {
      const S = this._flightSnd || (this._flightSnd = { speed: 0, g: 1, airbrake: 0, gear: 0, crashed: false });
      S.speed = this.flight.speed; S.g = this.flight.g; S.airbrake = this.jet.sys.airbrake; S.gear = this.jet.sys.gearPos; S.crashed = crashed;
      A.updateWorld(this.camera, S);
    }
  }

  _jetEnv(env) {
    if (!this.jet.ready) return;
    if (!this._jetMats) {
      this._jetMats = new Map();
      this.jet.group.traverse((o) => {
        if (!o.isMesh) return;
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          if (m && m.isMeshStandardMaterial && !this._jetMats.has(m)) this._jetMats.set(m, m.envMapIntensity);
        }
      });
    }
    for (const [m, k] of this._jetMats) {
      if (m.envMap !== env) { m.envMap = env; m.needsUpdate = true; }
      m.envMapIntensity = k * 0.6;
    }
  }

  /* ------------------------------------------------------------------ controller status (as the game's chip) */
  refreshPadStatus() {
    const st = this.input.status();
    const chip = $('pad-chip'), text = $('pad-chip-text'), sub = $('pad-chip-sub');
    chip.dataset.state = st.state;
    const bat = st.battery != null ? ` · ${Math.round(st.battery * 100)}%${st.charging ? ' charging' : ''}` : '';
    if (st.state === 'hid') { text.textContent = 'Connected · haptics on'; sub.textContent = [st.name, st.transport, 'WebHID'].filter(Boolean).join(' · ') + bat; chip.title = 'DualSense over WebHID: rumble, lightbar and the adaptive throttle trigger are active.'; }
    else if (st.state === 'gamepad') {
      text.textContent = st.hidAvailable ? 'Connected · enable haptics' : 'Connected';
      sub.textContent = [st.name, st.transport, 'Gamepad API'].filter(Boolean).join(' · ');
      chip.title = st.hidAvailable ? 'Inputs work now. Click once to authorise WebHID for the DualSense haptics and adaptive triggers.' : 'Inputs via the Gamepad API (rumble where the browser supports it).';
    } else { text.textContent = 'No controller'; sub.textContent = st.hidAvailable ? 'press a pad button · click to pair' : 'press a pad button'; chip.title = 'Press any button on a paired pad, or click to pair a DualSense over WebHID (Chrome / Edge).'; }
    $('menu-pad-note').textContent = st.state === 'none' ? 'not connected' : st.state === 'hid' ? `${st.name} · haptics on` : `${st.name} · Gamepad API${st.hidAvailable ? ' · enable haptics' : ''}`;
    if (this._padState !== st.state) {
      if (this._padState !== undefined && this.state === 'fly') {
        if (st.state === 'hid') this.toast(`CONTROLLER CONNECTED · ${st.name} · HAPTICS ON`);
        else if (st.state === 'gamepad') this.toast(`CONTROLLER CONNECTED · ${st.name}`);
        else this.toast('CONTROLLER DISCONNECTED');
      }
      this._padState = st.state;
      if (st.state === 'hid' && this.state === 'fly' && !this.paused) this.input.setThrottleFeel('detent');
    }
  }
  async onPadChip() {
    const st = this.input.status();
    if (st.state === 'hid') { this._openPanel('controls'); return; }
    // WebHID's device picker needs a genuine click or key press; a pad button is not one for the browser
    if (st.hidAvailable && navigator.userActivation && !navigator.userActivation.isActive) { this.armHidGesture(); return; }
    if (!st.hidAvailable) { this.toast('HAPTICS NEED CHROME OR EDGE (WEBHID)'); return; }
    const chip = $('pad-chip');
    chip.classList.add('busy');
    const ds = this.input.dualsense;
    try {
      await ds.connect();
      if (!ds.connected) this.toast(`CONTROLLER NOT CONNECTED${ds.lastError ? ' · ' + ds.lastError.message : ''}`);
    } catch (err) {
      if (/user (gesture|activation)/i.test(err.message)) this.armHidGesture();
      else this.toast(`${st.state === 'gamepad' ? 'HAPTICS NOT ENABLED' : 'CONTROLLER NOT CONNECTED'} · ${err.message}`);
    } finally { chip.classList.remove('busy'); chip.blur(); if (!this._hidArmed) this.refreshPadStatus(); }
  }
  /** The next key press or click (within 20 s) opens the WebHID picker. */
  armHidGesture() {
    const note = 'press any keyboard key or click to authorise haptics';
    $('pad-chip-sub').textContent = note; $('menu-pad-note').textContent = note;
    this.toast(note.toUpperCase());
    if (this._hidArmed) return;
    this._hidArmed = true;
    const disarm = () => { window.removeEventListener('keydown', go, true); window.removeEventListener('pointerdown', go, true); this._hidArmed = false; };
    const go = () => { disarm(); this.onPadChip(); };
    window.addEventListener('keydown', go, true); window.addEventListener('pointerdown', go, true);
    setTimeout(() => { if (this._hidArmed) { disarm(); this.refreshPadStatus(); } }, 20000);
  }

  toast(text, secs = 2.6) {
    const el = $('hud-toast');
    el.textContent = text; el.classList.add('on');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => el.classList.remove('on'), secs * 1000);
    if (this.state !== 'fly') { const b = $('boot'); if (b) { b.textContent = text.charAt(0) + text.slice(1).toLowerCase(); } }
  }

  /** Device-dependent prompts: glyph set, the search box hint and the HUD hint line. */
  _prompts() {
    if (glyphSet() !== this.input.glyphSet) { setGlyphSet(this.input.glyphSet); this._hintKey = null; }
    const pad = this.input.lastDevice === 'pad';
    if (this._devLast !== this.input.lastDevice) { this._devLast = this.input.lastDevice; this.nav.setDevice(this.input.lastDevice); this._hintKey = null; }
    // a pad button is no user gesture to the browser: a pad-only player is asked for one key or click, until it plays
    const mute = pad && !this.audio.running;
    const top = this.chase.view === 'top';
    const key = `${pad}:${glyphSet()}:${this.state}:${mute}:${top}`;
    if (key === this._hintKey) return;
    this._hintKey = key;
    this._hintMute = mute;
    if (!this.audio.running) this._soundHint(pad ? '♪ Press a key or click once for sound' : '♪ Sound starts with your first key or click');
    const P = padChip;
    $('enter-hint').innerHTML = pad ? `${P('✕')} type` : 'Enter';
    $('hud-hint').innerHTML = pad
      ? `${mute ? '<span class="hud-sound">♪ press a key or click once for sound</span> · ' : ''}${P('L')} stick fly · ${P('L2')} throttle · ${P('D-pad')} ↑ holds it · ${P('R2')} airbrake · ${P('L1')} ${P('R1')} rudder · ${P('R')} stick ${top ? '↕ zoom' : 'look'} · ${P('△')} view · ${P('Options')} menu`
      : `${K('W')} ${K('S')} pitch · ${K('A')} ${K('D')} roll · ${K('Q')} ${K('E')} rudder · ${K('Shift')} ${K('Ctrl')} throttle · ${K('V')} view · ${top ? `wheel ${K('[')} ${K(']')} zoom` : 'drag to look'} · ${K('Esc')} menu`;
  }

  /** Google's logo and the tiles' data providers, whenever tiles are on screen (loading view and flight). */
  _attribution(dt) {
    const on = !!this.photo && (this.state === 'loading' || this.state === 'fly') && this.photo.tiles.visibleTiles.size > 0;
    if (on !== this._attrOn) { this._attrOn = on; $('attrib').classList.toggle('hidden', !on); this._attrT = 0; }
    if (!on) return;
    this._attrT -= dt;
    if (this._attrT > 0) return;
    this._attrT = 0.5;
    // (with Google's 2D satellite photos on: their imagery copyright first, from the viewport-info call)
    const t = [this.sat2d && this.sat2d.state === 'on' ? this.sat2d.copyright : '', this.photo.attribution()].filter(Boolean).join(' · ');
    if (t !== this._attrText) { this._attrText = t; $('attrib-text').textContent = t; }
  }

  /* ------------------------------------------------------------------ crash */
  _crash(p) {
    this.crash = { t: 0, x: p.x, y: p.y, z: p.z };
    this.crashes = (this.crashes || 0) + 1;
    this.audio.crash(p);
    this.jet.group.visible = false;
    this.fx.visible = true; this.fx.position.copy(p); this.fx.scale.setScalar(10); this.fx.material.opacity = 1;
    this.chase.shake = 0.8;
    this.input.pulse(1, 1, 500);
    this.input.setThrottleFeel('off');
    const fl = $('flash');
    fl.style.transition = 'none'; fl.style.opacity = '0.85';
    requestAnimationFrame(() => { fl.style.transition = 'opacity 0.9s ease-out'; fl.style.opacity = '0'; });
  }
  _respawn() {
    const h = this.flight.heading;
    const x = this.crash.x - Math.sin(h) * 400, z = this.crash.z + Math.cos(h) * 400;
    this._placeJet(x, this._spawnAltitude(x, z, h), z, h);
    this.crash = null; this.fx.visible = false;
    this.jet.f35.engine.rpm = 0.35; this.audio.ignition();
    this.input.setThrottleFeel('detent');
  }

  /* ------------------------------------------------------------------ frame */
  /** The rendering resolution (device pixels per CSS pixel); the tiles' detail follows it. */
  _setDpr(v) {
    const d = Math.max(1, Math.min(this.maxDpr, v));
    if (Math.abs(d - this.renderer.getPixelRatio()) < 1e-3) return d;
    this.renderer.setPixelRatio(d);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    if (this.jet.ready) this.jet.setPixelRatio(d);
    if (this.photo) this.photo.setSize();
    return d;
  }
  /**
   * In flight, 2.5 s under 52 fps (after the first 4 s) steps the resolution down a quarter, to 1.25 at the lowest;
   * 20 s at 58 fps or more steps it back up; each new place starts at full resolution. Not with Quality: Sharpest.
   */
  _adaptDpr(dt) {
    this._flightT = (this._flightT || 0) + dt;
    if (this.trailer || this.flightQuality === 'sharpest' || this.hold || this.paused || this._flightT < 4) { this._slowT = 0; this._fastT = 0; return; }
    const dpr = this.renderer.getPixelRatio();
    this._slowT = this.fps > 0 && this.fps < 52 ? this._slowT + dt : 0;
    this._fastT = this.fps >= 58 ? (this._fastT || 0) + dt : 0;
    if (this._slowT > 2.5 && dpr > 1.25) { this._slowT = 0; this._fastT = 0; this._setDpr(dpr - 0.25); }
    else if (this._fastT > 20 && dpr < this.maxDpr) { this._fastT = 0; this._setDpr(dpr + 0.25); }
  }

  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    if (this.state === 'start' || this.state === 'boot' || this.state === 'break') this._studioView(w, h);
    this.camera.updateProjectionMatrix();
    if (this.photo) this.photo.setSize();
  }
  _studioView(w, h) { this.camera.setViewOffset(w, h, -w * 0.2, 0, w, h); }

  _loop(t) {
    requestAnimationFrame((tt) => this._loop(tt));
    const c0 = performance.now();
    if (this.photo) { this.frameRayMs = this.photo.stats.acc; this.photo.stats.acc = 0; }
    this._tick(t);
    this.cpuMs = (this.cpuMs || 0) * 0.9 + (performance.now() - c0) * 0.1;
  }

  _tick(t) {
    const dt = Math.min(0.05, Math.max(0, (t - this.last) / 1000));
    this.last = t;
    this.clock += dt;
    this.frameTimes.push(dt);
    if (this.frameTimes.length >= 30) { const s = this.frameTimes.reduce((a, b) => a + b, 0); this.fps = this.frameTimes.length / s; this.frameTimes.length = 0; }
    // stutter watch: the longest frame and the frames over 33 ms in the last ~2 s
    this._dts = this._dts || [];
    this._dts.push(dt); if (this._dts.length > 120) this._dts.shift();
    const f = this.input.poll(dt);
    // a pad button may start the sound where the browser counts it as a gesture (once; a key or click always does)
    if (!this._padUnlockTried && this.input.lastDevice === 'pad' && !this.audio.running) { this._padUnlockTried = true; this._unlockAudio(); }
    this._prompts();
    this._padPoll = (this._padPoll || 0) - dt;
    if (this._padPoll <= 0) { this._padPoll = 1; if (this.input.status().state !== this._padState) this.refreshPadStatus(); }
    // any open card (start screen, keyboard, loading, menu, panels) takes the pad / keys; Esc / Options backs out.
    // A frame a card consumed never reaches the aircraft (the ✕ that picked Resume must not also drop the gear).
    const menuFrame = this.nav.isOpen;
    if (this.nav.isOpen) {
      if (f.pause) {
        const top = this.nav.active;
        if (top === $('menu')) this._setMenu(false);
        else if (top !== $('start')) this.nav.back();
      } else this.nav.navigate(f, dt);
    } else if (this.state === 'fly' && f.pause) this._setMenu(true);

    const foc = this.nav.focused;
    if (foc !== this._navFocus) { if (foc && this._navFocus) this.audio.tick(); this._navFocus = foc; }
    this._audioFrame();
    this._attribution(dt);
    if (this.state === 'boot' || this.state === 'start' || this.state === 'break') return this._frameStudio(dt);
    if (this.state === 'loading') return this._frameLoading(dt);
    return this._frameFly(dt, f, menuFrame || f.pause);
  }

  _frameStudio(dt) {
    const cam = this.camera, S = this.studioShot;
    this.pivot.rotation.y += dt * (S && S.spin !== undefined ? S.spin : 0.16);
    if (S && S.yaw !== undefined) this.pivot.rotation.y = THREE.MathUtils.degToRad(S.yaw);
    cam.fov = S && S.fov ? S.fov : 30; cam.near = 1.0; cam.up.set(0, 1, 0);
    cam.position.fromArray(S && S.pos ? S.pos : [-9, 6.5, 36]); cam.lookAt(...(S && S.look ? S.look : [0, 0.2, 0]));
    // (the trailer's studio shots: the jet in the middle of the frame, no start card)
    if (S && S.centre) cam.clearViewOffset(); else this._studioView(window.innerWidth, window.innerHeight);
    cam.updateProjectionMatrix();
    if (this.jet.ready) this.jet.update(dt, { pitch: 0, roll: 0, yaw: 0 }, 0.35);
    this.renderer.render(this.studio, cam);
  }

  /**
   * The loading view: over the spawn looking at the place until rays find the ground on a fine enough tile, then
   * exactly the chase camera's view of the jet at its spawn, so what loads is what the flight opens on. Once that view
   * is sharp (nothing left to load, no tile coarser than wanted) the clearance over the corridor ahead is checked on the
   * sharp tiles (the view goes up if towers or ridges need it) and the flight starts; or after 20 s of the view.
   */
  _frameLoading(dt) {
    const P = this.photo, L = this.load, s = this.spawn, cam = this.camera;
    const el = (performance.now() - L.t0) / 1000;
    L.probe -= dt;
    if (L.view === null && L.probe <= 0 && P.progress().root) {
      L.probe = 0.3;
      const gi = this._gi || (this._gi = {});
      const g = P.surfaceBelow(s.x, s.z, undefined, undefined, gi), t = P.surfaceBelow(0, 0);
      if (g !== null) L.ground = g;
      if (t !== null) L.target = t;
      // the first tiles are chords of the curved Earth hundreds of metres under the ground: wait for one within 200 m of
      // error (a few km across: metres of sag), or take what there is after 5 s (places with only coarse data)
      if (g !== null && (gi.error <= 200 || el > 5)) {
        L.alt = this._spawnAltitude(s.x, s.z, s.heading);
        this.flight.reset(new THREE.Vector3(s.x, L.alt, s.z), s.heading, SPAWN_KT, SPAWN_THROTTLE);
        this.chase.reset();
        L.view = el; L.tilesAtView = P.tiles.stats.loaded;
      }
    }
    if (L.view === null) cam.lookAt(0, L.target ?? L.ground ?? 0, 0);
    else this.chase.update(dt, this.flight, this.ctl, this._camGroundAt, null);
    cam.updateMatrixWorld();
    P.update();
    this.sky.update(cam, cam.position);
    // the names around the spawn load behind the loading screen too
    this.nameTiles.update(dt, cam.position);
    const p = P.progress();
    const pending = p.queued + p.downloading + p.parsing;
    L.calm = L.view !== null && pending === 0 && !this.sat2d.busy() ? L.calm + dt : 0;
    if (L.view !== null) this.sat2d.update(dt, this.place.lat, this.place.lon);
    const sharp = L.view !== null && el - L.view > 1 && L.calm > 0.5 && P.detail().coarse === 0;
    if (sharp && !L.checked) {
      // the view is sharp: the clearance once more on these tiles (towers and ridges the coarse ones did not show);
      // too low, the view goes up and waits to be sharp again (twice at most)
      L.checked = true;
      const gNow = P.surfaceBelow(s.x, s.z);
      if (gNow !== null) L.ground = gNow;
      if (has3D(this.place.cc) !== false) L.area3d = this._area3D(0, 0);
      const fresh = this._spawnAltitude(s.x, s.z, s.heading);
      L.safety = this._safety;
      // the start height on the sharp tiles: the view moves to it (up or down) and waits to be sharp again, twice at most
      if (Math.abs(fresh - L.alt) > 30 && L.raised < 2) {
        L.alt = fresh; L.raised++; L.checked = false; L.calm = 0;
        this.flight.reset(new THREE.Vector3(s.x, L.alt, s.z), s.heading, SPAWN_KT, SPAWN_THROTTLE);
        this.chase.reset();
      }
    }
    L.bar = Math.max(L.bar, L.view === null ? Math.min(0.1, p.frac * 0.1) : 0.1 + 0.9 * p.frac);
    $('load-bar').style.width = `${Math.round(Math.min(1, L.bar) * 100)}%`;
    $('load-text').textContent = p.root ? `Photorealistic 3D tiles  ·  ${p.visible} on screen  ·  ${pending} loading` : 'Opening the 3D map…';
    this.renderer.render(this.scene, cam);
    const ready = (L.view !== null && ((sharp && L.checked) || el - L.view > 20 + L.raised * 8)) || el > 40;
    if (ready) {
      const wasSharp = sharp && L.checked;
      this._startFlying();
      const sv = this._survey || {};
      this.loadInfo = { flyS: +el.toFixed(1), viewS: L.view === null ? null : +L.view.toFixed(1), sharp: wasSharp, raised: L.raised, cc: this.place.cc || null, country3d: has3D(this.place.cc), area3d: L.area3d ?? null, safety: !!L.safety, altAgl: L.ground === null ? null : Math.round(L.alt - L.ground), surveyTop: sv.top == null || L.ground === null ? null : Math.round(sv.top - L.ground), surveyTopError: sv.error ?? null, surveyHits: sv.hits ?? null, tilesAtView: L.tilesAtView ?? null, tilesAtFly: P.tiles.stats.loaded };
    }
  }

  _controls(dt, f) {
    // (the trailer's scripted flying: these stick / lever values replace the player's)
    if (this.auto) f = { ...f, ...this.auto };
    const c = this.ctl;
    c.pitch = f.pitch; c.roll = f.roll;
    c.yaw = Math.max(-1, Math.min(1, f.groundYaw + f.yaw));
    // the throttle lever (L2 / Shift-Ctrl), with the game's hold: D-pad up / T freezes it, a large move releases it
    if (f.throttleHold) { this.thrHold = !this.thrHold; this.toast(this.thrHold ? 'THROTTLE HOLD' : 'THROTTLE HOLD OFF', 1.6); }
    if (f.throttle != null) {
      if (this.thrHold && Math.abs(f.throttle - this.throttle) > 0.25) { this.thrHold = false; this.toast('THROTTLE HOLD OFF', 1.4); }
      if (!this.thrHold) this.throttle = f.throttle;
    }
    c.throttle = this.throttle;
    c.airbrake = f.airbrake;
    c.dragKt = this.jet.dragKt;
    if (f.gear) this.jet.toggleGear();
    if (f.flaps) this.jet.toggleFlaps();
    for (const e of this.jet.events.splice(0)) { this.toast(e, 1.6); this.input.pulse(0.25, 0.4, 120); }
    if (f.view) {
      const i = (VIEWS.indexOf(this.chase.view) + 1) % VIEWS.length;
      this.chase.view = VIEWS[i];
      this.jet.setCockpitView(this.chase.view === 'cockpit');
      this.toast(`VIEW · ${viewName(this.chase.view)}`, 1.4);
    }
    if (this.chase.view === 'top') {
      // top-down zoom: [ closer, ] farther (a tap steps, a hold keeps going), the right stick up closer, down farther
      const kb = this.input.keyboard;
      const rate = (kb.down('BracketRight') ? 1 : 0) - (kb.down('BracketLeft') ? 1 : 0) - Math.max(-1, Math.min(1, f.camPitch));
      let k = Math.exp(rate * 1.1 * dt);
      if (f.trimUp) k *= 1.12;
      if (f.trimDown) k /= 1.12;
      if (k !== 1) this._zoomBy(k);
    }
    if (f.hudDetail) $('hud').classList.toggle('minimal');
    if (f.exposureUp || f.exposureDown) {
      this.userExposure = Math.min(1.6, Math.max(0.6, (this.userExposure || 1) + (f.exposureUp ? 0.05 : -0.05)));
      this.renderer.toneMappingExposure = this.userExposure;
      this.photo.setBrightness(this.userExposure);
      this.toast(`BRIGHTNESS ${Math.round(this.userExposure * 100)} %`, 1.2);
    }
    // free look: the right stick points the orbit (full = behind, ±80° up / down) and springs back as in the game;
    // a mouse drag holds its offset until released, then eases home; D-pad down / R recentres
    const L = this.look;
    L.padYaw = damp(L.padYaw, -Math.max(-1, Math.min(1, f.camYaw)) * Math.PI, 9, dt);
    L.padPitch = damp(L.padPitch, -Math.max(-1, Math.min(1, f.camPitch)) * 80 * D2R, 9, dt);
    if (f.dragging) { L.dragYaw += f.lookYaw; L.dragPitch = Math.max(-1.2, Math.min(1.0, L.dragPitch + f.lookPitch)); }
    else { L.dragYaw = damp(L.dragYaw, 0, 2.5, dt); L.dragPitch = damp(L.dragPitch, 0, 2.5, dt); }
    if (f.recentre) L.padYaw = L.padPitch = L.dragYaw = L.dragPitch = 0;
    c.lookYaw = L.padYaw + L.dragYaw; c.lookPitch = L.padPitch + L.dragPitch;
  }

  /** The top-down height over the jet times `k` (40-600 m): the toast shows it, localStorage keeps it. */
  _zoomBy(k) {
    const c = this.chase;
    c.setZoom(c.zoom * k);
    const shown = Math.round(c.zoom / 5) * 5;
    if (shown === this._zoomShown) return;
    this._zoomShown = shown;
    this.toast(`TOP-DOWN · ZOOM ${shown} m`, 1.2);
    try { localStorage.setItem('fly-anywhere.topzoom', String(Math.round(c.zoom))); } catch { /* private mode */ }
  }

  _haptics() {
    const I = this.input;
    if (this.paused || this.state !== 'fly') { I.rumble(0, 0); return; }
    const ab = this.jet.afterburner, air = this.jet.sys.airbrake;
    let low = 0.03 + this.throttle * 0.14 + ab * 0.22, high = ab * 0.08 + air * 0.12;
    if (this.crash) low = high = 0;
    I.rumble(Math.min(1, low), Math.min(1, high));
    I.setBrakeFeel(this.crash ? 'off' : 'air');
    // lightbar: cyan in flight, amber low over the ground, red for the crash, short flashes on events
    let r = 30, g = 150, b = 255;
    if (this.crash) { r = 255; g = 40; b = 30; }
    else if (this.below !== null && (this.flight.pos.y - this.below) * FT < 300) { r = 255; g = 160; b = 40; }
    I.setLightbar(r, g, b);
  }

  /** The frame's motion as one ray, from the last position to the new one and 8 m on: the first surface it meets, or null. */
  _sweep() {
    const fl = this.flight, mv = this._mv.subVectors(fl.pos, this._prev);
    const len = mv.length();
    if (len < 1e-3) return null;
    mv.divideScalar(len);
    return this.photo.hit(this._prev, mv, len + 8, this._hitP) !== null ? this._hitP : null;
  }

  _frameFly(dt, f, consumed) {
    const fl = this.flight, P = this.photo;
    const hold = this.paused || this.hold;
    let struck = null;
    if (!hold) {
      this.flyTime += dt;
      if (!consumed) this._controls(dt, f);
      if (this.crash) {
        this.crash.t += dt;
        const k = this.crash.t / 0.9;
        this.fx.scale.setScalar(10 + 150 * Math.sqrt(Math.min(1, k)));
        this.fx.material.opacity = Math.max(0, 1 - k);
        if (this.crash.t > 1.4) this._respawn();
      } else {
        this._prev.copy(fl.pos);
        const n = Math.max(1, Math.ceil(dt / (1 / 120)));
        for (let i = 0; i < n; i++) fl.step(dt / n, this.ctl);
        struck = this._sweep();
      }
    }
    // the surface below the jet: radar altitude, the lightbar and the ground crash
    this.below = P.surfaceBelow(fl.pos.x, fl.pos.z, fl.pos.y + 2, BELOW_FAR);
    if (!hold && !this.crash && this.flyTime > 1.0) {
      if (struck) this._crash(struck.clone());
      else if (this.below !== null && fl.pos.y < this.below + 1.5) this._crash(fl.pos.clone());
    }
    const g = this.jet.group;
    g.position.copy(fl.pos); g.quaternion.copy(fl.quat);
    g.updateMatrixWorld(true);
    this.jet.update(hold ? 0 : dt, fl.cmd, fl.throttle, hold ? this.jet.sys.airbrake : this.ctl.airbrake);
    // the chase camera keeps clear of the surface under it (probed at 20 Hz from above the camera and the jet)
    this._camT -= dt;
    if (this._camT <= 0) {
      this._camT = 0.05;
      const c = this.camera.position;
      this.camGround = P.surfaceBelow(c.x, c.z, Math.max(c.y, fl.pos.y) + 30, BELOW_FAR);
    }
    const eye = this.chase.view === 'cockpit' ? this.jet.eyeWorld(this._eye) : null;
    if (this.cine) this._cineCamera(fl);
    else this.chase.update(dt, fl, this.ctl, this._camGroundAt, eye);
    this.camera.updateMatrixWorld();
    P.update();
    this.sky.update(this.camera, fl.pos);
    this._haptics();
    this.renderer.render(this.scene, this.camera);
    this._adaptDpr(dt);
    this.nameTiles.update(dt, this.camera.position);
    this.roadNames.update(dt, this.camera, this.nameTiles, fl.pos, this.below, this.chase.view);
    if (this.sat2d.state === 'on') { const ll = this.photo.toLatLon(fl.pos.x, fl.pos.y, fl.pos.z, this._ll2 || (this._ll2 = {})); this.sat2d.update(dt, ll.lat, ll.lon); }
    this.hudTimer -= dt;
    if (this.hudTimer <= 0) { this.hudTimer = 0.08; this._hud(); }
  }

  /**
   * The trailer's camera: at a world point (`pos`) or riding with the jet (`rel`: metres right, up and ahead in its
   * heading frame), looking at the jet (`look: 'jet'`, `lookRel` ahead of it) or at a world point.
   */
  _cineCamera(fl) {
    const c = this.cine, cam = this.camera, h = fl.heading, sx = Math.sin(h), cz = Math.cos(h);
    if (c.rel) cam.position.set(fl.pos.x + c.rel[0] * cz + c.rel[2] * sx, fl.pos.y + c.rel[1], fl.pos.z + c.rel[0] * sx - c.rel[2] * cz);
    else cam.position.set(c.pos[0], c.pos[1], c.pos[2]);
    const t = this._cineT || (this._cineT = new THREE.Vector3());
    if (c.look === 'jet' || !c.look) {
      const a = c.lookRel || [0, 0, 0];
      t.set(fl.pos.x + a[0] * cz + a[2] * sx, fl.pos.y + a[1], fl.pos.z + a[0] * sx - a[2] * cz);
    } else t.set(c.look[0], c.look[1], c.look[2]);
    cam.up.set(0, 1, 0);
    cam.lookAt(t);
    if (c.roll) cam.rotateZ(THREE.MathUtils.degToRad(c.roll));
    const fov = c.fov || 55;
    if (cam.fov !== fov || cam.near !== 1.0) { cam.fov = fov; cam.near = 1.0; cam.updateProjectionMatrix(); }
  }

  _hud() {
    const f = this.flight;
    const ll = this.photo.toLatLon(f.pos.x, f.pos.y, f.pos.z, this._ll);
    $('hud-spd').textContent = Math.round(f.speed / KT);
    $('hud-alt').textContent = Math.round(ll.height * FT).toLocaleString('en-US');
    const hd = Math.round(THREE.MathUtils.radToDeg(f.heading)) % 360;
    $('hud-hdg').textContent = String(hd).padStart(3, '0');
    $('hud-card').textContent = CARD[Math.round(hd / 45) % 8];
    $('hud-thr').style.width = `${Math.round(f.throttle * 100)}%`;
    $('hud-thr').classList.toggle('burner', f.throttle > 0.85);
    $('hud-thr-v').textContent = f.throttle > 0.85 ? 'AB' : String(Math.round(f.throttle * 100));
    $('hud-coords').textContent = `${fmtLat(ll.lat)}   ${fmtLon(ll.lon)}`;
    $('hud-agl').textContent = this.below !== null ? `RADAR ALT ${Math.max(0, Math.round((f.pos.y - this.below) * FT)).toLocaleString('en-US')} FT   ·   ${f.g.toFixed(1)} G` : `${f.g.toFixed(1)} G`;
    const S = this.jet.sys, flags = [];
    if (this.thrHold) flags.push('THR HOLD');
    if (S.gearCmd || S.gearPos > 0.01) flags.push(S.gearPos > 0.99 ? 'GEAR DOWN' : 'GEAR');
    if (S.flapsCmd || S.flapsPos > 0.5) flags.push('FLAPS');
    if (S.airbrake > 0.05) flags.push('AIRBRAKE');
    $('hud-flags').textContent = flags.join('   ·   ');
    // the render scale beside it (2.0x on a 2x screen at full resolution; Balanced steps it down to hold 60 fps)
    const dpr = this.renderer.getPixelRatio();
    $('hud-fps').textContent = `${Math.round(this.fps)} FPS · ${Math.abs(dpr * 2 - Math.round(dpr * 2)) < 1e-3 ? dpr.toFixed(1) : dpr.toFixed(2)}x`;
    if (this.flyTime > 14) $('hud-hint').style.opacity = this._hintMute ? '1' : '0.4';
  }
}

const app = new App();

/* ------------------------------------------------------------------ test / screenshot hooks */
window.__fly = {
  app,
  get state() { return app.state; },
  go(p) { app._choose(typeof p === 'string' ? PLACES.find((x) => x.label.toLowerCase() === p.toLowerCase()) : p); },
  places: PLACES,
  /** Freeze the simulation (the frame keeps rendering) for stable screenshots. */
  hold(on = true) { app.hold = on; },
  /** Put the jet somewhere: world x/z (m) or a distance ahead of the spawn, altitude above the surface, heading (deg), pitch (deg), bank (deg). */
  pose({ x, z, along, agl = 250, heading, pitch = 0, bank = 0, speed = SPAWN_KT, throttle, clear } = {}) {
    const f = app.flight, s = app.spawn;
    const h = heading !== undefined ? THREE.MathUtils.degToRad(heading) : s.heading;
    if (x === undefined) { const a = along ?? 0; x = s.x + Math.sin(s.heading) * a; z = s.z - Math.cos(s.heading) * a; }
    const g = app.photo.surfaceBelow(x, z) ?? 0;
    // `clear`: at least this far over every roof within 120 m (never inside a tower)
    let y = g + agl;
    if (clear !== undefined) for (let i = -120; i <= 120; i += 40) for (let j = -120; j <= 120; j += 40) { const v = app.photo.surfaceBelow(x + i, z + j); if (v !== null) y = Math.max(y, v + clear); }
    f.reset(new THREE.Vector3(x, y, z), h, speed, throttle ?? f.throttle);
    if (pitch || bank) {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -THREE.MathUtils.degToRad(pitch));
      const b = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(bank));
      f.quat.multiply(q).multiply(b); f._attitude();
    }
    if (throttle !== undefined) { app.throttle = throttle; app.input.keyboard.throttle = throttle; }
    app.chase.reset(); app.flyTime = 0; app._camT = 0;
    return { x, z, y: f.pos.y, ground: g, agl: Math.round(y - g) };
  },
  /** Put the jet `dist` m from a lat/lon (on the bearing `from`, seen from the target), `agl` m up, heading at it (+ `turn` deg), nose `pitch` deg. */
  lookAt({ lat, lon, dist = 700, agl = 180, from = 225, above = 0, turn = 0, pitch = 0, speed = SPAWN_KT, throttle }) {
    const t = app.photo.toLocal(lat, lon, 0);
    const b = THREE.MathUtils.degToRad(from);
    const x = t.x + Math.sin(b) * dist, z = t.z - Math.cos(b) * dist;
    const g = app.photo.surfaceBelow(t.x, t.z) ?? 0;
    const f = app.flight;
    const heading = (from + 180 + turn + 360) % 360;
    f.reset(new THREE.Vector3(x, g + agl + above, z), THREE.MathUtils.degToRad(heading), speed, throttle ?? f.throttle);
    if (throttle !== undefined) { app.throttle = throttle; app.input.keyboard.throttle = throttle; }
    if (pitch) { f.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -THREE.MathUtils.degToRad(pitch))); f._attitude(); }
    app.chase.reset(); app.flyTime = 0; app._camT = 0;
    return { x, z, ground: g };
  },
  /** The search as typed in the box (a clear winner flies straight there, as for the player). */
  search(q) { $('q').value = q; return app._search(); },
  /** The search results list for a query, never flying (no Google request): [{ name, detail, cc, note }]. */
  async searchList(q) {
    $('q').value = q; app._status('');
    const res = await geocode(q);
    app._showResults(res);
    return res.slice(0, 5).map((p) => ({ name: p.name, detail: p.detail, cc: p.cc, note: flatNote(p.cc) }));
  },
  /** How far the view is from full detail (PhotoWorld.detail) and the loading strategy in use. */
  detail(k) { return app.photo ? { ...app.photo.detail(k), lean: !app.photo.tiles.loadAncestors } : null; },
  /** The corridor survey's highest samples ahead of the jet: along / side m, height over the jet's ground, the tile's geometric error. */
  corridor(n = 6) {
    const P = app.photo, f = app.flight, fx = Math.sin(f.heading), fz = -Math.cos(f.heading), info = {}, out = [];
    const g = P.surfaceBelow(f.pos.x, f.pos.z);
    let nulls = 0;
    for (let a = -120; a <= 1500; a += 60) for (let l = -240; l <= 240; l += 80) {
      const h = P.surfaceBelow(f.pos.x + fx * a - fz * l, f.pos.z + fz * a + fx * l, undefined, undefined, info);
      if (h === null) { nulls++; continue; }
      out.push({ a, l, over: Math.round(h - (g ?? 0)), error: +(+info.error).toFixed(1) });
    }
    out.sort((p, q) => q.over - p.over);
    return { ground: g === null ? null : Math.round(g), samples: out.length + nulls, nulls, top: out.slice(0, n) };
  },
  /** The surface under a lat / lon: its height over the ellipsoid, over the jet's ground, and the geometric error of the tile hit. */
  surfaceAt(lat, lon) {
    const P = app.photo, p = P.toLocal(lat, lon, 0), info = {};
    let h = null, err = null;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const v = P.surfaceBelow(p.x + i * 20, p.z + j * 20, undefined, undefined, info);
      if (v !== null && (h === null || v > h)) { h = v; err = info.error; }
    }
    const g = P.surfaceBelow(app.flight.pos.x, app.flight.pos.z);
    return { h: h === null ? null : Math.round(h), overJetGround: h === null || g === null ? null : Math.round(h - g), error: err, active: P.tiles.activeTiles.size, visible: P.tiles.visibleTiles.size };
  },
  /** The jet's clearance over the corridor ahead (the highest surface 0-1.5 km on, 240 m either side) and over the ground. */
  clearance() {
    const f = app.flight, top = app._highestAhead(f.pos.x, f.pos.z, f.heading), g = app.photo.surfaceBelow(f.pos.x, f.pos.z);
    return { y: Math.round(f.pos.y), highest: top === null ? null : Math.round(top), clear: top === null ? null : Math.round(f.pos.y - top), agl: g === null ? null : Math.round(f.pos.y - g) };
  },
  /** Detail settings: { errorTarget (rendered px), anisotropy, mipmaps, dpr }; returns what is in use. */
  quality(q = {}) {
    const { dpr, ...rest } = q;
    if (dpr !== undefined) app._setDpr(dpr);
    const cur = app.photo ? app.photo.setQuality(rest) : {};
    return { ...cur, dpr: app.renderer.getPixelRatio() };
  },
  /**
   * The start screen's Quality ('balanced' | 'sharpest'), chosen as there (the next flight loads with it); `now`, for
   * tests only, puts it on the flight in progress too. Returns the choice, the flight's and what is in use.
   */
  qualityMode(mode, now = false) {
    if (mode) app._setQuality(mode);
    if (mode && now && app.photo) {
      app.flightQuality = app.qualityMode; app.photo.setProfile(app.flightQuality);
      if (app.flightQuality === 'sharpest') app._setDpr(Math.min(window.devicePixelRatio || 1, app.maxDpr));
    }
    const t = app.photo && app.photo.tiles;
    return { mode: app.qualityMode, flight: app.flightQuality || null, dpr: app.renderer.getPixelRatio(), errorTarget: t ? t.errorTarget : null, cacheGB: t ? +(t.lruCache.maxBytesSize / 2 ** 30).toFixed(1) : null, downloads: t ? t.downloadQueue.maxJobsPerOrigin : null, parses: t ? t.parseQueue.maxJobs : null, hud: document.getElementById('hud-fps').textContent };
  },
  /** Test switch: lean loading (only the finest tiles the view needs) on / off. */
  lean(on) { app.photo.setLean(on); return !app.photo.tiles.loadAncestors; },
  /** The 2D satellite overlay's opacity (0 shows the 3D service's own photos under it; nothing is fetched again). */
  sat2dOpacity(v) { const o = app.sat2d && app.sat2d.overlay; if (o && v !== undefined) o.opacity = v; return o ? o.opacity : null; },
  /** Road names: the data around the camera and what the overlay shows; `on` flips the menu switch. */
  names(on) { if (on !== undefined) app._setRoadNames(on); return { tiles: app.nameTiles ? app.nameTiles.info() : null, ui: app.roadNames.info() }; },
  /** 'Fly somewhere else' (the pause menu's action). */
  elsewhere() { if (app.state === 'fly') app._elsewhere(); },
  /** The arrival banner again (as the device last used would see it). */
  banner() { app._arrivalBanner(); const el = document.getElementById('hud-banner'); return el.classList.contains('on') ? el.innerHTML : ''; },
  /** The top-down zoom (m over the jet): set it, read the target and the eased height. */
  zoom(m) { if (m !== undefined) app.chase.setZoom(m); return { zoom: Math.round(app.chase.zoom), height: Math.round(app.chase.topH) }; },
  /** Trailer camera ({ pos | rel, look, lookRel, fov, roll }, see _cineCamera); null = the player's views again. */
  cine(spec) { app.cine = spec || null; if (!spec) app.chase.reset(); return !!app.cine; },
  /** Trailer autopilot: input-frame values that replace the player's ({ pitch, roll, throttle, airbrake }); null = off. */
  auto(spec) { app.auto = spec || null; return app.auto; },
  /** HUD for filming: 'full' (the game's), 'clean' (only the attributions and road names), 'none' (attributions only). */
  hudMode(m = 'full') { const h = $('hud'); h.classList.toggle('cine', m !== 'full'); h.classList.toggle('cine-bare', m === 'none'); return m; },
  /** A lat / lon / height (m over the ellipsoid) in the world frame, and the surface there. */
  local(lat, lon, h = 0) { const p = app.photo.toLocal(lat, lon, h); return { x: p.x, y: p.y, z: p.z, ground: app.photo.surfaceBelow(p.x, p.z) }; },
  /** The start screen's studio for the trailer: { centre, pos, look, fov, spin, yaw, card } (card: false hides the start card). */
  studio(spec) { app.studioShot = spec || null; $('start').classList.toggle('hidden', !!(spec && spec.card === false)); return !!spec; },
  /** Where the jet is: world position, heading (deg), speed (kt), height over the surface (m). */
  jet() { const f = app.flight; return { x: f.pos.x, y: f.pos.y, z: f.pos.z, heading: THREE.MathUtils.radToDeg(f.heading), speed: f.speed / KT, agl: app.below === null ? null : f.pos.y - app.below, g: f.g, throttle: f.throttle }; },
  /** The throttle setting that holds a speed (kt) in level flight. */
  throttleFor(kt) { return throttleFor(kt); },
  /** Every text on screen now: the page's visible text and the road names drawn on the canvas (to check what a recording shows). */
  texts() {
    const vis = (el) => { if (!el) return false; const s = getComputedStyle(el); return s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > 0.02 && el.getClientRects().length > 0; };
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      if (!el.childNodes.length || ['SCRIPT', 'STYLE', 'CANVAS'].includes(el.tagName)) continue;
      let own = '';
      for (const n of el.childNodes) if (n.nodeType === 3) own += n.nodeValue;
      if (el.tagName === 'INPUT') own = el.value;
      own = own.replace(/\s+/g, ' ').trim();
      if (!own) continue;
      let v = true;
      for (let p = el; p && p !== document.body; p = p.parentElement) if (!vis(p)) { v = false; break; }
      if (v) out.push(own);
    }
    const labels = app.roadNames.slots.filter((s) => s.rec && s.alpha > 0.02).map((s) => s.rec.label);
    return { dom: out, roads: labels };
  },
  /** The camera view: 'chase', 'near', 'cockpit' or 'top'. */
  view(v) { if (VIEWS.includes(v)) { app.chase.view = v; app.jet.setCockpitView(v === 'cockpit'); } return app.chase.view; },
  nav() { return app.nav.state(); },
  audio() { const A = app.audio; return { ...A.levels(), meterMaster: +A.meter('master').toFixed(4), meterEngine: +A.meter('engine').toFixed(4), meterWorld: +A.meter('world').toFixed(4), soundOn: app.soundOn, volumeSetting: app.volume, hint: document.getElementById('sound-hint').textContent }; },
  pad() { return { status: app.input.status(), glyphs: glyphSet(), device: app.input.lastDevice, throttle: app.throttle, hold: app.thrHold, view: app.chase.view, look: app.ctl.lookYaw, roll: app.flight.bank, paused: app.paused }; },
  stats() {
    const i = app.renderer.info;
    const dts = app._dts || [];
    const P = app.photo;
    const pr = P ? P.progress() : null;
    if (pr) pr.pending = pr.queued + pr.downloading + pr.parsing;
    const info = P ? P.info() : null;
    return { load: app.loadInfo ?? null, sat2d: app.sat2d ? app.sat2d.info() : null, fps: Math.round(app.fps * 10) / 10, maxFrameMs: Math.round(Math.max(0, ...dts) * 1000), longFrames: dts.filter((d) => d > 0.034).length, cpuMs: +(app.cpuMs || 0).toFixed(1), rayMs: info ? info.rayMs : 0, frameRayMs: +(app.frameRayMs || 0).toFixed(2), state: app.state, tiles: info, progress: pr, attribution: P ? P.attribution() : '', below: app.below === null ? null : Math.round(app.below), radarAlt: app.below === null ? null : Math.round(app.flight.pos.y - app.below), crashed: !!app.crash, crashes: app.crashes || 0, calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures, pos: app.flight.pos.toArray().map((v) => Math.round(v)), speedKt: Math.round(app.flight.speed / KT), dpr: app.renderer.getPixelRatio() };
  },
};
