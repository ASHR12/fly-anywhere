#!/usr/bin/env node
// Engine audio check (Node >= 22, raw CDP like shoot.mjs): no audio before a gesture, a real mouse press starts it,
// the gain nodes follow the throttle (idle vs afterburner), the menu ducks the engine, the pause-menu Sound switch
// and Volume slider work by pad, a crash fires its one-shots, and nothing throws.
//
//   node tools/shoot-audio.mjs [--place Paris]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def; };
const URL_BASE = (process.env.FA_URL || opt('--url', 'http://127.0.0.1:5189/')).replace(/\/?$/, '/');
const OUT = resolve(opt('--out', join(ROOT, 'screenshots')));
const PLACE = opt('--place', 'Paris');
const WIDTH = 1600, HEIGHT = 900;
const STUB = `(() => {
  const buttons = Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 }));
  const pad = { id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: performance.now(), vibrationActuator: { playEffect: () => Promise.resolve('complete'), reset: () => Promise.resolve('complete') }, hapticActuators: [] };
  pad.set = (i, on, value) => { const b = buttons[i]; b.pressed = !!on; b.touched = !!on; b.value = on ? (value == null ? 1 : value) : 0; pad.timestamp = performance.now(); };
  window.__pad = pad;
  navigator.getGamepads = () => [pad, null, null, null];
})();`;
const B = { cross: 0, circle: 1, options: 9, down: 13, left: 14, right: 15 };
const CHROME = [process.env.FA_CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].filter(Boolean);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().slice(11, 19);
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.unref(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

async function launch(bin) {
  const port = await freePort();
  const profile = join('/tmp', `fa-chrome-audio-${process.pid}`);
  mkdirSync(profile, { recursive: true });
  const proc = spawn(bin, [
    '--headless=new', `--remote-debugging-port=${port}`, `--window-size=${WIDTH},${HEIGHT}`, '--hide-scrollbars',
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
  mkdirSync(OUT, { recursive: true });
  const { ws, kill } = await launch(bin);
  let id = 0;
  const pending = new Map(), logs = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); }
    else if (msg.method === 'Runtime.consoleAPICalled') logs.push(`[${msg.params.type}] ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    else if (msg.method === 'Runtime.exceptionThrown') { const d = msg.params.exceptionDetails; logs.push(`[exception] ${d.text} ${d.exception?.description || ''}`.trim()); }
    else if (msg.method === 'Log.entryAdded') logs.push(`[${msg.params.entry.level}] ${msg.params.entry.text}`);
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
  const frames = (n) => ev(`new Promise(r => { let k = ${n}; const f = () => (--k <= 0 ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
  const press = async (b) => { await ev(`window.__pad.set(${B[b]}, true), true`); await frames(2); await sleep(140); await ev(`window.__pad.set(${B[b]}, false), true`); await frames(2); await sleep(260); };
  const key = async (k, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk }); await sleep(60); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); await sleep(300); };
  const shoot = async (name) => { await frames(2); const s = await send('Page.captureScreenshot', { format: 'png' }); const f = join(OUT, `snd-${name}.png`); writeFileSync(f, Buffer.from(s.data, 'base64')); console.log(`${stamp()} shot ${f}`); };
  const A = () => ev('JSON.stringify(window.__fly.audio())').then(JSON.parse);
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
  const fmt = (L) => `master ${L.master} presence ${L.presence} whine ${L.whine} (${L.whineHz} Hz) rumble ${L.rumble} (LP ${L.rumbleLP}) burner ${L.burner} tone ${L.burnerTone} wind ${L.wind} buffet ${L.buffet} | rms engine ${L.meterEngine} master ${L.meterMaster}`;
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    await send('Page.navigate', { url: URL_BASE });
    await waitFor("window.__fly && window.__fly.state === 'start'", 60000, 'the start screen');
    await sleep(800);
    let L = await A();
    check('no audio context before a gesture', L.ready === false, `hint: "${L.hint}"`);
    await shoot('start-hint');
    // a real (trusted) mouse press on the empty right side of the start screen
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1300, y: 420, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1300, y: 420, button: 'left', clickCount: 1 });
    await sleep(2500);
    L = await A();
    check('first click starts the context', L.ready && L.state === 'running', `state ${L.state}, hint "${L.hint}"`);
    check('start screen: display jet idling, engine ducked', L.presence < 0.4 && L.whine > 0.001 && L.rumble > 0.02 && L.burner < 0.005, fmt(L));
    check('master follows the volume setting', Math.abs(L.master - 0.63 * L.volumeSetting) < 0.03, `master ${L.master}, volume ${L.volumeSetting}`);

    await ev(`window.__fly.go(${JSON.stringify(PLACE)}), true`);
    await waitFor("window.__fly.state === 'fly'", 90000, `${PLACE} to load`);
    await ev('window.__fly.pose({ along: 0, agl: 900, throttle: 0.3, speed: 300 }), true');
    await sleep(4500);
    const low = await A();
    console.log(`  throttle 0.30: ${fmt(low)}`);
    check('flying: engine at full presence', low.presence > 0.9, `presence ${low.presence}`);
    check('below the detent: no afterburner', low.burner < 0.01 && low.burnerTone < 0.005, `burner ${low.burner}`);
    await ev('window.__fly.pose({ along: 0, agl: 900, throttle: 1.0, speed: 300 }), true');
    await sleep(900);
    const swell = await A();
    await sleep(4000);
    const high = await A();
    console.log(`  throttle 1.00: ${fmt(high)}  (swell right after the advance: ${swell.swell})`);
    check('rumble and whine rise with the throttle', high.rumble > low.rumble * 1.3 && high.whineHz > low.whineHz + 200, `rumble ${low.rumble} -> ${high.rumble}, whine ${low.whineHz} -> ${high.whineHz} Hz`);
    check('afterburner growl opens past the detent', high.burner > 0.2 && high.burnerTone > 0.06, `burner ${high.burner}, tone ${high.burnerTone}`);
    check('throttle swell on the advance', swell.swell > 0.2, `swell ${swell.swell}`);
    check('engine bus is audible (analyser RMS)', high.meterEngine > low.meterEngine && high.meterEngine > 0.01, `rms ${low.meterEngine} -> ${high.meterEngine}`);
    check('wind grows with airspeed', high.windTarget > low.windTarget, `wind ${low.windTarget} -> ${high.windTarget} (${JSON.parse(await ev('JSON.stringify(window.__fly.stats().speedKt)'))} kt)`);

    // ~20 s of free flight with throttle changes made as a player does (Shift / Ctrl held): the engine tracks each
    const setThrottle = async (target) => {
      const cur = await ev('window.__fly.app.throttle');
      if (Math.abs(cur - target) < 0.02) return cur;
      const up = target > cur;
      const k = up ? { key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 } : { key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17 };
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k });
      const t0 = Date.now();
      while (Date.now() - t0 < 4000) {
        const v = await ev('window.__fly.app.throttle');
        if (up ? v >= target - 0.01 : v <= target + 0.01) break;
        await sleep(12);
      }
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
      return ev('window.__fly.app.throttle');
    };
    await ev('window.__fly.pose({ along: 0, agl: 900, throttle: 0.6, speed: 350 }), true');
    const legs = [];
    for (const thr of [0.5, 0.95, 0.35, 0.75]) {
      const got = await setThrottle(thr);
      await sleep(5000);
      const L2 = await A(), st = JSON.parse(await ev('JSON.stringify(window.__fly.stats())'));
      legs.push({ thr, rumble: L2.rumble, burner: L2.burner, whineHz: L2.whineHz, kt: st.speedKt, fps: st.fps, maxMs: st.maxFrameMs, state: st.state });
      console.log(`  leg throttle ${thr} (lever ${(+got).toFixed(2)}): rumble ${L2.rumble} burner ${L2.burner} whine ${L2.whineHz} Hz · ${st.speedKt} kt · ${st.fps} fps (max frame ${st.maxFrameMs} ms) · ${st.state}`);
    }
    const byThr = [...legs].sort((a, b) => a.thr - b.thr);
    check('20 s flight: rumble follows each throttle setting', byThr.every((l, i) => i === 0 || l.rumble > byThr[i - 1].rumble) && legs.every((l) => l.state === 'fly'), byThr.map((l) => `${l.thr}:${l.rumble}`).join(' '));
    check('20 s flight: afterburner only on the 0.95 leg', legs.every((l) => (l.thr > 0.85 ? l.burner > 0.2 : l.burner < 0.01)), legs.map((l) => `${l.thr}:${l.burner}`).join(' '));

    // the pause menu by pad: engine ducked, Sound switch and Volume slider reachable and working
    await press('options'); await sleep(700);
    L = await A();
    check('menu ducks the engine and fades the wind', L.presence < 0.4 && L.wind < high.wind, `presence ${L.presence}, wind ${L.wind}`);
    const toFocus = async (idWanted) => {
      for (let i = 0; i < 14; i++) {
        if (await ev(`(document.querySelector('.nav-focus') || {}).id === ${JSON.stringify(idWanted)}`)) return true;
        await press('down');
      }
      return false;
    };
    check('pad reaches the Sound switch', await toFocus('sound-toggle'));
    await press('cross'); await sleep(1200);
    L = await A();
    check('Sound off mutes and is remembered', L.master < 0.01 && L.soundOn === false && (await ev("localStorage.getItem('fly-anywhere.sound')")) === '0', `master ${L.master}`);
    await shoot('menu-sound-off');
    await press('cross'); await sleep(1200);
    L = await A();
    check('Sound back on', L.master > 0.3 && L.soundOn === true, `master ${L.master}`);
    check('pad reaches the Volume slider', await toFocus('volume-row'));
    const v0 = L.volumeSetting;
    await press('left'); await press('left'); await press('left'); await press('left'); await sleep(1200);
    L = await A();
    check('pad ◀ lowers the volume and the master follows', L.volumeSetting < v0 - 0.15 && Math.abs(L.master - 0.63 * L.volumeSetting) < 0.03 && Math.abs(parseFloat(await ev("localStorage.getItem('fly-anywhere.volume')")) - L.volumeSetting) < 1e-6, `volume ${v0} -> ${L.volumeSetting}, master ${L.master}`);
    await shoot('menu-volume');
    await press('right'); await press('right'); await press('right'); await press('right');
    await press('circle'); await sleep(900);
    L = await A();
    check('resume brings the engine back', L.presence > 0.9, `presence ${L.presence}`);

    // a crash: straight down into the ground
    const before = (await A()).sfxStats.played;
    await ev('window.__fly.pose({ along: 0, agl: 25, pitch: -40, throttle: 0.8 }), true');
    await waitFor('!!window.__fly.app.crash', 8000, 'the crash');
    await sleep(500);
    L = await A();
    check('crash fires the crunch + boom with debris', L.sfxStats.played >= before + 2 && L.voices >= 1, `played ${before} -> ${L.sfxStats.played}, voices ${L.voices}, engine ${L.rumble}`);
    await sleep(2500);
    L = await A();
    check('respawn relights the engine', !(await ev('!!window.__fly.app.crash')) && L.rumble > 0.05, `rumble ${L.rumble}`);
  } catch (e) {
    check(`run: ${e.message}`, false);
  } finally {
    const bad = logs.filter((l) => /error|exception/i.test(l));
    check('no exceptions / errors in the console', bad.length === 0, `${logs.length} console lines`);
    for (const l of logs.filter((x) => /error|exception|warn/i.test(x)).slice(0, 12)) console.log(`    ${l}`);
    kill();
  }
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`${stamp()} ${checks.length - failed}/${checks.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
main();
