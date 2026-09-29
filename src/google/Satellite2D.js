import { ImageOverlayPlugin, XYZTilesOverlay } from '3d-tiles-renderer/plugins';

/**
 * Google's 2D satellite photos (the Maps app's imagery) laid over the 3D service's terrain, only where Google has no 3D
 * buildings (coverage.js): still flat, newer where the Maps app has newer photos. The tiles come from this server's
 * /v1/2dtiles/ (the key stays there); one 2D session per page load, reused; zoom levels up to 18 (the overlay picks
 * each 3D tile's level from its size). The imagery's copyright comes from the viewport-info call, on arrival and every
 * 30 s in flight. Any refusal (this server's cap, Google's quota or access) takes the overlay off for the rest of the
 * page load: the 3D service's own photos show again and the flight goes on.
 */
const MAX_LEVELS = 19;
const OFF = new URLSearchParams(location.search).has('no2d');

export class Satellite2D {
  constructor(photo, renderer) {
    this.photo = photo; this.renderer = renderer;
    this.plugin = null; this.overlay = null;
    this.session = null; this.expiry = 0;
    this.state = OFF ? 'off' : 'idle';   // idle | starting | on | stopped | unavailable | off
    this.requests = 0; this.copyright = ''; this.cc = '';
    this._copyT = 0;
  }

  get active() { return this.state === 'on' || this.state === 'starting'; }

  async _session(cc) {
    if (this.session && Date.now() < this.expiry - 60000) return this.session;
    const r = await fetch('/v1/createSession', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mapType: 'satellite', language: 'en-US', region: cc || 'US' }) });
    const j = r.ok ? await r.json().catch(() => null) : null;
    if (!j || !j.session) throw new Error(`session ${r.status}`);
    this.session = j.session;
    this.expiry = Number(j.expiry) > 0 ? Number(j.expiry) * 1000 : Date.now() + 3600000;
    return this.session;
  }

  /** The overlay on (a place in a country without Google 3D). */
  async start(cc) {
    if (this.state === 'off' || this.state === 'stopped' || this.state === 'unavailable') return;
    this.cc = cc;
    if (this.overlay) { this.state = 'on'; return; }
    this.state = 'starting';
    try {
      const session = await this._session(cc);
      if (this.state !== 'starting') return;   // left again meanwhile
      if (!this.plugin) {
        this.plugin = new ImageOverlayPlugin({ overlays: [], renderer: this.renderer, resolution: 256, enableTileSplitting: true });
        this.photo.tiles.registerPlugin(this.plugin);
      }
      const overlay = new XYZTilesOverlay({ url: `/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(session)}`, levels: MAX_LEVELS, tileDimension: 256, projection: 'EPSG:3857' });
      const fetchTile = overlay.fetch.bind(overlay);
      overlay.fetch = async (url, options) => {
        this.requests++;
        const r = await fetchTile(url, options);
        if (r && (r.status === 429 || r.status === 403 || r.status === 400)) this.stop(`http-${r.status}`, true);
        return r;
      };
      this.overlay = overlay;
      this.plugin.addOverlay(overlay);
      this.state = 'on';
      this._copyT = 0;
    } catch {
      this.state = 'unavailable';
    }
  }

  /** The overlay off: over a country with Google 3D, or for good after a refusal (`final`). */
  stop(reason = 'covered', final = false) {
    if (this.overlay && this.plugin) this.plugin.deleteOverlay(this.overlay);
    this.overlay = null; this.copyright = '';
    if (final) { this.state = 'stopped'; this.reason = reason; }
    else if (this.state !== 'off' && this.state !== 'stopped' && this.state !== 'unavailable') this.state = 'idle';
  }

  /** Overlay tiles still on their way (the loading screen waits for them too). */
  busy() {
    if (!this.overlay || !this.plugin) return false;
    return this.plugin.pendingTiles.size > 0 || !!(this.overlay.downloadQueue && this.overlay.downloadQueue.running);
  }

  /** The copyright of the imagery around a lat / lon (on arrival, then every 30 s): shown in the attribution line. */
  update(dt, lat, lon) {
    if (this.state !== 'on' || !this.session) return;
    this._copyT -= dt;
    if (this._copyT > 0) return;
    this._copyT = 30;
    const d = 0.03, q = new URLSearchParams({ session: this.session, zoom: '17', north: (lat + d).toFixed(6), south: (lat - d).toFixed(6), east: (lon + d).toFixed(6), west: (lon - d).toFixed(6) });
    fetch(`/tile/v1/viewport?${q}`).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (j && typeof j.copyright === 'string' && this.state === 'on') this.copyright = j.copyright.trim();
    }).catch(() => {});
  }

  info() { return { state: this.state, requests: this.requests, copyright: this.copyright, reason: this.reason || null }; }
}
