#!/usr/bin/env node
// Headless check of the Google-tiles build (Node >= 22, no dependencies), over the raw Chrome DevTools Protocol as
// tools/shoot.mjs: one page load flies one or more places in turn ('Fly somewhere else' between them, so the page opens
// ONE Google session), with the loading view, chase, low pass and cockpit frames, the frame rate in low flight, a crash
// into the city, the attribution / logo checks and an audit of every request the page made.
//
//   node tools/shoot-google.mjs --places 'Paris|New York'              chip labels or JSON places, '|' between them
//   node tools/shoot-google.mjs --places '{"name":"Bangalore MG Road","lat":12.9756,"lon":77.6066}' --crash --fps 8
//   node tools/shoot-google.mjs --fail                                 the failure screen (dev server: ?refuse-root;
//                                                                      the gate refuses the path, no session is used)
//   --url http://127.0.0.1:5188/   --tag NAME-   --dsf 2 (device pixel ratio; the app caps it at 1.5)   --out screenshots
//   --query one-origin (appended to the page URL)
// Each place reports its load time: until the flight starts, and until nothing is left to load in the spawn view
// (the simulation is held there): "sharp".
//   --flight   in flight at 50-100 kt, 100-300 m over the city: hands off from the spawn, then a jump into an area not
//              loaded yet (how long until the buildings ahead are sharp), shots along the way
//   --names    road-name views of the place (lookAt from two sides, held) with the overlay's state
//   --mode balanced|sharpest   the start screen's Quality, chosen when the page opens (a fresh profile: Balanced)
//   --modes    per place (Paris, New York): the fixed quality view once fully loaded (shot + numbers), then 10 s hands
//              off at 150 kt (fps, the render scale at the end); --cands 16,12 then finer detail targets there, with
//              Sharpest's cache and jobs; --versus balanced|sharpest then the other Quality put on the same flight: its 10 s
//              flight (the render scale as it adapts), then the same view (shot + numbers). The view shots are
//              device-pixel crops of the middle (what a 2x screen shows)
// https:// servers with a self-signed certificate (server/serve.mjs) are fine. Every line printed is scrubbed of
// anything shaped like a Google key.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def; };
const URL_BASE = (process.env.FA_URL || opt('--url', 'http://127.0.0.1:5189/')).replace(/\/?$/, '/');
const OUT = resolve(opt('--out', join(ROOT, 'screenshots')));
const TAG = opt('--tag', 'g-');
const [WIDTH, HEIGHT] = String(opt('--size', '1920x1080')).split('x').map(Number), DSF = Number(opt('--dsf', 2));
const SWEEP = opt('--sweep', null);
const PLACES = SWEEP ? JSON.parse(readFileSync(resolve(SWEEP), 'utf8')).map((p) => JSON.stringify(p)) : (opt('--places', '') || '').split('|').map((s) => s.trim()).filter(Boolean);
const FAIL = args.includes('--fail'), CRASH = args.includes('--crash'), FPS_S = Number(opt('--fps', 0));
const SHOTS = !args.includes('--no-shots');
// --pad: a stubbed standard-mapping DualSense (as tools/shoot.mjs): navigator.getGamepads() returns it, window.__pad drives it
const PAD_STUB = `(() => {
  const buttons = Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 }));
  const pad = { id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: performance.now(), vibrationActuator: { playEffect: () => Promise.resolve('complete'), reset: () => Promise.resolve('complete') }, hapticActuators: [] };
  pad.set = (i, on) => { const b = buttons[i]; b.pressed = !!on; b.touched = !!on; b.value = on ? 1 : 0; pad.timestamp = performance.now(); };
  pad.axis = (i, v) => { pad.axes[i] = v; pad.timestamp = performance.now(); };
  window.__pad = pad;
  navigator.getGamepads = () => [pad, null, null, null];
})();`;
const CHROME = [process.env.FA_CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'].filter(Boolean);

const FLIGHT = args.includes('--flight'), NAMES = args.includes('--names');
const MODE = opt('--mode', null), MODES = args.includes('--modes'), VERSUS = opt('--versus', null);
const CANDS = String(opt('--cands', '')).split(',').map(Number).filter((n) => n > 0);
const scrub = (s) => String(s).replace(/AIza[0-9A-Za-z_-]{20,}/g, '<key>').replace(/([?&]key=)[^&\s"'<>]+/gi, '$1<key>');
for (const k of ['log', 'error', 'warn']) { const f = console[k].bind(console); console[k] = (...a) => f(...a.map(scrub)); }
const reachable = (url) => new Promise((res, rej) => {
  if (!url.startsWith('https:')) return fetch(url).then((r) => (r.ok ? res() : rej(new Error(String(r.status)))), rej);
  const q = httpsRequest(url, { rejectUnauthorized: false }, (r) => { r.resume(); r.statusCode < 400 ? res() : rej(new Error(String(r.statusCode))); });
  q.on('error', rej); q.end();
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().slice(11, 19);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.unref(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

async function launch(bin) {
  const port = await freePort();
  const profile = join('/tmp', `fa-chrome-profile-${process.pid}`);
  mkdirSync(profile, { recursive: true });
  const proc = spawn(bin, [
    '--headless=new', '--mute-audio', `--remote-debugging-port=${port}`, `--window-size=${WIDTH},${HEIGHT}`, '--hide-scrollbars',
    '--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--no-first-run', '--no-default-browser-check', '--ignore-certificate-errors',
    `--user-data-dir=${profile}`, '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', 'about:blank',
  ], { stdio: 'ignore' });
  const kill = () => { try { proc.kill('SIGKILL'); } catch { /* gone */ } try { rmSync(profile, { recursive: true, force: true }); } catch { /* best effort */ } };
  let page = null;
  for (let i = 0; i < 100 && !page; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); page = list.find((t) => t.type === 'page'); } catch { /* not up */ }
    if (!page) await sleep(200);
  }
  if (!page) { kill(); throw new Error('Chrome did not open its debugging port'); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP websocket failed')); });
  return { ws, kill };
}

async function main() {
  const bin = CHROME.find((p) => existsSync(p));
  if (!bin) { console.error('Chrome not found; set FA_CHROME'); process.exit(2); }
  try { await reachable(URL_BASE); }
  catch (e) { console.error(`server not reachable at ${URL_BASE} (${e.message})`); process.exit(2); }
  mkdirSync(OUT, { recursive: true });
  const { ws, kill } = await launch(bin);
  let id = 0;
  const pending = new Map(), logs = [], requests = [], reqUrl = new Map();
  let tileStatus = {}, tileFail = {}, tileBad = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); }
    else if (msg.method === 'Network.requestWillBeSent') { requests.push(msg.params.request.url); reqUrl.set(msg.params.requestId, msg.params.request.url); }
    else if (msg.method === 'Network.responseReceived' && /\/v1\/3dtiles\//.test(msg.params.response.url)) {
      const st = msg.params.response.status;
      tileStatus[st] = (tileStatus[st] || 0) + 1;
      if (st !== 200 && tileBad.length < 6) tileBad.push(`${st} ${msg.params.response.url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '').slice(0, 90)}`);
    }
    else if (msg.method === 'Network.loadingFailed' && /\/v1\/3dtiles\//.test(reqUrl.get(msg.params.requestId) || '')) {
      const k = msg.params.canceled ? 'canceled' : msg.params.errorText || 'failed';
      tileFail[k] = (tileFail[k] || 0) + 1;
    }
    else if (msg.method === 'Runtime.consoleAPICalled') logs.push(`[${msg.params.type}] ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    else if (msg.method === 'Runtime.exceptionThrown') { const d = msg.params.exceptionDetails; logs.push(`[exception] ${d.text} ${d.exception?.description || ''}`.trim()); }
    else if (msg.method === 'Log.entryAdded') logs.push(`[${msg.params.entry.level}] ${msg.params.entry.text} ${msg.params.entry.url || ''}`);
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`page eval failed: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
  };
  const waitFor = async (expr, ms, what) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await ev(expr).catch(() => false)) return (Date.now() - t0) / 1000; await sleep(250); }
    throw new Error(`timed out waiting for ${what}`);
  };
  const stats = () => ev('JSON.stringify(window.__fly.stats())').then(JSON.parse);
  const brief = (s) => `fps ${s.fps} cpu ${s.cpuMs} ms · ray ${s.rayMs} ms (frame ${s.frameRayMs}) · ${s.calls} calls ${(s.triangles / 1e6).toFixed(2)} Mtri · tiles vis ${s.tiles?.visible} act ${s.tiles?.active} pend ${s.progress?.pending} ${s.tiles?.cacheMB} MB · radar ${s.radarAlt} m`;
  const shoot = async (name) => {
    if (!SHOTS) return;
    await ev('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT, scale: 1 / DSF } });
    const file = join(OUT, `${TAG}${name}.png`);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    console.log(`${stamp()} shot ${name.padEnd(22)} -> ${file}`);
  };
  const settle = async (ms = 15000) => {
    await sleep(500);
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { const s = await stats().catch(() => null); if (s && s.progress && s.progress.pending === 0) break; await sleep(300); }
    await sleep(700);
  };
  // the Google logo and the credits line: visible, 16-19 px tall, bottom left with its clear space, the text beside it
  const attribution = () => ev(`(() => {
    const bar = document.getElementById('attrib'), logo = bar.querySelector('img'), text = document.getElementById('attrib-text');
    const r = logo.getBoundingClientRect(), t = text.getBoundingClientRect();
    return JSON.stringify({ shown: getComputedStyle(bar).display !== 'none', loaded: logo.complete && logo.naturalWidth > 0, alt: logo.alt, aria: logo.getAttribute('aria-label'),
      logo: { left: Math.round(r.left), bottomGap: Math.round(innerHeight - r.bottom), h: +r.height.toFixed(1), w: +r.width.toFixed(1) }, textLeftGap: Math.round(t.left - r.right), text: text.textContent });
  })()`).then(JSON.parse);
  // in flight: 8 s hands off from the spawn at 50 kt, then a jump 1.6 km past the place (not loaded close up yet) at
  // 180 m over the surface and 150 kt (full burner): seconds until nothing is pending ahead, shots at 3 / 7 / 12 s; then a low pass
  const flightTest = async (tag, name, rec) => {
    const fps = [];
    await ev('window.__fly.hold(false)');
    for (let i = 0; i < 8; i++) { await sleep(1000); fps.push((await stats()).fps); }
    await shoot(`${tag}-f1-spawn-8s`);
    let s = await stats();
    console.log(`${stamp()} ${name}: 8 s hands off · ${s.speedKt} kt, ${s.radarAlt} m over the surface · pending ${s.progress.pending} · ${brief(s)}`);
    console.log(`${stamp()} pose new area ${await ev('JSON.stringify(window.__fly.pose({ along: 2800, agl: 180, speed: 150, throttle: 1 }))')}`);
    const t0 = Date.now(), series = [], at = [3, 7, 12];
    let sharp = null, calm = 0, si = 0;
    while (Date.now() - t0 < 16000) {
      await sleep(500);
      s = await stats();
      const t = (Date.now() - t0) / 1000;
      series.push(s.progress.pending); fps.push(s.fps);
      calm = s.progress.pending <= 2 ? calm + 1 : 0;
      if (sharp === null && calm >= 2) sharp = +(t - 0.5).toFixed(1);
      if (si < at.length && t >= at[si]) { await shoot(`${tag}-f2-new-${at[si]}s`); si++; }
    }
    console.log(`${stamp()} ${name}: new area ahead sharp after ${sharp ?? '> 16'} s · pending every 0.5 s ${series.join(' ')} · ${s.speedKt} kt ${s.radarAlt} m · ${brief(s)}`);
    // --lowpass: back over the place low, the view's detail measured (the Dubai case: back into an area left)
    if (args.includes('--lowpass')) { await lowPass(tag, name); rec.flight = { newAreaSharpS: sharp, pending: series, fpsMedian: median(fps) }; return; }
    console.log(`${stamp()} pose low pass ${await ev('JSON.stringify(window.__fly.pose({ along: 700, agl: 110, speed: 70, throttle: 0.25 }))')}`);
    for (let i = 0; i < 7; i++) { await sleep(1000); fps.push((await stats()).fps); }
    await shoot(`${tag}-f3-low-7s`);
    s = await stats();
    await ev('window.__fly.hold(true)');
    rec.flight = { newAreaSharpS: sharp, pending: series, fpsMedian: median(fps), fps };
    console.log(`${stamp()} ${name}: low pass · ${s.speedKt} kt, ${s.radarAlt} m · pending ${s.progress.pending} · fps median in flight ${rec.flight.fpsMedian} · ${brief(s)}`);
  };
  // the low pass below tall buildings: 110 m over the surface at 70 kt for 15 s with the loading strategy in use,
  // then 10 s more after switching lean loading off at the same spot; the view's detail every second
  const lowPass = async (tag, name) => {
    const sample = async (label, secs) => {
      const rows = [];
      for (let i = 0; i < secs; i++) {
        await sleep(1000);
        const d = await ev('JSON.stringify(window.__fly.detail())').then(JSON.parse);
        const s = await stats();
        rows.push(`${d.coarse}/${d.worst}/${d.held}/${d.finestNear ?? '-'}/p${s.progress.pending}`);
      }
      console.log(`${stamp()} ${name} ${label}: coarse/worst px/held/finest near m/pending each second: ${rows.join(' ')}`);
    };
    console.log(`${stamp()} pose low pass ${await ev('JSON.stringify(window.__fly.pose({ along: 700, agl: 110, speed: 70, throttle: 0.25 }))')} · lean ${await ev('window.__fly.detail().lean')}`);
    await ev('window.__fly.hold(false)');
    await sample('as shipped', 15);
    await shoot(`${tag}-lowpass-shipped-15s`);
    console.log(`${stamp()} lean loading off: ${await ev('window.__fly.lean(false)')}`);
    await sample('lean off', 10);
    await shoot(`${tag}-lowpass-leanoff-10s`);
    await ev('window.__fly.hold(true)');
  };
  // --quality: one fixed low pose per place, detail settings from the shipped ones to a near-maximum reference; each
  // waits until the view is fully loaded (nothing pending, no tile coarser than its target), then shot + numbers
  const QUALITY_POSES = {
    'Rio de Janeiro': { lat: -22.953, lon: -43.1855, dist: 1000, from: 236, agl: 50 },   // Botafogo, heading 056, Sugarloaf ahead
    Paris: { lat: 48.8575, lon: 2.34, dist: 600, from: 225, agl: 60 },                 // over the Seine at the Île de la Cité
    'New York': { lat: 40.7549, lon: -73.984, dist: 700, from: 200, agl: 120 },
  };
  const QUALITY = [
    ['A-shipped', { dpr: 1.5, errorTarget: 21, anisotropy: 1, mipmaps: false }],
    ['B-filtering', { dpr: 2, errorTarget: 28, anisotropy: 16, mipmaps: true }],
    ['C-et16', { dpr: 2, errorTarget: 16, anisotropy: 16, mipmaps: true }],
    ['D-et12', { dpr: 2, errorTarget: 12, anisotropy: 16, mipmaps: true }],
    ['E-max', { dpr: 2, errorTarget: 4, anisotropy: 16, mipmaps: true }],
  ];
  const modeRun = async (tag, P) => {
    const pose = QUALITY_POSES[P];
    if (!pose) return;
    const full = async (limit = 45000) => {
      const t0 = Date.now();
      let calm = 0;
      while (Date.now() - t0 < limit) {
        await sleep(500);
        const s = await stats(), d = await ev('JSON.stringify(window.__fly.detail())').then(JSON.parse);
        calm = s.progress.pending === 0 && d.coarse === 0 ? calm + 1 : 0;
        if (calm >= 2) return +((Date.now() - t0) / 1000 - 0.5).toFixed(1);
      }
      return null;
    };
    const numbers = async (label, fullS) => {
      await sleep(800);
      await shoot(`${tag}-${label}`);
      if (SHOTS) {
        // the middle of the view at device pixels (the shot above is scaled to CSS pixels)
        const c = await send('Page.captureScreenshot', { format: 'png', clip: { x: WIDTH / 4, y: HEIGHT / 4, width: WIDTH / 2, height: HEIGHT / 2, scale: 1 } });
        writeFileSync(join(OUT, `${TAG}${tag}-${label}-device.png`), Buffer.from(c.data, 'base64'));
      }
      const fps = [];
      for (let i = 0; i < 3; i++) { await sleep(1000); fps.push((await stats()).fps); }
      const s = await stats(), d = await ev('JSON.stringify(window.__fly.detail())').then(JSON.parse), q = await ev('JSON.stringify(window.__fly.qualityMode())').then(JSON.parse);
      console.log(`${stamp()} MODE ${P} ${label}: ${JSON.stringify(q)} · full detail after ${fullS ?? '> 45'} s · fps held ${median(fps)} · cache ${s.tiles.cacheMB} MB · visible ${s.tiles.visible} · calls ${s.calls} · ${(s.triangles / 1e6).toFixed(2)} Mtri · finest near ${d.finestNear} m`);
    };
    const t150 = await ev('window.__fly.throttleFor(150)');
    const flight = async (mode) => {
      await ev(`window.__fly.lookAt(${JSON.stringify({ ...pose, speed: 150, throttle: t150 })}); window.__fly.hold(false)`);
      const fps = [];
      for (let i = 0; i < 10; i++) { await sleep(1000); fps.push((await stats()).fps); }
      const q = await ev('JSON.stringify(window.__fly.qualityMode())').then(JSON.parse);
      await ev('window.__fly.hold(true)');
      console.log(`${stamp()} MODE ${P} ${mode} flight 150 kt 10 s: fps ${fps.join(' ')} -> median ${median(fps)} · render scale at the end ${q.dpr} · hud "${q.hud}"`);
    };
    await ev(`window.__fly.hold(true); window.__fly.lookAt(${JSON.stringify(pose)})`);
    const mode = (await ev('JSON.stringify(window.__fly.qualityMode())').then(JSON.parse)).mode;
    await numbers(mode, await full());
    await flight(mode);
    if (VERSUS && VERSUS !== mode) {
      // the other Quality in the same page: its flight first (Balanced adapts the render scale there), then the view
      await ev(`window.__fly.qualityMode(${JSON.stringify(VERSUS)}, true)`);
      await flight(VERSUS);
      await ev(`window.__fly.lookAt(${JSON.stringify(pose)})`);
      await numbers(VERSUS, await full());
      await ev(`window.__fly.qualityMode(${JSON.stringify(mode)}, true)`);
    }
    for (const et of CANDS) {
      await ev(`window.__fly.qualityMode('sharpest', true); window.__fly.quality({ errorTarget: ${et} }); window.__fly.lookAt(${JSON.stringify(pose)})`);
      await numbers(`sharpest-et${et}`, await full());
    }
    if (CANDS.length) await ev(`window.__fly.qualityMode('${mode}', true)`);
  };
  const qualityRun = async (tag, P) => {
    const pose = QUALITY_POSES[P];
    if (!pose) return;
    await ev(`window.__fly.hold(true); window.__fly.lookAt(${JSON.stringify(pose)})`);
    for (const [label, cfg] of QUALITY) {
      const q = await ev(`JSON.stringify(window.__fly.quality(${JSON.stringify(cfg)}))`).then(JSON.parse);
      const t0 = Date.now();
      let calm = 0, d = null, s = null;
      while (Date.now() - t0 < 30000) {
        await sleep(500);
        s = await stats(); d = await ev('JSON.stringify(window.__fly.detail())').then(JSON.parse);
        calm = s.progress.pending === 0 && d.coarse === 0 ? calm + 1 : 0;
        if (calm >= 2) break;
      }
      const loadS = +((Date.now() - t0) / 1000).toFixed(1);
      await sleep(800);
      await shoot(`${tag}-${slug(P)}-${label}`);
      const fps = [];
      for (let i = 0; i < 3; i++) { await sleep(1000); fps.push((await stats()).fps); }
      s = await stats();
      console.log(`${stamp()} QUALITY ${P} ${label} ${JSON.stringify({ ...q, anisotropy: q.anisotropy })} · full detail after ${loadS} s${calm >= 2 ? '' : ' (not reached)'} · fps ${median(fps)} · cache ${s.tiles.cacheMB} MB · visible ${s.tiles.visible} · calls ${s.calls} · ${(s.triangles / 1e6).toFixed(2)} Mtri · finest near ${d.finestNear} m · nearest ${d.nearestM} m`);
    }
  };
  // --sweep places.json: per place, from the start: the clearance over the tallest thing in the corridor ahead, the
  // view's detail while flying (50 kt hands off, then 150 kt in full burner, then a low return at 110 m, the Dubai
  // case), fps, failed tile requests, crashes, coverage; one mid-flight shot; PASS / FAIL with the reasons
  // (full detail: no tile on screen over 3x its error target that could still refine; the 2 400 px smear of the Dubai
  // bug is 120x; `worstLate` is the worst error seen after the first 4 s)
  const untilFull = async (secs, fps, crashes0) => {
    let full = null, calm = 0, worstLate = 0, finest = null, crashes = 0;
    for (let i = 1; i <= secs * 2; i++) {
      await sleep(500);
      const d = await ev('JSON.stringify(window.__fly.detail(3))').then(JSON.parse), s = await stats();
      fps.push(s.fps); crashes = s.crashes - crashes0;
      if (d.finestNear !== null && (finest === null || d.finestNear < finest)) finest = d.finestNear;
      calm = d.coarse === 0 ? calm + 1 : 0;
      if (full === null && calm >= 2) full = +((i - 1) / 2).toFixed(1);
      if (i > 8) worstLate = Math.max(worstLate, d.worst);
    }
    return { full, worstLate, finest, crashes };
  };
  const sweepPlace = async (tag, name, rec, badLogs0) => {
    const c0 = (await stats()).crashes, fps = [];
    rec.clearance = await ev('JSON.stringify(window.__fly.clearance())').then(JSON.parse);
    rec.corridor = await ev('JSON.stringify(window.__fly.corridor(4))').then(JSON.parse);
    const pl = JSON.parse(rec.placeJson || '{}');
    for (const [lat, lon, label] of pl.probes || []) {
      console.log(`${stamp()} ${name}: surface at ${label}: ${await ev(`JSON.stringify(window.__fly.surfaceAt(${lat}, ${lon}))`)}`);
    }
    console.log(`${stamp()} ${name}: start ${rec.clearance.agl} m over the ground · corridor top ${JSON.stringify(rec.corridor.top)} (${rec.corridor.nulls} of ${rec.corridor.samples} empty) · app ${JSON.stringify(rec.app)}`);
    await shoot(`${slug(name)}-start`);
    await ev('window.__fly.hold(false)');
    rec.spawn = await untilFull(8, fps, c0);
    console.log(`${stamp()} pose 150 kt ${await ev('JSON.stringify(window.__fly.pose({ along: 1400, agl: 200, speed: 150, throttle: 1 }))')}`);
    const c1 = (await stats()).crashes;
    const fast = untilFull(10, fps, c1);
    await sleep(6000);
    await shoot(`${slug(name)}-150kt`);
    rec.fast = await fast;
    console.log(`${stamp()} pose low return ${await ev('JSON.stringify(window.__fly.pose({ along: 500, agl: 110, speed: 70, throttle: 0.25, clear: 40 }))')}`);
    rec.low = await untilFull(10, fps, (await stats()).crashes);
    await ev('window.__fly.hold(true)');
    rec.fpsMedian = median(fps);
    const st = await stats();
    rec.dprEnd = st.dpr; rec.cacheMB = st.tiles?.cacheMB; rec.inflated = st.tiles?.inflated;
    rec.tiles = { status: tileStatus, failed: Object.fromEntries(Object.entries(tileFail).filter(([k]) => k !== 'canceled')), bad: tileBad };
    // (429 = Google's per-minute limit: the page waits and asks again, so those are counted apart, not as failures)
    rec.rateLimited = tileStatus['429'] || 0;
    rec.failedTiles = Object.entries(tileStatus).filter(([st]) => st !== '200' && st !== '304' && st !== '429').reduce((a, [, n]) => a + n, 0) + Object.values(rec.tiles.failed).reduce((a, n) => a + n, 0);
    tileStatus = {}; tileFail = {}; tileBad = [];
    rec.consoleErrors = logs.filter((l) => !/^\[(log|info|debug)\]/.test(l)).length - badLogs0;
    const finest = [rec.spawn.finest, rec.fast.finest, rec.low.finest].filter((v) => v !== null);
    rec.finestM = finest.length ? +Math.min(...finest).toFixed(1) : null;
    // Google 3D here: by country (google/coverage.js), else from the area (walls and tree edges, not smooth terrain)
    const a = rec.app || {};
    rec.coverage = a.country3d === false ? 'no 3D (country)' : a.area3d && a.area3d.flat ? 'no 3D (area)' : '3D';
    rec.relief = a.area3d ? a.area3d.share : null;
    const why = [];
    if (rec.failedTiles) why.push(`${rec.failedTiles} failed tiles`);
    if (rec.clearance.clear === null || rec.clearance.clear < 60) why.push(`spawn clearance ${rec.clearance.clear} m`);
    if (!rec.app || rec.app.sharp !== true) why.push('started before the view was sharp');
    if (rec.spawn.full === null) why.push('no full detail within 8 s of the start');
    if (rec.fast.full === null) why.push('no full detail at 150 kt');
    if (rec.low.full === null || rec.low.full > 6) why.push(`low return full detail ${rec.low.full ?? '> 10'} s`);
    if (rec.fpsMedian < 50) why.push(`fps ${rec.fpsMedian}`);
    if (rec.spawn.crashes) why.push('crashed after the start');
    if (rec.consoleErrors - rec.rateLimited > 0) why.push(`${rec.consoleErrors - rec.rateLimited} console errors`);
    if (rec.rateLimited) rec.note = `${rec.rateLimited} tile requests rate-limited by Google (429), retried`;
    rec.startFt = rec.clearance.agl === null ? null : Math.round((rec.clearance.agl * 3.28084) / 10) * 10;
    rec.startRule = rec.app && rec.app.safety ? `150 m over ${rec.app.surveyTop} m ahead` : '1000 ft';
    if (!(rec.app && rec.app.safety) && rec.startFt !== null && Math.abs(rec.startFt - 1000) > 60) why.push(`start ${rec.startFt} ft without the safety rule`);
    rec.result = why.length ? 'FAIL' : 'PASS';
    rec.why = why;
    console.log(`${stamp()} SWEEP ${name}: ${rec.result}${why.length ? ` (${why.join('; ')})` : ''} · ${rec.coverage} (finest ${rec.finestM} m, steep-step share ${rec.relief}) · start ${rec.startFt} ft (${rec.startRule}) · load ${rec.loadS} s · clearance ${rec.clearance.clear} m (agl ${rec.clearance.agl}) · full detail start ${rec.spawn.full} s, 150 kt ${rec.fast.full} s, low ${rec.low.full} s (worst late ${rec.low.worstLate} px) · fps ${rec.fpsMedian} (dpr ${rec.dprEnd} at the end) · cache ${rec.cacheMB} MB · flat tiles corrected ${JSON.stringify(rec.inflated)} · crashes ${rec.spawn.crashes}/${rec.fast.crashes}/${rec.low.crashes} · tiles ${JSON.stringify(rec.tiles.status)}`);
  };
  // --compare: one fixed held view per place, shot once the 3D tiles and Google's 2D satellite overlay have loaded
  // (run with --query no2d for the "before"); --measure: 2D satellite tiles per minute at 100 and 150 kt (45 s each)
  const COMPARE = {
    'Bangalore MG Road': { lat: 12.9756, lon: 77.6066, dist: 500, from: 215, agl: 200 },
    Dubai: { lat: 25.0805, lon: 55.1403, dist: 600, from: 215, agl: 250 },
    Paris: { lat: 48.8575, lon: 2.34, dist: 600, from: 225, agl: 200 },
  };
  const compare = async (tag, name) => {
    const pose = COMPARE[name];
    if (!pose) return;
    await ev(`window.__fly.hold(true); window.__fly.lookAt(${JSON.stringify(pose)})`);
    const t0 = Date.now();
    let calm = 0, s = null;
    while (Date.now() - t0 < 25000) {
      await sleep(500);
      s = await stats();
      const busy = await ev('!!(window.__fly.app.sat2d && window.__fly.app.sat2d.busy())');
      calm = s.progress.pending === 0 && !busy ? calm + 1 : 0;
      if (calm >= 3) break;
    }
    await sleep(800);
    if (await ev('window.__fly.sat2dOpacity() !== null')) {
      await ev('window.__fly.sat2dOpacity(0)');
      await sleep(600);
      await shoot(`${slug(name)}-compare-3d-photos`);
      await ev('window.__fly.sat2dOpacity(1)');
      await sleep(600);
    }
    await shoot(`${slug(name)}-compare`);
    const fps = [];
    for (let i = 0; i < 3; i++) { await sleep(1000); fps.push((await stats()).fps); }
    s = await stats();
    console.log(`${stamp()} COMPARE ${name}: settled ${((Date.now() - t0) / 1000).toFixed(1)} s · 2D ${JSON.stringify(s.sat2d)} · attribution "${await ev("document.getElementById('attrib-text').textContent")}" · fps ${median(fps)} · cache ${s.tiles.cacheMB} MB · visible ${s.tiles.visible} · calls ${s.calls}`);
  };
  const measure = async (tag, name) => {
    for (const [kt, thr] of [[100, 0.55], [150, 1]]) {
      await ev(`window.__fly.pose({ along: 0, agl: 300, speed: ${kt}, throttle: ${thr} })`);
      await ev('window.__fly.hold(false)');
      await sleep(3000);
      const a = (await stats()).sat2d.requests, fps = [];
      const t0 = Date.now();
      for (let i = 0; i < 45; i++) { await sleep(1000); fps.push((await stats()).fps); }
      const s = await stats();
      const perMin = Math.round(((s.sat2d.requests - a) * 60000) / (Date.now() - t0));
      await shoot(`${slug(name)}-2d-${kt}kt`);
      console.log(`${stamp()} MEASURE ${name} ${kt} kt: ${s.sat2d.requests - a} 2D tiles in ${((Date.now() - t0) / 1000).toFixed(0)} s = ${perMin}/min · 10 min = ${perMin * 10} tiles = $${((perMin * 10 * 0.6) / 1000).toFixed(2)} past the free 100 000 a month · fps median ${median(fps)} · ${s.speedKt} kt ${s.radarAlt} m`);
      await ev('window.__fly.hold(true)');
    }
  };
  // --topdown: the views cycled with V (and the pad's △ with --pad), the top-down view from the start point once sharp,
  // then in a banked turn at ~100 kt; the arrival banner's tip for the keyboard and the pad
  const KEYS = { BracketLeft: ['[', 219], BracketRight: [']', 221] };
  const keyEv = (code, down) => {
    const [key, vk] = KEYS[code] || [code.slice(3).toLowerCase(), code.charCodeAt(3)];
    return send('Input.dispatchKeyEvent', { type: down ? 'rawKeyDown' : 'keyUp', code, key, windowsVirtualKeyCode: vk });
  };
  const tapKey = async (code) => { await keyEv(code, true); await sleep(90); await keyEv(code, false); await sleep(350); };
  const tapPad = async (i) => { await ev(`window.__pad.set(${i}, true), true`); await sleep(90); await ev(`window.__pad.set(${i}, false), true`); await sleep(400); };
  const viewNow = async () => `${await ev('window.__fly.app.chase.view')} ("${await ev("document.getElementById('hud-toast').textContent")}")`;
  const topInfo = () => ev(`(() => {
    const a = window.__fly.app, c = a.camera, f = a.flight, v = f.pos.clone().project(c), e = c.matrixWorld.elements;
    const up = Math.atan2(e[4], -e[6]) * 180 / Math.PI, hd = f.heading * 180 / Math.PI;
    return JSON.stringify({ overJet: Math.round(c.position.y - f.pos.y), overGround: a.below === null ? null : Math.round(c.position.y - a.below), jetScreen: [+((v.x + 1) / 2).toFixed(3), +((1 - v.y) / 2).toFixed(3)], screenUpVsHeading: Math.round(((up - hd + 540) % 360) - 180), screenUpTilt: +e[5].toFixed(3), lookY: +(-e[9]).toFixed(3), bank: Math.round(f.bank * 180 / Math.PI), fov: Math.round(c.fov) });
  })()`).then(JSON.parse);
  const settleSharp = async (maxMs) => {
    const t0 = Date.now();
    let calm = 0;
    while (Date.now() - t0 < maxMs) {
      await sleep(500);
      const s = await stats(), d = await ev('JSON.stringify(window.__fly.detail())').then(JSON.parse);
      calm = s.progress.pending === 0 && d.coarse === 0 ? calm + 1 : 0;
      if (calm >= 3) break;
    }
    return +((Date.now() - t0) / 1000).toFixed(1);
  };
  const topdown = async (tag, name) => {
    const banner = await ev("document.getElementById('hud-banner').classList.contains('on') ? document.getElementById('hud-banner').innerText.replace(/\\s+/g, ' ') : ''");
    console.log(`${stamp()} TOPDOWN ${name}: arrival banner "${banner}"`);
    await ev('window.__fly.hold(false)');
    const seq = [];
    for (let i = 0; i < 3; i++) { await tapKey('KeyV'); seq.push(await viewNow()); }
    console.log(`${stamp()} TOPDOWN ${name}: V x3 from chase -> ${seq.join(' -> ')}`);
    await ev('window.__fly.hold(true)');
    const sharpS = await settleSharp(25000);
    await sleep(600);
    await shoot(`${tag}-top`);
    const fps = [];
    for (let i = 0; i < 3; i++) { await sleep(700); fps.push((await stats()).fps); }
    const d = await ev('JSON.stringify(window.__fly.detail())').then(JSON.parse), n = await ev('JSON.stringify(window.__fly.names())').then(JSON.parse), s = await stats();
    console.log(`${stamp()} TOPDOWN ${name} held: sharp after ${sharpS} s · ${JSON.stringify(await topInfo())} · detail ${JSON.stringify(d)} · fps ${median(fps)} (dpr ${s.dpr}) · visible ${s.tiles.visible} · calls ${s.calls} · names ${JSON.stringify(n.ui.shown.map((x) => `${x.label} (${x.deg}°)`))} · where "${n.ui.where}"`);
    // lower: 150 m over the ground, the camera at its closest (200 m over the jet)
    await ev('window.__fly.pose({ along: 0, agl: 150 })');
    const lowS = await settleSharp(25000);
    await sleep(2500);
    await shoot(`${tag}-top-low`);
    const dl = await ev('JSON.stringify(window.__fly.detail())').then(JSON.parse), sl = await stats();
    console.log(`${stamp()} TOPDOWN ${name} low: sharp after ${lowS} s · ${JSON.stringify(await topInfo())} · detail ${JSON.stringify(dl)} · fps ${sl.fps} · visible ${sl.tiles.visible}`);
    // a banked turn at ~100 kt: the view turns with the heading, never with the bank
    await ev('window.__fly.pose({ along: 0, agl: 300, speed: 100, throttle: 0.55 })');
    await ev('window.__fly.hold(false)');
    await sleep(2500);
    await keyEv('KeyD', true);
    const turn = [], tfps = [];
    for (let i = 0; i < 4; i++) { await sleep(800); turn.push(await topInfo()); tfps.push((await stats()).fps); }
    await shoot(`${tag}-top-turn`);
    await keyEv('KeyD', false);
    await sleep(2500);
    const after = await topInfo(), ds = await ev('JSON.stringify(window.__fly.detail())').then(JSON.parse), s2 = await stats();
    console.log(`${stamp()} TOPDOWN ${name} turn: ${turn.map((t) => `bank ${t.bank}° up-vs-heading ${t.screenUpVsHeading}° tilt ${t.screenUpTilt} jet ${t.jetScreen}`).join(' | ')} · fps ${median(tfps)} · level again: ${JSON.stringify(after)} · detail ${JSON.stringify(ds)} · ${s2.speedKt} kt · pending ${s2.progress.pending}`);
    if (args.includes('--pad')) {
      const pseq = [];
      for (let i = 0; i < 4; i++) { await tapPad(3); pseq.push(await viewNow()); }
      console.log(`${stamp()} TOPDOWN ${name}: pad △ x4 from top -> ${pseq.join(' -> ')} · device ${await ev('window.__fly.app.input.lastDevice')}`);
      const html = await ev('window.__fly.banner()');
      await sleep(900);
      if (html) await shoot(`${tag}-banner-pad`);
      console.log(`${stamp()} TOPDOWN ${name}: banner as the pad sees it "${await ev("document.getElementById('hud-banner').innerText.replace(/\\s+/g, ' ')")}" · tip html ${JSON.stringify((html.match(/<span class="hud-banner-tip">.*<\/span>$/) || [''])[0])}`);
      await tapKey('KeyV');
      console.log(`${stamp()} TOPDOWN ${name}: V once more -> ${await viewNow()} · device ${await ev('window.__fly.app.input.lastDevice')}`);
    }
    await ev('window.__fly.hold(true)');
  };
  // --topzoom: the top-down zoom from a fresh profile (the default), then [ / ] held and tapped, the wheel and (with
  // --pad) the right stick, flying; held shots at the default, the far end and the closest (also with the jet low):
  // sharpness, fps and the jet's share of the screen height (its visible meshes' boxes, projected)
  const jetShare = () => ev(`(() => {
    const a = window.__fly.app, c = a.camera, V = a.flight.pos.constructor, p = new V();
    let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity;
    a.jet.group.updateMatrixWorld(true);
    a.jet.group.traverseVisible((o) => {
      if (!o.isMesh || !o.geometry) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const b = o.geometry.boundingBox;
      if (!b || !isFinite(b.min.x)) return;
      for (let i = 0; i < 8; i++) {
        p.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(o.matrixWorld).project(c);
        const sy = (1 - p.y) / 2, sx = (p.x + 1) / 2;
        y0 = Math.min(y0, sy); y1 = Math.max(y1, sy); x0 = Math.min(x0, sx); x1 = Math.max(x1, sx);
      }
    });
    return JSON.stringify({ height: +(y1 - y0).toFixed(3), top: +y0.toFixed(3), bottom: +y1.toFixed(3), width: +(x1 - x0).toFixed(3) });
  })()`).then(JSON.parse);
  const zoomNow = async () => `${JSON.stringify(await ev('JSON.stringify(window.__fly.zoom())').then(JSON.parse))} "${await ev("document.getElementById('hud-toast').textContent")}"`;
  const heldTop = async (tag, label) => {
    const sharpS = await settleSharp(25000);
    await sleep(1500);
    await shoot(`${tag}-top-${label}`);
    const fps = [];
    for (let i = 0; i < 3; i++) { await sleep(700); fps.push((await stats()).fps); }
    const d = await ev('JSON.stringify(window.__fly.detail())').then(JSON.parse), s = await stats(), n = await ev('JSON.stringify(window.__fly.names())').then(JSON.parse);
    console.log(`${stamp()} TOPZOOM ${label}: sharp after ${sharpS} s · ${JSON.stringify(await topInfo())} · jet on screen ${JSON.stringify(await jetShare())} · detail ${JSON.stringify(d)} · fps ${median(fps)} (dpr ${s.dpr}) · visible ${s.tiles.visible} · calls ${s.calls} · pending ${s.progress.pending} · names ${JSON.stringify(n.ui.shown.map((x) => x.label))}`);
  };
  const topzoom = async (tag, name) => {
    await ev("window.__fly.view('top')");
    console.log(`${stamp()} TOPZOOM ${name}: fresh profile -> ${await zoomNow()} · stored ${JSON.stringify(await ev("localStorage.getItem('fly-anywhere.topzoom')"))}`);
    await heldTop(tag, 'default');
    await ev('window.__fly.hold(false)');
    const steps = [];
    await keyEv('BracketRight', true); await sleep(1000); await keyEv('BracketRight', false); await sleep(400); steps.push(`] held 1 s -> ${await zoomNow()}`);
    await keyEv('BracketLeft', true); await sleep(500); await keyEv('BracketLeft', false); await sleep(400); steps.push(`[ held 0.5 s -> ${await zoomNow()}`);
    await tapKey('BracketLeft'); steps.push(`[ tap -> ${await zoomNow()}`);
    steps.push(`hint "${await ev("document.getElementById('hud-hint').innerText.replace(/\\s+/g, ' ')")}"`);
    for (let i = 0; i < 3; i++) { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 960, y: 400, deltaX: 0, deltaY: 100 }); await sleep(150); }
    await sleep(300); steps.push(`wheel 3 notches away -> ${await zoomNow()}`);
    for (let i = 0; i < 2; i++) { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 960, y: 400, deltaX: 0, deltaY: -100 }); await sleep(150); }
    await sleep(300); steps.push(`wheel 2 notches back -> ${await zoomNow()}`);
    if (args.includes('--pad')) {
      await ev('window.__pad.axis(3, -0.8), true'); await sleep(800); await ev('window.__pad.axis(3, 0), true'); await sleep(400);
      steps.push(`R stick up 0.8 s -> ${await zoomNow()} · device ${await ev('window.__fly.app.input.lastDevice')} · hint "${await ev("document.getElementById('hud-hint').innerText.replace(/\\s+/g, ' ')")}"`);
      await ev('window.__pad.axis(3, 0.8), true'); await sleep(500); await ev('window.__pad.axis(3, 0), true'); await sleep(400);
      steps.push(`R stick down 0.5 s -> ${await zoomNow()}`);
    }
    steps.push(`stored ${JSON.stringify(await ev("localStorage.getItem('fly-anywhere.topzoom')"))} · view ${await ev('window.__fly.app.chase.view')}`);
    console.log(`${stamp()} TOPZOOM ${name} inputs: ${steps.join(' | ')}`);
    await ev('window.__fly.hold(true)');
    for (const [m, agl, label] of [[600, 300, 'far-600m'], [40, 300, 'close-40m'], [40, 100, 'close-40m-low']]) {
      await ev(`window.__fly.zoom(${m}); window.__fly.pose({ along: 0, agl: ${agl} })`);
      await heldTop(tag, label);
    }
    await ev('window.__fly.zoom(90)');
  };
  // --approach: a slow, low sightseeing pass (85 kt, 50-60 m over the ground) flown 900 m straight at a fixed point;
  // shots at 6 / 12 / 18 s, the view's detail every second
  const APPROACHES = {
    'Rio de Janeiro': { lat: -22.956, lon: -43.19, dist: 900, from: 236, agl: 50 },   // over Botafogo, heading 056, Sugarloaf ahead
    Paris: { lat: 48.8575, lon: 2.34, dist: 900, from: 225, agl: 60 },
  };
  const approach = async (tag, P) => {
    const a = APPROACHES[P];
    if (!a) return;
    await ev(`window.__fly.hold(true); window.__fly.lookAt(${JSON.stringify({ ...a, speed: 85, throttle: 0.4 })})`);
    await sleep(300);
    await ev('window.__fly.hold(false)');
    const rows = [];
    for (let t = 1; t <= 18; t++) {
      await sleep(1000);
      const d = await ev('JSON.stringify(window.__fly.detail())').then(JSON.parse), s = await stats();
      rows.push(`${d.coarse}/${d.worst}/${d.held}/p${s.progress.pending}/${s.fps}`);
      if (t % 6 === 0) await shoot(`${tag}-${slug(P)}-approach-${t}s`);
    }
    const s = await stats();
    await ev('window.__fly.hold(true)');
    console.log(`${stamp()} APPROACH ${P} ${JSON.stringify(await ev('JSON.stringify(window.__fly.quality())').then(JSON.parse))} lean ${await ev('window.__fly.detail().lean')} · coarse/worst px/held/pending/fps each second: ${rows.join(' ')} · ${s.speedKt} kt ${s.radarAlt} m · cache ${s.tiles.cacheMB} MB · visible ${s.tiles.visible} · calls ${s.calls}`);
  };
  // road names: the place seen from the south-west and from the north-east, held, after the overlay has settled
  const namesViews = async (tag, P, rec) => {
    const pl = P.startsWith('{') ? JSON.parse(P) : await ev(`JSON.stringify(window.__fly.places.find((p) => p.label === ${JSON.stringify(P)}))`).then(JSON.parse);
    rec.names = [];
    for (const [i, v] of [{ dist: 650, agl: 230, from: 215 }, { dist: 900, agl: 330, from: 35 }].entries()) {
      await ev(`window.__fly.hold(true); window.__fly.lookAt(${JSON.stringify({ lat: pl.lat, lon: pl.lon, ...v })})`);
      await sleep(5000);
      await shoot(`${tag}-names-${i + 1}`);
      const n = await ev('JSON.stringify(window.__fly.names())').then(JSON.parse);
      rec.names.push(n);
      console.log(`${stamp()} names ${i + 1}: where "${n.ui.where}" · credit ${n.ui.credit} · shown ${JSON.stringify(n.ui.shown.map((x) => `${x.label} (${x.deg}°)`))} · rays ${JSON.stringify(n.ui.stats)} · placed ${JSON.stringify(n.ui.placed)} · filtered ${JSON.stringify(n.ui.why)} · data ${JSON.stringify({ tiles: n.tiles.tiles, roads: n.tiles.roads, anchors: n.tiles.anchors, places: n.tiles.places })}`);
    }
  };
  let ok = true;
  const report = { places: [] };
  try {
    await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: DSF, mobile: false });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `${args.includes('--pad') ? PAD_STUB : 'navigator.getGamepads = () => [null, null, null, null];'} performance.setResourceTimingBufferSize(20000);` });
    const url = FAIL ? `${URL_BASE}?refuse-root` : URL_BASE + (opt('--query', '') ? `?${opt('--query', '')}` : '');
    await send('Page.navigate', { url });
    console.log(`${stamp()} loading ${url}`);
    const tb = await waitFor("window.__fly && window.__fly.state === 'start' && !document.getElementById('chips').firstElementChild.disabled", 60000, 'the start screen');
    console.log(`${stamp()} start screen after ${tb.toFixed(1)} s`);
    if (MODE) console.log(`${stamp()} Quality ${await ev(`JSON.stringify(window.__fly.qualityMode(${JSON.stringify(MODE)}))`)}`);
    if (opt('--search', '')) {
      // search results only (Nominatim; nothing flies, no Google request): the notes where Google has no 3D
      for (const q of opt('--search', '').split('|').map((s) => s.trim()).filter(Boolean)) {
        const list = await ev(`window.__fly.searchList(${JSON.stringify(q)}).then(JSON.stringify)`).then(JSON.parse);
        await sleep(300);
        await shoot(`search-${slug(q)}`);
        console.log(`${stamp()} SEARCH "${q}": ${list.map((p) => `${p.name} (${p.detail}) [${p.cc}]${p.note ? ` -> "${p.note}"` : ''}`).join(' | ')}`);
      }
      await ev("document.getElementById('results').innerHTML = ''");
    }
    if (args.includes('--nokey')) {
      // a server without GOOGLE_MAPS_KEY: the developer note on the start screen, no session opened
      await ev("window.__fly.go('Paris')");
      const tn = await waitFor("window.__fly.state === 'start' && /Google key missing/.test(document.getElementById('status').textContent)", 20000, 'the no-key note');
      await sleep(1200);
      console.log(`${stamp()} no-key note after ${tn.toFixed(1)} s: "${await ev("document.getElementById('status').textContent")}" · state ${await ev('window.__fly.state')}`);
      await shoot('nokey');
      report.nokey = { state: await ev('window.__fly.state'), roots: (await stats()).tiles?.roots };
    }
    if (FAIL) {
      await ev("window.__fly.go('Paris')");
      const tf = await waitFor("window.__fly.state === 'break'", 20000, 'the failure screen');
      console.log(`${stamp()} failure screen after ${tf.toFixed(1)} s: "${await ev("document.getElementById('break').innerText.replace(/\\s+/g, ' ').trim()")}"`);
      await sleep(4000);
      await shoot('failure');
      const s = await stats();
      console.log(`${stamp()} after 4 s more: state ${s.state}, root requests ${s.tiles.roots}, failed ${JSON.stringify(s.tiles.failed)}, logo shown ${(await attribution()).shown}`);
      report.fail = { roots: s.tiles.roots, failed: s.tiles.failed };
    }
    for (let k = 0; k < PLACES.length && !FAIL; k++) {
      const P = PLACES[k];
      const name = P.startsWith('{') ? JSON.parse(P).name : P.replace(/^\?/, '');
      const tag = slug(name);
      const rec = { name };
      if (k > 0) { await ev('window.__fly.elsewhere()'); await waitFor("window.__fly.state === 'start'", 5000, 'the start screen again'); await sleep(500); }
      const badLogs0 = logs.filter((l) => !/^\[(log|info|debug)\]/.test(l)).length;
      if (SWEEP) { tileStatus = {}; tileFail = {}; tileBad = []; }
      await ev('performance.clearResourceTimings()');
      if (P.startsWith('?')) {
        // typed in the search box as the player would: a clear winner flies at once, else the first result is picked
        await ev(`window.__fly.search(${JSON.stringify(P.slice(1))})`);
        await sleep(400);
        if (await ev("window.__fly.state === 'start' && !!document.querySelector('#results li')")) await ev("document.querySelector('#results li').click()");
      } else await ev(`window.__fly.go(${P.startsWith('{') ? P : JSON.stringify(P)})`);
      // load timing: until the flight starts, then (the simulation held at the spawn view) until no tile is pending
      // for 0.6 s: "sharp"
      const tg = Date.now();
      let shotLoading = false, calm = 0;
      while (Date.now() - tg < 60000) {
        const s = await stats().catch(() => null);
        const t = (Date.now() - tg) / 1000;
        if (!shotLoading && t > 2.6 && s && s.state === 'loading' && !SWEEP) {
          shotLoading = true;
          await shoot(`${tag}-loading`);
          console.log(`${stamp()} loading view: ${await ev("document.getElementById('load-text').textContent")} · bar ${await ev("document.getElementById('load-bar').style.width")} · logo ${JSON.stringify(await attribution())}`);
        }
        if (s && s.state === 'fly' && rec.loadS === undefined) {
          await ev('window.__fly.hold(true)');
          rec.loadS = +t.toFixed(1); rec.pendingAtFly = s.progress ? s.progress.pending : null;
          console.log(`${stamp()} ${name}: flying after ${rec.loadS} s, ${rec.pendingAtFly} tiles pending · ${brief(s)}`);
          if (SWEEP) break;
          await shoot(`${tag}-fly0`);
        }
        if (rec.loadS !== undefined) {
          calm = s && s.progress && s.progress.pending === 0 ? calm + 1 : 0;
          if (calm >= 3) { rec.sharpS = +((Date.now() - tg) / 1000 - 0.4).toFixed(1); break; }
        }
        await sleep(200);
      }
      if (rec.loadS === undefined) throw new Error('timed out waiting for the flight');
      if (SWEEP) { rec.app = (await stats()).load; rec.placeJson = P; await sweepPlace(tag, name, rec, badLogs0); delete rec.placeJson; report.places.push(rec); continue; }
      // the tiles' timing (same-origin ones: the sibling's detail is hidden without Timing-Allow-Origin)
      rec.tileTiming = await ev(`(() => {
        const e = performance.getEntriesByType('resource').filter((r) => r.name.startsWith(location.origin + '/v1/3dtiles/datasets/'));
        const med = (a) => { a.sort((x, y) => x - y); return a.length ? Math.round(a[a.length >> 1]) : null; };
        return JSON.stringify({ n: e.length, serverMs: med(e.map((r) => r.responseStart - r.requestStart)), totalMs: med(e.map((r) => r.responseEnd - r.startTime)) });
      })()`).then(JSON.parse);
      rec.app = (await stats()).load;
      console.log(`${stamp()} ${name}: LOAD fly ${rec.loadS} s · sharp ${rec.sharpS ?? '> 60'} s · app ${JSON.stringify(rec.app)} · tiles ${JSON.stringify(rec.tileTiming)} · ${brief(await stats())}`);
      if (args.includes('--quality')) await qualityRun(tag, P);
      if (MODES) await modeRun(tag, P);
      if (args.includes('--approach')) await approach(tag, P);
      if (args.includes('--compare')) await compare(tag, name);
      if (args.includes('--measure') && name === 'Bangalore MG Road') await measure(tag, name);
      if (args.includes('--topdown')) await topdown(tag, name);
      if (args.includes('--topzoom')) await topzoom(tag, name);
      if (args.includes('--lowpass') && !FLIGHT) await lowPass(tag, name);
      if (FLIGHT) await flightTest(tag, name, rec);
      if (NAMES) await namesViews(tag, P, rec);
      // every tile response of this place by status, failed loads, and the tile renderer's own count of failures
      rec.tileHttp = { status: tileStatus, failed: tileFail, bad: tileBad, rendererFailed: (await stats()).tiles?.failedTiles };
      console.log(`${stamp()} ${name}: tile responses ${JSON.stringify(rec.tileHttp)}`);
      tileStatus = {}; tileFail = {}; tileBad = [];
      if (FLIGHT || NAMES || MODES || args.includes('--load-only') || args.includes('--lowpass') || args.includes('--quality') || args.includes('--approach') || args.includes('--compare') || args.includes('--measure') || args.includes('--topdown') || args.includes('--topzoom')) {
        if (args.includes('--load-only')) await shoot(`${tag}-sharp`);
        report.places.push(rec); continue;
      }
      await settle();
      await shoot(`${tag}-chase`);
      rec.attribution = await attribution();
      console.log(`${stamp()} attribution ${JSON.stringify(rec.attribution)}`);
      console.log(`${stamp()} pose low ${await ev('JSON.stringify(window.__fly.pose({ along: 900, agl: 120, pitch: -2 }))')}`);
      await settle();
      await shoot(`${tag}-low`);
      console.log(`${stamp()} low · ${brief(await stats())}`);
      await ev("window.__fly.view('cockpit')");
      await settle(8000);
      await shoot(`${tag}-cockpit`);
      await ev("window.__fly.view('chase')");
      if (FPS_S > 0) {
        // hands-off low flight over the place, from 1.2 km out, 250 m over the surface, heading at it
        console.log(`${stamp()} pose fps ${await ev('JSON.stringify(window.__fly.pose({ along: 600, agl: 200, speed: 80, throttle: 0.66 }))')}`);
        await settle(6000);
        await ev('window.__fly.hold(false)');
        const fps = [], ray = [], cpu = [];
        for (let s = 0; s < FPS_S; s++) {
          await sleep(1000);
          const st = await stats();
          fps.push(st.fps); ray.push(st.frameRayMs); cpu.push(st.cpuMs);
          if (s === FPS_S - 1) console.log(`${stamp()} fps end · ${brief(st)} · maxFrame ${st.maxFrameMs} ms, long ${st.longFrames}`);
        }
        await ev('window.__fly.hold(true)');
        await shoot(`${tag}-lowflight`);
        rec.fps = { median: median(fps), samples: fps, rayMsMedian: median(ray), cpuMsMedian: median(cpu) };
        console.log(`${stamp()} fps samples ${fps.join(' ')} -> median ${rec.fps.median}; ray ms per frame median ${rec.fps.rayMsMedian}; cpu ms median ${rec.fps.cpuMsMedian}`);
      }
      if (CRASH) {
        // a dive into the city: the collision rays must end it, then the respawn puts the jet back up
        const c0 = (await stats()).crashes;
        console.log(`${stamp()} pose dive ${await ev('JSON.stringify(window.__fly.pose({ along: 1000, agl: 90, pitch: -30, speed: 100 }))')}`);
        await ev('window.__fly.hold(false)');
        let t = 0, s = null;
        while (t < 8000) { await sleep(100); t += 100; s = await stats(); if (s.crashes > c0) break; }
        rec.crash = s.crashes > c0 ? { afterS: +(t / 1000).toFixed(1), at: s.pos } : null;
        if (rec.crash) { await sleep(150); await shoot(`${tag}-crash`); }
        await sleep(2200);
        s = await stats();
        await ev('window.__fly.hold(true)');
        rec.respawn = { crashed: s.crashed, state: s.state, radarAlt: s.radarAlt, pos: s.pos };
        console.log(`${stamp()} crash ${JSON.stringify(rec.crash)} · after respawn ${JSON.stringify(rec.respawn)}`);
        if (!rec.crash) ok = false;
      }
      report.places.push(rec);
    }
    if (!FAIL && PLACES.length) {
      const s = await stats();
      report.roots = s.tiles.roots;
      report.materials = s.tiles.materials;
    }
    if (SWEEP) {
      const cell = (v, w) => String(v ?? '-').padEnd(w).slice(0, w);
      console.log('\nSWEEP TABLE (full detail = seconds until no tile on screen is coarser than it should be)');
      console.log(`${cell('place', 32)}${cell('result', 7)}${cell('coverage', 16)}${cell('load s', 7)}${cell('start ft', 9)}${cell('start rule', 24)}${cell('clear m', 8)}${cell('full: start', 12)}${cell('150kt', 6)}${cell('low', 5)}${cell('fps', 5)}${cell('failed', 7)}notes`);
      for (const r of report.places) {
        console.log(`${cell(r.name, 32)}${cell(r.result, 7)}${cell(r.coverage, 16)}${cell(r.loadS, 7)}${cell(r.startFt, 9)}${cell(r.startRule, 24)}${cell(r.clearance?.clear, 8)}${cell(r.spawn?.full, 12)}${cell(r.fast?.full, 6)}${cell(r.low?.full, 5)}${cell(r.fpsMedian, 5)}${cell(r.failedTiles, 7)}${[...(r.why || []), ...(r.note ? [r.note] : [])].join('; ')}${r.low?.crashes || r.fast?.crashes ? ` (crashes in the low flights: ${(r.fast?.crashes || 0) + (r.low?.crashes || 0)})` : ''}`);
      }
      const file = join(OUT, `${TAG}sweep.json`);
      writeFileSync(file, JSON.stringify(report, null, 1));
      console.log(`${report.places.filter((r) => r.result === 'PASS').length} of ${report.places.length} PASS · ${file}`);
    }
  } catch (e) {
    ok = false;
    console.error(`${stamp()} ERROR ${e.stack || e}`);
    try { const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT, scale: 1 / DSF } }); writeFileSync(join(OUT, `${TAG}failure-${Date.now()}.png`), Buffer.from(shot.data, 'base64')); } catch { /* page gone */ }
  }
  // the page's own requests: nothing straight to Google, no key anywhere, and the root tileset asked for once
  const google = requests.filter((u) => /googleapis\.com|google\.com/i.test(u));
  const keyed = requests.filter((u) => /[?&]key=/i.test(u));
  const roots = requests.filter((u) => /\/v1\/3dtiles\/(root|refused)\.json/.test(u));
  const tiles = requests.filter((u) => /\/v1\/3dtiles\/datasets\//.test(u));
  const noSession = tiles.filter((u) => !/[?&]session=/.test(u));
  // everything the page asks for goes to this machine's server (127.0.0.1 or its localhost sibling), nothing elsewhere
  const external = requests.filter((u) => /^https?:/i.test(u) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(u));
  const sibling = requests.filter((u) => /^https?:\/\/localhost(:\d+)?\//i.test(u)).length;
  console.log(`${stamp()} requests: ${requests.length} total · ${tiles.length} tile (${sibling} via localhost) · root ${roots.length} · direct to Google ${google.length} · with key= ${keyed.length} · tiles without session ${noSession.length} · not local ${external.length}`);
  if (google.length || keyed.length) { ok = false; for (const u of [...google, ...keyed].slice(0, 5)) console.log('   ' + u.slice(0, 160)); }
  for (const u of external.slice(0, 5)) console.log('   not local: ' + u.slice(0, 160));
  report.requests = { total: requests.length, tiles: tiles.length, sibling, root: roots.length, google: google.length, keyed: keyed.length, noSession: noSession.length, external: external.length };
  const bad = logs.filter((l) => !/^\[(log|info|debug)\]/.test(l));
  console.log(`${stamp()} console: ${logs.length} entries, ${bad.length} warnings / errors`);
  for (const l of (args.includes('--verbose') ? logs : bad).slice(0, 40)) console.log('   ' + l.slice(0, 300));
  console.log(`REPORT ${JSON.stringify(report)}`);
  try { ws.close(); } catch { /* closed */ }
  kill();
  process.exit(ok && bad.length === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(2); });
