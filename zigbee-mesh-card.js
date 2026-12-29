// Zigbee Mesh Card: balloon-style map of the ZHA network.
// Coordinator in the centre, routers on an elliptical ring, end devices
// clustered around the router they are joined to. Data comes from the
// ZHA websocket command "zha/devices" (requires an administrator).
const ZMC_VERSION = "1.0.2";
console.info(`%c ZIGBEE-MESH-CARD %c ${ZMC_VERSION} `, "color:#fff;background:#29b6f6;font-weight:600", "color:#29b6f6;background:transparent");
const ZMC_PALETTE = ["#29b6f6", "#ab47bc", "#66bb6a", "#ffa726", "#ec407a", "#26c6da", "#d4e157", "#7e57c2", "#ff7043", "#5c6bc0"];
const ZMC_NS = "http://www.w3.org/2000/svg";

const ZMC_DEFAULTS = {
  title: "Zigbee Network",
  refresh_minutes: 5,
  animate: true,
  show_toolbar: true,
  show_legend: true,
  tap_action: "device",
  lqi_good: 150,
  lqi_weak: 80,
  battery_low: 20,
  router_offline_minutes: 60,
  end_device_offline_hours: 5,
};

class ZigbeeMeshCard extends HTMLElement {
  setConfig(config) {
    this._config = Object.assign({}, ZMC_DEFAULTS, config || {});
    const c = this._config;
    for (const k of ["refresh_minutes", "lqi_good", "lqi_weak", "battery_low", "router_offline_minutes", "end_device_offline_hours"]) {
      const v = Number(c[k]);
      c[k] = Number.isFinite(v) && v > 0 ? v : ZMC_DEFAULTS[k];
    }
    if (c.lqi_weak >= c.lqi_good) c.lqi_weak = Math.max(1, c.lqi_good - 1);
    if (!["device", "more-info", "none"].includes(c.tap_action)) c.tap_action = ZMC_DEFAULTS.tap_action;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this._meta = null;
    this._renderShell();
    if (this._timer) { this.disconnectedCallback(); this.connectedCallback(); }
    if (this._hass) this._load();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._load();
  }

  connectedCallback() {
    if (this._timer) return;
    const ms = Math.max(1, Number(this._config.refresh_minutes) || 5) * 60000;
    this._timer = setInterval(() => this._load(), ms);
    // Back on the page after a while (Home Assistant keeps views alive): refresh now instead of at the next tick.
    if (this._hass && this._loadedAt && Date.now() - this._loadedAt > ms) this._load();
    this._observeSize();
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    this._timer = null;
    if (this._resizeObs) { this._resizeObs.disconnect(); this._resizeObs = null; }
  }

  // Lay the map out again when the card's shape changes a lot (window resized, phone rotated).
  _observeSize() {
    if (this._resizeObs || !window.ResizeObserver) return;
    this._resizeObs = new ResizeObserver(() => {
      clearTimeout(this._resizeTimer);
      this._resizeTimer = setTimeout(() => {
        const wrap = this.shadowRoot && this.shadowRoot.querySelector(".wrap");
        if (!wrap || !this._devices || !this._layoutAspect) return;
        const r = wrap.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const a = Math.min(2.4, Math.max(1, r.width / r.height));
        if (Math.abs(a - this._layoutAspect) / this._layoutAspect > 0.15) { this._view = null; this._draw(this._devices); }
      }, 250);
    });
    this._resizeObs.observe(this);
  }

  getCardSize() {
    return 12;
  }

  // Size in a sections view: full width, 10 rows by default (the user can resize it in the editor).
  getGridOptions() {
    return { columns: "full", rows: 10, min_rows: 6, min_columns: 6 };
  }

  static getStubConfig() {
    return { title: "Zigbee Network" };
  }

  static getConfigElement() {
    return document.createElement("zigbee-mesh-card-editor");
  }

  _renderShell() {
    const c = this._config;
    if (this._ac) this._ac.abort(); // drop window listeners of the previous shell
    this._ac = new AbortController();
    this.shadowRoot.innerHTML = `
      <style>
        :host { --zmc-glow: 0.55; }
        :host { display: block; height: 100%; }
        ha-card { height: 100%; min-height: 420px; display: flex; flex-direction: column; overflow: hidden; position: relative;
          background: radial-gradient(ellipse at 50% 45%, rgba(41,182,246,0.10), transparent 60%), var(--ha-card-background, var(--card-background-color)); }
        .head { display: flex; align-items: center; gap: 10px; padding: 12px 16px 6px; flex-wrap: wrap; z-index: 1; }
        .title { font-size: 1.3em; font-weight: 600; flex: 1; letter-spacing: .2px; }
        .chip { font-size: .82em; padding: 3px 10px; border-radius: 999px; background: rgba(127,127,127,.14);
          color: var(--secondary-text-color); white-space: nowrap; }
        .chip b { color: var(--primary-text-color); font-weight: 600; }
        .chip.warn b { color: #ef5350; }
        button { background: rgba(127,127,127,.14); border: none; border-radius: 999px; color: var(--primary-text-color);
          padding: 5px 12px; cursor: pointer; font: inherit; font-size: .85em; }
        button:hover { background: rgba(127,127,127,.25); }
        .wrap { flex: 1; position: relative; min-height: 0; cursor: grab; touch-action: pan-y; }
        .wrap.zoomed { touch-action: none; }
        .zoom { position: absolute; right: 12px; bottom: 12px; display: flex; flex-direction: column; gap: 6px; z-index: 3; }
        .zoom button { width: 40px; height: 40px; padding: 0; border-radius: 50%; font-size: 1.3em; line-height: 1;
          background: var(--card-background-color); border: 1px solid var(--divider-color); box-shadow: 0 2px 8px rgba(0,0,0,.3); }
        @media (max-width: 600px) {
          .head { padding: 10px 10px 4px; } .tools, .legend { padding-left: 10px; padding-right: 10px; }
          .title { font-size: 1.1em; } .hint { display: none; }
          .search input, .search input:focus { width: 150px; }
          .panel { left: 8px; right: 8px; width: auto; }
        }
        .wrap.dragging { cursor: grabbing; }
        svg { width: 100%; height: 100%; display: block; user-select: none; }
        .legend { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; padding: 0 16px 6px;
          color: var(--secondary-text-color); font-size: .78em; z-index: 1; }
        .legend i { display: inline-block; width: 16px; height: 3px; border-radius: 2px; margin-right: 6px; vertical-align: middle; }
        .hint { margin-left: auto; opacity: .7; }
        .chip.issues { cursor: pointer; background: rgba(239,83,80,.16); color: var(--error-color, #ef5350); }
        .chip.issues:hover { background: rgba(239,83,80,.28); }
        .chip.ok { background: rgba(102,187,106,.16); color: var(--success-color, #43a047); }
        .panel { position: absolute; top: 8px; right: 12px; width: 300px; max-height: calc(100% - 16px); overflow: auto;
          background: var(--card-background-color); border: 1px solid var(--divider-color); border-radius: 12px;
          box-shadow: 0 6px 24px rgba(0,0,0,.35); z-index: 4; padding: 6px; display: none; cursor: default; }
        .panel .row { display: flex; gap: 8px; align-items: flex-start; padding: 7px 8px; border-radius: 8px; cursor: pointer; font-size: .86em; }
        .panel .row:hover { background: rgba(127,127,127,.14); }
        .panel .dot { width: 8px; height: 8px; border-radius: 50%; margin-top: 5px; flex: none; }
        .panel .why { color: var(--secondary-text-color); font-size: .92em; }
        .panel .ph { font-weight: 600; padding: 4px 8px 6px; font-size: .9em; }
        .alarm { animation: zmc-alarm 1.8s ease-in-out infinite; }
        @keyframes zmc-alarm { 0%,100% { stroke-opacity: .9; } 50% { stroke-opacity: .15; } }
        .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 0 16px 6px; z-index: 1; }
        .search { position: relative; display: flex; align-items: center; }
        .search input { background: rgba(127,127,127,.14); border: 1px solid transparent; border-radius: 999px; color: var(--primary-text-color);
          font: inherit; font-size: .85em; padding: 5px 28px 5px 30px; width: 200px; outline: none; transition: border-color .2s, width .2s; }
        .search input:focus { border-color: var(--primary-color); width: 240px; }
        .search ha-icon { position: absolute; left: 8px; --mdc-icon-size: 16px; color: var(--secondary-text-color); pointer-events: none; }
        .search .clear { position: absolute; right: 4px; padding: 0 6px; background: none; font-size: 1em; display: none; }
        .count { font-size: .78em; color: var(--secondary-text-color); min-width: 60px; }
        .seg { display: inline-flex; background: rgba(127,127,127,.14); border-radius: 999px; padding: 2px; }
        .seg button { background: none; border-radius: 999px; padding: 3px 11px; color: var(--secondary-text-color); }
        .seg button.on { background: var(--primary-color); color: var(--text-primary-color, #fff); }
        button.toggle.on { background: rgba(41,182,246,.22); color: var(--primary-text-color); }
        button.toggle { color: var(--secondary-text-color); }
        .searching .node:not(.match) { opacity: .15; }
        .searching .link { opacity: .07; }
        .node.match .body { stroke-width: 3.5; }
        .gone, [hidden] { display: none !important; }
        .spark { margin: 4px 0 2px; }
        .spark .s { font-size: .9em; }
        .msg { padding: 24px; color: var(--secondary-text-color); }
        .node { cursor: pointer; transition: opacity .25s; }
        .node .body { transition: stroke-width .2s; }
        .node:hover .body { stroke-width: 3.5; }
        .link { transition: opacity .25s, stroke-opacity .25s; }
        .dim .node:not(.hl) { opacity: .25; }
        .dim .link:not(.hl) { opacity: .06; }
        .dim .link.hl { stroke-opacity: 1 !important; }
        .label { font-size: 11px; font-weight: 500; fill: var(--primary-text-color); text-anchor: middle;
          paint-order: stroke; stroke: var(--card-background-color, #1c1c1c); stroke-width: 3.5px; stroke-linejoin: round; }
        .label.hub { font-size: 12.5px; font-weight: 600; }
        .lqi { font-size: 9.5px; font-weight: 600; text-anchor: middle; dominant-baseline: central; fill: var(--primary-text-color); }
        .flow { stroke-dasharray: 2 14; animation: zmc-flow 1.6s linear infinite; }
        @keyframes zmc-flow { to { stroke-dashoffset: -32; } }
        .pulse { animation: zmc-pulse 3s ease-out infinite; transform-box: fill-box; transform-origin: center; }
        @keyframes zmc-pulse { 0% { transform: scale(1); opacity: .55; } 100% { transform: scale(2.4); opacity: 0; } }
        @media (prefers-reduced-motion: reduce) {
          .flow, .alarm { animation: none; } .pulse { display: none; } .node, .link { transition: none; }
        }
        .tip { position: absolute; pointer-events: none; background: var(--card-background-color);
          border: 1px solid var(--divider-color); border-radius: 12px; padding: 10px 12px; font-size: .84em; line-height: 1.5;
          box-shadow: 0 6px 24px rgba(0,0,0,.35); display: none; min-width: 180px; max-width: 280px; z-index: 3; }
        .tip .t { font-weight: 600; font-size: 1.05em; margin-bottom: 2px; }
        .tip .s { color: var(--secondary-text-color); }
        .bar { height: 5px; border-radius: 3px; background: rgba(127,127,127,.25); margin: 3px 0 6px; overflow: hidden; }
        .bar > div { height: 100%; border-radius: 3px; }
      </style>
      <ha-card>
        <div class="head">
          <div class="title"></div>
          <div class="chips" style="display:flex;gap:6px;flex-wrap:wrap"></div>
          <button class="refresh">Refresh</button>
        </div>
        <div class="tools"${c.show_toolbar ? "" : " hidden"}>
          <div class="search"><ha-icon icon="mdi:magnify"></ha-icon>
            <input type="search" placeholder="Search devices…" aria-label="Search devices">
            <button class="clear" title="Clear search">✕</button></div>
          <div class="seg" role="group" aria-label="Filter">
            <button data-f="all" class="on">All</button>
            <button data-f="routers">Routers</button>
            <button data-f="end">End devices</button>
            <button data-f="issues">Issues</button>
          </div>
          <button class="toggle mesh on" title="Show or hide secondary mesh links">Mesh links</button>
          <span class="count"></span>
        </div>
        <div class="legend"${c.show_legend ? "" : " hidden"}>
          <span><i style="background:#43a047"></i>Strong (LQI ≥ ${c.lqi_good})</span>
          <span><i style="background:#fdd835"></i>Fair (${c.lqi_weak}–${c.lqi_good - 1})</span>
          <span><i style="background:#e53935"></i>Weak (&lt; ${c.lqi_weak})</span>
          <span><i style="background:repeating-linear-gradient(90deg,#999 0 3px,transparent 3px 6px)"></i>End device / offline</span>
          <span class="hint">Scroll or pinch to zoom · drag to pan · ${c.tap_action === "none" ? "hover or tap to trace" : "tap to trace, tap again to open"}</span>
        </div>
        <div class="wrap"><div class="msg">Loading Zigbee network…</div></div>
        <div class="zoom"><button class="zin" title="Zoom in" aria-label="Zoom in">+</button>
          <button class="zout" title="Zoom out" aria-label="Zoom out">−</button>
          <button class="zfit" title="Fit the whole network" aria-label="Fit" style="font-size:.9em">⤢</button></div>
      </ha-card>`;
    // The height comes from free text, so it is set as a style property, never
    // written into the HTML: the browser keeps only a valid CSS height.
    if (c.height) {
      const card = this.shadowRoot.querySelector("ha-card");
      card.style.height = c.height;
      card.style.minHeight = "0";
    }
    this.shadowRoot.querySelector(".title").textContent = c.title;
    this.shadowRoot.querySelector(".refresh").addEventListener("click", () => this._scan());
    this._scanUi();
    this.shadowRoot.querySelector(".zin").addEventListener("click", () => this._zoomBy(1 / 1.35));
    this.shadowRoot.querySelector(".zout").addEventListener("click", () => this._zoomBy(1.35));
    this.shadowRoot.querySelector(".zfit").addEventListener("click", () => this._fit());
    this._filter = this._filter || "all";
    this._query = this._query || "";
    this._showMesh = this._showMesh !== false;
    const input = this.shadowRoot.querySelector(".search input");
    const clear = this.shadowRoot.querySelector(".search .clear");
    input.value = this._query;
    input.addEventListener("input", () => { this._query = input.value; this._applyFilters(); });
    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Escape") { input.value = ""; this._query = ""; this._applyFilters(); }
      if (ev.key === "Enter") this._focusFirstMatch();
    });
    input.addEventListener("keyup", (ev) => ev.stopPropagation());
    input.addEventListener("keypress", (ev) => ev.stopPropagation());
    clear.addEventListener("click", () => { input.value = ""; this._query = ""; this._applyFilters(); input.focus(); });
    for (const b of this.shadowRoot.querySelectorAll(".seg button")) {
      b.classList.toggle("on", b.dataset.f === this._filter);
      b.addEventListener("click", () => {
        this._filter = b.dataset.f;
        for (const o of this.shadowRoot.querySelectorAll(".seg button")) o.classList.toggle("on", o === b);
        this._applyFilters();
      });
    }
    const mesh = this.shadowRoot.querySelector(".toggle.mesh");
    mesh.classList.toggle("on", this._showMesh);
    mesh.addEventListener("click", () => { this._meshTouched = true; this._showMesh = !this._showMesh; mesh.classList.toggle("on", this._showMesh); this._applyFilters(); });
  }

  // Refresh: ask ZHA to rescan neighbour and route tables, then redraw a few
  // times while the scan runs in the background (it takes about a minute).
  async _scan() {
    if (!this._hass || this._scanning) return;
    this._scanning = true;
    this._scanStart = Date.now();
    this._scanUi();
    this._scanTick = setInterval(() => this._scanUi(), 1000);
    let started = true;
    try {
      await this._hass.callWS({ type: "zha/topology/update" });
    } catch (e) {
      started = false;
    }
    const waits = started ? [15000, 30000, 30000] : [0];
    for (const w of waits) {
      await new Promise((r) => setTimeout(r, w));
      if (!this.isConnected) break;
      await this._load();
    }
    clearInterval(this._scanTick);
    this._scanning = false;
    this._lastScan = Date.now();
    this._scanUi(started ? null : "Scan failed, showing latest data");
  }

  _scanUi(note) {
    const btn = this.shadowRoot && this.shadowRoot.querySelector(".refresh");
    if (!btn) return;
    if (this._scanning) {
      const s = Math.round((Date.now() - this._scanStart) / 1000);
      btn.disabled = true;
      btn.style.opacity = "0.7";
      btn.textContent = `Scanning… ${s}s`;
      btn.title = "ZHA is scanning the Zigbee network";
    } else {
      btn.disabled = false;
      btn.style.opacity = "";
      btn.textContent = "Refresh";
      const when = this._lastScan ? new Date(this._lastScan).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
      btn.title = note || (when ? `Last network scan at ${when}. Click to scan again.` : "Scan the Zigbee network and redraw the map");
    }
  }

  async _load() {
    if (!this._hass || this._loading) return;
    if (this._hass.user && this._hass.user.is_admin === false) {
      this._message("This card needs a Home Assistant administrator account: ZHA shares its network data only with administrators.");
      return;
    }
    this._loading = true;
    try {
      const devices = await this._hass.callWS({ type: "zha/devices" });
      this._recordSamples(devices);
      this._devices = devices;
      this._loadedAt = Date.now();
      this._draw(devices);
    } catch (e) {
      const code = e && e.code;
      this._message(code === "unknown_command"
        ? "ZHA is not set up in this Home Assistant, so there is no Zigbee network to show."
        : code === "unauthorized"
          ? "This card needs a Home Assistant administrator account: ZHA shares its network data only with administrators."
          : "Could not read the Zigbee network: " + (e && e.message ? e.message : e));
    } finally {
      this._loading = false;
    }
  }

  _message(text) {
    const wrap = this.shadowRoot.querySelector(".wrap");
    wrap.innerHTML = `<div class="msg"></div>`;
    wrap.querySelector(".msg").textContent = text;
  }

  _name(d) {
    return d.user_given_name || d.name || d.ieee;
  }

  // Signal history kept in this browser: one LQI sample per device every
  // few minutes while the card is open, trimmed to the last 24 hours.
  _recordSamples(devices) {
    let store = {};
    try { store = JSON.parse(localStorage.getItem("zigbee-mesh-card-lqi") || "{}"); } catch (e) { store = {}; }
    const now = Date.now(), cutoff = now - 86400000;
    for (const d of devices) {
      if (d.device_type === "Coordinator" || d.lqi == null || !d.available) continue;
      const list = (store[d.ieee] || []).filter((s) => s[0] >= cutoff);
      if (!list.length || now - list[list.length - 1][0] > 4 * 60000) list.push([now, Number(d.lqi)]);
      store[d.ieee] = list;
    }
    for (const k of Object.keys(store)) if (!store[k].length || store[k][store[k].length - 1][0] < cutoff) delete store[k];
    try { localStorage.setItem("zigbee-mesh-card-lqi", JSON.stringify(store)); } catch (e) { /* storage full or blocked */ }
    this._local = store;
  }

  async _history(d) {
    this._histCache = this._histCache || new Map();
    const hit = this._histCache.get(d.ieee);
    if (hit && Date.now() - hit.t < 5 * 60000) return hit.v;
    let v = null;
    const ent = (d.entities || []).map((e) => e.entity_id).find((id) => /^sensor\..*_lqi$/.test(id) && this._hass.states[id]);
    if (ent) {
      try {
        const start = new Date(Date.now() - 86400000).toISOString();
        const res = await this._hass.callWS({ type: "history/history_during_period", start_time: start, entity_ids: [ent],
          minimal_response: true, no_attributes: true, significant_changes_only: false });
        const rows = (res && res[ent]) || [];
        v = { src: "Home Assistant history", pts: rows.map((r) => [((r.lu || r.lc || 0) * 1000), Number(r.s)]).filter((p) => Number.isFinite(p[1]) && p[0] > 0) };
      } catch (e) { v = null; }
    }
    if (!v || v.pts.length < 2) {
      const pts = ((this._local || {})[d.ieee] || []).slice();
      v = { src: "Recorded while this page is open", pts };
    }
    this._histCache.set(d.ieee, { t: Date.now(), v });
    return v;
  }

  _sparkline(h) {
    const pts = h.pts;
    if (pts.length < 2) return `<div class="spark s">Signal history: collecting… (${this._esc(h.src.toLowerCase())})</div>`;
    const W = 250, H = 46, t0 = pts[0][0], t1 = pts[pts.length - 1][0] || t0 + 1;
    const vals = pts.map((p) => p[1]);
    const lo = Math.max(0, Math.min(...vals) - 10), hi = Math.min(255, Math.max(...vals) + 10);
    const x = (t) => ((t - t0) / Math.max(1, t1 - t0)) * W;
    const y = (v) => H - 4 - ((v - lo) / Math.max(1, hi - lo)) * (H - 8);
    const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ");
    const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    const col = this._lqiColor(avg);
    const hours = Math.max(1, Math.round((t1 - t0) / 3600000));
    return `<div class="spark"><div class="s">Signal, last ${hours} h · min ${Math.min(...vals)} · avg ${avg} · max ${Math.max(...vals)}</div>
      <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block">
        <path d="${line} L${W},${H} L0,${H} Z" fill="${col}" fill-opacity="0.15"/>
        <path d="${line}" fill="none" stroke="${col}" stroke-width="1.6" stroke-linejoin="round"/>
      </svg><div class="s" style="opacity:.7">${this._esc(h.src)}</div></div>`;
  }

  // ZHA reports last_seen as wall-clock time of the Home Assistant server with no zone ("2026-12-22T22:37:33").
  // Read it in the server's time zone, so a browser in another zone does not see devices as hours old.
  _parseHaTime(str) {
    if (!str) return NaN;
    const s = String(str);
    if (/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(s)) return Date.parse(s);
    const asUtc = Date.parse(s.replace(" ", "T") + "Z");
    const tz = this._hass && this._hass.config && this._hass.config.time_zone;
    if (!Number.isFinite(asUtc) || !tz) return Date.parse(s);
    try {
      let t = asUtc - this._tzOffset(asUtc, tz);
      const again = asUtc - this._tzOffset(t, tz); // daylight saving change between the two guesses
      return again;
    } catch (e) {
      return Date.parse(s);
    }
  }

  _tzOffset(t, tz) {
    const fmt = (ZigbeeMeshCard._tzFmt && ZigbeeMeshCard._tzFmt.tz === tz) ? ZigbeeMeshCard._tzFmt.f
      : (ZigbeeMeshCard._tzFmt = { tz, f: new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23",
          year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }) }).f;
    const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return wall - Math.floor(t / 1000) * 1000;
  }

  _ageText(ms) {
    const m = Math.round(ms / 60000);
    if (m < 60) return `${m} min`;
    const h = Math.round(m / 60);
    return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`;
  }

  _issues(devices, parent, uplink, byIeee) {
    const out = [];
    const now = Date.now();
    for (const d of devices) {
      if (d.device_type === "Coordinator") continue;
      const why = [];
      let sev = 1;
      if (!d.available) { why.push("Unavailable"); sev = 3; }
      if (d.device_type !== "Router" && d.device_type !== "EndDevice") {
        why.push(`Interview incomplete (device type: ${d.device_type || "unknown"})`);
        sev = Math.max(sev, 2);
      }
      const seen = this._parseHaTime(d.last_seen);
      const c = this._config;
      const limit = d.device_type === "Router" ? c.router_offline_minutes * 60000 : c.end_device_offline_hours * 3600000;
      if (d.available && Number.isFinite(seen) && now - seen > limit) { why.push(`Not heard from in ${this._ageText(now - seen)}`); sev = Math.max(sev, 2); }
      const bat = d.device_type !== "Router" ? this._battery(d) : null;
      if (bat != null && bat <= c.battery_low) { why.push(`Battery low (${Math.round(bat)} %)`); sev = Math.max(sev, 2); }
      const link = d.device_type === "Router" ? uplink.get(d.ieee) : parent.get(d.ieee);
      const lqi = link ? link.lqi : d.lqi;
      if (d.available && lqi != null && lqi > 0 && lqi < c.lqi_weak) why.push(`Weak signal (LQI ${lqi})`);
      if (why.length) out.push({ d, why, sev });
    }
    return out.sort((a, b) => b.sev - a.sev || this._name(a.d).localeCompare(this._name(b.d)));
  }

  _icon(d) {
    if (d.device_type === "Coordinator") return "mdi:zigbee";
    const ids = (d.entities || []).map((e) => e.entity_id);
    const has = (re) => ids.some((id) => re.test(id));
    if (has(/^light\./)) return "mdi:lightbulb-on-outline";
    if (has(/plug|socket/)) return "mdi:power-socket-eu";
    if (d.device_type === "Router") return "mdi:router-wireless";
    if (has(/motion|occupancy/)) return "mdi:motion-sensor";
    if (has(/door|opening|contact/) || /TS0203/.test(d.model || "")) return "mdi:door-open";
    if (has(/remote|ts1001/)) return "mdi:remote";
    if (has(/temperature|humidity/)) return "mdi:thermometer";
    return "mdi:leaf";
  }

  // The SVG path of an mdi icon, read from a hidden <ha-icon> (Home Assistant resolves the icon set for it).
  _iconPath(name) {
    const cache = ZigbeeMeshCard._icons || (ZigbeeMeshCard._icons = new Map());
    if (cache.has(name)) return cache.get(name);
    const job = new Promise((resolve) => {
      let host = ZigbeeMeshCard._iconHost;
      if (!host || !host.isConnected) {
        host = ZigbeeMeshCard._iconHost = document.createElement("div");
        host.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;visibility:hidden";
        document.body.appendChild(host);
      }
      const el = document.createElement("ha-icon");
      el.setAttribute("icon", name);
      host.appendChild(el);
      let tries = 0;
      const look = () => {
        const svgIcon = el.shadowRoot && el.shadowRoot.querySelector("ha-svg-icon");
        let path = svgIcon && svgIcon.path;
        if (!path && svgIcon && svgIcon.shadowRoot) {
          const pe = svgIcon.shadowRoot.querySelector("path");
          path = pe && pe.getAttribute("d");
        }
        if (path) { el.remove(); resolve(path); }
        else if (tries++ < 60) setTimeout(look, 100);
        else { el.remove(); cache.delete(name); resolve(null); }
      };
      look();
    });
    cache.set(name, job);
    return job;
  }

  _battery(d) {
    if (!this._hass) return null;
    for (const e of d.entities || []) {
      if (!/battery/.test(e.entity_id) || !e.entity_id.startsWith("sensor.")) continue;
      const v = Number(this._hass.states[e.entity_id] && this._hass.states[e.entity_id].state);
      if (Number.isFinite(v)) return Math.max(0, Math.min(100, v));
    }
    return null;
  }

  _lqiColor(lqi) {
    if (lqi >= this._config.lqi_good) return "#43a047";
    if (lqi >= this._config.lqi_weak) return "#fdd835";
    return "#e53935";
  }

  _el(tag, attrs, parent) {
    const e = document.createElementNS(ZMC_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }

  _curve(a, b, bend) {
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const cx = mx - (dy / len) * len * bend, cy = my + (dx / len) * len * bend;
    return { d: `M${a.x},${a.y} Q${cx},${cy} ${b.x},${b.y}`, mid: { x: (a.x + 2 * cx + b.x) / 4, y: (a.y + 2 * cy + b.y) / 4 } };
  }

  _draw(devices) {
    const byIeee = new Map(devices.map((d) => [d.ieee, d]));
    const coord = devices.find((d) => d.device_type === "Coordinator");
    if (!coord) return this._message("No Zigbee coordinator found.");
    const routers = devices.filter((d) => d.device_type === "Router");
    // Everything else is drawn as an end device, including devices whose interview did not finish (type "Unknown").
    const ends = devices.filter((d) => d.device_type !== "Router" && d.device_type !== "Coordinator");
    const key = (a, b) => [a, b].sort().join("|");

    // Parent of each end device: the router or coordinator listing it as Child. A device that moved can still be
    // listed by its old parent for a while, so the entry with the best LQI wins.
    const parent = new Map();
    for (const d of devices) {
      if (d.device_type !== "Router" && d.device_type !== "Coordinator") continue;
      for (const n of d.neighbors || []) {
        if (n.relationship !== "Child" || !byIeee.has(n.ieee)) continue;
        const lqi = Number(n.lqi) || 0, prev = parent.get(n.ieee);
        if (!prev || lqi > prev.lqi) parent.set(n.ieee, { ieee: d.ieee, lqi });
      }
    }

    // Mesh links between coordinator and routers, best LQI seen from either side.
    const links = new Map();
    for (const d of [coord, ...routers]) {
      for (const n of d.neighbors || []) {
        const other = byIeee.get(n.ieee);
        if (!other || other.device_type === "EndDevice") continue;
        const lqi = Number(n.lqi) || 0;
        if (lqi <= 0) continue;
        const k = key(d.ieee, n.ieee);
        const prev = links.get(k);
        if (!prev || lqi > prev.lqi) links.set(k, { a: d.ieee, b: n.ieee, lqi });
      }
    }

    // Primary uplink of each router: its next hop towards the coordinator. Taken from the routing tables when
    // ZHA has them (the router's own route to the coordinator, or the coordinator's first hop to the router);
    // otherwise estimated from neighbour LQI (direct link unless a router hop is clearly stronger).
    const linkLqi = (a, b) => (links.get(key(a, b)) || { lqi: 0 }).lqi;
    const nwkOf = (v) => (typeof v === "number" ? v : typeof v === "string" && v ? parseInt(v, v.startsWith("0x") ? 16 : 10) : NaN);
    const byNwk = new Map();
    for (const d of devices) { const n = nwkOf(d.nwk); if (Number.isFinite(n)) byNwk.set(n, d); }
    for (const d of devices) for (const n of d.neighbors || []) {
      const v = nwkOf(n.nwk);
      if (Number.isFinite(v) && !byNwk.has(v) && byIeee.has(n.ieee)) byNwk.set(v, byIeee.get(n.ieee));
    }
    const coordNwk = Number.isFinite(nwkOf(coord.nwk)) ? nwkOf(coord.nwk) : 0;
    const activeHop = (dev, dest) => {
      for (const rt of dev.routes || []) {
        if (rt.route_status && rt.route_status !== "Active") continue;
        if (nwkOf(rt.dest_nwk) === dest) return nwkOf(rt.next_hop);
      }
      return NaN;
    };
    const uplink = new Map();
    for (const r of routers) {
      let best = null;
      const rNwk = nwkOf(r.nwk);
      // 1. The router's own route to the coordinator.
      let hop = activeHop(r, coordNwk);
      let hopDev = Number.isFinite(hop) ? byNwk.get(hop) : null;
      // 2. The coordinator's first hop to the router.
      if (!hopDev && Number.isFinite(rNwk)) {
        hop = activeHop(coord, rNwk);
        if (hop === rNwk) hopDev = coord;
        else hopDev = Number.isFinite(hop) ? byNwk.get(hop) : null;
      }
      if (hopDev && hopDev !== r && (hopDev === coord || hopDev.device_type === "Router")) {
        best = { ieee: hopDev.ieee, lqi: linkLqi(r.ieee, hopDev.ieee), source: "route" };
      }
      // 3. Estimate from neighbour tables.
      if (!best) {
        best = { ieee: coord.ieee, lqi: linkLqi(r.ieee, coord.ieee), source: "estimate" };
        for (const o of routers) {
          if (o === r) continue;
          const via = Math.min(linkLqi(r.ieee, o.ieee), linkLqi(o.ieee, coord.ieee));
          if (via > best.lqi + 40) best = { ieee: o.ieee, lqi: linkLqi(r.ieee, o.ieee), source: "estimate" };
        }
        if (best.lqi <= 0) best = null;
      }
      if (best) uplink.set(r.ieee, best);
    }

    // Order routers by uplink strength so strong ones sit on top of the ring.
    // Order routers around the ring by the uplink tree, so a router sits next to the router it connects through
    // and uplinks stay short. Within one branch, stronger links come first.
    {
      const kids = new Map();
      for (const r of routers) {
        const u = uplink.get(r.ieee);
        const up = u && byIeee.has(u.ieee) ? u.ieee : coord.ieee;
        if (!kids.has(up)) kids.set(up, []);
        kids.get(up).push(r);
      }
      const strength = (r) => (uplink.get(r.ieee) || { lqi: 0 }).lqi;
      for (const list of kids.values()) list.sort((a, b) => strength(b) - strength(a) || this._name(a).localeCompare(this._name(b)));
      const order = [], seen = new Set();
      const walk = (ieee) => {
        for (const r of kids.get(ieee) || []) {
          if (seen.has(r.ieee)) continue;
          seen.add(r.ieee);
          order.push(r);
          walk(r.ieee);
        }
      };
      walk(coord.ieee);
      for (const r of routers) if (!seen.has(r.ieee)) order.push(r); // uplink loops or no uplink at all
      routers.splice(0, routers.length, ...order);
    }
    const groupColor = new Map([[coord.ieee, "#29b6f6"]]);
    routers.forEach((r, i) => groupColor.set(r.ieee, ZMC_PALETTE[(i + 1) % ZMC_PALETTE.length]));

    const childrenOf = new Map();
    for (const e of ends) {
      const p = parent.get(e.ieee);
      const k = p && byIeee.has(p.ieee) ? p.ieee : coord.ieee;
      if (!childrenOf.has(k)) childrenOf.set(k, []);
      childrenOf.get(k).push(e);
    }
    for (const list of childrenOf.values()) list.sort((a, b) => this._name(a).localeCompare(this._name(b)));

    // Layout on an ellipse that suits wide screens.
    const wrap = this.shadowRoot.querySelector(".wrap");
    const box = wrap.getBoundingClientRect();
    const aspect = box.width > 0 && box.height > 0 ? Math.min(2.4, Math.max(1, box.width / box.height)) : 1.8;
    this._layoutAspect = aspect;
    const pos = new Map();
    pos.set(coord.ieee, { x: 0, y: 0, r: 34 });
    const ringR = Math.max(240, routers.length * 50);
    const rx = ringR * Math.min(1.75, aspect * 0.85), ry = ringR;
    const kidCount = (h) => (childrenOf.get(h) || []).length;
    routers.forEach((r, i) => {
      const a = (i / Math.max(1, routers.length)) * Math.PI * 2 - Math.PI / 2;
      pos.set(r.ieee, { x: Math.cos(a) * rx, y: Math.sin(a) * ry, r: 25, a });
    });
    const place = (hub, baseAngle, radius, spread) => {
      const kids = childrenOf.get(hub) || [];
      const h = pos.get(hub);
      kids.forEach((k, j) => {
        const n = kids.length;
        const a = n === 1 ? baseAngle : baseAngle - spread / 2 + (spread * j) / (n - 1);
        pos.set(k.ieee, { x: h.x + Math.cos(a) * radius, y: h.y + Math.sin(a) * radius, r: 16 });
      });
    };
    for (const r of routers) {
      const n = kidCount(r.ieee);
      const radius = 80 + Math.min(n, 8) * 9;
      pos.get(r.ieee).halo = radius + 30;
      const p = pos.get(r.ieee);
      const outward = Math.atan2(p.y / ry, p.x / rx);
      place(r.ieee, outward, radius, Math.min(Math.PI * 1.5, 0.74 * Math.max(0, n - 1) + 0.01));
    }
    if (kidCount(coord.ieee)) place(coord.ieee, Math.PI / 2, ringR * 0.42, Math.min(Math.PI * 1.6, 0.5 * (kidCount(coord.ieee) - 1) + 0.01));

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pos.values()) {
      const pad = p.halo || 70;
      minX = Math.min(minX, p.x - Math.max(pad, 80)); maxX = Math.max(maxX, p.x + Math.max(pad, 80));
      minY = Math.min(minY, p.y - Math.max(pad, 40)); maxY = Math.max(maxY, p.y + Math.max(pad, 55));
    }
    this._home = { x: minX, y: minY, w: maxX - minX, h: maxY - minY + 40 };

    const svg = this._el("svg", { preserveAspectRatio: "xMidYMid meet" });
    this._svg = svg;
    const defs = this._el("defs", {}, svg);
    const glow = this._el("filter", { id: "zmc-glow", x: "-80%", y: "-80%", width: "260%", height: "260%" }, defs);
    this._el("feGaussianBlur", { stdDeviation: "5", result: "b" }, glow);
    const merge = this._el("feMerge", {}, glow);
    this._el("feMergeNode", { in: "b" }, merge);
    this._el("feMergeNode", { in: "SourceGraphic" }, merge);
    for (const [ieee, col] of groupColor) {
      const g = this._el("radialGradient", { id: `zmc-g-${ieee.replace(/:/g, "")}` }, defs);
      this._el("stop", { offset: "0%", "stop-color": col, "stop-opacity": "0.16" }, g);
      this._el("stop", { offset: "70%", "stop-color": col, "stop-opacity": "0.06" }, g);
      this._el("stop", { offset: "100%", "stop-color": col, "stop-opacity": "0" }, g);
    }
    const scene = this._el("g", {}, svg);
    const lHalo = this._el("g", {}, scene);
    const lMesh = this._el("g", {}, scene);
    const lMain = this._el("g", {}, scene);
    const lNodes = this._el("g", {}, scene);

    // Adjacency for hover tracing.
    const adj = new Map(devices.map((d) => [d.ieee, new Set()]));
    const linkEls = [];
    const addLink = (a, b, elx) => {
      adj.get(a) && adj.get(a).add(b);
      adj.get(b) && adj.get(b).add(a);
      linkEls.push({ a, b, el: elx });
    };

    // Halos.
    for (const r of routers) {
      const p = pos.get(r.ieee);
      if (!kidCount(r.ieee)) continue;
      this._el("circle", { cx: p.x, cy: p.y, r: p.halo, fill: `url(#zmc-g-${r.ieee.replace(/:/g, "")})`,
        stroke: groupColor.get(r.ieee), "stroke-opacity": "0.18", "stroke-dasharray": "2 6" }, lHalo);
    }

    // Secondary mesh links (faint, curved).
    const primary = new Set([...uplink].map(([r, u]) => key(r, u.ieee)));
    for (const l of links.values()) {
      if (primary.has(key(l.a, l.b))) continue;
      const a = pos.get(l.a), b = pos.get(l.b);
      if (!a || !b) continue;
      const c = this._curve(a, b, this._bendAround(a, b, 0.12));
      const dead = !byIeee.get(l.a).available || !byIeee.get(l.b).available;
      const path = this._el("path", { class: "link", d: c.d, fill: "none", stroke: dead ? "#757575" : this._lqiColor(l.lqi),
        "stroke-width": 1 + (l.lqi / 255) * 1.5, "stroke-opacity": dead ? 0.12 : 0.16, "stroke-dasharray": dead ? "4 5" : "none" }, lMesh);
      path.classList.add("mesh");
      const t = this._el("title", {}, path);
      t.textContent = `${this._name(byIeee.get(l.a))} ↔ ${this._name(byIeee.get(l.b))}: LQI ${l.lqi}`;
      addLink(l.a, l.b, path);
    }

    // A big mesh is easier to read without the secondary links; they start hidden there (the toggle still shows them).
    if (!this._meshTouched) {
      this._showMesh = links.size - uplink.size <= 40;
      const btn = this.shadowRoot.querySelector(".toggle.mesh");
      if (btn) btn.classList.toggle("on", this._showMesh);
    }

    // Primary uplinks (bright, animated flow, LQI badge).
    for (const [rIeee, u] of uplink) {
      const a = pos.get(rIeee), b = pos.get(u.ieee);
      const dead = !byIeee.get(rIeee).available || !byIeee.get(u.ieee).available;
      const known = u.lqi > 0; // a routed hop with no neighbour entry has no LQI
      const col = dead ? "#757575" : known ? this._lqiColor(u.lqi) : "#90a4ae";
      const c = this._curve(a, b, this._bendAround(a, b, 0.06));
      const g = this._el("g", { class: "link" }, lMain);
      if (!dead) this._el("path", { d: c.d, fill: "none", stroke: col, "stroke-width": 7, "stroke-opacity": 0.12, "stroke-linecap": "round" }, g);
      this._el("path", { d: c.d, fill: "none", stroke: col, "stroke-width": dead ? 1.5 : 1.6 + (Math.max(u.lqi, 80) / 255) * 2.4,
        "stroke-opacity": dead ? 0.5 : 0.9, "stroke-linecap": "round", "stroke-dasharray": dead ? "5 6" : "none" }, g);
      if (this._config.animate && !dead) {
        this._el("path", { class: "flow", d: c.d, fill: "none", stroke: "#fff", "stroke-width": 2.4, "stroke-opacity": 0.75, "stroke-linecap": "round" }, g);
      }
      this._el("circle", { cx: c.mid.x, cy: c.mid.y, r: 11, fill: "var(--card-background-color, #1c1c1c)", stroke: col, "stroke-width": 1.4 }, g);
      const t = this._el("text", { class: "lqi", x: c.mid.x, y: c.mid.y }, g);
      t.textContent = known ? u.lqi : "?";
      addLink(rIeee, u.ieee, g);
    }

    // End-device links.
    for (const [hub, kids] of childrenOf) {
      const h = pos.get(hub);
      for (const k of kids) {
        const p = pos.get(k.ieee);
        const path = this._el("path", { class: "link", d: `M${h.x},${h.y} L${p.x},${p.y}`, stroke: k.available ? groupColor.get(hub) : "#757575",
          "stroke-width": 1.2, "stroke-dasharray": "2 4", "stroke-opacity": k.available ? 0.55 : 0.3, fill: "none" }, lMain);
        addLink(hub, k.ieee, path);
      }
    }

    // Nodes.
    const issues = this._issues(devices, parent, uplink, byIeee);
    const issueOf = new Map(issues.map((i) => [i.d.ieee, i]));
    const nodeEls = new Map();
    const tip = document.createElement("div");
    tip.className = "tip";
    for (const d of devices) {
      const p = pos.get(d.ieee);
      if (!p) continue;
      const isCoord = d.device_type === "Coordinator";
      const isRouter = d.device_type === "Router";
      const hub = isCoord || isRouter ? d.ieee : (parent.get(d.ieee) || { ieee: coord.ieee }).ieee;
      const col = d.available ? groupColor.get(hub) || "#29b6f6" : "#757575";
      const g = this._el("g", { class: "node", transform: `translate(${p.x},${p.y})` }, lNodes);
      nodeEls.set(d.ieee, g);
      if (isCoord && this._config.animate) {
        this._el("circle", { class: "pulse", r: p.r, fill: "none", stroke: col, "stroke-width": 2 }, g);
        this._el("circle", { class: "pulse", r: p.r, fill: "none", stroke: col, "stroke-width": 2, style: "animation-delay:1.5s" }, g);
      }
      this._el("circle", { r: p.r + 4, fill: col, "fill-opacity": d.available ? 0.18 : 0.05, filter: d.available ? "url(#zmc-glow)" : "" }, g);
      this._el("circle", { class: "body", r: p.r, fill: "var(--card-background-color, #1c1c1c)", stroke: col,
        "stroke-width": isCoord ? 3 : 2, "stroke-dasharray": d.available ? "none" : "4 3" }, g);
      this._el("circle", { r: p.r - 2, fill: col, "fill-opacity": 0.14 }, g);

      if (!isCoord && !isRouter) {
        const bat = this._battery(d);
        if (bat != null) {
          const rr = p.r + 4.5, circ = 2 * Math.PI * rr;
          const bc = bat > 50 ? "#66bb6a" : bat > this._config.battery_low ? "#ffca28" : "#ef5350";
          this._el("circle", { r: rr, fill: "none", stroke: "rgba(127,127,127,.25)", "stroke-width": 2.2 }, g);
          this._el("circle", { r: rr, fill: "none", stroke: bc, "stroke-width": 2.2, "stroke-linecap": "round",
            "stroke-dasharray": `${(circ * bat) / 100} ${circ}`, transform: "rotate(-90)" }, g);
        }
      }

      const iss = issueOf.get(d.ieee);
      if (iss && d.available) {
        this._el("circle", { class: this._config.animate ? "alarm" : "", r: p.r + 9, fill: "none",
          stroke: iss.sev >= 2 ? "#ef5350" : "#ffa726", "stroke-width": 2.2 }, g);
      }

      // Icons are drawn as SVG paths, not <ha-icon> in a <foreignObject>: WebKit (Safari, the iOS companion app)
      // places positioned elements inside a foreignObject without the viewBox scaling, so icons drift off their circles.
      const s = p.r * 1.15;
      const iconPath = this._el("path", { fill: col, transform: `translate(${-s / 2},${-s / 2}) scale(${s / 24})`, "pointer-events": "none" }, g);
      this._iconPath(this._icon(d)).then((dPath) => { if (dPath) iconPath.setAttribute("d", dPath); });
      const label = this._el("text", { class: "label" + (isCoord || isRouter ? " hub" : ""), y: p.r + (isCoord || isRouter ? 17 : 15) }, g);
      label.textContent = isCoord ? "Coordinator" : this._name(d);
      if (!d.available) label.setAttribute("opacity", "0.55");

      g.addEventListener("mouseenter", () => {
        this._trace(d.ieee, adj, nodeEls, linkEls, scene);
        this._fillTip(d, tip, byIeee, parent, uplink, issueOf.get(d.ieee));
      });
      g.addEventListener("mouseleave", () => { this._untrace(nodeEls, linkEls, scene); tip.style.display = "none"; this._tipFor = null; });
      g.addEventListener("mousemove", (ev) => this._moveTip(ev, tip));
      g.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (this._moved) return;
        if (this._config.tap_action === "none" || (this._lastPointer === "touch" && this._tapped !== d.ieee)) {
          this._tapped = d.ieee;
          this._trace(d.ieee, adj, nodeEls, linkEls, scene);
          this._fillTip(d, tip, byIeee, parent, uplink, issueOf.get(d.ieee));
          this._moveTip(ev, tip);
          return;
        }
        this._open(d);
      });
    }

    wrap.innerHTML = "";
    wrap.appendChild(svg);
    wrap.appendChild(tip);
    this._enablePanZoom(wrap);
    if (!this._view) this._fit(); else this._applyView();
    this._spreadLabels(nodeEls, pos);

    // Issue list panel.
    const panel = document.createElement("div");
    panel.className = "panel";
    panel.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    panel.addEventListener("wheel", (ev) => ev.stopPropagation());
    const head = document.createElement("div");
    head.className = "ph";
    head.textContent = issues.length ? `${issues.length} device${issues.length > 1 ? "s" : ""} need attention` : "No issues found";
    panel.appendChild(head);
    for (const i of issues) {
      const row = document.createElement("div");
      row.className = "row";
      row.innerHTML = `<span class="dot" style="background:${i.sev >= 3 ? "#757575" : i.sev >= 2 ? "#ef5350" : "#ffa726"}"></span>
        <div><div><b>${this._esc(this._name(i.d))}</b></div><div class="why">${i.why.map((w) => this._esc(w)).join(" · ")}</div></div>`;
      row.addEventListener("click", () => this._focus(i.d.ieee, pos, adj, nodeEls, linkEls, scene));
      panel.appendChild(row);
    }
    wrap.appendChild(panel);
    this._meta = { byIeee, coord, parent, uplink, issueOf, childrenOf, nodeEls, linkEls, scene, pos, adj };
    this._applyFilters();

    const chips = this.shadowRoot.querySelector(".chips");
    chips.innerHTML = "";
    const chip = (html, cls) => { const s = document.createElement("span"); s.className = "chip" + (cls ? " " + cls : ""); s.innerHTML = html; chips.appendChild(s); return s; };
    chip(`<b>${routers.length}</b> routers`);
    chip(`<b>${ends.length}</b> end devices`);
    if (issues.length) {
      const c = chip(`⚠ <b style="color:inherit">${issues.length}</b> issue${issues.length > 1 ? "s" : ""}`, "issues");
      c.title = "Show devices that need attention";
      c.addEventListener("click", () => {
        this._panelOpen = panel.style.display !== "block";
        panel.style.display = this._panelOpen ? "block" : "none";
      });
      if (this._panelOpen) panel.style.display = "block";
    } else {
      chip("✓ All healthy", "ok");
    }
  }

  // Move device labels that would overlap a label drawn before them a line further down (hub labels stay put).
  _spreadLabels(nodeEls, pos) {
    const items = [];
    for (const [ieee, g] of nodeEls) {
      const t = g.querySelector("text.label");
      const p = pos.get(ieee);
      if (!t || !p) continue;
      let b;
      try { b = t.getBBox(); } catch (e) { return; }
      if (!b.width) return; // not rendered yet
      items.push({ t, hub: t.classList.contains("hub"), x: p.x + b.x, y: p.y + b.y, w: b.width, h: b.height, base: Number(t.getAttribute("y")) });
    }
    items.sort((a, b) => (b.hub - a.hub) || a.y - b.y || a.x - b.x);
    const placed = [];
    const hits = (a, dy) => placed.some((o) => a.x < o.x + o.w && o.x < a.x + a.w && a.y + dy < o.y + o.h && o.y < a.y + dy + a.h);
    for (const it of items) {
      let dy = 0;
      if (!it.hub) for (let k = 0; k < 4 && hits(it, dy); k++) dy += it.h;
      if (dy) it.t.setAttribute("y", it.base + dy);
      placed.push({ x: it.x, y: it.y + dy, w: it.w, h: it.h });
    }
  }

  _focus(ieee, pos, adj, nodeEls, linkEls, scene) {
    const p = pos.get(ieee);
    if (!p || !this._home) return;
    const w = this._home.w / 2.2, h = this._home.h / 2.2;
    this._view = { x: p.x - w / 2, y: p.y - h / 2, w, h };
    this._applyView();
    this._trace(ieee, adj, nodeEls, linkEls, scene);
    clearTimeout(this._focusTimer);
    this._focusTimer = setTimeout(() => this._untrace(nodeEls, linkEls, scene), 4000);
  }

  _visibleSet() {
    const m = this._meta;
    const all = [...m.byIeee.values()];
    const vis = new Set([m.coord.ieee]);
    if (this._filter === "routers") {
      for (const d of all) if (d.device_type === "Router") vis.add(d.ieee);
    } else if (this._filter === "end") {
      for (const d of all) {
        if (d.device_type === "Router" || d.device_type === "Coordinator") continue;
        vis.add(d.ieee);
        const p = m.parent.get(d.ieee);
        if (p) vis.add(p.ieee);
      }
    } else if (this._filter === "issues") {
      for (const ieee of m.issueOf.keys()) {
        // The device plus its path back to the coordinator.
        let cur = ieee, guard = 0;
        while (cur && !vis.has(cur) && guard++ < 10) {
          vis.add(cur);
          const p = m.parent.get(cur) || m.uplink.get(cur);
          cur = p ? p.ieee : null;
        }
      }
    } else {
      for (const d of all) vis.add(d.ieee);
    }
    return vis;
  }

  _matches(vis) {
    const q = (this._query || "").trim().toLowerCase();
    if (!q) return null;
    const out = [];
    for (const ieee of vis) {
      const d = this._meta.byIeee.get(ieee);
      const hay = [d.device_type === "Coordinator" ? "coordinator" : "", this._name(d), d.name, d.manufacturer, d.model, d.device_type]
        .filter(Boolean).join(" ").toLowerCase();
      if (hay.includes(q)) out.push(ieee);
    }
    return out;
  }

  _applyFilters() {
    const root = this.shadowRoot;
    const clear = root.querySelector(".search .clear");
    if (clear) clear.style.display = this._query ? "block" : "none";
    if (!this._meta) return;
    const m = this._meta;
    const vis = this._visibleSet();
    for (const [ieee, g] of m.nodeEls) g.classList.toggle("gone", !vis.has(ieee));
    for (const l of m.linkEls) {
      const hide = !vis.has(l.a) || !vis.has(l.b) || (!this._showMesh && l.el.classList.contains("mesh"));
      l.el.classList.toggle("gone", hide);
    }
    const matches = this._matches(vis);
    m.scene.classList.toggle("searching", !!matches);
    const set = new Set(matches || []);
    for (const [ieee, g] of m.nodeEls) g.classList.toggle("match", set.has(ieee));
    const count = root.querySelector(".count");
    const shown = [...vis].filter((i) => i !== m.coord.ieee).length;
    if (matches) count.textContent = matches.length ? `${matches.length} match${matches.length > 1 ? "es" : ""} · Enter to zoom` : "No matches";
    else count.textContent = this._filter === "all" ? "" : `${shown} shown`;
    this._lastMatches = matches;
  }

  _focusFirstMatch() {
    const m = this._meta;
    if (!m || !this._lastMatches || !this._lastMatches.length) return;
    if (this._lastMatches.length === 1) {
      this._focus(this._lastMatches[0], m.pos, m.adj, m.nodeEls, m.linkEls, m.scene);
      return;
    }
    // Several matches: zoom to fit all of them.
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const i of this._lastMatches) {
      const p = m.pos.get(i);
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    const pad = 120;
    this._view = { x: minX - pad, y: minY - pad, w: Math.max(300, maxX - minX + pad * 2), h: Math.max(220, maxY - minY + pad * 2) };
    this._applyView();
  }

  _bendAround(a, b, base) {
    // Coordinator sits at the origin; bow a link outwards if it would pass behind it.
    if ((a.x === 0 && a.y === 0) || (b.x === 0 && b.y === 0)) return base;
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    const t = Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / (len * len)));
    const dist = Math.hypot(a.x + dx * t, a.y + dy * t);
    if (dist > 80) return base;
    const px = -dy / len, py = dx / len;
    const side = (a.x + b.x) / 2 * px + (a.y + b.y) / 2 * py;
    return (side >= 0 ? 1 : -1) * Math.min(0.5, 200 / len);
  }

  _trace(ieee, adj, nodeEls, linkEls, scene) {
    const set = new Set([ieee, ...(adj.get(ieee) || [])]);
    scene.classList.add("dim");
    for (const [id, g] of nodeEls) g.classList.toggle("hl", set.has(id));
    for (const l of linkEls) l.el.classList.toggle("hl", l.a === ieee || l.b === ieee);
  }

  _untrace(nodeEls, linkEls, scene) {
    scene.classList.remove("dim");
    for (const g of nodeEls.values()) g.classList.remove("hl");
    for (const l of linkEls) l.el.classList.remove("hl");
  }

  _fillTip(d, tip, byIeee, parent, uplink, iss) {
    const e = this._esc.bind(this);
    const p = parent.get(d.ieee);
    const u = uplink.get(d.ieee);
    const via = p ? byIeee.get(p.ieee) : u ? byIeee.get(u.ieee) : null;
    const viaName = via ? (via.device_type === "Coordinator" ? "Coordinator" : this._name(via)) : null;
    const lqi = d.lqi != null ? d.lqi : p ? p.lqi : u ? u.lqi : null;
    const bat = d.device_type !== "Router" && d.device_type !== "Coordinator" ? this._battery(d) : null;
    const rows = [
      `<div class="t">${e(d.device_type === "Coordinator" ? "Coordinator" : this._name(d))}</div>`,
      `<div class="s">${e(d.device_type)} · ${e(d.manufacturer || "")} ${e(d.model || "")}</div>`,
    ];
    if (lqi != null) {
      rows.push(`<div>Signal: LQI <b>${lqi}</b>${d.rssi != null && d.rssi !== 0 ? ` · RSSI ${d.rssi} dBm` : ""}</div>`);
      rows.push(`<div class="bar"><div style="width:${Math.round((lqi / 255) * 100)}%;background:${this._lqiColor(lqi)}"></div></div>`);
    }
    if (bat != null) rows.push(`<div>Battery: <b>${Math.round(bat)} %</b></div>`);
    if (viaName && d.device_type !== "Coordinator") {
      const how = u ? (u.source === "route" ? " (routing table)" : " (estimated)") : "";
      rows.push(`<div>Connected via: <b>${e(viaName)}</b><span class="s">${how}</span></div>`);
    }
    const seen = this._parseHaTime(d.last_seen);
    if (Number.isFinite(seen)) {
      const ago = Date.now() - seen;
      const when = new Date(seen).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      rows.push(`<div class="s">Last seen ${ago < 60000 ? "just now" : e(this._ageText(ago)) + " ago"} (${e(when)})</div>`);
    }
    if (iss) rows.push(`<div style="color:${iss.sev >= 2 ? "#ef5350" : "#ffa726"};font-weight:600">${iss.why.map((w) => e(w)).join("<br>")}</div>`);
    if (d.device_type !== "Coordinator") rows.push(`<div class="hist"></div>`);
    tip.innerHTML = rows.join("");
    tip.style.display = "block";
    this._tipFor = d.ieee;
    if (d.device_type !== "Coordinator") {
      this._history(d).then((h) => {
        if (this._tipFor !== d.ieee) return;
        const slot = tip.querySelector(".hist");
        if (slot) slot.innerHTML = this._sparkline(h);
      });
    }
  }

  _moveTip(ev, tip) {
    const box = tip.parentElement.getBoundingClientRect();
    const tw = tip.offsetWidth || 290, th = tip.offsetHeight || 200;
    let x = ev.clientX - box.left + 16, y = ev.clientY - box.top + 16;
    if (x + tw > box.width) x = ev.clientX - box.left - tw - 12;
    if (y + th > box.height) y = Math.max(4, box.height - th - 4);
    tip.style.left = x + "px";
    tip.style.top = y + "px";
  }

  _fit() {
    if (!this._home) return;
    this._view = Object.assign({}, this._home);
    this._applyView();
  }

  _isZoomed() {
    return !!(this._view && this._home && this._view.w < this._home.w * 0.98);
  }

  // Keep the view inside the whole map: no zooming out past the full view, no panning off its edges.
  _clampView(v) {
    const H = this._home;
    if (!v || !H) return v;
    let { x, y, w, h } = v;
    const k = Math.max(w / H.w, h / H.h);
    if (k >= 0.999) return Object.assign({}, H);
    x = Math.min(Math.max(x, H.x), H.x + H.w - w);
    y = Math.min(Math.max(y, H.y), H.y + H.h - h);
    return { x, y, w, h };
  }

  _applyView() {
    if (this._view) this._view = this._clampView(this._view);
    if (this._svg && this._view) {
      const v = this._view;
      this._svg.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`);
    }
    // hass-swipe-navigation ignores touches that start on a ".swiper" element. Zoomed in, a swipe pans the map;
    // at the full view it changes the dashboard view as usual.
    const wrap = this.shadowRoot && this.shadowRoot.querySelector(".wrap");
    if (wrap) {
      wrap.classList.toggle("swiper", this._isZoomed());
      wrap.classList.toggle("zoomed", this._isZoomed());
    }
  }

  _toSvg(cx, cy) {
    const wrap = this.shadowRoot.querySelector(".wrap");
    const r = wrap.getBoundingClientRect();
    const v = this._view;
    const scale = Math.max(v.w / r.width, v.h / r.height);
    const ox = v.x + (v.w - r.width * scale) / 2, oy = v.y + (v.h - r.height * scale) / 2;
    return { x: ox + (cx - r.left) * scale, y: oy + (cy - r.top) * scale, scale };
  }

  // Zoom by factor f (>1 zooms out) keeping the SVG point pt fixed on screen.
  _zoomAt(pt, f, base) {
    const v = base || this._view;
    const w = Math.min(this._home.w, Math.max(this._home.w / 8, v.w * f));
    const k = w / v.w;
    return { x: pt.x - (pt.x - v.x) * k, y: pt.y - (pt.y - v.y) * k, w, h: v.h * k };
  }

  _zoomBy(f) {
    if (!this._view) return;
    const r = this.shadowRoot.querySelector(".wrap").getBoundingClientRect();
    this._view = this._zoomAt(this._toSvg(r.left + r.width / 2, r.top + r.height / 2), f);
    this._applyView();
  }

  _enablePanZoom(wrap) {
    if (wrap._zmcBound) return;
    wrap._zmcBound = true;
    wrap.addEventListener("wheel", (ev) => {
      if (!this._view) return;
      if (ev.deltaY > 0 && !this._isZoomed()) return; // nothing to zoom out of: let the page scroll
      ev.preventDefault();
      this._view = this._zoomAt(this._toSvg(ev.clientX, ev.clientY), ev.deltaY > 0 ? 1.12 : 1 / 1.12);
      this._applyView();
    }, { passive: false });

    // One pointer pans, two pointers pinch-zoom (touch screens).
    const pts = new Map();
    let pan = null, pinch = null;
    const mid = () => { const a = [...pts.values()]; return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2 }; };
    const dist = () => { const a = [...pts.values()]; return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1; };
    wrap.addEventListener("pointerdown", (ev) => {
      if (!this._view) return;
      this._lastPointer = ev.pointerType;
      pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (pts.size === 1) {
        pan = ev.pointerType === "touch" && !this._isZoomed() ? null
          : { x: ev.clientX, y: ev.clientY, v: Object.assign({}, this._view), s: this._toSvg(ev.clientX, ev.clientY).scale };
        this._moved = false;
        if (!ev.target.closest || !ev.target.closest(".node")) this._clearTap();
      } else if (pts.size === 2) {
        const m = mid();
        pinch = { d: dist(), m, v: Object.assign({}, this._view), pt: this._toSvg(m.x, m.y) };
        pan = null;
        this._moved = true;
      }
    });
    const opts = { signal: this._ac.signal };
    window.addEventListener("pointermove", (ev) => {
      if (!pts.has(ev.pointerId)) return;
      pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (pinch && pts.size >= 2) {
        const m = mid();
        const z = this._zoomAt(pinch.pt, pinch.d / dist(), pinch.v);
        this._view = z;
        const s = this._toSvg(m.x, m.y).scale;
        this._view = Object.assign({}, z, { x: z.x - (m.x - pinch.m.x) * s, y: z.y - (m.y - pinch.m.y) * s });
        this._applyView();
        return;
      }
      if (!pan) return;
      const dx = ev.clientX - pan.x, dy = ev.clientY - pan.y;
      if (!this._moved && Math.hypot(dx, dy) < (ev.pointerType === "touch" ? 8 : 4)) return;
      this._moved = true;
      wrap.classList.add("dragging");
      this._view = Object.assign({}, pan.v, { x: pan.v.x - dx * pan.s, y: pan.v.y - dy * pan.s });
      this._applyView();
    }, opts);
    const up = (ev) => {
      if (!pts.has(ev.pointerId)) return;
      pts.delete(ev.pointerId);
      if (pts.size < 2) pinch = null;
      if (pts.size === 1) {
        // Continue as a pan with the remaining finger.
        const p = [...pts.values()][0];
        pan = { x: p.x, y: p.y, v: Object.assign({}, this._view), s: this._toSvg(p.x, p.y).scale };
      }
      if (pts.size === 0) {
        pan = null;
        wrap.classList.remove("dragging");
        setTimeout(() => (this._moved = false), 0);
      }
    };
    window.addEventListener("pointerup", up, opts);
    window.addEventListener("pointercancel", up, opts);
    wrap.addEventListener("dblclick", () => this._fit());
  }

  _clearTap() {
    this._tapped = null;
    const tip = this.shadowRoot.querySelector(".tip");
    if (tip) tip.style.display = "none";
    if (this._meta) this._untrace(this._meta.nodeEls, this._meta.linkEls, this._meta.scene);
  }

  _open(d) {
    if (this._config.tap_action === "none") return;
    if (this._config.tap_action === "more-info") {
      const entityId = this._mainEntity(d);
      if (entityId) {
        this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
        return;
      }
    }
    if (d.device_reg_id) {
      history.pushState(null, "", `/config/devices/device/${d.device_reg_id}`);
      window.dispatchEvent(new CustomEvent("location-changed"));
    }
  }

  // The entity that best stands for a device in the more-info dialog: a controllable one first, then a sensor.
  _mainEntity(d) {
    const order = ["light", "switch", "fan", "cover", "climate", "lock", "valve", "siren", "binary_sensor", "sensor", "button", "number", "select"];
    const states = (this._hass && this._hass.states) || {};
    const ids = (d.entities || []).map((e) => e.entity_id).filter((id) => id && states[id]);
    ids.sort((a, b) => {
      const ra = order.indexOf(a.split(".")[0]), rb = order.indexOf(b.split(".")[0]);
      return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
    });
    return ids[0] || null;
  }

  _esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
}

// Visual editor shown in the dashboard's card editor.
const ZMC_SCHEMA = [
  { name: "title", selector: { text: {} } },
  { type: "grid", name: "", schema: [
    { name: "height", selector: { text: {} } },
    { name: "refresh_minutes", selector: { number: { min: 1, max: 60, mode: "box", unit_of_measurement: "min" } } },
  ] },
  { name: "tap_action", selector: { select: { mode: "dropdown", options: [
    { value: "device", label: "Open the device page" },
    { value: "more-info", label: "Open the more-info dialog" },
    { value: "none", label: "Nothing (only show details)" },
  ] } } },
  { type: "grid", name: "", schema: [
    { name: "show_toolbar", selector: { boolean: {} } },
    { name: "show_legend", selector: { boolean: {} } },
    { name: "animate", selector: { boolean: {} } },
  ] },
  { type: "expandable", name: "", title: "Thresholds", icon: "mdi:tune-variant", schema: [
    { type: "grid", name: "", schema: [
      { name: "lqi_good", selector: { number: { min: 2, max: 255, mode: "box" } } },
      { name: "lqi_weak", selector: { number: { min: 1, max: 254, mode: "box" } } },
      { name: "battery_low", selector: { number: { min: 1, max: 100, mode: "box", unit_of_measurement: "%" } } },
      { name: "router_offline_minutes", selector: { number: { min: 1, max: 1440, mode: "box", unit_of_measurement: "min" } } },
      { name: "end_device_offline_hours", selector: { number: { min: 1, max: 168, mode: "box", unit_of_measurement: "h" } } },
    ] },
  ] },
];

const ZMC_LABELS = {
  title: "Title",
  height: "Height (CSS, e.g. 600px; empty = fill the space)",
  refresh_minutes: "Refresh every",
  tap_action: "Tapping a device",
  show_toolbar: "Search and filters",
  show_legend: "Legend",
  animate: "Animations",
  lqi_good: "Strong signal from LQI",
  lqi_weak: "Weak signal below LQI",
  battery_low: "Low battery at or below",
  router_offline_minutes: "Router silent after",
  end_device_offline_hours: "End device silent after",
};

class ZigbeeMeshCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = Object.assign({}, config);
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  _render() {
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.schema = ZMC_SCHEMA;
      this._form.computeLabel = (s) => ZMC_LABELS[s.name] || s.name;
      this._form.addEventListener("value-changed", (ev) => {
        const config = Object.assign({}, ev.detail.value);
        // Keep the saved YAML short: leave out empty fields and values that equal the defaults.
        for (const k of Object.keys(config)) {
          if (config[k] === "" || config[k] == null || (k !== "title" && k !== "type" && config[k] === ZMC_DEFAULTS[k])) delete config[k];
        }
        this._config = config;
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
      });
      this.appendChild(this._form);
    }
    if (this._hass) this._form.hass = this._hass;
    // Show the defaults in the form without writing them into the saved config.
    this._form.data = Object.assign({}, ZMC_DEFAULTS, this._config);
  }
}

if (!customElements.get("zigbee-mesh-card-editor")) customElements.define("zigbee-mesh-card-editor", ZigbeeMeshCardEditor);
if (!customElements.get("zigbee-mesh-card")) customElements.define("zigbee-mesh-card", ZigbeeMeshCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "zigbee-mesh-card")) {
  window.customCards.push({ type: "zigbee-mesh-card", name: "Zigbee Mesh Card", description: "Balloon map of the ZHA Zigbee network", preview: false });
}
