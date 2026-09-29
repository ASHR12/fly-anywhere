#!/usr/bin/env node
// The world sweep: ONE page load (one Google root session) flies every place in tools/sweep-places.json in turn
// ('Fly somewhere else' between them) and checks each automatically: failed tile requests, the spawn's clearance over
// the tallest structure / terrain in the corridor ahead, the seconds until the view reaches full detail (no tile on
// screen coarser than the error target wants, tiles already at Google's finest level excepted) after the start, at
// 150 kt and on a low return, fps, crashes, 3D coverage (places without Google 3D data fly over the coarse globe and
// are reported as 'no 3D coverage', not as failures). One mid-flight shot per place, a PASS / FAIL table at the end
// (and screenshots/<tag>sweep.json).
//
//   tools/harness-lock.sh node tools/sweep.mjs [--url https://127.0.0.1:5188/] [--places file.json] [--tag sweep-]
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def; };
const child = spawn(process.execPath, [join(HERE, 'shoot-google.mjs'),
  '--url', opt('--url', 'https://127.0.0.1:5188/'), '--sweep', opt('--places', join(HERE, 'sweep-places.json')), '--tag', opt('--tag', 'sweep-'),
], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));
