#!/usr/bin/env node
// Headless screenshot + smoke tool (Node >= 22, no dependencies): drives the running dev server through the raw
// Chrome DevTools Protocol, searches / picks a place, waits for the tiles, captures frames, measures fps and reports
// every console warning / error.
//
//   node tools/shoot.mjs --shots start                              the start screen
//   node tools/shoot.mjs --place "Dubai" --shots spawn,ahead,low     a chip place: spawn (~600 m), 600 m near the
//                                                                    centre, low (~110 m) over the streets
//   node tools/shoot.mjs --search "Eiffel Tower" --shots spawn       type into the search box and submit
//   node tools/shoot.mjs --place "Paris" --pose '{"along":3200,"agl":150,"heading":60}' --shots custom
//   node tools/shoot.mjs --place "Paris" --shots card --card '{"lat":48.853,"lon":2.3499,"dist":1700,"from":250}'
//        [--card-pick "Esplanade of Trocadero"]   the landmark info card on approach (or for a label picked by name)
//   node tools/shoot.mjs --place "Paris" --shots none --look '{"lat":48.8575,"lon":2.3575,"dist":300,"agl":55,"from":250,"pitch":-14}'
//        --name street   a fixed viewpoint (before / after frames)
//   node tools/shoot.mjs --place "Tokyo" --fps 10                    fly for 10 s (hands off) and measure the frame rate
//   --tag NAME-  file prefix   --width 1920 --height 1080 --dpr 1   viewport   --out screenshots
//
// Environment: FA_URL (default http://127.0.0.1:5189/), FA_CHROME (Chrome binary).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def; };
const URL_BASE = (process.env.FA_URL || opt('--url', 'http://127.0.0.1:5189/')).replace(/\/?$/, '/');
const OUT = resolve(opt('--out', join(ROOT, 'screenshots')));
const TAG = opt('--tag', '');
const WIDTH = Number(opt('--width', 1920)), HEIGHT = Number(opt('--height', 1080)), DPR = Number(opt('--dpr', 1));
const SHOTS = opt('--shots', 'spawn').split(',').map((s) => s.trim()).filter(Boolean);
const PLACE = opt('--place', null), SEARCH = opt('--search', null), POSE = opt('--pose', null), FPS_S = Number(opt('--fps', 0));
const PAD = opt('--pad', null), PADFLOW = args.includes('--padflow');
// a stubbed standard-mapping pad (as Lightning Sortie's test/lib/gamepad.mjs): navigator.getGamepads() returns one pad
const PAD_IDS = { dualsense: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', xbox: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)' };
const B = { cross: 0, circle: 1, square: 2, triangle: 3, l1: 4, r1: 5, l2: 6, r2: 7, create: 8, options: 9, l3: 10, r3: 11, up: 12, down: 13, left: 14, right: 15 };
const STUB = (id) => `(() => {
  const buttons = Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 }));
  const pad = { id: ${JSON.stringify(id)}, index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: performance.now(), vibrationActuator: { playEffect: () => { pad.rumbles = (pad.rumbles || 0) + 1; return Promise.resolve('complete'); }, reset: () => Promise.resolve('complete') }, hapticActuators: [] };
  pad.set = (i, on, value) => { const b = buttons[i]; b.pressed = !!on; b.touched = !!on; b.value = on ? (value == null ? 1 : value) : 0; pad.timestamp = performance.now(); };
  pad.axis = (i, v) => { pad.axes[i] = v; pad.timestamp = performance.now(); };
  window.__pad = pad;
  navigator.getGamepads = () => [pad, null, null, null];
})();`;
const CHROME = [process.env.FA_CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().slice(11, 19);
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.unref(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

async function launch(bin) {
  const port = await freePort();
  const profile = join('/tmp', `fa-chrome-profile-${process.pid}`);
  mkdirSync(profile, { recursive: true });
  const proc = spawn(bin, [
    '--headless=new', '--mute-audio', `--remote-debugging-port=${port}`, `--window-size=${WIDTH},${HEIGHT}`, '--hide-scrollbars',
    '--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--no-first-run', '--no-default-browser-check',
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
  try { const r = await fetch(URL_BASE); if (!r.ok) throw new Error(String(r.status)); }
  catch (e) { console.error(`dev server not reachable at ${URL_BASE} (${e.message}); start it with: npm run dev`); process.exit(2); }
  mkdirSync(OUT, { recursive: true });
  const { ws, kill } = await launch(bin);
  let id = 0;
  const pending = new Map(), logs = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); }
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
  const shoot = async (name) => {
    await ev('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const file = join(OUT, `${TAG}${name}.png`);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    const st = await ev('window.__fly && JSON.stringify(window.__fly.stats())').catch(() => '');
    console.log(`${stamp()} shot ${name.padEnd(8)} -> ${file}  ${st || ''}`);
  };
  const settle = async (ms = 20000) => {
    await sleep(600);
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const p = await ev('JSON.stringify(window.__fly.stats().progress)').then(JSON.parse).catch(() => null);
      if (p && p.pending === 0) break;
      await sleep(300);
    }
    await sleep(900);
  };
  let ok = true;
  try {
    await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: DPR, mobile: false });
    // a real controller paired with this machine is visible to headless Chrome too (someone may be playing): without
    // --pad every test runs with no pad at all, so nobody's button presses leak into the frames
    if (PAD || PADFLOW) await send('Page.addScriptToEvaluateOnNewDocument', { source: STUB(PAD_IDS[PAD || 'dualsense'] || PAD) });
    else await send('Page.addScriptToEvaluateOnNewDocument', { source: 'navigator.getGamepads = () => [null, null, null, null];' });
    await send('Page.navigate', { url: URL_BASE });
    console.log(`${stamp()} loading ${URL_BASE}`);
    const tb = await waitFor("window.__fly && window.__fly.state === 'start'", 60000, 'the start screen');
    console.log(`${stamp()} start screen after ${tb.toFixed(1)} s`);
    if (SHOTS.includes('start')) { await sleep(1500); await shoot('start'); }
    // a press is held for at least two rendered frames (the page polls the pad once per frame), then released for two
    const frames = (n) => ev(`new Promise(r => { let k = ${n}; const f = () => (--k <= 0 ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
    const press = async (b, hold = 140, settle = 240) => { await ev(`window.__pad.set(${B[b]}, true), true`); await frames(2); await sleep(hold); await ev(`window.__pad.set(${B[b]}, false), true`); await frames(2); await sleep(settle); };
    const nav = () => ev('JSON.stringify(window.__fly.nav())');
    const pad = () => ev('JSON.stringify(window.__fly.pad())');
    const focusedText = () => ev("(document.querySelector('.nav-focus') || {}).textContent || ''");
    if (PADFLOW) {
      await press('circle'); await sleep(400);
      console.log(`${stamp()} pad ${await pad()}`);
      console.log(`${stamp()} sound hint "${await ev("document.getElementById('sound-hint').textContent")}", audio running ${await ev('window.__fly.app.audio.running')}`);
      await shoot('pad-start');
      // the on-screen keyboard: the search field is the primary item, ✕ opens the keyboard
      await press('cross'); await sleep(300);
      console.log(`${stamp()} osk open: ${await nav()}  focus "${await focusedText()}"`);
      await press('right'); await press('right'); await press('right');
      console.log(`${stamp()} after 3 x right: "${await focusedText()}"`);
      const type = async (ch) => { await ev(`window.__fly.app.nav.focus([...document.querySelectorAll('#osk .key')].find(k => k.dataset.key === ${JSON.stringify(ch)})), true`); await press('cross', 60, 120); };
      for (const ch of 'ROME') await type(ch);
      await shoot('pad-osk');
      console.log(`${stamp()} typed: "${await ev("document.getElementById('q').value")}"`);
      await press('circle'); await sleep(300);
      console.log(`${stamp()} osk closed: ${await nav()}`);
      // down through the page to the Paris chip, ✕ flies there
      let guard = 0;
      await press('down', 80, 160);
      while (!/^Paris$/.test((await focusedText()).trim()) && guard++ < 12) await press('right', 80, 140);
      // the time-of-day row sits between the search field and the chips now: the pad can stop on it
      if (!/^Paris$/.test((await focusedText()).trim())) {
        console.log(`${stamp()} pad navigation stopped on "${(await focusedText()).trim()}"; focusing the Paris chip directly`);
        await ev("window.__fly.app.nav.focus([...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Paris')), true");
      }
      console.log(`${stamp()} focused "${(await focusedText()).trim()}" after ${guard} presses`);
      await shoot('pad-chip');
      await press('cross');
      const tl = await waitFor("window.__fly.state === 'fly'", 90000, 'the world to load (pad)');
      console.log(`${stamp()} flying after ${tl.toFixed(1)} s`);
      await sleep(1500);
      console.log(`${stamp()} hud hint "${(await ev("document.getElementById('hud-hint').textContent")).slice(0, 70)}…"`);
      // flight from the pad: L2 lever to the burner, stick roll, R stick look, △ view, D-pad up hold
      await ev(`window.__pad.set(${B.l2}, true, 0.95), true`); await sleep(1500);
      console.log(`${stamp()} L2 0.95 -> ${await pad()}`);
      await ev('window.__pad.axis(0, 0.8), true'); await sleep(900);
      console.log(`${stamp()} stick right 0.8 -> bank ${await ev('Math.round(window.__fly.app.flight.bank * 57.3)')} deg`);
      await ev('window.__pad.axis(0, 0), window.__pad.axis(2, 0.7), true'); await sleep(700);
      await shoot('pad-look');
      console.log(`${stamp()} R stick 0.7 -> look ${await ev('window.__fly.app.ctl.lookYaw.toFixed(2)')}`);
      await ev('window.__pad.axis(2, 0), true');
      await press('up'); console.log(`${stamp()} D-pad up -> ${await pad()}`);
      await ev(`window.__pad.set(${B.l2}, false), true`); await sleep(500);
      console.log(`${stamp()} L2 released with hold -> throttle ${await ev('window.__fly.app.throttle.toFixed(2)')}`);
      await press('triangle', 90, 400); console.log(`${stamp()} △ -> view ${await ev('window.__fly.app.chase.view')}`);
      await shoot('pad-view');
      await press('triangle', 90, 300); await press('triangle', 90, 300);
      console.log(`${stamp()} rumble effects played: ${await ev('window.__pad.rumbles || 0')}`);
      await shoot('pad-fly');
      // Options = menu; D-pad through it; Controls; ○ back; Fly somewhere else
      await press('options', 90, 400);
      console.log(`${stamp()} options -> ${await nav()} paused ${await ev('window.__fly.app.paused')}`);
      await shoot('pad-menu');
      for (let i = 0; i < 2; i++) { await press('down'); console.log(`${stamp()} down -> "${(await focusedText()).trim()}" fps ${await ev('window.__fly.stats().maxFrameMs')}ms max`); }
      await press('cross', 90, 400); console.log(`${stamp()} ✕ -> ${await nav()}`);
      await shoot('pad-controls');
      await press('circle', 90, 400); console.log(`${stamp()} ○ -> ${await nav()}`);
      await press('up'); console.log(`${stamp()} focus "${(await focusedText()).trim()}"`);
      await press('cross', 90, 1200); console.log(`${stamp()} ✕ -> state ${await ev('window.__fly.state')} ${await nav()}`);
      await shoot('pad-back');
    }
    if (PLACE || SEARCH) {
      if (SEARCH) {
        await ev(`(() => { const q = document.getElementById('q'); q.value = ${JSON.stringify(SEARCH)}; document.getElementById('search').requestSubmit(); })()`);
        await sleep(2500);
        if (SHOTS.includes('results')) await shoot('results');
        await ev("(() => { const li = document.querySelector('#results li'); if (li) li.click(); })()");
      } else await ev(`window.__fly.go(${PLACE.trim().startsWith('{') ? PLACE : JSON.stringify(PLACE)})`);
      const tl = await waitFor("window.__fly.state === 'fly'", 90000, 'the world to load');
      console.log(`${stamp()} flying after ${tl.toFixed(1)} s  ${await ev('JSON.stringify(window.__fly.stats())')}`);
      await ev('window.__fly.hold(true)');
      await settle();
      const times = (opt('--times', '') || '').split(',').filter(Boolean);
      for (const t of times.length ? times : ['']) {
        const sfx = t ? `-${t}` : '';
        if (t) { await ev(`window.__fly.time(${JSON.stringify(t)})`); await ev('window.__fly.pose({ along: 0, agl: 600 })'); await sleep(900); }
        if (SHOTS.includes('spawn')) { if (t) await settle(); await shoot('spawn' + sfx); }
        if (SHOTS.includes('ahead')) { await ev('JSON.stringify(window.__fly.pose({ along: 2600, agl: 600 }))'); await settle(); await shoot('ahead' + sfx); }
        if (SHOTS.includes('high')) { await ev('JSON.stringify(window.__fly.pose({ along: 1200, agl: 1500, pitch: -14 }))'); await settle(); await shoot('high' + sfx); }
        if (SHOTS.includes('low')) { await ev('JSON.stringify(window.__fly.pose({ along: 3300, agl: 110, pitch: -3 }))'); await settle(); await shoot('low' + sfx); }
        if (SHOTS.includes('names')) {
          const np = opt('--names-pose', '{"along":3500,"agl":300,"pitch":-12}');
          await ev(`JSON.stringify(window.__fly.pose(${np}))`); await settle(); await sleep(2500);
          console.log(`${stamp()} names -> ${await ev('window.__fly.names()')}`);
          await shoot('names' + sfx);
        }
        if (opt('--look', null)) {
          // a fixed viewpoint for before / after comparisons: the jet `dist` m from a lat / lon, heading at it (__fly.lookAt);
          // --pre runs an expression first (e.g. 'window.__fly.card(false)')
          if (opt('--pre', null)) await ev(`${opt('--pre', null)}, true`);
          await ev(`JSON.stringify(window.__fly.lookAt(${opt('--look', null)}))`); await settle(); await sleep(1500);
          if (args.includes('--labels')) console.log(`${stamp()} labels -> ${await ev("JSON.stringify(window.__fly.labels().shown.map((s) => `${s.name} (${s.cls}, top ${s.top} m) ${s.dist} @${s.x},${s.y}`))")}`);
          if (opt('--eval', null)) console.log(`${stamp()} eval -> ${await ev(opt('--eval', null))}`);
          await shoot(opt('--name', 'look') + sfx);
        }
        if (SHOTS.includes('card')) {
          // the landmark card: the jet `dist` m from a lat / lon heading at it (__fly.lookAt), then either the approach
          // trigger or --card-pick NAME (a label picked by name); shot once the card, Wikipedia and its image are in
          const cp = opt('--card', '{"lat":48.8584,"lon":2.2945,"dist":1800,"agl":260,"from":135}');
          const pick = opt('--card-pick', null);
          await ev('window.__fly.card("reset"), true');
          await ev(`JSON.stringify(window.__fly.lookAt(${cp}))`); await settle();
          const t0 = Date.now();
          let c = null;
          const mine = (x) => x && x.shown && (!pick || x.card.name.toLowerCase().includes(pick.toLowerCase()));
          while (Date.now() - t0 < 40000) {
            if (pick && !mine(c)) await ev(`window.__fly.card(${JSON.stringify(pick)}), true`);
            c = await ev('JSON.stringify(window.__fly.card())').then(JSON.parse);
            if (mine(c) && c.card.wiki !== 'pending' && c.card.img !== 'loading') break;
            await sleep(500);
          }
          await sleep(1200);
          console.log(`${stamp()} card -> ${JSON.stringify(await ev('JSON.stringify(window.__fly.card())').then(JSON.parse))}`);
          console.log(`${stamp()} labels on screen -> ${await ev("JSON.stringify(window.__fly.labels().shown.map((s) => `${s.name} ${s.dist} @${s.x},${s.y}`))")}`);
          await shoot('card' + sfx);
          if (args.includes('--card-cycle')) {
            // Tab, Tab, Shift+Tab from the keyboard (and Create from the pad with --pad): the flight runs for the press
            const brief = "(() => { const c = window.__fly.card(); return JSON.stringify({ shown: c.shown, mode: c.mode, name: c.card && c.card.name, hint: document.querySelector('.lc-next').textContent, sel: [...document.querySelectorAll('.lm.sel .lm-name')].map((e) => e.textContent) }); })()";
            const tab = async (shift) => {
              await ev('window.__fly.hold(false), true');
              await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab', key: 'Tab', shiftKey: ${shift} })), true`);
              await frames(3);
              await ev(`window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Tab', key: 'Tab', shiftKey: ${shift} })), window.__fly.hold(true), true`);
              await sleep(300);
            };
            await tab(false); console.log(`${stamp()} Tab -> ${await ev(brief)}`);
            await tab(false); console.log(`${stamp()} Tab -> ${await ev(brief)}`);
            await shoot('card-cycle' + sfx);
            await tab(true); console.log(`${stamp()} Shift+Tab -> ${await ev(brief)}`);
            if (PAD) {
              await ev('window.__fly.hold(false), true'); await press('create'); await ev('window.__fly.hold(true), true'); await sleep(300);
              console.log(`${stamp()} Create -> ${await ev(brief)}`);
            }
          }
          const flyS = Number(opt('--card-fly', 0));
          if (flyS > 0) {
            // the card in flight: from 3 km out, heading at the landmark; its state once a second
            await ev('window.__fly.card("reset"), true');
            await ev(`JSON.stringify(window.__fly.lookAt({ ...${cp}, dist: 3000 }))`);
            await ev('window.__fly.hold(false), true');
            const row = "(() => { const c = window.__fly.card(); return `${c.shown ? 'ON ' : 'off'} ${c.mode} t=${c.t} ${c.card ? c.card.name + ' ' + c.card.dist : ''}${c.pending ? ' pending ' + c.pending : ''}`; })()";
            for (let s = 1; s <= flyS; s++) { await sleep(1000); console.log(`${stamp()} fly ${String(s).padStart(2)} s -> ${await ev(row)}`); }
            await ev('window.__fly.hold(true), true');
          }
        }
        if (SHOTS.includes('sun')) { await ev('JSON.stringify(window.__fly.pose({ along: 2200, agl: 450, pitch: -4, heading: window.__fly.app.world.sunAzimuth }))'); await settle(); await shoot('sun' + sfx); }
      }
      if (POSE) {
        const r = await ev(`JSON.stringify(window.__fly.pose(${POSE}))`); console.log(`${stamp()} pose ${r}`);
        if (opt('--eval', null)) console.log(`${stamp()} eval -> ${await ev(opt('--eval', null))}`);
        await settle(); await shoot(opt('--name', 'custom'));
      }
      if (SHOTS.includes('menu')) {
        const key = (code) => ev(`window.dispatchEvent(new KeyboardEvent('keydown', { code: '${code}', key: '${code}' })), window.dispatchEvent(new KeyboardEvent('keyup', { code: '${code}', key: '${code}' })), true`);
        await ev('window.__fly.hold(false)'); await key('Escape'); await sleep(400); await shoot('menu');
        await ev("document.querySelector('#menu [data-open=credits]').click(), true"); await sleep(300); await shoot('credits');
        await ev("document.querySelector('#credits [data-close]').click(), document.querySelector('#menu [data-open=controls]').click(), true"); await sleep(300); await shoot('controls');
        await ev("document.querySelector('#controls [data-close]').click(), document.querySelector('#menu [data-act=elsewhere]').click(), true"); await sleep(1200); await shoot('elsewhere');
      }
      if (FPS_S > 0) {
        await ev('window.__fly.pose({ along: 0, agl: 600 })');
        await ev('window.__fly.hold(false)');
        const samples = [];
        const t0 = Date.now();
        const spikes = [];
        while (Date.now() - t0 < FPS_S * 1000) { await sleep(1000); const st = await ev('JSON.stringify(window.__fly.stats())').then(JSON.parse); samples.push(st.fps); spikes.push(st.maxFrameMs); }
        console.log(`${stamp()} fps samples ${samples.join(' ')}  -> mean ${(samples.reduce((a, b) => a + b, 0) / samples.length).toFixed(1)}; longest frame per 2 s window (ms): ${spikes.join(' ')}`);
        await shoot('fps-end');
      }
    }
  } catch (e) {
    ok = false;
    console.error(`${stamp()} ERROR ${e.stack || e}`);
    try { const shot = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${TAG}failure.png`), Buffer.from(shot.data, 'base64')); } catch { /* page gone */ }
  }
  const bad = logs.filter((l) => !/^\[(log|info|debug)\]/.test(l));
  console.log(`${stamp()} console: ${logs.length} entries, ${bad.length} warnings / errors`);
  for (const l of (args.includes('--verbose') ? logs : bad).slice(0, 60)) console.log('   ' + l.slice(0, 500));
  try { ws.close(); } catch { /* closed */ }
  kill();
  process.exit(ok && bad.length === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(2); });
