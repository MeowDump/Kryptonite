"use strict";

const MOD_ID = "Kryptonite";
const CORE = `M=/data/adb/modules/${MOD_ID}; [ -f "$M/kryptonite.sh" ] || M=/data/adb/modules_update/${MOD_ID}; MODDIR="$M" sh "$M/kryptonite.sh"`;
const FLOAT_KEYS = ["saturation", "contrast", "brightness", "red", "green", "blue"];
const INT_KEYS = ["max_saturation", "matrix", "color_mode", "samsung_mode", "boot_apply", "boot_delay", "oneui_unlock", "debug"];
const DRAFT_KEYS = ["saturation", "matrix", "contrast", "brightness", "red", "green", "blue", "color_mode", "samsung_mode"];
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const store = {
  get(k, d) { try { const v = localStorage.getItem("kx." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("kx." + k, JSON.stringify(v)); } catch {} }
};

/* root bridge */
const Bridge = (() => {
  let seq = 0;
  const host = () => {
    for (const name of ["ksu", "mmrl", "$" + MOD_ID]) {
      const o = window[name];
      if (o && typeof o.exec === "function") return { name, o };
    }
    return null;
  };
  const h = host();
  function exec(cmd, timeout = 20000) {
    if (!h) return Mock.exec(cmd);
    return new Promise(resolve => {
      const cb = `__kx_cb_${Date.now()}_${seq++}`;
      let done = false;
      const finish = r => { if (done) return; done = true; clearTimeout(t); try { delete window[cb]; } catch {} resolve(r); };
      const t = setTimeout(() => finish({ code: -1, out: "", err: "timeout" }), timeout);
      window[cb] = (code, out, err) => finish({ code: Number(code), out: out || "", err: err || "" });
      try {
        const r = h.o.exec(cmd, "{}", cb);
        if (typeof r === "string") finish({ code: 0, out: r, err: "" });
        else if (r && typeof r.then === "function") r.then(v => finish(typeof v === "string" ? { code: 0, out: v, err: "" } : { code: v?.errno ?? v?.code ?? 0, out: v?.stdout ?? "", err: v?.stderr ?? "" }), e => finish({ code: 1, out: "", err: String(e) }));
      } catch (e) { finish({ code: 1, out: "", err: String(e) }); }
    });
  }
  const core = args => exec(`${CORE} ${args}`);
  function edgeToEdge() {
    try { h?.o.fullScreen?.(true); } catch {}
    try { h?.o.enableEdgeToEdge?.(true); } catch {}
  }
  return { exec, core, live: !!h, name: h ? h.name : "preview", edgeToEdge };
})();

const Mock = (() => {
  const cfg = { version: "v2", saturation: "1.00", max_saturation: "0", matrix: "0", contrast: "1.00", brightness: "0.00", red: "1.00", green: "1.00", blue: "1.00", color_mode: "-1", samsung_mode: "-1", boot_apply: "1", boot_delay: "0", oneui_unlock: "0", oneui: "0", sf: "1", root: "Preview", brand: "Browser", model: "Preview device", device: "web", sdk: "36", release: "16", system_saturation: "1.00", last_apply: "" };
  let presets = "[]";
  const logLines = ["[preview] No root bridge was found, so nothing is sent to SurfaceFlinger."];
  function exec(cmd) {
    return Promise.all(cmd.split(" && ").map(run1)).then(rs => ({ code: 0, out: rs.join("\n"), err: "" })).then(r => new Promise(res => setTimeout(() => res(r), 120)));
  }
  function run1(cmd) {
    const m = cmd.match(/kryptonite\.sh"\s+(\S+)\s*(.*)$/);
    const op = m ? m[1] : "";
    const rest = m ? m[2].trim().split(/\s+/) : [];
    let out = "";
    if (op === "status") out = Object.entries(cfg).map(([k, v]) => `${k}=${v}`).join("\n");
    else if (op === "set-apply") { for (let i = 0; i + 1 < rest.length; i += 2) cfg[rest[i]] = rest[i + 1]; cfg.last_apply = String(Math.floor(Date.now() / 1000)); logLines.push(`[preview] apply saturation=${cfg.max_saturation === "1" ? "2.0" : cfg.saturation}`); out = "ok=1"; }
    else if (op === "set") { for (let i = 0; i + 1 < rest.length; i += 2) cfg[rest[i]] = rest[i + 1]; out = "ok=1"; }
    else if (op === "apply") { cfg.last_apply = String(Math.floor(Date.now() / 1000)); logLines.push(`[preview] apply saturation=${cfg.max_saturation === "1" ? "2.0" : cfg.saturation}`); out = "ok=1"; }
    else if (op === "reset") { Object.assign(cfg, { saturation: cfg.system_saturation, max_saturation: "0", matrix: "0", contrast: "1.00", brightness: "0.00", red: "1.00", green: "1.00", blue: "1.00", color_mode: "-1", samsung_mode: "-1" }); out = "ok=1"; }
    else if (op === "presets-read") out = presets;
    else if (op === "presets-write") { try { presets = decodeURIComponent(escape(atob(rest[0]))); } catch {} out = "ok=1"; }
    else if (op === "log") out = logLines.join("\n");
    else if (op === "log-clear") { logLines.length = 0; out = "ok=1"; }
    return out;
  }
  return { exec, cfg };
})();

const parseKV = txt => {
  const o = {};
  String(txt).split(/\r?\n/).forEach(l => { const i = l.indexOf("="); if (i > 0) o[l.slice(0, i).trim()] = l.slice(i + 1).trim(); });
  return o;
};

/* colour science */
const Color = (() => {
  const lin = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const enc = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  function hexToRgb(hex) {
    const m = String(hex).trim().match(/^#?([0-9a-f]{6})$/i);
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  function cssToRgb(css) {
    if (!css) return null;
    const probe = document.createElement("i");
    probe.style.color = css.trim();
    if (!probe.style.color) return null;
    document.body.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    const m = c.match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
    return m ? [m[1] / 255, m[2] / 255, m[3] / 255] : null;
  }
  function rgbToOklch([r, g, b]) {
    r = lin(r); g = lin(g); b = lin(b);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
  }
  function oklchToLinear(L, C, H) {
    const a = C * Math.cos(H * Math.PI / 180), b = C * Math.sin(H * Math.PI / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  }
  const inGamut = c => c.every(v => v >= -1e-4 && v <= 1 + 1e-4);
  function toneHex(tone, C, H) {
    const L = tone <= 8 ? Math.cbrt(tone / 903.3) : (tone + 16) / 116;
    let lo = 0, hi = C, rgb = oklchToLinear(L, C, H);
    if (!inGamut(rgb)) {
      for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (inGamut(oklchToLinear(L, mid, H))) lo = mid; else hi = mid; }
      rgb = oklchToLinear(L, lo, H);
    }
    return "#" + rgb.map(v => Math.round(Math.min(1, Math.max(0, enc(Math.min(1, Math.max(0, v))))) * 255).toString(16).padStart(2, "0")).join("");
  }
  function scheme(seedRgb, mode) {
    const [, c0, h] = rgbToOklch(seedRgb);
    const P = t => toneHex(t, Math.min(Math.max(c0, 0.09), 0.17), h);
    const S = t => toneHex(t, 0.045, h);
    const T = t => toneHex(t, 0.09, (h + 60) % 360);
    const N = t => toneHex(t, 0.008, h);
    const V = t => toneHex(t, 0.02, h);
    const W = t => toneHex(t, 0.12, 90);
    if (mode === "light") return {
      primary: P(40), "on-primary": P(100), "primary-container": P(90), "on-primary-container": P(10),
      "secondary-container": S(90), "on-secondary-container": S(10), tertiary: T(40), "on-tertiary": T(100), "tertiary-container": T(90), "on-tertiary-container": T(10),
      surface: N(98), "surface-dim": N(87), "surface-c-lowest": N(100), "surface-c-low": N(96), "surface-c": N(94), "surface-c-high": N(92), "surface-c-highest": N(90),
      "on-surface": N(10), "on-surface-variant": V(30), outline: V(50), "outline-variant": V(80), "inverse-surface": N(20), "inverse-on-surface": N(95),
      "warn-container": W(90), "on-warn-container": W(10)
    };
    const black = mode === "amoled";
    return {
      primary: P(80), "on-primary": P(20), "primary-container": P(30), "on-primary-container": P(90),
      "secondary-container": S(30), "on-secondary-container": S(90), tertiary: T(80), "on-tertiary": T(20), "tertiary-container": T(30), "on-tertiary-container": T(90),
      surface: black ? "#000000" : N(6), "surface-dim": N(6), "surface-c-lowest": black ? "#000000" : N(4), "surface-c-low": black ? N(6) : N(10), "surface-c": black ? N(9) : N(12), "surface-c-high": black ? N(13) : N(17), "surface-c-highest": black ? N(18) : N(22),
      "on-surface": N(90), "on-surface-variant": V(80), outline: V(60), "outline-variant": V(30), "inverse-surface": N(90), "inverse-on-surface": N(20),
      "warn-container": W(30), "on-warn-container": W(90)
    };
  }
  return { hexToRgb, cssToRgb, scheme };
})();

/* display matrix maths (mirrors SurfaceFlinger) */
const Mat = (() => {
  const I = () => [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];
  function sat(s) {
    const lr = 0.213 * (1 - s), lg = 0.715 * (1 - s), lb = 0.072 * (1 - s);
    return [[lr + s, lg, lb, 0], [lr, lg + s, lb, 0], [lr, lg, lb + s, 0]];
  }
  function client(c) {
    const k = c.contrast, o = 0.5 * (1 - k) + c.brightness;
    return [[k * c.red, 0, 0, o], [0, k * c.green, 0, o], [0, 0, k * c.blue, o]];
  }
  function mul(A, B) {
    const R = I();
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) R[i][j] = A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j];
      R[i][3] = A[i][0] * B[0][3] + A[i][1] * B[1][3] + A[i][2] * B[2][3] + A[i][3];
    }
    return R;
  }
  function inv(M) {
    const [a, b, c] = M[0], [d, e, f] = M[1], [g, h, i] = M[2];
    const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if (Math.abs(det) < 1e-3) return null;
    const A = [[(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det], [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det], [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det]];
    const t = M.map(r => r[3]);
    return A.map(r => [r[0], r[1], r[2], -(r[0] * t[0] + r[1] * t[1] + r[2] * t[2])]);
  }
  function effective(c, allowAdv) {
    const s = c.max_saturation ? 2 : c.saturation;
    let M = sat(s);
    if (allowAdv && c.matrix) M = mul(client(c), M);
    return M;
  }
  const fe = M => [...M[0].slice(0, 3), 0, M[0][3], ...M[1].slice(0, 3), 0, M[1][3], ...M[2].slice(0, 3), 0, M[2][3], 0, 0, 0, 1, 0].map(v => +v.toFixed(4)).join(" ");
  return { effective, mul, inv, fe };
})();

/* state */
const S = {
  info: {},
  saved: null,
  draft: null,
  applied: null,
  presets: [],
  prefs: {
    theme: store.get("theme", "system"),
    seed: store.get("seed", "#ff3366"),
    font: store.get("font", "flex"),
    reduce: store.get("reduce", false),
    live: store.get("live", false)
  },
  hostSeed: null
};

const num = (v, d) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
function cfgFrom(kv) {
  const c = {};
  FLOAT_KEYS.forEach(k => c[k] = num(kv[k], k === "brightness" ? 0 : 1));
  INT_KEYS.forEach(k => c[k] = Math.round(num(kv[k], k === "color_mode" || k === "samsung_mode" ? -1 : k === "boot_apply" ? 1 : 0)));
  return c;
}
const isOneUI = () => S.info.oneui === "1";
const advAllowed = c => !isOneUI() || !!(c || S.draft).oneui_unlock;
const sysSat = () => num(S.info.system_saturation, 1);
const same = (a, b) => DRAFT_KEYS.every(k => Math.abs(a[k] - b[k]) < 0.005);

/* UI helpers */
function snack(msg, ms = 2600) {
  const el = $("#snackbar");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(snack.t);
  snack.t = setTimeout(() => el.classList.remove("show"), ms);
}

function dialog({ title, text, icon = "info", ok = "OK", cancel = "Cancel", input = null }) {
  return new Promise(resolve => {
    const d = $("#dialog"), inp = $("#dlgInput");
    $("#dlgTitle").textContent = title;
    $("#dlgText").textContent = text || "";
    $("#dlgText").hidden = !text;
    $("#dlgIcon").setAttribute("href", "#i-" + icon);
    $("#dlgOk").textContent = ok;
    $("#dlgCancel").textContent = cancel;
    $("#dlgCancel").hidden = !cancel;
    inp.hidden = input === null;
    inp.value = input || "";
    d.hidden = false;
    if (input !== null) setTimeout(() => inp.focus(), 60);
    const close = v => { d.hidden = true; $("#dlgOk").onclick = $("#dlgCancel").onclick = d.onclick = null; resolve(v); };
    $("#dlgOk").onclick = () => close(input !== null ? inp.value.trim() : true);
    $("#dlgCancel").onclick = () => close(input !== null ? null : false);
    d.onclick = e => { if (e.target === d) close(input !== null ? null : false); };
  });
}

const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 30)));
let overlayT = null;
async function overlay(msg) {
  clearTimeout(overlayT);
  $("#busyText").textContent = msg;
  $("#busy").hidden = false;
  document.activeElement?.blur?.();
  await nextFrame();
}
function overlayOff() {
  clearTimeout(overlayT);
  overlayT = setTimeout(() => { $("#busy").hidden = true; }, 180);
}

const fmt = (k, v) => {
  if (k === "boot_delay") return `${Math.round(v)} s`;
  if (k === "warmth") return `${v > 0 ? "+" : ""}${Math.round(v)}`;
  if (k === "brightness") return `${v > 0 ? "+" : ""}${v.toFixed(2)}`;
  return v.toFixed(2);
};

/* expressive slider */
const sliders = {};
function makeSlider(el) {
  const key = el.dataset.key, min = +el.dataset.min, max = +el.dataset.max, step = +el.dataset.step;
  el.tabIndex = 0;
  el.setAttribute("role", "slider");
  el.innerHTML = '<div class="tr act"></div><div class="tr ina"></div><div class="hd"></div><div class="bubble"></div>';
  let value = min, stopEl = null;
  const bubble = $(".bubble", el);
  const api = {
    key,
    get value() { return value; },
    set(v, silent) {
      v = Math.min(max, Math.max(min, Math.round(v / step) * step));
      value = +v.toFixed(4);
      const p = (value - min) / (max - min) * 100;
      el.style.setProperty("--p", p + "%");
      bubble.textContent = fmt(key, value);
      el.setAttribute("aria-valuenow", value);
      if (!silent) api.oninput?.(value);
    },
    stop(v) {
      if (v === null || v === undefined) { stopEl?.remove(); stopEl = null; return; }
      if (!stopEl) { stopEl = document.createElement("div"); stopEl.className = "stop"; el.appendChild(stopEl); }
      stopEl.style.left = ((v - min) / (max - min) * 100) + "%";
    },
    oninput: null,
    oncommit: null,
    onlocked: null
  };
  if (el.dataset.mid !== undefined) api.stop(+el.dataset.mid);
  const fromX = x => { const r = el.getBoundingClientRect(); return min + (Math.min(Math.max(x - r.left, 0), r.width) / r.width) * (max - min); };
  let tapStart = null;
  el.addEventListener("pointerdown", e => {
    if (el.classList.contains("locked")) { tapStart = { x: e.clientX, y: e.clientY, t: Date.now() }; return; }
    el.setPointerCapture(e.pointerId);
    el.classList.add("drag");
    api.set(fromX(e.clientX));
  });
  el.addEventListener("pointermove", e => { if (el.classList.contains("drag")) api.set(fromX(e.clientX)); });
  const end = () => { if (!el.classList.contains("drag")) return; el.classList.remove("drag"); api.oncommit?.(value); };
  el.addEventListener("pointerup", e => {
    if (tapStart && el.classList.contains("locked")) {
      if (Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) < 10 && Date.now() - tapStart.t < 600) api.onlocked?.();
      tapStart = null;
      return;
    }
    end();
  });
  el.addEventListener("pointercancel", end);
  el.addEventListener("keydown", e => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!d) return;
    if (el.classList.contains("locked")) { e.preventDefault(); api.onlocked?.(); return; }
    e.preventDefault();
    api.set(value + d * step);
    api.oncommit?.(value);
  });
  sliders[key] = api;
  return api;
}

/* tuning lock */
const TUNE_KEYS = ["contrast", "brightness", "warmth", "red", "green", "blue"];
let tuneLocked = true;
function setTuneLock(locked) {
  tuneLocked = locked;
  TUNE_KEYS.forEach(k => {
    const el = $(`.m3-slider[data-key="${k}"]`);
    el.classList.toggle("locked", locked);
    el.classList.remove("drag");
    el.tabIndex = locked ? -1 : 0;
    el.setAttribute("aria-disabled", locked ? "true" : "false");
  });
  const b = $("#tuneLock");
  b.classList.toggle("open", !locked);
  b.setAttribute("aria-pressed", locked ? "false" : "true");
  b.setAttribute("aria-label", locked ? "Unlock sliders" : "Lock sliders");
  $("#tuneLockIc").setAttribute("href", locked ? "#i-lock" : "#i-lock_open");
  $("#tuneSub").textContent = locked ? "Sliders are locked. Tap the lock to edit them." : "Contrast, brightness and RGB balance";
}
function nudgeLock() {
  const b = $("#tuneLock");
  b.classList.remove("shake");
  void b.offsetWidth;
  b.classList.add("shake");
  snack("Colour tuning is locked. Tap the lock to edit.");
}

/* theme */
function systemDark() { return window.matchMedia?.("(prefers-color-scheme: dark)").matches; }
function applyTheme() {
  const p = S.prefs;
  const mode = p.theme === "system" ? (systemDark() ? "dark" : "light") : p.theme;
  const seedCss = p.seed === "dynamic" ? S.hostSeed : p.seed;
  const rgb = Color.hexToRgb(seedCss) || Color.cssToRgb(seedCss) || Color.hexToRgb("#ff3366");
  const darkMode = p.theme === "amoled" ? "amoled" : "dark";
  const cache = { light: mode === "light" ? null : Color.scheme(rgb, "light"), dark: mode === "light" ? Color.scheme(rgb, darkMode) : null };
  const sch = Color.scheme(rgb, mode);
  if (mode === "light") cache.light = sch; else cache.dark = sch;
  store.set("themeCache", cache);
  const root = document.documentElement.style;
  Object.entries(sch).forEach(([k, v]) => root.setProperty("--md-" + k, v));
  root.colorScheme = mode === "light" ? "light" : "dark";
  document.querySelector('meta[name="color-scheme"]').content = mode === "light" ? "light" : "dark";
  const html = document.documentElement.classList;
  html.toggle("reduce", !!p.reduce);
  html.remove("f-mona", "f-system");
  if (p.font !== "flex") html.add("f-" + p.font);
  setSeg("#themeSeg", p.theme);
  setSeg("#fontSeg", p.font);
  $$(".swatch").forEach(s => s.classList.toggle("sel", s.dataset.seed === p.seed));
  $("#reduceMotion").checked = !!p.reduce;
}
function savePref(k, v) { S.prefs[k] = v; store.set(k, v); applyTheme(); }

function detectHostSeed() {
  const cs = getComputedStyle(document.documentElement);
  for (const v of ["--primary", "--md-sys-color-primary", "--colorPrimary", "--accent"]) {
    const val = cs.getPropertyValue(v).trim();
    if (val && Color.cssToRgb(val)) return val;
  }
  return null;
}

function buildSwatches() {
  const list = [["dynamic", "Dynamic"], ["#ff3366", "Kryptonite"], ["#4da3ff", "Sky"], ["#2e9e6a", "Mint"], ["#7c4dff", "Violet"], ["#ff8a00", "Amber"], ["#00a3a3", "Teal"], ["#e53935", "Ruby"]];
  const box = $("#swatches");
  box.innerHTML = "";
  list.forEach(([seed, name]) => {
    if (seed === "dynamic" && !S.hostSeed) return;
    const b = document.createElement("button");
    b.className = "swatch" + (seed === "dynamic" ? " dyn" : "");
    b.dataset.seed = seed;
    b.title = name;
    b.setAttribute("aria-label", name);
    if (seed !== "dynamic") b.style.setProperty("--c", seed);
    b.innerHTML = '<svg class="ic"><use href="#i-check"/></svg>';
    b.onclick = () => savePref("seed", seed);
    box.appendChild(b);
  });
  if (S.prefs.seed === "dynamic" && !S.hostSeed) S.prefs.seed = "#ff3366";
}

function setSeg(sel, v) { $$(sel + " button").forEach(b => b.classList.toggle("sel", String(b.dataset.v) === String(v))); }

/* presets */
const BUILTIN = () => [
  { name: "Natural", icon: "landscape", sw: "#6d8b74", v: { saturation: sysSat(), matrix: 0, contrast: 1, brightness: 0, red: 1, green: 1, blue: 1 } },
  { name: "Vivid", icon: "palette", sw: "#e91e63", v: { saturation: 1.25, matrix: 0, contrast: 1, brightness: 0, red: 1, green: 1, blue: 1 } },
  { name: "Punchy", icon: "bolt", sw: "#ff6d00", v: { saturation: 1.5, matrix: 1, contrast: 1.06, brightness: 0, red: 1, green: 1, blue: 1 } },
  { name: "Max", icon: "local_fire_department", sw: "#d50000", v: { saturation: 2, matrix: 0, contrast: 1, brightness: 0, red: 1, green: 1, blue: 1 } },
  { name: "Cinema", icon: "movie", sw: "#a1662f", v: { saturation: 1.1, matrix: 1, contrast: 1.03, brightness: 0, red: 1, green: 0.96, blue: 0.88 } },
  { name: "Cool", icon: "ac_unit", sw: "#2979ff", v: { saturation: 1.15, matrix: 1, contrast: 1, brightness: 0, red: 0.92, green: 0.97, blue: 1 } },
  { name: "Mono", icon: "filter_b_and_w", sw: "#616161", v: { saturation: 0, matrix: 0, contrast: 1, brightness: 0, red: 1, green: 1, blue: 1 } },
  { name: "Reading", icon: "bedtime", sw: "#8d6e63", v: { saturation: 0.7, matrix: 1, contrast: 1, brightness: -0.04, red: 1, green: 0.9, blue: 0.75 } }
];
const PRESET_KEYS = ["saturation", "matrix", "contrast", "brightness", "red", "green", "blue"];
function presetMatches(v) { return PRESET_KEYS.every(k => Math.abs((v[k] ?? 0) - S.draft[k]) < 0.005) && !S.draft.max_saturation; }

function renderPresets() {
  const box = $("#presets");
  box.innerHTML = "";
  const all = [...BUILTIN().map(p => ({ ...p, builtin: true })), ...S.presets.map((p, i) => ({ ...p, icon: "favorite", sw: "var(--md-tertiary)", idx: i }))];
  all.forEach((p, n) => {
    const b = document.createElement("button");
    b.className = "preset" + (S.draft && presetMatches(p.v) ? " sel" : "");
    b.innerHTML = `<span class="ps sh-${n % 7}" style="--sw:${p.sw}"><svg class="ic"><use href="#i-${p.icon}"/></svg></span><span></span>`;
    b.lastChild.textContent = p.name;
    b.onclick = () => usePreset(p);
    if (!p.builtin) {
      const x = document.createElement("span");
      x.className = "x";
      x.innerHTML = '<svg class="ic"><use href="#i-close"/></svg>';
      x.onclick = async e => {
        e.stopPropagation();
        if (await dialog({ title: "Delete preset?", text: `"${p.name}" will be removed.`, icon: "delete", ok: "Delete" })) {
          S.presets.splice(p.idx, 1);
          await savePresets();
          renderPresets();
        }
      };
      b.appendChild(x);
    }
    box.appendChild(b);
  });
}

function usePreset(p) {
  Object.assign(S.draft, p.v);
  S.draft.max_saturation = 0;
  if (p.v.matrix && !advAllowed()) snack(`${p.name}: only saturation is used on One UI while tuning is locked`);
  syncUI();
  changed(true);
}

async function loadPresets() {
  const r = await Bridge.core("presets-read");
  try { const a = JSON.parse(r.out || "[]"); if (Array.isArray(a)) S.presets = a.filter(p => p && p.name && p.v); } catch { S.presets = store.get("presets", []); }
}
async function savePresets() {
  const json = JSON.stringify(S.presets);
  store.set("presets", S.presets);
  const b64 = btoa(unescape(encodeURIComponent(json)));
  await Bridge.core(`presets-write '${b64}'`);
}

/* sync */
function warmthOf(d) { return Math.max(-50, Math.min(50, Math.round((d.red - d.blue) / 0.006))); }

function syncUI() {
  const d = S.draft;
  ["saturation", "contrast", "brightness", "red", "green", "blue"].forEach(k => sliders[k].set(d[k], true));
  sliders.warmth.set(warmthOf(d), true);
  sliders.boot_delay.set(d.boot_delay, true);
  sliders.saturation.stop(sysSat());
  $$("[data-out]").forEach(o => {
    const k = o.dataset.out;
    o.textContent = fmt(k, k === "warmth" ? warmthOf(d) : d[k]);
  });
  const shown = d.max_saturation ? 2 : d.saturation;
  $("#satValue").textContent = shown.toFixed(2);
  $("#satSub").textContent = d.max_saturation ? "Max saturation is on. The slider sets your level for when it's off." : `System default ${sysSat().toFixed(2)}`;
  $("#maxSat").checked = !!d.max_saturation;
  $("#maxCard").classList.toggle("on", !!d.max_saturation);
  $("#satCard").hidden = !!d.max_saturation;
  $("#matrixOn").checked = !!d.matrix;
  const adv = advAllowed();
  $("#matrixOn").disabled = !adv;
  $("#tuning").classList.toggle("off", !d.matrix || !adv);
  ["contrast", "brightness", "warmth", "red", "green", "blue"].forEach(k => $(`.m3-slider[data-key="${k}"]`).classList.toggle("disabled", !adv));
  $("#matrixLock").hidden = adv || !isOneUI();
  $("#modeLock").hidden = adv || !isOneUI();
  $("#colorMode").classList.toggle("disabled", !adv);
  setSeg("#colorMode", d.color_mode);
  $("#modeHint").textContent = ["System leaves your ROM's choice alone.", "Managed: colour-accurate sRGB, like Natural.", "Native: the panel's full gamut with no colour management.", "Enhanced: managed colour with the ROM's boost, like Boosted."][d.color_mode + 1];
  setSeg("#samsungMode", d.samsung_mode);
  $("#bootApply").checked = !!d.boot_apply;
  $("#liveApply").checked = !!S.prefs.live;
  $("#oneuiUnlock").checked = !!d.oneui_unlock;
  $("#debugLog").checked = !!d.debug;
  updatePreview();
  renderPresets();
}

let holdOriginal = false;
function updatePreview() {
  const cur = S.applied ? Mat.inv(Mat.effective(S.applied, advAllowed(S.applied))) : null;
  const target = holdOriginal ? Mat.effective({ saturation: sysSat(), max_saturation: 0, matrix: 0 }, false) : Mat.effective(S.draft, advAllowed(S.draft));
  const M = cur ? Mat.mul(target, cur) : target;
  $("#kfxm").setAttribute("values", Mat.fe(M));
  const s = S.draft.max_saturation ? 2 : S.draft.saturation;
  const k = S.draft.matrix && advAllowed() ? S.draft.contrast : 1;
  const b = S.draft.matrix && advAllowed() ? 1 + S.draft.brightness : 1;
  document.body.style.setProperty("--css-filter", holdOriginal ? "none" : `saturate(${s}) contrast(${k}) brightness(${b})`);
}

function isDirty() { return !S.applied || !same(S.draft, S.applied) || S.draft.max_saturation !== S.applied.max_saturation; }
function changed(fromPreset) {
  const d = isDirty();
  $("#applyBtn").classList.toggle("dirty", d);
  if (d) $("#toolbar").classList.remove("hide");
  if (S.prefs.live && fromPreset !== "drag") scheduleLive();
}
let liveT = null;
function scheduleLive() { clearTimeout(liveT); liveT = setTimeout(() => { if (isDirty()) apply(true); }, 250); }

/* actions */
let busy = false;
async function apply(quiet) {
  if (busy) return;
  busy = true;
  const btn = $("#applyBtn");
  btn.classList.add("busy");
  if (!quiet) await overlay("Applying your colours…");
  const d = S.draft;
  const args = [...FLOAT_KEYS.map(k => `${k} ${d[k].toFixed(2)}`), ...["max_saturation", "matrix", "color_mode", "samsung_mode"].map(k => `${k} ${d[k] | 0}`)].join(" ");
  const r = await Bridge.core(`set-apply ${args}`);
  btn.classList.remove("busy");
  if (!quiet) overlayOff();
  busy = false;
  const kv = parseKV(r.out);
  if (kv.error === "sf_missing") {
    S.saved = { ...d };
    snack("Saved, but SurfaceFlinger wasn't found, so the screen didn't change", 4000);
  } else if (r.code === 0 && kv.ok === "1") {
    S.applied = { ...d };
    S.saved = { ...d };
    cacheStatus();
    if (!quiet) snack(Bridge.live ? "Applied to the screen" : "Applied in preview mode");
  } else if (kv.ok === "0") {
    S.applied = { ...d };
    S.saved = { ...d };
    snack("Saved, but this ROM refused part of it. The debug log has details.", 4000);
  } else {
    snack("Couldn't apply: " + (r.err || "no answer from root").slice(0, 80), 4000);
  }
  changed("drag");
  updatePreview();
  refreshInfo();
}

async function reset() {
  const ok = await dialog({ title: "Reset colours?", text: "Saturation goes back to your system default, tuning turns off and colour modes go back to the ROM's choice. Your boot and appearance settings stay.", icon: "restart_alt", ok: "Reset" });
  if (!ok || busy) return;
  busy = true;
  await overlay("Resetting colours…");
  const r = await Bridge.core("reset");
  overlayOff();
  busy = false;
  if (parseKV(r.out).ok === "1") {
    await loadStatus();
    S.applied = { ...S.draft };
    syncUI();
    changed("drag");
    snack("Back to the system look");
  } else snack("Reset failed: " + (r.err || "no answer").slice(0, 80));
}

async function setNow(pairs, msg) {
  const r = await Bridge.core("set " + pairs);
  if (parseKV(r.out).ok === "1") {
    const p = pairs.trim().split(/\s+/);
    for (let i = 0; i + 1 < p.length; i += 2) if (S.saved && p[i] in S.saved) S.saved[p[i]] = +p[i + 1];
    cacheStatus();
    if (msg) snack(msg);
    return true;
  }
  snack("Couldn't save that setting");
  return false;
}

async function toggleMax(on) {
  if (busy) { $("#maxSat").checked = !on; return; }
  busy = true;
  $("#maxSat").disabled = true;
  S.draft.max_saturation = on ? 1 : 0;
  syncUI();
  await overlay(on ? "Turning on max saturation…" : "Turning off max saturation…");
  const r = await Bridge.core(`set-apply max_saturation ${on ? 1 : 0}`);
  overlayOff();
  busy = false;
  $("#maxSat").disabled = false;
  if (r.code === 0 && parseKV(r.out).error !== "sf_missing") {
    if (S.saved) S.saved.max_saturation = S.draft.max_saturation;
    S.applied = { ...(S.saved || S.draft), max_saturation: S.draft.max_saturation };
    cacheStatus();
    snack(on ? "Max saturation on (2.0)" : `Max saturation off, back to ${S.applied ? S.applied.saturation.toFixed(2) : S.draft.saturation.toFixed(2)}`);
  } else {
    S.draft.max_saturation = on ? 0 : 1;
    syncUI();
    snack("Couldn't change max saturation");
  }
  changed("drag");
  updatePreview();
}

/* status / info */
function useStatus(kv) {
  S.info = kv;
  const c = cfgFrom(kv);
  S.saved = c;
  S.draft = { ...c };
}
function cacheStatus() {
  if (!S.saved || !S.info.saturation) return;
  const kv = { ...S.info };
  FLOAT_KEYS.forEach(k => kv[k] = S.saved[k].toFixed(2));
  INT_KEYS.forEach(k => kv[k] = String(S.saved[k]));
  store.set("status", kv);
}
async function loadStatus() {
  const r = await Bridge.core("status");
  const kv = parseKV(r.out);
  if (!kv.saturation) return false;
  useStatus(kv);
  if (Bridge.live) store.set("status", kv);
  return true;
}

function banner(title, text, cls, icon) {
  const b = document.createElement("div");
  b.className = "banner " + (cls || "");
  b.innerHTML = `<svg class="ic"><use href="#i-${icon || "info"}"/></svg><div><b></b><span></span></div>`;
  b.querySelector("b").textContent = title;
  b.querySelector("span").textContent = text;
  return b;
}

function refreshInfo() {
  const i = S.info;
  $("#subtitle").textContent = i.version ? `Display colour studio · ${i.version}` : "Display colour studio";

  const bs = $("#banners");
  bs.innerHTML = "";
  if (!Bridge.live) bs.appendChild(banner("Preview mode", "No root bridge was found, so this page only simulates changes. Open it from KernelSU, APatch, MMRL or WebUI X.", "warn", "science"));
  if (i.sf === "0") bs.appendChild(banner("SurfaceFlinger not found", "This ROM doesn't expose SurfaceFlinger to the service command, so colours can't be changed.", "warn", "warning"));
  if (i.boot_skipped === "1") bs.appendChild(banner("Boot apply is paused", "SurfaceFlinger restarted right after Kryptonite applied colours on the last two boots, so it kept defaults. Apply once to turn boot apply back on.", "warn", "shield"));
  if (isOneUI() && !advAllowed()) bs.appendChild(banner("Samsung safe mode", "On One UI, Kryptonite uses saturation and Samsung's own screen modes, and keeps the colour layers that misbehave there switched off.", "", "shield"));

  $("#samsungCard").hidden = !isOneUI();
  $("#unlockRow").hidden = !isOneUI();

  const last = i.last_apply ? new Date(i.last_apply * 1000).toLocaleString() : "Never";
  const rows = [["Module", i.version || "-"], ["Device", [i.brand, i.model].filter(Boolean).join(" ") + (i.device ? ` (${i.device})` : "")], ["Android", i.release ? `${i.release} · SDK ${i.sdk}` : "-"], ["Root", i.root || Bridge.name], ["WebUI host", Bridge.name], ["Last applied", last]];
  if (isOneUI() && i.samsung_current) rows.push(["Samsung mode now", i.samsung_current]);
  const dl = $("#info");
  dl.innerHTML = "";
  rows.forEach(([k, v]) => { const dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = k; dd.textContent = v; dl.append(dt, dd); });
}

/* log sheet */
async function showLog() {
  $("#logSheet").hidden = false;
  $("#logText").textContent = "Loading…";
  const r = await Bridge.core("log 300");
  $("#logText").textContent = r.out.trim() || "The log is empty.";
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch {}
  const ta = document.createElement("textarea");
  ta.value = t;
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch {}
  ta.remove();
  return ok;
}

function openUrl(url) {
  if (Bridge.live) {
    Bridge.exec(`am start -a android.intent.action.VIEW -d '${url}' >/dev/null 2>&1`);
    snack("Opening in your browser…");
  } else window.open(url, "_blank");
}

/* viewer */
function openViewer(src) {
  const v = $("#viewer"), img = $("#viewerImg");
  img.src = src;
  let scale = 1, start = 0, base = 1, lastTap = 0;
  img.style.transform = "scale(1)";
  v.hidden = false;
  const d = e => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  v.ontouchstart = e => { if (e.touches.length === 2) { start = d(e); base = scale; } };
  v.ontouchmove = e => { if (e.touches.length === 2 && start) { scale = Math.min(4, Math.max(1, base * d(e) / start)); img.style.transform = `scale(${scale})`; } };
  v.ontouchend = () => { start = 0; };
  img.onclick = () => { const n = Date.now(); if (n - lastTap < 300) { scale = scale > 1 ? 1 : 2.2; img.style.transform = `scale(${scale})`; } lastTap = n; };
  v.onclick = e => { if (e.target === v) v.hidden = true; };
}

/* wiring */
function wire() {
  $$(".m3-slider").forEach(makeSlider);
  ["saturation", "contrast", "brightness", "red", "green", "blue"].forEach(k => {
    sliders[k].oninput = v => {
      S.draft[k] = v;
      if (k === "saturation") { const el = $("#satValue"); el.textContent = (S.draft.max_saturation ? 2 : v).toFixed(2); el.classList.add("bump"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("bump"), 160); }
      const o = $(`[data-out="${k}"]`); if (o) o.textContent = fmt(k, v);
      if (["red", "green", "blue"].includes(k)) { const w = warmthOf(S.draft); sliders.warmth.set(w, true); $('[data-out="warmth"]').textContent = fmt("warmth", w); }
      if (k !== "saturation" && !S.draft.matrix && advAllowed()) { S.draft.matrix = 1; $("#matrixOn").checked = true; $("#tuning").classList.remove("off"); }
      updatePreview();
      changed("drag");
    };
    sliders[k].oncommit = () => { renderPresets(); changed(); };
  });
  sliders.warmth.oninput = w => {
    S.draft.red = +(w < 0 ? 1 + w * 0.006 : 1).toFixed(2);
    S.draft.green = +(1 - Math.abs(w) * 0.0015).toFixed(2);
    S.draft.blue = +(w > 0 ? 1 - w * 0.006 : 1).toFixed(2);
    ["red", "green", "blue"].forEach(k => { sliders[k].set(S.draft[k], true); $(`[data-out="${k}"]`).textContent = fmt(k, S.draft[k]); });
    $('[data-out="warmth"]').textContent = fmt("warmth", w);
    if (!S.draft.matrix && advAllowed()) { S.draft.matrix = 1; $("#matrixOn").checked = true; $("#tuning").classList.remove("off"); }
    updatePreview();
    changed("drag");
  };
  sliders.warmth.oncommit = () => { renderPresets(); changed(); };
  TUNE_KEYS.forEach(k => { sliders[k].onlocked = nudgeLock; });
  $("#tuneLock").onclick = () => { setTuneLock(!tuneLocked); snack(tuneLocked ? "Colour tuning locked" : "Colour tuning unlocked"); };
  setTuneLock(true);
  sliders.boot_delay.oninput = v => { S.draft.boot_delay = v; $('[data-out="boot_delay"]').textContent = fmt("boot_delay", v); };
  sliders.boot_delay.oncommit = v => setNow(`boot_delay ${Math.round(v)}`, `Boot delay set to ${Math.round(v)} s`);

  $$("button[data-dir]").forEach(b => b.onclick = () => {
    const k = b.dataset.step;
    sliders[k].set(S.draft[k] + (+b.dataset.dir) * 0.05);
    renderPresets();
    changed();
  });

  $("#maxSat").onchange = e => toggleMax(e.target.checked);
  $("#matrixOn").onchange = e => { S.draft.matrix = e.target.checked ? 1 : 0; syncUI(); changed(); };
  $$("#colorMode button").forEach(b => b.onclick = () => { S.draft.color_mode = +b.dataset.v; syncUI(); changed(); });
  $$("#samsungMode button").forEach(b => b.onclick = () => { S.draft.samsung_mode = +b.dataset.v; syncUI(); changed(); });
  $("#bootApply").onchange = async e => {
    const v = e.target.checked ? 1 : 0;
    if (await setNow(`boot_apply ${v}`, v ? "Colours will be restored at boot" : "Boot apply is off")) S.draft.boot_apply = v;
    else e.target.checked = !v;
  };
  $("#debugLog").onchange = async e => {
    const v = e.target.checked ? 1 : 0;
    if (await setNow(`debug ${v}`, v ? "Debug logging on. Reboot or tap Apply to log every step." : "Debug logging off")) S.draft.debug = v;
    else e.target.checked = !v;
  };
  $("#liveApply").onchange = e => { S.prefs.live = e.target.checked; store.set("live", S.prefs.live); snack(S.prefs.live ? "Changes go to the screen as you let go" : "Tap Apply to send changes"); };
  $("#oneuiUnlock").onchange = async e => {
    if (e.target.checked) {
      const ok = await dialog({ title: "Unlock on One UI?", text: "Colour tuning and the colour pipeline use SurfaceFlinger calls that Samsung changes in its own builds. They may do nothing, or tint the screen until you reset or reboot. Kryptonite skips them on boot if SurfaceFlinger restarts.", icon: "warning", ok: "Unlock" });
      if (!ok) { e.target.checked = false; return; }
    }
    const v = e.target.checked ? 1 : 0;
    if (await setNow(`oneui_unlock ${v}`)) { S.draft.oneui_unlock = v; if (S.saved) S.saved.oneui_unlock = v; if (S.applied) S.applied.oneui_unlock = v; syncUI(); refreshInfo(); }
  };

  $$("#themeSeg button").forEach(b => b.onclick = () => { if (b.dataset.v === "dark" || b.dataset.v === "amoled") store.set("darkStyle", b.dataset.v); savePref("theme", b.dataset.v); });
  $$("#fontSeg button").forEach(b => b.onclick = () => savePref("font", b.dataset.v));
  $("#reduceMotion").onchange = e => savePref("reduce", e.target.checked);
  $("#themeQuick").onclick = () => {
    const shownDark = S.prefs.theme === "dark" || S.prefs.theme === "amoled" || (S.prefs.theme === "system" && systemDark());
    const next = shownDark ? "light" : (store.get("darkStyle", "dark") === "amoled" ? "amoled" : "dark");
    savePref("theme", next);
    snack(next === "light" ? "Light theme" : next === "amoled" ? "Black theme" : "Dark theme");
  };
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => { if (S.prefs.theme === "system") applyTheme(); });

  $("#applyBtn").onclick = () => apply(false);
  $("#resetBtn").onclick = reset;
  $("#savePreset").onclick = async () => {
    const name = await dialog({ title: "Save preset", text: "Give your current colours a name.", icon: "bookmark_add", ok: "Save", input: "" });
    if (!name) return;
    const v = {};
    PRESET_KEYS.forEach(k => v[k] = S.draft[k]);
    S.presets.push({ name: name.slice(0, 24), v });
    await savePresets();
    renderPresets();
    snack(`Saved "${name.slice(0, 24)}"`);
  };

  const cmp = $("#compareBtn"), car = $("#carousel");
  const on = e => { if (e.cancelable) e.preventDefault(); if (holdOriginal) return; holdOriginal = true; cmp.classList.add("held"); updatePreview(); };
  const off = () => { if (!holdOriginal) return; holdOriginal = false; cmp.classList.remove("held"); updatePreview(); };
  if ("ontouchstart" in window) {
    cmp.addEventListener("touchstart", on, { passive: false });
    ["touchend", "touchcancel"].forEach(ev => cmp.addEventListener(ev, off));
  }
  cmp.addEventListener("mousedown", on);
  ["mouseup", "mouseleave"].forEach(ev => cmp.addEventListener(ev, off));
  cmp.addEventListener("contextmenu", e => e.preventDefault());
  window.addEventListener("blur", off);
  car.addEventListener("click", e => { if (e.target.classList.contains("pv")) openViewer(e.target.src); });
  $("#viewerClose").onclick = () => { $("#viewer").hidden = true; };

  $("#openLog").onclick = showLog;
  $("#logRefresh").onclick = showLog;
  $("#logCopy").onclick = async () => snack((await copyText($("#logText").textContent)) ? "Log copied" : "Couldn't copy");
  $("#logClear").onclick = async () => { await Bridge.core("log-clear"); showLog(); };
  $("#logSheet").onclick = e => { if (e.target.id === "logSheet") e.currentTarget.hidden = true; };
  $("#openSupport").onclick = () => openUrl("https://t.me/MeowDump");
  $("#openDonate").onclick = () => openUrl("https://meowdump.github.io");

  let lastY = 0;
  window.addEventListener("scroll", () => {
    const y = window.scrollY;
    const bar = $("#appbar");
    bar.classList.toggle("scrolled", y > 12);
    if (y > lastY + 4 && y > 80) bar.classList.add("hidden");
    else if (y < lastY - 4 || y <= 12) bar.classList.remove("hidden");
    if (y > lastY + 4 && y > 200 && !isDirty()) $("#toolbar").classList.add("hide");
    if (y < lastY - 4) $("#toolbar").classList.remove("hide");
    lastY = y;
  }, { passive: true });

  if (!("filter" in document.body.style) || /Android [4-6]\./.test(navigator.userAgent)) document.body.classList.add("nofilter");
}

function render() {
  S.applied = S.info.last_apply && S.saved.boot_apply && S.info.boot_skipped !== "1" ? { ...S.saved } : null;
  refreshInfo();
  syncUI();
  changed("drag");
  document.documentElement.classList.remove("booting");
}

let started = false;
async function init() {
  if (started) return;
  started = true;
  Bridge.edgeToEdge();
  S.hostSeed = detectHostSeed();
  buildSwatches();
  applyTheme();
  wire();
  S.presets = store.get("presets", []);
  const cached = Bridge.live ? store.get("status", null) : null;
  if (cached && cached.saturation) { useStatus(cached); render(); }
  const ok = await loadStatus();
  if (!ok) {
    if (!cached) {
      S.info = { sf: "0" };
      S.saved = cfgFrom({});
      S.draft = { ...S.saved };
    }
    snack("Couldn't read the module's settings. Is Kryptonite installed and the phone rebooted?", 5000);
  }
  await loadPresets();
  store.set("presets", S.presets);
  render();
}

if (document.getElementById("info")) init();
else document.addEventListener("DOMContentLoaded", init);
