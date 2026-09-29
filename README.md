# Fly Anywhere

**Type a place, fly an F-35 over it.** Fly Anywhere is a browser flight game over Google's Photorealistic 3D Tiles:
real 3D cities, terrain and landmarks streamed as you fly, OpenStreetMap road names on the ground, and a procedural
F-35 you fly with a keyboard, a gamepad or a DualSense.

![The F-35 over Rio de Janeiro, Sugarloaf Mountain on the right](docs/rio-de-janeiro.jpg)

| | |
| --- | --- |
| ![Midtown Manhattan, Central Park behind](docs/manhattan.jpg) | ![Paris, over the Rue de Rivoli](docs/paris.jpg) |

A short trailer is coming soon.

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Setup](#setup)
- [Controls](#controls)
- [Costs](#costs)
- [Coverage](#coverage)
- [Google Maps Platform terms and attribution](#google-maps-platform-terms-and-attribution)
- [Development](#development)
- [Credits](#credits)
- [Disclaimer](#disclaimer)
- [Licence](#licence)

## Features

- **Fly anywhere on Earth.** Search any place (or pick an example: Dubai, New York, Paris, Tokyo, Rio de Janeiro, the
  Swiss Alps, the Grand Canyon); recent places are remembered.
- **Real 3D cities in 55 countries and regions**, from Google Photorealistic 3D Tiles: buildings, bridges, trees and
  mountains, streamed as you fly, sharpening as finer tiles arrive.
- **Satellite photos everywhere else.** Where Google has no 3D (India, the UAE and China, for example), you fly over
  real satellite photos draped on the terrain. The game says so clearly before you fly ("Flat photos only · Google
  has no 3D buildings in India yet") and again when you arrive. It also notices areas without 3D (often rural) inside
  covered countries.
- **Four views:** chase, close chase, cockpit and **top-down**. Top-down looks straight down with the heading up, like
  a live map, and zooms from 40 to 600 m over the jet (90 m by default, remembered).
- **Road names** along the major roads when you fly low, and a location line ("Over Rue de Rivoli · Quartier des
  Halles") under the place name, from OpenStreetMap. Switch them off in the pause menu.
- **50 to 700 knots, the throttle decides:** from a slow sightseeing pass at idle to full afterburner (a detent at
  85 % throttle is 560 kt, full burner 700 kt). Arcade flight: bank to turn, no stall, no landing. Crash and you're
  put back in the air.
- **Safe start:** every flight begins 1,000 ft over the ground, 1.2 km from the place and heading at it, or higher
  when towers or ridges stand ahead.
- **Controllers:** keyboard and mouse, or any standard gamepad with PlayStation or Xbox button glyphs, switched live.
  Every screen works from the pad alone, including an on-screen keyboard for the search box.
- **DualSense haptics:** on pads that support it, rumble that grows with the throttle and afterburner and a strong
  pulse when you crash; on a DualSense connected over WebHID also the lightbar (cyan in flight, amber below 300 ft,
  red on a crash), an adaptive-trigger step at the afterburner detent on L2 and airbrake resistance on R2.
- **Sound:** a synthesised engine and afterburner, wind and crash effects (no audio files). It starts with your first
  key or button press; Sound and Volume are in the pause menu.

## How it works

- The world is Google's **Photorealistic 3D Tiles** (Google Maps Platform, Map Tiles API), rendered with
  [three.js](https://threejs.org) and [3d-tiles-renderer](https://github.com/NASA-AMMOS/3DTilesRendererJS) (Draco
  mesh decompression, tile fading, ray casts against the loaded tiles for the ground, the radar altitude and crashes).
- **Your Google key never reaches the browser.** The page only talks to its own local server, which runs on your
  machine. The tile gate (`server/gate.mjs`) passes on only the tile paths the game needs, with only the expected
  parameters, strips any client-sent key and cookies, refuses requests from other sites, caps the number of 3D
  sessions per server run, and adds your key as the `X-Goog-Api-Key` header on the way out to `tile.googleapis.com`.
  Only the server reads the key (from `.env.local` or the environment); it is in no page, bundle, URL, browser cache
  or log.
- **The server speaks HTTP/2** (`server/serve.mjs`, `npm run serve`, on `https://127.0.0.1:5188`): one browser
  connection carries every tile download at once, and the server forwards them to Google over one multiplexed HTTP/2
  connection. Browsers only use HTTP/2 over TLS, so on its first start the server makes a self-signed certificate for
  `localhost` and `127.0.0.1` in `.certs/` (git-ignored) with OpenSSL.
- **Road names** come from [OpenFreeMap](https://openfreemap.org)'s vector tiles (OpenStreetMap data,
  [OpenMapTiles](https://openmaptiles.org/) schema), fetched through the same server, decoded in a web worker and
  placed on Google's terrain. Only the names are drawn, never map geometry.
- **Place search** asks [Nominatim](https://nominatim.openstreetmap.org), with [Photon](https://photon.komoot.io) as
  the fallback, from the browser: only when you submit a search, at most once a second, cached.
- **The F-35** is built entirely in code (no model files), a stylised procedural approximation; it, the flight model
  and the controller layer come from the author's game *Lightning Sortie*.

## Requirements

- **Node.js 22.12 or newer** (`engines` in `package.json`; the current LTS is a good choice).
- **Chrome or Edge** (recommended). The DualSense extras use WebHID, which only Chromium browsers have. A reasonably
  modern GPU helps: the view renders at your screen's full resolution and steps down if the frame rate drops
  (Quality on the start screen: Balanced; Sharpest never steps down and loads finer tiles, which costs frame rate,
  memory and a little loading time but no extra Google charges). The render scale shows beside the FPS number.
- **OpenSSL** on your `PATH`, used once to make the local certificate (it comes with macOS and most Linux systems).
- **A Google Cloud account with billing enabled**, for your own Map Tiles API key (see [Costs](#costs)).
- A gamepad is optional.

## Setup

1. **Clone and install:**

   ```sh
   git clone https://github.com/ASHR12/fly-anywhere.git
   cd fly-anywhere
   npm install
   ```

2. **Create a Google Cloud project with billing.** In the [Google Cloud console](https://console.cloud.google.com/),
   create a project and link a billing account to it (Google Maps Platform needs billing, even within the free
   usage).
3. **Enable the Map Tiles API:** APIs & Services > Library > "Map Tiles API" > Enable.
4. **Create an API key and restrict it:** APIs & Services > Credentials > Create credentials > API key. Edit the key
   and, under API restrictions, choose **Restrict key** and select only the **Map Tiles API**. (The key is used by
   your local server, not by a web page, so website restrictions don't apply; an IP address restriction works if
   your public IP is fixed.)
5. **Set a daily quota:** on the Map Tiles API's Quotas page, lower the per-day limits to what you are happy to pay
   for. A budget alert (Billing > Budgets & alerts) is a good idea too.
6. **Add your key:**

   ```sh
   cp .env.example .env.local
   chmod 600 .env.local
   ```

   Open `.env.local` and paste your key after `GOOGLE_MAPS_KEY=`. The file is git-ignored; never commit it. The
   variable has no `VITE_` prefix on purpose: Vite only puts `VITE_` variables into the bundle, so this one stays on
   the server. `GOOGLE_MAPS_KEY` set in the process environment wins over the file. Restart the server after
   changing it.

7. **Build and start the server:**

   ```sh
   npm run build
   npm run serve
   ```

8. **Open <https://127.0.0.1:5188/>** and accept the local certificate once (in Chrome: Advanced > Proceed to
   127.0.0.1). `http://127.0.0.1:5188/` redirects to `https://`.

Without a key, the start screen says so and nothing is requested from Google. If Google refuses the session or tiles
(quota, access or network, after a retry), the game shows "Fly Anywhere is taking a break" and makes no further
requests until you reload.

Tip: add `?dpr=1` to the URL to render at CSS resolution on a slow GPU.

## Controls

The same table is in the game (pause menu > Controls). Controller buttons use PlayStation names.

| Action | Keyboard / mouse | Controller |
| --- | --- | --- |
| Pitch / roll | W S or ↑ ↓ (S pulls the nose up), A D or ← → | Left stick (pull back = nose up) |
| Bank | Roll input banks the jet up to 80° and it turns; the wings level when you let go (no continuous roll) | Left stick |
| Rudder | Q / E | L1 / R1 |
| Throttle | Shift / Ctrl, T holds it | L2 is the lever (afterburner past the 85 % step), D-pad ↑ holds it |
| Airbrake | Z (hold) | R2 |
| Look around | Mouse drag | Right stick (springs back), D-pad ↓ recentres |
| Camera view: chase, close chase, cockpit, top-down | V | △ tap (hold: HUD on / off) |
| Top-down zoom (40 to 600 m over the jet) | Mouse wheel, [ closer, ] farther | Right stick ↑ closer, ↓ farther |
| Gear, flaps | G, L | ✕, □ |
| Brightness | − / = | D-pad ← → |
| Pause menu | Esc | Options |
| Menus | ↑ ↓ ← →, Tab, Enter, Esc | D-pad or left stick, ✕ select, ○ back |

On an Xbox pad: ✕ is A, ○ is B, □ is X, △ is Y, L1 / R1 are LB / RB, L2 / R2 are LT / RT and Options is Menu. The
stick has an 8 % deadzone and a 0.3 expo curve. To use the DualSense lightbar and adaptive triggers, click the
controller chip on the start screen (or its entry in the pause menu) once and allow the WebHID prompt.

## Costs

You use your own Google Maps Platform key, so Google bills your Cloud account. Check
[Google's pricing](https://mapsplatform.google.com/pricing/) and
[Map Tiles API usage and billing](https://developers.google.com/maps/documentation/tile/usage-and-billing) for the
current rates.

- **Photorealistic 3D Tiles** are billed per root tileset request, a "session". At the time of writing the first
  1,000 a month are free and after that Google charges per 1,000. Fly Anywhere opens **one session per page load**
  and reuses it for every place you fly to ("Fly somewhere else"); a reload opens a new one. As a safety net against
  reload loops, the local server refuses more than 200 sessions per run.
- **Set quotas.** Your daily quota on the key is the real budget cap; add a budget alert as well.
- **The 2D satellite overlay is off by default** (`GOOGLE_2D_TILE_CAP=0`). In countries without Google 3D, the game can
  lay Google's 2D satellite tiles (the Maps app's photos) over the terrain instead of the 3D service's own photos. It
  is off because it adds a second, per-tile bill: about 2,000 tiles when a flight opens over a new place and then 420
  to 520 a minute at 100 to 150 kt, about 7,000 for a 10-minute flight (at the time of writing the first 100,000 a
  month are free, then $0.60 per 1,000). In our tests it was usually the same imagery the 3D tiles already show. To
  try it, set `GOOGLE_2D_TILE_CAP` in `.env.local` to the most tiles you'll allow per server run (for example
  `30000`); past the cap the overlay stops and the game goes on. `?no2d` in the URL turns it off for one page load.
- Road names (OpenFreeMap) and place search (Nominatim, Photon) are free community services. Please keep to their
  usage policies.

## Coverage

Google has Photorealistic 3D in **55 countries and regions** (the "Map Tiles 2D / 3D" column of
[Google's coverage table](https://developers.google.com/maps/coverage), as of September 2026; the list the game uses
is in `src/google/coverage.js`):

Albania, Argentina, Australia, Austria, the Bahamas, Belgium, Bosnia and Herzegovina, Brazil, Bulgaria, Canada,
Chile, Croatia, Czechia, Denmark, Estonia, Finland, France, French Polynesia, Germany, Greece, Hong Kong, Hungary,
Ireland, Italy, Japan, Kosovo, Latvia, Lithuania, Luxembourg, Malaysia, Malta, Mexico, Montenegro, the Netherlands,
New Zealand, North Macedonia, Norway, the Philippines, Poland, Portugal, Puerto Rico, Romania, San Marino, Serbia,
Singapore, Slovakia, Slovenia, South Africa, Spain, Sweden, Switzerland, Taiwan, Tunisia, the United Kingdom and the
United States.

Everywhere else (India, the UAE, China, Russia, Indonesia, Saudi Arabia, Egypt, Turkey, South Korea, ...) Google's 3D
tiles are flat satellite photos on the terrain: you can still fly there, but buildings look flat, and the game tells
you so before you fly and on arrival. The top-down view (V, or △ on a pad) reads best there, and the arrival note
suggests it. Even inside covered countries some areas have no 3D; the game checks the tiles around the place and says
so on arrival.

## Google Maps Platform terms and attribution

With your own key you are the Google Maps Platform customer, so the
[Google Maps Platform Terms of Service](https://cloud.google.com/maps-platform/terms) and the
[Map Tiles API policies](https://developers.google.com/maps/documentation/tile/policies) apply to you. Please read
them; in short, as this project understands them:

- **Attribution stays on screen.** The Google Maps logo is shown bottom left whenever Google's tiles are, with the
  copyright lines of the data providers of the visible tiles beside it. Don't hide or cover them. "© OpenStreetMap
  contributors" is shown bottom right while road names are.
- **No caching or extraction.** The game keeps tiles only in memory while you fly (and in the browser's normal HTTP
  cache, as Google's response headers allow). Don't change it to store, export or scrape tiles, meshes or imagery.
- **Videos:** Google's terms allow short promotional videos made with the 3D tiles, **at most 30 seconds, marked "for
  promotional purposes only"**, with the attribution visible. Check the current terms before you publish footage.
- **Don't expose these servers to the internet.** They listen on 127.0.0.1 only. To host the game publicly, run the
  same gate as an edge function (for example a Cloudflare Worker, which speaks HTTP/2 and HTTP/3 to browsers) with
  the key stored as a secret, per-visitor rate limits on sessions and tiles, and Google's daily quota as the hard cap;
  and read Google's terms for public apps, as well as the OpenStreetMap services' usage policies.

## Development

```sh
npm run dev          # http://127.0.0.1:5189/   Vite dev server with the same tile gate (HTTP/1.1: tiles load slower)
npm run build        # the app in dist/
npm run serve        # https://127.0.0.1:5188/  the built app over HTTP/2 (server/serve.mjs), the way to fly
npm run preview      # http://127.0.0.1:5187/   Vite's preview of dist/ (HTTP/1.1, for comparison)
npm run check        # a verification build into dist-check/ (leaves dist/ alone)
```

Where things are:

- `server/gate.mjs`: the tile gate (allowed paths, cross-site checks, session and 2D tile caps, the key);
  `server/serve.mjs`: the HTTP/2 + TLS app server; `vite.config.js`: the same gate in front of Vite's proxy.
- `src/google/`: the 3D tiles world (`PhotoWorld.js`), the sky and lighting (`Sky.js`), the 2D satellite overlay
  (`Satellite2D.js`) and the 3D coverage list (`coverage.js`).
- `src/earth/names/` and `src/ui/RoadNames.js`: the road names and the location line.
- `src/game/`: the arcade flight model, the cameras and the jet; `src/aircraft/`, `src/utils/`, `src/shaders/`: the
  procedural F-35; `src/input/`, `src/ui/MenuNav.js`: keyboard, gamepad, DualSense and menu navigation;
  `src/audio/`: the synthesised sound.
- `tools/`: test tools. `node tools/flight-check.mjs` prints the flight model's numbers (no browser, no Google). The
  others drive a headless Chrome over the DevTools Protocol against a running server (`FA_URL` sets the URL,
  `FA_CHROME` the Chrome binary): `shoot.mjs` (screenshots and smoke tests), `shoot-google.mjs` (load times, flights,
  road names, views and an audit of every request, including that no request carries the key), `sweep.mjs` (20 places
  around the world in one session, PASS / FAIL) and `shoot-audio.mjs` (the engine sound). They use real Google
  sessions, so they count towards your bill. `tools/harness-lock.sh` optionally limits them to two at a time.
- `?trailer` in the URL is a filming mode for trailers: no coordinates or frame rate on screen and larger
  attributions.

## Credits

- **3D world:** [Google Maps Platform](https://mapsplatform.google.com/) Photorealistic 3D Tiles (Map Tiles API);
  imagery and 3D data © Google and its data providers, credited on screen.
- **Road and area names:** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL), in the
  [OpenMapTiles](https://openmaptiles.org/) schema, vector tiles by [OpenFreeMap](https://openfreemap.org).
- **Place search:** [Nominatim](https://nominatim.openstreetmap.org) (OpenStreetMap Foundation) and
  [Photon](https://photon.komoot.io) by Komoot; place data © OpenStreetMap contributors (ODbL).
- **Software:** [three.js](https://threejs.org),
  [3d-tiles-renderer](https://github.com/NASA-AMMOS/3DTilesRendererJS), [Draco](https://google.github.io/draco/),
  [Vite](https://vite.dev), [ps5-controller-webhid](https://www.npmjs.com/package/ps5-controller-webhid) (built on
  [dualsense-ts](https://github.com/nsfm/dualsense-ts)).
- **Aircraft, flight model and controller layer:** from the author's game *Lightning Sortie*.

## Disclaimer

Fly Anywhere is an independent project. It is not affiliated with, sponsored by or endorsed by Google or Lockheed
Martin. F-35 is a trademark of its owner, and the other product names mentioned are trademarks of their owners. The
aircraft is a stylised procedural approximation built in code, not an accurate model of the real F-35, and the
flight model is an arcade one.

## Licence

Fly Anywhere's code is released under the [MIT License](LICENSE). Third-party software, the Google Maps logo, map data
and imagery are not covered by it and keep their own licences and terms: see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [`licenses/`](licenses/).
