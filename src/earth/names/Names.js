/**
 * Road and area names around the aircraft (data side). The names worker decodes each z14 tile's `transportation_name`
 * layer (simplified polylines + label anchors along them) and `place` layer; wider rings of z13 and z10 tiles add the
 * suburbs, towns and cities farther off. NameTiles puts every point into the world frame (metres, +X east, +Z south)
 * before it arrives here.
 *
 *   names.locate(x, z, dt)        -> names.here { road, roadCls, area, city } (hysteresis: no flicker between two
 *                                    roads or areas), about five times a second is plenty
 *   names.placeAt(x, z)           -> { area, city } of any point (no hysteresis; allocates, for occasional use)
 *   names.tiles                   -> Map of tile records { roads: [{ text, label, c, s, k, bb }], pts, anchors }
 *
 * Strings are made once per road / place when a tile arrives; the queries allocate nothing.
 */
const CLS_BONUS = [-25, 0, 12, 28, 42, 52, 60];      // metres of preference by road class (service .. motorway)
const ROAD_R = 150, ROAD_DROP = 190;                 // a road is "below" within 150 m, let go beyond 190 m
// area weights / reach by place class: [weight, max distance m]; the most specific nearby place wins
const AREA = { 2: [0.75, 1100], 3: [1.0, 1800], 4: [1.6, 4500], 5: [1.4, 3500], 6: [2.2, 7000] };
// a fixed point (a landmark) takes the nearest specific place: the quarter it stands in, not the larger suburb nearby
const AREA_AT = { 2: [1.0, 900], 3: [1.25, 1600], 4: [1.0, 3000], 5: [1.3, 3000], 6: [1.8, 6000] };

export class Names {
  constructor() {
    this.tiles = new Map();
    this.placeTiles = new Map();
    this.here = { road: '', roadCls: -1, area: '', city: '' };
    this._road = null; this._roadT = 0; this._pend = null;
    this._area = null; this._areaT = 0; this._pendArea = null;
  }

  clear() {
    this.tiles.clear(); this.placeTiles.clear();
    this._road = this._pend = this._area = this._pendArea = null;
    this.here.road = ''; this.here.roadCls = -1; this.here.area = ''; this.here.city = '';
  }

  /**
   * A z14 tile's names in world metres: pts (x, z per point), anchors (x, z, ux, uz, road per anchor), roads, places.
   * Each anchor also gets a height slot (NaN until a ray has found the surface there) for the road-name overlay.
   */
  setTile(key, d) {
    const pts = d.pts, anchors = d.anchors;
    const roads = d.roads.map((r) => {
      const hw = r.c >= 5;
      const text = hw && r.n && r.r ? `${r.n} (${r.r})` : r.n || r.r;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let j = r.s; j < r.s + r.k; j++) {
        const x = pts[j * 2], z = pts[j * 2 + 1];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      return { text, label: hw && r.r && (!r.n || r.n.length > 26) ? r.r : r.n || r.r, c: r.c, s: r.s, k: r.k, bb: [x0, z0, x1, z1], w: 0 };
    });
    const n = anchors.length / 5;
    this.tiles.set(key, { roads, pts, anchors, h: new Float32Array(n).fill(NaN), hFrom: new Float32Array(n), hTry: new Float32Array(n), hRays: new Uint8Array(n) });
    if (d.places && d.places.length) this.setPlaces(`14/${key}`, d.places);
  }

  dropTile(key) { this.tiles.delete(key); this.placeTiles.delete(`14/${key}`); }

  setPlaces(key, list) { this.placeTiles.set(key, list); }
  dropPlaces(key) { this.placeTiles.delete(key); }

  /** Update `here` for the ground point (x, z). `dt` = seconds since the last call. */
  locate(x, z, dt) {
    // ---- road: nearest named road by distance minus a class preference; the current one is re-measured by name
    let best = null, bestS = Infinity, curD = Infinity;
    const cur = this._road;
    for (const t of this.tiles.values()) {
      const P = t.pts;
      for (const r of t.roads) {
        const bb = r.bb;
        if (x < bb[0] - ROAD_DROP || x > bb[2] + ROAD_DROP || z < bb[1] - ROAD_DROP || z > bb[3] + ROAD_DROP) continue;
        let dmin = Infinity;
        for (let j = r.s; j < r.s + r.k - 1; j++) {
          const ax = P[j * 2], az = P[j * 2 + 1], bx = P[j * 2 + 2], bz = P[j * 2 + 3];
          const vx = bx - ax, vz = bz - az, l2 = vx * vx + vz * vz;
          let u = l2 > 0 ? ((x - ax) * vx + (z - az) * vz) / l2 : 0;
          u = u < 0 ? 0 : u > 1 ? 1 : u;
          const dx = ax + vx * u - x, dz = az + vz * u - z, d = dx * dx + dz * dz;
          if (d < dmin) dmin = d;
        }
        dmin = Math.sqrt(dmin);
        if (cur && r.text === cur.text && dmin < curD) curD = dmin;
        if (dmin > ROAD_R) continue;
        const sc = dmin - CLS_BONUS[r.c];
        if (sc < bestS) { bestS = sc; best = r; }
      }
    }
    if (cur && curD > ROAD_DROP) { this._road = null; this._pend = null; }
    if (!this._road) {
      if (best) { this._road = best; this._pend = null; }
    } else if (best && best.text !== this._road.text) {
      // switch only when the newcomer has been clearly better for half a second
      const curS = curD - CLS_BONUS[this._road.c];
      if (bestS < curS - 18) {
        if (this._pend !== best.text) { this._pend = best.text; this._roadT = 0; }
        this._roadT += dt;
        if (this._roadT > 0.5) { this._road = best; this._pend = null; }
      } else this._pend = null;
    } else this._pend = null;
    this.here.road = this._road ? this._road.text : '';
    this.here.roadCls = this._road ? this._road.c : -1;

    // ---- area (the most specific nearby place) and city (the nearest city, else town)
    let area = null, areaS = Infinity, curAreaS = Infinity, city = null, cityS = Infinity;
    const ca = this._area;
    for (const list of this.placeTiles.values()) {
      for (const p of list) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (p.c >= 6) {
          const s = p.c === 7 ? d / 3 : d;
          if ((p.c === 7 ? d < 45000 : d < 16000) && s < cityS) { cityS = s; city = p; }
        }
        const a = AREA[p.c];
        if (!a || d > a[1]) continue;
        const s = d / a[0];
        if (ca && p.n === ca.n && s < curAreaS) curAreaS = s;
        if (s < areaS) { areaS = s; area = p; }
      }
    }
    if (ca && curAreaS === Infinity) { this._area = null; this._pendArea = null; }
    if (!this._area) { if (area) this._area = area; }
    else if (area && area.n !== this._area.n) {
      if (areaS < curAreaS * 0.85) {
        if (this._pendArea !== area.n) { this._pendArea = area.n; this._areaT = 0; }
        this._areaT += dt;
        if (this._areaT > 1.0) { this._area = area; this._pendArea = null; }
      } else this._pendArea = null;
    }
    this.here.area = this._area ? this._area.n : '';
    this.here.city = city ? city.n : '';
    if (this.here.city === this.here.area) this.here.area = '';
    return this.here;
  }

  /** The area and city of any ground point (x, z), no hysteresis (a landmark's card): { area, city }, '' when unknown. */
  placeAt(x, z) {
    let area = null, areaS = Infinity, city = null, cityS = Infinity;
    for (const list of this.placeTiles.values()) {
      for (const p of list) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (p.c >= 6) {
          const s = p.c === 7 ? d / 3 : d;
          if ((p.c === 7 ? d < 45000 : d < 16000) && s < cityS) { cityS = s; city = p; }
        }
        const a = AREA_AT[p.c];
        if (!a || d > a[1]) continue;
        const s = d / a[0];
        if (s < areaS) { areaS = s; area = p; }
      }
    }
    const c = city ? city.n : '';
    return { area: area && area.n !== c ? area.n : '', city: c };
  }

  info() {
    let roads = 0, anchors = 0, places = 0;
    for (const t of this.tiles.values()) { roads += t.roads.length; anchors += t.anchors.length / 5; }
    for (const l of this.placeTiles.values()) places += l.length;
    return { tiles: this.tiles.size, placeTiles: this.placeTiles.size, roads, anchors, places, here: { ...this.here } };
  }
}
