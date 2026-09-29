# Third-party notices

Fly Anywhere's own code is released under the MIT License (see [LICENSE](LICENSE)). It uses and, in the built app,
ships the third-party software, assets, data and services listed here. **None of them is covered by Fly Anywhere's MIT
License**: each one keeps its own licence or terms, given below. Full licence texts that are too long to repeat here
are in [`licenses/`](licenses/).

| Component | Licence | In this repository | In the built app (`dist/`) |
| --- | --- | --- | --- |
| [three.js](https://threejs.org) 0.185.1 | MIT | no (npm) | yes |
| [3d-tiles-renderer](https://github.com/NASA-AMMOS/3DTilesRendererJS) 0.5.x | Apache-2.0 | no (npm) | yes |
| [Draco](https://github.com/google/draco) decoder builds | Apache-2.0 | yes, `public/draco/` | yes |
| [ps5-controller-webhid](https://github.com/ASHR12/ps5-controller-webhid) 0.1.x | MIT | no (npm) | yes |
| [dualsense-ts](https://github.com/nsfm/dualsense-ts) 6.x (used by ps5-controller-webhid) | LGPL-3.0 | no (npm) | yes |
| [@mapbox/vector-tile](https://github.com/mapbox/vector-tile-js) 2.x | BSD-3-Clause | no (npm) | yes (names worker) |
| [pbf](https://github.com/mapbox/pbf) 4.x | BSD-3-Clause | no (npm) | yes (names worker) |
| [@mapbox/point-geometry](https://github.com/mapbox/point-geometry) 1.x | ISC | no (npm) | yes (names worker) |
| [Vite](https://vite.dev) 8.x with [Rolldown](https://rolldown.rs) | MIT | no (npm, dev only) | small runtime helpers only |
| Google Maps logo (`public/google-maps-logo.svg`) | Google's attribution asset, not MIT | yes | yes |
| Google Maps Platform map data, imagery and 3D content | Google Maps Platform Terms of Service | no (streamed at run time) | no |
| Road and area names (OpenStreetMap via OpenFreeMap) | ODbL 1.0 (data) | no (streamed at run time) | no |
| Place search results (Nominatim, Photon) | ODbL 1.0 (data) | no (fetched at run time) | no |

The packages installed from npm come with their own licence files in `node_modules/`; `package-lock.json` lists every
installed package with its licence. Build-only packages that Vite installs (for example Lightning CSS, MPL-2.0) are
used on your machine at build time and are not part of the built app.

---

## Software

### three.js

- Version 0.185.1, <https://threejs.org>, <https://github.com/mrdoob/three.js>
- Used for all rendering; the app also uses its add-ons `DRACOLoader`, `RoomEnvironment` and `BufferGeometryUtils`.

```text
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### 3d-tiles-renderer (3DTilesRendererJS)

- Version 0.5.x, <https://github.com/NASA-AMMOS/3DTilesRendererJS>
- Streams and renders Google's Photorealistic 3D Tiles (`TilesRenderer` and its GLTF, tile compression, fade and image
  overlay plugins).
- Licensed under the Apache License, Version 2.0; full text in [`licenses/Apache-2.0.txt`](licenses/Apache-2.0.txt).

```text
Copyright 2020 California Institute of Technology

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### Draco 3D Data Compression (decoder)

- <https://github.com/google/draco>, <https://google.github.io/draco/>, a Google project.
- `public/draco/draco_decoder.js`, `public/draco/draco_decoder.wasm` and `public/draco/draco_wasm_wrapper.js` are the
  unmodified glTF-branch decoder builds that three.js 0.185.1 ships in `examples/jsm/libs/draco/gltf/`. They decode the
  Draco-compressed meshes in Google's 3D tiles. three.js's `DRACOLoader` also adds its own copies of the Draco decoder
  to the build output (`dist/assets/`).
- Licensed under the Apache License, Version 2.0; full text in [`licenses/Apache-2.0.txt`](licenses/Apache-2.0.txt).

```text
Copyright 2016 The Draco Authors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### ps5-controller-webhid

- Version 0.1.x, <https://github.com/ASHR12/ps5-controller-webhid>, <https://www.npmjs.com/package/ps5-controller-webhid>
- The DualSense connection over WebHID: lightbar, adaptive triggers, rumble.

```text
MIT License

Copyright (c) 2026 ps5-controller-webhid contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### dualsense-ts

- Version 6.x, by Nate Dube (nsfm) and contributors, <https://github.com/nsfm/dualsense-ts>
- A dependency of ps5-controller-webhid. It is **not** in this repository: npm installs it, and the build bundles it
  into the app's main JavaScript chunk.
- Licensed under the GNU Lesser General Public License, version 3 (LGPL-3.0). Full texts:
  [`licenses/LGPL-3.0.txt`](licenses/LGPL-3.0.txt) and the GNU GPL it builds on,
  [`licenses/GPL-3.0.txt`](licenses/GPL-3.0.txt).
- If you distribute a build of Fly Anywhere, you distribute dualsense-ts too, so follow the LGPL-3.0: keep this
  notice and the licence texts with it, point recipients to dualsense-ts's source (link above), and let them rebuild
  the app with a modified dualsense-ts. This repository's source and `npm install && npm run build` make that
  possible.

### @mapbox/vector-tile

- Version 2.x, <https://github.com/mapbox/vector-tile-js>. Decodes the road-name vector tiles in the names worker.

```text
Copyright (c) 2024, Mapbox

All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

    * Redistributions of source code must retain the above copyright notice,
      this list of conditions and the following disclaimer.
    * Redistributions in binary form must reproduce the above copyright notice,
      this list of conditions and the following disclaimer in the documentation
      and/or other materials provided with the distribution.
    * Neither the name of Mapbox nor the names of its contributors
      may be used to endorse or promote products derived from this software
      without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### pbf

- Version 4.x, <https://github.com/mapbox/pbf>. Protocol Buffers reader used by @mapbox/vector-tile.

```text
Copyright (c) 2024, Mapbox
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of pbf nor the names of its
  contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### @mapbox/point-geometry

- Version 1.x, <https://github.com/mapbox/point-geometry>. A dependency of @mapbox/vector-tile.

```text
Copyright (c) 2024, Mapbox

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### Vite and Rolldown (development only)

- Vite 8.x, <https://vite.dev>, MIT License, Copyright (c) 2019-present, VoidZero Inc. and Vite contributors. Rolldown,
  <https://rolldown.rs>, MIT License.
- The dev server and the build tool. They are not part of the app; the build output contains only small runtime
  helpers from them (MIT).

---

## Google Maps Platform

- **Google Maps logo.** `public/google-maps-logo.svg` is Google's attribution asset. It is included only so the app
  can show the attribution that Google Maps Platform requires, as Google's attribution guidelines describe. It is
  Google's trademark and is **not** covered by this project's MIT License; don't use it for anything else.
- **Map data, imagery and 3D content** (Photorealistic 3D Tiles, and 2D satellite tiles when that overlay is on):
  © Google and its data providers. They are streamed at run time with **your own** API key and are governed by the
  [Google Maps Platform Terms of Service](https://cloud.google.com/maps-platform/terms) and the
  [Map Tiles API policies](https://developers.google.com/maps/documentation/tile/policies). The copyright lines of the
  visible tiles are shown on screen next to the logo. None of this content is in the repository.

## Map data and services

- **Road and area names:** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the
  [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/). The vector tiles follow the
  [OpenMapTiles](https://openmaptiles.org/) schema (code BSD-3-Clause, design CC-BY 4.0, see
  [its licence](https://github.com/openmaptiles/openmaptiles/blob/master/LICENSE.md)) and are served by
  [OpenFreeMap](https://openfreemap.org). Only the names are drawn, over Google's imagery; "© OpenStreetMap
  contributors" is shown on screen while they are.
- **Place search:** [Nominatim](https://nominatim.openstreetmap.org) (OpenStreetMap Foundation), used under its
  [usage policy](https://operations.osmfoundation.org/policies/nominatim/), with [Photon](https://photon.komoot.io) by
  Komoot as the fallback. Results © OpenStreetMap contributors, ODbL 1.0.

## Trademarks

F-35 is a trademark of its owner, Lockheed Martin. Google and Google Maps are trademarks of Google LLC. PlayStation,
DualSense and PS5 are trademarks of Sony Interactive Entertainment. Xbox is a trademark of Microsoft. Fly Anywhere is
an independent project and is not affiliated with, sponsored by or endorsed by any of them. The aircraft is a
stylised, procedurally generated approximation built in code (from the author's game Lightning Sortie) and is covered
by this project's MIT License.
