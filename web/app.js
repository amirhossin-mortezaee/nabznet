/* ==========================================================================
   NabzNet 2.0 — Application logic
   Local-first state, optional sync with the NabzNet Windows/LAN server,
   real-time traffic read from the server, no simulated live data.
   ========================================================================== */
(() => {
  'use strict';

  const APP_VERSION = '2.0.1';
  const STORAGE_KEY = 'nabznet_state_v2';
  const LEGACY_KEY = 'nabznet_state_v1';
  const PREFS_KEY = 'nabznet_prefs_v2';
  const CIRC = 2 * Math.PI * 88;
  const DAY = 86400000;
  const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
  const THEME_META = {
    aurora: { color: '#050811', g1: '#35f0d0', g2: '#4f9cff' },
    violet: { color: '#070611', g1: '#b18cff', g2: '#ff7eb6' },
    emerald: { color: '#040d0c', g1: '#3fe0a2', g2: '#27c7d9' },
    amber: { color: '#0b0805', g1: '#ffc15c', g2: '#ff8a6b' }
  };
  const TAB_META = {
    dashboard: ['مرکز کنترل', 'داشبورد زنده', 'تصویر کامل مصرف اینترنت ویندوز و اندروید در یک نگاه'],
    packages: ['مدیریت بسته‌ها', 'بسته‌های اینترنت', 'کیف بسته‌های فعال، اعتبار زمانی و سهم هر دستگاه'],
    apps: ['کنترل سهمیه', 'مصرف برنامه‌ها', 'سقف مصرف هر برنامه را تعیین و مصرف را دقیق ثبت کنید'],
    alerts: ['پایش هوشمند', 'هشدارها و گزارش', 'قوانین هشدار، وضعیت زنده و تاریخچه کامل ثبت مصرف'],
    settings: ['اتصال و شخصی‌سازی', 'دستگاه‌ها و تنظیمات', 'اتصال ویندوز و موبایل، تم، پشتیبان‌گیری و درباره برنامه']
  };
  const DEVICE_LABEL = { windows: 'ویندوز', android: 'اندروید', all: 'مشترک' };
  const PLATFORM_LABEL = { win32: 'ویندوز', linux: 'لینوکس', darwin: 'مک', android: 'اندروید', browser: 'مرورگر' };
  const APP_PALETTE = ['#38bdf8', '#f472b6', '#a78bfa', '#34d399', '#fbbf24', '#fb7185', '#22d3ee', '#818cf8'];
  const SEVERITY_LABEL = { danger: 'بحرانی', warn: 'هشدار', info: 'اطلاع', good: 'سالم' };

  // ---------- Tiny DOM + utility helpers ----------
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const icon = (name, cls = '') => `<svg class="icon${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const num = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const uid = (prefix) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const normText = (s) => String(s || '').replace(/\u200c/g, ' ').replace(/\s+/g, ' ').trim();
  const isNativePlatform = () => Boolean(
    (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ||
    window.androidBridge
  );
  const isDesktopShell = () => document.documentElement.classList.contains('is-desktop');

  function toFa(value) {
    return String(value).replace(/\d/g, (d) => FA_DIGITS[Number(d)]);
  }
  function fmtNum(value, maxDec = 1, minDec = 0) {
    const n = Number(value);
    const safe = Number.isFinite(n) ? n : 0;
    let s = safe.toLocaleString('en-US', { maximumFractionDigits: maxDec, minimumFractionDigits: minDec });
    return toFa(s).replace(/,/g, '٬').replace(/\./g, '٫');
  }
  function formatBytes(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b >= 1073741824) return `${fmtNum(b / 1073741824, 2)} GB`;
    if (b >= 1048576) return `${fmtNum(b / 1048576, 1)} مگابایت`;
    if (b >= 1024) return `${fmtNum(b / 1024, 1)} کیلوبایت`;
    return `${fmtNum(b, 0)} بایت`;
  }
  function formatUsage(gb) {
    const g = Math.max(0, Number(gb) || 0);
    if (g >= 1) return `${fmtNum(g, 2)} GB`;
    return `${fmtNum(g * 1024, 0)} مگابایت`;
  }
  function formatSpeed(bytesPerSec) {
    const b = Math.max(0, Number(bytesPerSec) || 0);
    if (b >= 1048576) return { num: fmtNum(b / 1048576, 2), unit: 'مگابایت/ثانیه' };
    if (b >= 1024) return { num: fmtNum(b / 1024, 1), unit: 'کیلوبایت/ثانیه' };
    return { num: fmtNum(b, 0), unit: 'بایت/ثانیه' };
  }
  function dateToKey(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  function daysFromNow(n) {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + n);
    return dateToKey(d);
  }
  function dateKeyMs(key) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!m) return NaN;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0).getTime();
  }
  function formatDateFa(isoOrKey) {
    if (!isoOrKey) return '—';
    let d;
    if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrKey)) d = new Date(dateKeyMs(isoOrKey));
    else d = new Date(isoOrKey);
    if (isNaN(d.getTime())) return '—';
    try {
      return d.toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' });
    } catch {
      return toFa(dateToKey(d));
    }
  }
  function formatShortDate(iso, withWeekday = false) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    try {
      const opts = withWeekday
        ? { weekday: 'long', day: 'numeric', month: 'long' }
        : { day: 'numeric', month: 'short' };
      return d.toLocaleDateString('fa-IR', opts);
    } catch {
      return toFa(dateToKey(d));
    }
  }
  function formatTimeFa(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    try {
      return d.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
  }
  function formatClockFa(ts) {
    if (!ts) return '—';
    const d = new Date(ts);
    try {
      return d.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      return toFa(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
    }
  }
  function startOfDay(ts) {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  function isToday(iso) {
    const t = new Date(iso).getTime();
    return Number.isFinite(t) && startOfDay(t) === startOfDay(Date.now());
  }
  function daysLeftOf(pkg) {
    const end = dateKeyMs(pkg && pkg.endDate);
    if (!Number.isFinite(end)) return 0;
    const endOfDay = end + (DAY / 2) - 1;
    return Math.max(0, Math.ceil((endOfDay - Date.now()) / DAY));
  }
  function pkgDurationDays(pkg) {
    const s = dateKeyMs(pkg.startDate);
    const e = dateKeyMs(pkg.endDate);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 30;
    return Math.max(1, Math.round((e - s) / DAY));
  }
  function pkgElapsedDays(pkg) {
    const s = dateKeyMs(pkg.startDate);
    if (!Number.isFinite(s)) return 0;
    return clamp(Math.floor((Date.now() - s) / DAY), 0, pkgDurationDays(pkg));
  }
  function downloadBlob(filename, content, type) {
    try {
      const blob = new Blob([content], { type });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch {
      toast('دریافت فایل در این محیط ممکن نیست.', 'danger', 'alert');
    }
  }
  function stampForFile() {
    const d = new Date();
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  }

  // ---------- Runtime state ----------
  const prefs = loadPrefs();
  let state = loadInitialState();
  let preferRemoteOnce = prefs._legacyMigrated === true;
  let lastSyncedAt = 0;
  let lastPullAt = 0;
  const ui = {
    tab: 'dashboard',
    deviceFilter: ['all', 'windows', 'android'].includes(prefs.deviceFilter) ? prefs.deviceFilter : 'all',
    chartRange: [7, 14, 30].includes(Number(prefs.chartRange)) ? Number(prefs.chartRange) : 7,
    logsSearch: ''
  };
  const connection = { mode: 'none', base: '', connected: false, info: null };
  const live = { stats: null, spark: [], lanUrls: [], lastOk: 0 };
  const editing = { packageId: null, appId: null };
  let pendingConfirm = null;
  let lastAlertSig = '';
  let alertsInitialized = false;
  let settingsSig = '';
  let deferredPrompt = null;
  let pushTimer = null;
  let pollTimer = null;
  let syncing = false;
  let booted = false;

  function loadPrefs() {
    const base = { deviceFilter: 'all', chartRange: 7, tab: 'dashboard', serverUrl: '', notified: {} };
    try {
      const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        return {
          ...base,
          ...raw,
          chartRange: [7, 14, 30].includes(Number(raw.chartRange)) ? Number(raw.chartRange) : 7,
          notified: raw.notified && typeof raw.notified === 'object' ? raw.notified : {}
        };
      }
    } catch {}
    return base;
  }
  function savePrefs() {
    try {
      const { _legacyMigrated, ...rest } = prefs;
      localStorage.setItem(PREFS_KEY, JSON.stringify(rest));
    } catch {}
  }

  // ---------- Default seed & state normalization ----------
  function makeDefaultState() {
    const now = Date.now();
    const ago = (min) => new Date(now - min * 60000).toISOString();
    return {
      version: 2,
      theme: 'aurora',
      activePackageId: 'p1',
      isSample: true,
      updatedAt: new Date(now).toISOString(),
      rules: { w50: true, w75: true, w90: true, dailyCapGb: 3.5 },
      packages: [
        { id: 'p1', name: 'بسته ترکیبی خانه و موبایل', carrier: 'وای‌فای خانگی', device: 'all', totalGb: 45, usedGb: 18.4, winUsedGb: 11.2, andUsedGb: 7.2, startDate: daysFromNow(-14), endDate: daysFromNow(16), dailyCapGb: 3.5 },
        { id: 'p2', name: 'اینترنت همراه اول ۱۰ گیگ', carrier: 'همراه اول', device: 'android', totalGb: 10, usedGb: 7.8, winUsedGb: 0, andUsedGb: 7.8, startDate: daysFromNow(-24), endDate: daysFromNow(6), dailyCapGb: 1.0 },
        { id: 'p3', name: 'ترافیک کاری ویندوز (TD-LTE)', carrier: 'ایرانسل', device: 'windows', totalGb: 60, usedGb: 21.5, winUsedGb: 21.5, andUsedGb: 0, startDate: daysFromNow(-8), endDate: daysFromNow(22), dailyCapGb: 4.0 }
      ],
      apps: [
        { id: 'a1', name: 'Google Chrome', device: 'windows', category: 'مرورگر', usedGb: 4.8, limitGb: 8, color: '#38bdf8', icon: 'C' },
        { id: 'a2', name: 'Windows Update & Steam', device: 'windows', category: 'سیستمی', usedGb: 6.4, limitGb: 7, color: '#6366f1', icon: 'W' },
        { id: 'a3', name: 'YouTube Desktop', device: 'windows', category: 'ویدیو و استریم', usedGb: 5.1, limitGb: 6, color: '#f43f5e', icon: 'Y' },
        { id: 'a4', name: 'Instagram', device: 'android', category: 'شبکه اجتماعی', usedGb: 4.2, limitGb: 5, color: '#ec4899', icon: 'I' },
        { id: 'a5', name: 'Telegram', device: 'android', category: 'پیام‌رسان', usedGb: 2.3, limitGb: 5, color: '#0ea5e9', icon: 'T' },
        { id: 'a6', name: 'Spotify', device: 'android', category: 'ویدیو و استریم', usedGb: 0.9, limitGb: 2, color: '#10b981', icon: 'S' }
      ],
      logs: [
        { id: 'l1', date: ago(35), device: 'windows', packageId: 'p1', appId: 'a1', gb: 0.85, note: 'مشاهده ویدیو و وب‌گردی' },
        { id: 'l2', date: ago(140), device: 'android', packageId: 'p1', appId: 'a4', gb: 0.62, note: 'اینستاگرام و استوری‌ها' },
        { id: 'l3', date: ago(60 * 24), device: 'windows', packageId: 'p1', appId: 'a2', gb: 1.9, note: 'دانلود آپدیت بازی و درایور' },
        { id: 'l4', date: ago(60 * 25), device: 'android', packageId: 'p1', appId: 'a5', gb: 0.95, note: 'کانال‌های تلگرام' },
        { id: 'l5', date: ago(60 * 48), device: 'windows', packageId: 'p1', appId: 'a3', gb: 2.3, note: 'یوتیوب با کیفیت 1080p' },
        { id: 'l6', date: ago(60 * 49.5), device: 'android', packageId: 'p1', appId: 'a6', gb: 0.45, note: 'استریم موسیقی' },
        { id: 'l7', date: ago(60 * 72), device: 'windows', packageId: 'p1', appId: 'a1', gb: 1.4, note: 'تحقیق و مرورگر' },
        { id: 'l8', date: ago(60 * 96), device: 'android', packageId: 'p1', appId: 'a4', gb: 1.15, note: 'ریلز و اکسپلور' },
        { id: 'l9', date: ago(60 * 120), device: 'windows', packageId: 'p1', appId: 'a2', gb: 2.6, note: 'به‌روزرسانی ویندوز' },
        { id: 'l10', date: ago(60 * 144), device: 'android', packageId: 'p1', appId: 'a5', gb: 0.88, note: 'فایل‌های تلگرام' }
      ]
    };
  }

  function reconcileShares(used, win, and, device) {
    if (device === 'windows') return { win: used, and: 0 };
    if (device === 'android') return { win: 0, and: used };
    let w = Number.isFinite(win) ? Math.max(0, win) : NaN;
    let a = Number.isFinite(and) ? Math.max(0, and) : NaN;
    if (!Number.isFinite(w) || !Number.isFinite(a)) {
      w = round2(used / 2);
      a = round2(used - w);
    }
    const sum = w + a;
    if (sum <= 0) {
      if (used <= 0) return { win: 0, and: 0 };
      w = round2(used / 2);
      return { win: w, and: round2(used - w) };
    }
    if (Math.abs(sum - used) > 0.011) {
      const ratio = used / sum;
      w = round2(w * ratio);
      a = round2(Math.max(0, used - w));
    }
    return { win: clamp(w, 0, used), and: clamp(round2(used - w), 0, used) };
  }

  function normalizeState(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (!Array.isArray(raw.packages) || raw.packages.length === 0) return null;
    if (!Array.isArray(raw.apps) || !Array.isArray(raw.logs)) return null;
    const updatedMs = Date.parse(raw.updatedAt || '');
    const st = {
      version: 2,
      theme: THEME_META[raw.theme] ? raw.theme : 'aurora',
      activePackageId: typeof raw.activePackageId === 'string' ? raw.activePackageId : '',
      isSample: raw.isSample === true,
      updatedAt: Number.isFinite(updatedMs) ? new Date(updatedMs).toISOString() : new Date(0).toISOString(),
      rules: {
        w50: !(raw.rules && raw.rules.w50 === false),
        w75: !(raw.rules && raw.rules.w75 === false),
        w90: !(raw.rules && raw.rules.w90 === false),
        dailyCapGb: clamp(num(raw.rules && raw.rules.dailyCapGb, 3.5), 0.1, 10000)
      },
      packages: [],
      apps: [],
      logs: []
    };
    const pkgIds = new Set();
    for (const p of raw.packages) {
      if (!p || typeof p !== 'object') continue;
      let id = String(p.id || uid('p'));
      if (pkgIds.has(id)) id = uid('p');
      pkgIds.add(id);
      const device = ['windows', 'android', 'all'].includes(p.device) ? p.device : 'all';
      const totalGb = clamp(num(p.totalGb, 1), 0.1, 100000);
      const usedGb = clamp(num(p.usedGb, 0), 0, 100000);
      const shares = reconcileShares(usedGb, num(p.winUsedGb, NaN), num(p.andUsedGb, NaN), device);
      let endDate = /^\d{4}-\d{2}-\d{2}$/.test(p.endDate || '') && Number.isFinite(dateKeyMs(p.endDate)) ? p.endDate : daysFromNow(30);
      let startDate = /^\d{4}-\d{2}-\d{2}$/.test(p.startDate || '') && Number.isFinite(dateKeyMs(p.startDate)) ? p.startDate : dateToKey(new Date(dateKeyMs(endDate) - 30 * DAY));
      if (dateKeyMs(startDate) > dateKeyMs(endDate)) startDate = endDate;
      st.packages.push({
        id,
        name: String(p.name || 'بسته اینترنت').trim().slice(0, 70) || 'بسته اینترنت',
        carrier: String(p.carrier || 'سفارشی').trim().slice(0, 40) || 'سفارشی',
        device,
        totalGb,
        usedGb,
        winUsedGb: shares.win,
        andUsedGb: shares.and,
        startDate,
        endDate,
        dailyCapGb: clamp(num(p.dailyCapGb, 0), 0, 10000)
      });
    }
    if (!st.packages.length) return null;
    if (!pkgIds.has(st.activePackageId)) st.activePackageId = st.packages[0].id;

    const appIds = new Set();
    let appIndex = 0;
    for (const a of raw.apps) {
      if (!a || typeof a !== 'object') continue;
      let id = String(a.id || uid('a'));
      if (appIds.has(id)) id = uid('a');
      appIds.add(id);
      const name = String(a.name || 'برنامه').trim().slice(0, 50) || 'برنامه';
      st.apps.push({
        id,
        name,
        device: a.device === 'android' ? 'android' : 'windows',
        category: String(a.category || 'سایر').trim().slice(0, 30) || 'سایر',
        usedGb: clamp(num(a.usedGb, 0), 0, 100000),
        limitGb: clamp(num(a.limitGb, 5), 0.1, 100000),
        color: /^#[0-9a-fA-F]{3,8}$/.test(String(a.color || '')) ? a.color : APP_PALETTE[appIndex % APP_PALETTE.length],
        icon: String(a.icon || name.trim().charAt(0) || 'A').slice(0, 2)
      });
      appIndex += 1;
    }

    const logIds = new Set();
    for (const l of raw.logs) {
      if (!l || typeof l !== 'object') continue;
      const gb = num(l.gb, 0);
      if (!(gb > 0)) continue;
      let id = String(l.id || uid('l'));
      if (logIds.has(id)) id = uid('l');
      logIds.add(id);
      const dateMs = Date.parse(l.date || '');
      st.logs.push({
        id,
        date: Number.isFinite(dateMs) ? new Date(dateMs).toISOString() : new Date().toISOString(),
        device: l.device === 'android' ? 'android' : 'windows',
        packageId: pkgIds.has(String(l.packageId || '')) ? String(l.packageId) : '',
        appId: appIds.has(String(l.appId || '')) ? String(l.appId) : '',
        gb: clamp(gb, 0, 100000),
        note: String(l.note || '').slice(0, 140)
      });
    }
    st.logs.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    if (st.logs.length > 5000) st.logs.length = 5000;
    return st;
  }

  function loadInitialState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const st = normalizeState(JSON.parse(raw));
        if (st) return st;
      }
    } catch {}
    try {
      const legacy = localStorage.getItem(LEGACY_KEY);
      if (legacy) {
        const parsed = JSON.parse(legacy);
        const st = normalizeState(parsed);
        if (st) {
          st.updatedAt = new Date().toISOString();
          st.isSample = false;
          return st;
        }
      }
    } catch {}
    return normalizeState(makeDefaultState());
  }

  function saveLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {}
  }
  function commit(opts = {}) {
    state.updatedAt = new Date().toISOString();
    if (opts.keepSample !== true) state.isSample = false;
    saveLocal();
    renderAll();
    if (opts.push !== false) schedulePush();
  }

  // ---------- Networking / sync ----------
  async function fetchJson(url, options = {}, timeoutMs = 5000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { cache: 'no-store', ...options, signal: controller.signal });
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      return { status: res.status, ok: res.ok, data };
    } finally {
      clearTimeout(timer);
    }
  }
  function apiUrl(path) {
    return connection.mode === 'remote' && connection.base ? connection.base + path : path;
  }
  function normalizeServerUrl(input) {
    let value = String(input || '').trim();
    if (!value) return '';
    if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
    try {
      const url = new URL(value);
      if (!/^https?:$/.test(url.protocol)) return '';
      return `${url.protocol}//${url.host}`;
    } catch {
      return '';
    }
  }
  async function checkHealth(base) {
    const res = await fetchJson(`${base}/api/health`, {}, 4000);
    if (res.ok && res.data && res.data.ok === true && res.data.app === 'nabznet') return res.data;
    return null;
  }
  function markConnected() {
    const was = connection.connected;
    connection.connected = true;
    if (!was) updateConnectionUI();
  }
  function markDisconnected() {
    const was = connection.connected;
    connection.connected = false;
    if (was) updateConnectionUI();
  }

  async function detectLocalServer() {
    if (isNativePlatform()) return null;
    if (!/^https?:$/.test(location.protocol)) return null;
    try {
      const res = await fetchJson('./api/health', {}, 2500);
      if (res.ok && res.data && res.data.ok === true && res.data.app === 'nabznet') return res.data;
    } catch {}
    return null;
  }

  function shouldAdoptRemote(remote, remoteT, localT) {
    if (preferRemoteOnce) return true;
    if (state.isSample && !remote.isSample) return true;
    if (!state.isSample && remote.isSample) return false;
    return remoteT > localT;
  }
  function shouldPushLocal(remote, remoteT, localT) {
    if (preferRemoteOnce) return false;
    if (!state.isSample && remote.isSample) return true;
    if (state.isSample && !remote.isSample) return false;
    return localT > remoteT;
  }

  async function pullServerState() {
    try {
      const res = await fetchJson(apiUrl('/api/data'), {}, 6000);
      if (!res.ok || !res.data) return { ok: false, error: `http_${res.status}` };
      if (!res.data.exists || !res.data.data) return { ok: true, exists: false, remote: null };
      const remote = normalizeState(res.data.data);
      if (!remote) return { ok: true, exists: false, remote: null };
      return { ok: true, exists: true, remote };
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    }
  }

  async function pushState() {
    if (connection.mode === 'none') return false;
    try {
      const res = await fetchJson(apiUrl('/api/data'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state)
      }, 8000);
      if (!res.ok || !res.data || res.data.ok !== true) throw new Error(`http_${res.status}`);
      lastSyncedAt = Date.now();
      markConnected();
      updateSyncMeta();
      return true;
    } catch {
      markDisconnected();
      return false;
    }
  }
  function schedulePush() {
    if (connection.mode === 'none') return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { pushTimer = null; pushState(); }, 450);
  }

  async function syncFromServer() {
    if (syncing || connection.mode === 'none') return 'skipped';
    if (isAnyModalOpen()) return 'skipped';
    syncing = true;
    try {
      const result = await pullServerState();
      if (!result.ok) { markDisconnected(); return 'offline'; }
      markConnected();
      lastPullAt = Date.now();
      const remote = result.remote;
      if (!remote) {
        preferRemoteOnce = false;
        const ok = await pushState();
        return ok ? 'pushed' : 'offline';
      }
      const localT = Date.parse(state.updatedAt || 0) || 0;
      const remoteT = Date.parse(remote.updatedAt || 0) || 0;
      if (shouldAdoptRemote(remote, remoteT, localT)) {
        preferRemoteOnce = false;
        state = remote;
        saveLocal();
        applyTheme(state.theme);
        renderAll();
        updateConnectionUI();
        return 'adopted';
      }
      if (shouldPushLocal(remote, remoteT, localT)) {
        preferRemoteOnce = false;
        return (await pushState()) ? 'pushed' : 'offline';
      }
      return 'synced';
    } finally {
      syncing = false;
    }
  }

  async function pollStats() {
    pollTimer = null;
    if (connection.mode === 'none') return;
    try {
      const res = await fetchJson(apiUrl('/api/stats'), {}, 4500);
      const s = res.data;
      if (!res.ok || !s || typeof s.rxSpeed !== 'number' || typeof s.txSpeed !== 'number') throw new Error('bad_stats');
      live.stats = s;
      live.lastOk = Date.now();
      if (Array.isArray(s.lanUrls)) live.lanUrls = s.lanUrls.slice();
      if (s.port) live.port = s.port;
      if (s.version) live.version = s.version;
      markConnected();
      const total = Math.max(0, (s.rxSpeed || 0) + (s.txSpeed || 0));
      live.spark = Array.isArray(live.spark) ? live.spark : [];
      live.spark.push(total);
      if (live.spark.length > 60) live.spark.shift();
      renderSpeedCard();
      updateConnectionUI();
    } catch {
      live.stats = null;
      markDisconnected();
      renderSpeedCard();
    } finally {
      const delay = connection.connected ? 1500 : 5000;
      pollTimer = setTimeout(pollStats, delay);
    }
  }

  async function bootConnection() {
    const local = await detectLocalServer();
    if (local) {
      connection.mode = 'local';
      connection.base = '';
      connection.info = local;
      connection.connected = true;
    } else if (prefs.serverUrl) {
      const base = normalizeServerUrl(prefs.serverUrl);
      if (base) {
        connection.mode = 'remote';
        connection.base = base;
        connection.connected = false;
        const info = await checkHealth(base).catch(() => null);
        if (info) { connection.info = info; connection.connected = true; }
      }
    }
    updateConnectionUI();
    if (connection.mode === 'none') return;
    if (connection.connected) {
      await syncFromServer();
      pollStats();
    } else {
      // Server configured but unreachable: retry health checks periodically.
      retryRemote();
    }
    setInterval(() => {
      if (document.visibilityState === 'visible' && connection.mode !== 'none') syncFromServer();
    }, 6000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && connection.mode !== 'none') {
        syncFromServer();
        if (!pollTimer) pollStats();
      }
    });
  }

  async function retryRemote() {
    if (connection.mode === 'none') return;
    if (!connection.connected) {
      const base = connection.mode === 'remote' ? connection.base : '';
      const info = await checkHealth(base).catch(() => null);
      if (info) {
        connection.info = info;
        connection.connected = true;
        updateConnectionUI();
        await syncFromServer();
        if (!pollTimer) pollStats();
        return;
      }
      setTimeout(retryRemote, 5000);
    }
  }

  // ---------- Theme ----------
  function applyTheme(theme) {
    const id = THEME_META[theme] ? theme : 'aurora';
    document.documentElement.setAttribute('data-theme', id);
    const meta = $('themeColorMeta');
    if (meta) meta.setAttribute('content', THEME_META[id].color);
    document.querySelectorAll('[data-theme-pick]').forEach((el) => {
      const on = el.dataset.themePick === id;
      el.classList.toggle('active', on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    renderHero();
  }
  function setTheme(theme) {
    if (!THEME_META[theme] || state.theme === theme) return;
    state.theme = theme;
    applyTheme(theme);
    commit();
    toast('تم ظاهری تغییر کرد.', 'ok', 'palette');
  }
  function updateGaugeColors(tone) {
    const meta = THEME_META[state.theme] || THEME_META.aurora;
    let g1 = meta.g1;
    let g2 = meta.g2;
    if (tone === 'warn') { g1 = '#ffd166'; g2 = '#ff9f43'; }
    if (tone === 'danger') { g1 = '#ff8fa3'; g2 = '#ff3b5c'; }
    const s1 = $('gStop1');
    const s2 = $('gStop2');
    if (s1) s1.setAttribute('stop-color', g1);
    if (s2) s2.setAttribute('stop-color', g2);
  }

  // ---------- Derived data helpers ----------
  function getActivePackage() {
    return state.packages.find((p) => p.id === state.activePackageId) || state.packages[0] || null;
  }
  function getPackageById(id) {
    return state.packages.find((p) => p.id === id) || null;
  }
  function getAppById(id) {
    return state.apps.find((a) => a.id === id) || null;
  }
  function pkgName(id) {
    const p = getPackageById(id);
    return p ? p.name : '';
  }
  function appName(id) {
    const a = getAppById(id);
    return a ? a.name : '';
  }
  function effectiveDailyCap(pkg) {
    if (pkg && Number(pkg.dailyCapGb) > 0) return Number(pkg.dailyCapGb);
    return Number(state.rules.dailyCapGb) || 3.5;
  }
  function packageMatchesFilter(pkg, filter) {
    return filter === 'all' || pkg.device === filter || pkg.device === 'all';
  }
  function getFilteredPackages() {
    return state.packages.filter((p) => packageMatchesFilter(p, ui.deviceFilter));
  }
  function getFeaturedPackage() {
    const active = getActivePackage();
    if (!active) return null;
    if (ui.deviceFilter === 'all' || packageMatchesFilter(active, ui.deviceFilter)) return active;
    return getFilteredPackages()[0] || null;
  }
  function getFilteredApps() {
    if (ui.deviceFilter === 'all') return state.apps.slice();
    return state.apps.filter((a) => a.device === ui.deviceFilter);
  }
  function todayUsageGb(packageId) {
    const today = startOfDay(Date.now());
    let sum = 0;
    for (const l of state.logs) {
      if (packageId !== undefined && l.packageId !== packageId) continue;
      const t = Date.parse(l.date);
      if (Number.isFinite(t) && startOfDay(t) === today) sum += l.gb;
    }
    return round2(sum);
  }
  function usageByDay(days) {
    const now = new Date();
    now.setHours(12, 0, 0, 0);
    const result = [];
    const index = new Map();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * DAY);
      const key = dateToKey(d);
      index.set(key, result.length);
      result.push({ key, date: d.getTime(), win: 0, and: 0, total: 0 });
    }
    for (const l of state.logs) {
      const t = Date.parse(l.date);
      if (!Number.isFinite(t)) continue;
      const idx = index.get(dateToKey(new Date(t)));
      if (idx === undefined) continue;
      if (l.device === 'android') result[idx].and += l.gb;
      else result[idx].win += l.gb;
    }
    for (const row of result) {
      row.win = round2(row.win);
      row.and = round2(row.and);
      row.total = round2(row.win + row.and);
    }
    return result;
  }
  function formatKeyShort(key) {
    const ms = dateKeyMs(key);
    if (!Number.isFinite(ms)) return '—';
    try {
      return new Date(ms).toLocaleDateString('fa-IR', { day: 'numeric', month: 'short' });
    } catch {
      return toFa(String(key));
    }
  }
  function niceCeil(value) {
    if (!(value > 0)) return 1;
    const exp = Math.floor(Math.log10(value));
    const base = Math.pow(10, exp);
    const frac = value / base;
    const nice = frac <= 1 ? 1 : frac <= 1.5 ? 1.5 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 3 ? 3 : frac <= 4 ? 4 : frac <= 5 ? 5 : frac <= 6 ? 6 : frac <= 8 ? 8 : 10;
    return nice * base;
  }

  // ---------- Speed card & sparkline ----------
  function paintSparkGradients() {
    try {
      const cs = getComputedStyle(document.documentElement);
      const accent = cs.getPropertyValue('--accent').trim() || '#2ee6c5';
      const accent2 = cs.getPropertyValue('--accent-2').trim() || '#4f9cff';
      const fillStops = $('sparkFill') ? $('sparkFill').querySelectorAll('stop') : [];
      if (fillStops[0]) fillStops[0].setAttribute('stop-color', accent);
      if (fillStops[1]) fillStops[1].setAttribute('stop-color', accent);
      const strokeStops = $('sparkStroke') ? $('sparkStroke').querySelectorAll('stop') : [];
      if (strokeStops[0]) strokeStops[0].setAttribute('stop-color', accent2);
      if (strokeStops[1]) strokeStops[1].setAttribute('stop-color', accent);
      const dot = $('sparkDot');
      if (dot) dot.setAttribute('fill', accent);
    } catch {}
  }
  function drawSparkline(values) {
    const area = $('sparkArea');
    const line = $('sparkLine');
    const dot = $('sparkDot');
    if (!area || !line || !dot) return;
    const list = Array.isArray(values) ? values.filter((v) => Number.isFinite(v)) : [];
    if (list.length < 2) {
      area.setAttribute('d', '');
      line.setAttribute('d', '');
      dot.setAttribute('opacity', '0');
      return;
    }
    const W = 400;
    const H = 84;
    const pad = 5;
    const max = Math.max(1024 * 24, ...list) * 1.18;
    const stepX = W / (list.length - 1);
    const pts = list.map((v, i) => [i * stepX, H - pad - (Math.max(0, v) / max) * (H - pad * 2)]);
    const linePath = 'M ' + pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L ');
    area.setAttribute('d', `${linePath} L ${W},${H} L 0,${H} Z`);
    line.setAttribute('d', linePath);
    const last = pts[pts.length - 1];
    dot.setAttribute('cx', last[0].toFixed(1));
    dot.setAttribute('cy', last[1].toFixed(1));
    dot.setAttribute('opacity', '1');
  }
  function renderSpeedCard() {
    const card = $('speedCard');
    const s = live.stats;
    const connected = Boolean(connection.connected && s);
    card.classList.toggle('is-offline', !connected);
    const dl = formatSpeed(connected ? s.rxSpeed : 0);
    const ul = formatSpeed(connected ? s.txSpeed : 0);
    $('dlSpeed').textContent = dl.num;
    $('dlUnit').textContent = dl.unit;
    $('ulSpeed').textContent = ul.num;
    $('ulUnit').textContent = ul.unit;
    $('sessionBadge').textContent = connected ? `نشست: ${formatBytes(s.sessionBytes || 0)}` : 'نشست: —';
    let source;
    if (connected) {
      source = connection.mode === 'remote'
        ? `سرور ${s.hostname || connection.info?.hostname || connection.base} • ${PLATFORM_LABEL[s.platform] || s.platform || 'LAN'}`
        : `${s.adapter || 'کارت شبکه'} • ${s.hostname || 'این دستگاه'}`;
    } else if (connection.mode !== 'none') {
      source = 'در انتظار پاسخ سرور…';
    } else {
      source = 'برای پایش زنده، نسخه ویندوز را اجرا کنید';
    }
    $('speedSource').textContent = source;
    const liveDot = $('liveDot');
    liveDot.className = 'live-dot' + (connected ? (s.connected ? ' live' : ' warn') : ' warn');
    let statusText;
    if (connected) statusText = s.connected ? 'پایش زنده فعال است' : (s.adapter || 'کارت شبکه در دسترس نیست');
    else if (connection.mode !== 'none') statusText = 'اتصال به سرور برقرار نیست؛ تلاش مجدد…';
    else statusText = 'حالت محلی — بدون پایش زنده';
    $('liveStatusText').textContent = statusText;
    $('totalTrafficText').textContent = connected
      ? `دریافتی: ${formatBytes(s.rxBytes)} • ارسالی: ${formatBytes(s.txBytes)}`
      : 'مجموع دریافتی: —';
    paintSparkGradients();
    drawSparkline(connected ? live.spark : []);
    const empty = $('sparkEmpty');
    const hasChart = connected && live.spark.length > 1;
    empty.classList.toggle('hidden', hasChart);
    if (!hasChart) {
      empty.textContent = connected
        ? 'در حال جمع‌آوری نمونه‌های زنده…'
        : (connection.mode !== 'none'
          ? 'ارتباط با سرور برقرار نیست؛ نمودار زنده پس از اتصال نمایش داده می‌شود'
          : 'نمودار زنده پس از اتصال به سرور ویندوز نمایش داده می‌شود');
    }
  }

  // ---------- Dashboard ----------
  function renderHero() {
    const pkg = getFeaturedPackage();
    const fill = $('gaugeFill');
    fill.setAttribute('stroke-dasharray', CIRC.toFixed(2));
    if (!pkg) {
      fill.setAttribute('stroke-dashoffset', CIRC.toFixed(2));
      $('gaugePct').textContent = '۰٪ مصرف';
      $('gaugeRem').textContent = '۰';
      $('heroPkgTag').textContent = 'بدون بسته';
      $('heroPkgName').textContent = 'بسته‌ای برای نمایش نیست';
      $('heroPkgMeta').textContent = 'یک بسته اینترنت جدید اضافه کنید';
      $('heroStatus').textContent = '—';
      $('heroStatus').className = 'badge';
      ['heroTotal', 'heroUsed', 'heroWinShare', 'heroAndShare', 'heroPeriod'].forEach((id) => { $(id).textContent = '—'; });
      $('shareWinPct').textContent = '۰٪';
      $('shareAndPct').textContent = '۰٪';
      $('shareWinBar').style.width = '0%';
      $('shareAndBar').style.width = '0%';
      $('heroDaily').textContent = 'سقف روزانه: —';
      updateGaugeColors('');
      return;
    }
    const pctRaw = pkg.totalGb > 0 ? (pkg.usedGb / pkg.totalGb) * 100 : 0;
    const pct = clamp(pctRaw, 0, 100);
    const rem = Math.max(0, pkg.totalGb - pkg.usedGb);
    fill.setAttribute('stroke-dashoffset', (CIRC * (1 - pct / 100)).toFixed(2));
    const tone = pctRaw >= 90 ? 'danger' : pctRaw >= 75 ? 'warn' : '';
    updateGaugeColors(tone);
    $('gaugePct').textContent = `${fmtNum(pctRaw, pctRaw >= 10 ? 0 : 1)}٪ مصرف`;
    $('gaugeRem').textContent = fmtNum(rem, rem >= 10 ? 1 : 2);
    const active = pkg.id === state.activePackageId;
    $('heroPkgTag').textContent = active ? 'بسته فعال' : 'بسته منتخب';
    $('heroPkgName').textContent = pkg.name;
    const left = daysLeftOf(pkg);
    $('heroPkgMeta').textContent = `${pkg.carrier} • ${pkg.device === 'all' ? 'مشترک ویندوز و اندروید' : DEVICE_LABEL[pkg.device]} • ${left > 0 ? `${fmtNum(left, 0)} روز باقی‌مانده` : 'اعتبار تمام‌شده'}`;
    const status = $('heroStatus');
    if (pctRaw >= 90) { status.textContent = 'وضعیت بحرانی'; status.className = 'badge badge-danger'; }
    else if (pctRaw >= 75) { status.textContent = 'نزدیک به اتمام'; status.className = 'badge badge-warn'; }
    else { status.textContent = 'وضعیت مناسب'; status.className = 'badge badge-ok'; }
    $('heroTotal').textContent = `${fmtNum(pkg.totalGb, 1)} GB`;
    $('heroUsed').textContent = `${fmtNum(pkg.usedGb, 2)} GB`;
    const win = Math.max(0, pkg.winUsedGb || 0);
    const and = Math.max(0, pkg.andUsedGb || 0);
    $('heroWinShare').textContent = `${fmtNum(win, 2)} GB`;
    $('heroAndShare').textContent = `${fmtNum(and, 2)} GB`;
    const denom = win + and > 0 ? win + and : 0;
    const winPct = denom > 0 ? (win / denom) * 100 : 0;
    const andPct = denom > 0 ? (and / denom) * 100 : 0;
    $('shareWinPct').textContent = `${fmtNum(winPct, 0)}٪`;
    $('shareAndPct').textContent = `${fmtNum(andPct, 0)}٪`;
    $('shareWinBar').style.width = `${winPct.toFixed(1)}%`;
    $('shareAndBar').style.width = `${andPct.toFixed(1)}%`;
    $('heroPeriod').textContent = `از ${formatKeyShort(pkg.startDate)} تا ${formatKeyShort(pkg.endDate)}`;
    $('heroDaily').textContent = `سقف روزانه: ${fmtNum(effectiveDailyCap(pkg), 1)} GB`;
  }

  function renderKpis() {
    const pkg = getActivePackage();
    const cap = pkg ? effectiveDailyCap(pkg) : Number(state.rules.dailyCapGb) || 3.5;
    const today = todayUsageGb();
    const todayPct = cap > 0 ? (today / cap) * 100 : 0;
    $('kpiToday').textContent = formatUsage(today);
    $('kpiTodayBar').style.width = `${clamp(todayPct, 0, 100).toFixed(1)}%`;
    const todayFoot = $('kpiTodayFoot');
    todayFoot.textContent = `${fmtNum(todayPct, 0)}٪ از سقف روزانه ${fmtNum(cap, 1)} GB`;
    todayFoot.className = `kpi-foot ${todayPct >= 100 ? 'danger' : todayPct >= 75 ? 'warn' : 'ok'}`;

    const week = usageByDay(7);
    const weekSum = week.reduce((s, d) => s + d.total, 0);
    const avg = weekSum / 7;
    const avgPct = cap > 0 ? (avg / cap) * 100 : 0;
    $('kpiAvg').textContent = formatUsage(avg);
    $('kpiAvgBar').style.width = `${clamp(avgPct, 0, 100).toFixed(1)}%`;
    const avgFoot = $('kpiAvgFoot');
    avgFoot.textContent = `میانگین ۷ روز • ${fmtNum(avgPct, 0)}٪ سقف روزانه`;
    avgFoot.className = `kpi-foot ${avgPct >= 100 ? 'danger' : avgPct >= 75 ? 'warn' : ''}`;

    const daysFoot = $('kpiEndDate');
    const forecastFoot = $('kpiForecastNote');
    if (!pkg) {
      $('kpiDays').textContent = '۰ روز';
      $('kpiDaysBar').style.width = '0%';
      daysFoot.textContent = 'بسته‌ای ثبت نشده است';
      daysFoot.className = 'kpi-foot';
      $('kpiForecast').textContent = '—';
      $('kpiForecastBar').style.width = '0%';
      forecastFoot.textContent = 'برای پیش‌بینی، بسته اضافه کنید';
      forecastFoot.className = 'kpi-foot';
      return;
    }
    const left = daysLeftOf(pkg);
    const duration = pkgDurationDays(pkg);
    const elapsed = pkgElapsedDays(pkg);
    $('kpiDays').textContent = `${fmtNum(left, 0)} روز`;
    $('kpiDaysBar').style.width = `${clamp((elapsed / duration) * 100, 0, 100).toFixed(1)}%`;
    daysFoot.textContent = left > 0 ? `تاریخ پایان: ${formatKeyShort(pkg.endDate)}` : `اعتبار در ${formatKeyShort(pkg.endDate)} تمام شد`;
    daysFoot.className = `kpi-foot ${left <= 2 ? 'danger' : left <= 5 ? 'warn' : 'ok'}`;

    const rem = Math.max(0, pkg.totalGb - pkg.usedGb);
    if (rem <= 0.001) {
      $('kpiForecast').textContent = 'تمام شد';
      $('kpiForecastBar').style.width = '100%';
      forecastFoot.textContent = 'حجم بسته فعال به پایان رسیده است';
      forecastFoot.className = 'kpi-foot danger';
    } else if (avg <= 0.001) {
      $('kpiForecast').textContent = '—';
      $('kpiForecastBar').style.width = '0%';
      forecastFoot.textContent = 'برای پیش‌بینی، حداقل یک مصرف ثبت کنید';
      forecastFoot.className = 'kpi-foot';
    } else {
      const daysToEmpty = rem / avg;
      const emptyAt = Date.now() + daysToEmpty * DAY;
      let emptyLabel;
      try { emptyLabel = new Date(emptyAt).toLocaleDateString('fa-IR', { day: 'numeric', month: 'long' }); } catch { emptyLabel = ''; }
      $('kpiForecast').textContent = `${fmtNum(daysToEmpty, daysToEmpty >= 10 ? 0 : 1)} روز`;
      if (left > 0 && daysToEmpty < left) {
        $('kpiForecastBar').style.width = `${clamp((daysToEmpty / left) * 100, 0, 100).toFixed(1)}%`;
        const severe = daysToEmpty < left * 0.5 || daysToEmpty < 3;
        forecastFoot.textContent = `حدود ${emptyLabel} • ${fmtNum(Math.max(0.1, left - daysToEmpty), 1)} روز پیش از پایان بسته`;
        forecastFoot.className = `kpi-foot ${severe ? 'danger' : 'warn'}`;
      } else {
        $('kpiForecastBar').style.width = '100%';
        forecastFoot.textContent = `با میانگین ${fmtNum(avg, 2)} GB در روز • بعد از پایان بسته`;
        forecastFoot.className = 'kpi-foot ok';
      }
    }
  }

  function renderTopApps() {
    const box = $('topAppsList');
    const apps = getFilteredApps().slice().sort((a, b) => b.usedGb - a.usedGb).slice(0, 5);
    if (!apps.length) {
      box.innerHTML = `<div class="top-apps-empty">برنامه‌ای برای نمایش نیست. از بخش «مصرف برنامه‌ها» برنامه‌های تحت پایش را اضافه کنید.</div>`;
      return;
    }
    box.innerHTML = apps.map((a) => {
      const pctRaw = a.limitGb > 0 ? (a.usedGb / a.limitGb) * 100 : 0;
      const tone = pctRaw >= 90 ? 'danger' : pctRaw >= 75 ? 'warn' : '';
      const ch = esc((a.icon || a.name || 'A').trim().charAt(0).toUpperCase() || 'A');
      return `<div class="top-app-row">
        <span class="app-avatar" style="--app-color:${esc(a.color)}">${ch}</span>
        <div class="app-info">
          <div class="app-line"><strong>${esc(a.name)}</strong><span>${fmtNum(a.usedGb, 2)} از ${fmtNum(a.limitGb, 1)} GB</span></div>
          <div class="bar-bg"><span class="bar-fill ${tone}" style="width:${clamp(pctRaw, 0, 100).toFixed(1)}%"></span></div>
        </div>
      </div>`;
    }).join('');
  }

  let chartData = [];
  function renderChart() {
    const svg = $('usageChart');
    if (!svg) return;
    const W = 700;
    const H = 270;
    const padL = 50;
    const padR = 14;
    const padT = 18;
    const padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const baseY = padT + plotH;
    const data = usageByDay(ui.chartRange);
    chartData = data;
    const maxTotal = data.reduce((m, d) => Math.max(m, d.total), 0);
    const maxY = maxTotal > 0 ? niceCeil(maxTotal) : 1;
    let out = '';
    // grid + y labels
    for (let i = 0; i <= 4; i++) {
      const y = baseY - (i / 4) * plotH;
      const val = (maxY * i) / 4;
      out += `<line class="chart-grid-line" x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"/>`;
      out += `<text class="chart-axis-text" x="${padL - 9}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${fmtNum(val, val > 0 && val < 1 ? 2 : val >= 10 ? 0 : 1)}</text>`;
    }
    out += `<text class="chart-axis-text" x="${padL - 9}" y="${padT - 6}" text-anchor="end">GB</text>`;
    if (maxTotal <= 0) {
      out += `<text class="chart-x-text" x="${padL + plotW / 2}" y="${padT + plotH / 2}" text-anchor="middle" opacity="0.75">در ${fmtNum(ui.chartRange, 0)} روز گذشته مصرفی ثبت نشده است</text>`;
    }
    const n = data.length;
    const groupW = plotW / n;
    const barW = clamp(groupW * 0.56, 3, 26);
    const roundedTop = (x, y, w, h, r) => {
      if (h <= 0.2) return '';
      const rr = Math.min(r, w / 2, h);
      return `M ${x.toFixed(2)},${(y + h).toFixed(2)} V ${(y + rr).toFixed(2)} Q ${x.toFixed(2)},${y.toFixed(2)} ${(x + rr).toFixed(2)},${y.toFixed(2)} H ${(x + w - rr).toFixed(2)} Q ${(x + w).toFixed(2)},${y.toFixed(2)} ${(x + w).toFixed(2)},${(y + rr).toFixed(2)} V ${(y + h).toFixed(2)} Z`;
    };
    const xStep = n <= 7 ? 1 : n <= 14 ? 2 : 5;
    for (let i = 0; i < n; i++) {
      const d = data[i];
      const centerX = padL + plotW - (i + 0.5) * groupW;
      const x = centerX - barW / 2;
      let hWin = (d.win / maxY) * plotH;
      let hAnd = (d.and / maxY) * plotH;
      if (d.win > 0) hWin = Math.max(hWin, 1.4);
      if (d.and > 0) hAnd = Math.max(hAnd, 1.4);
      if (d.win > 0 && d.and > 0) {
        out += `<rect class="bar-rect" x="${x.toFixed(2)}" y="${(baseY - hWin).toFixed(2)}" width="${barW.toFixed(2)}" height="${hWin.toFixed(2)}" style="fill:var(--win)"/>`;
        out += `<path class="bar-rect" d="${roundedTop(x, baseY - hWin - hAnd, barW, hAnd, 4)}" style="fill:var(--and)"/>`;
      } else if (d.win > 0) {
        out += `<path class="bar-rect" d="${roundedTop(x, baseY - hWin, barW, hWin, 4)}" style="fill:var(--win)"/>`;
      } else if (d.and > 0) {
        out += `<path class="bar-rect" d="${roundedTop(x, baseY - hAnd, barW, hAnd, 4)}" style="fill:var(--and)"/>`;
      }
      out += `<rect class="bar-group" x="${(centerX - groupW / 2).toFixed(2)}" y="${padT}" width="${groupW.toFixed(2)}" height="${plotH}" fill="transparent" data-index="${i}"/>`;
      if ((n - 1 - i) % xStep === 0 || i === n - 1) {
        let label;
        try { label = new Date(d.date).toLocaleDateString('fa-IR', { day: 'numeric', month: 'short' }); } catch { label = ''; }
        out += `<text class="chart-x-text" x="${centerX.toFixed(1)}" y="${H - 10}" text-anchor="middle">${esc(label)}</text>`;
      }
    }
    out += `<line x1="${padL}" y1="${baseY}" x2="${W - padR}" y2="${baseY}" stroke="rgba(255,255,255,0.12)"/>`;
    svg.innerHTML = out;
  }

  function showChartTooltip(event) {
    const tip = $('chartTooltip');
    const target = event.target && event.target.closest ? event.target.closest('[data-index]') : null;
    if (!target) { tip.classList.remove('show'); return; }
    const idx = Number(target.getAttribute('data-index'));
    const d = chartData[idx];
    if (!d) { tip.classList.remove('show'); return; }
    let dateLabel;
    try { dateLabel = new Date(d.date).toLocaleDateString('fa-IR', { weekday: 'long', day: 'numeric', month: 'long' }); } catch { dateLabel = ''; }
    tip.innerHTML = `<strong>${esc(dateLabel)}</strong>
      <div class="tt-row"><span><i class="legend-dot win"></i> ویندوز</span><b>${formatUsage(d.win)}</b></div>
      <div class="tt-row"><span><i class="legend-dot and"></i> اندروید</span><b>${formatUsage(d.and)}</b></div>
      <div class="tt-row tt-total"><span>مجموع</span><b>${formatUsage(d.total)}</b></div>`;
    tip.classList.add('show');
    const rect = tip.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = event.clientX + 14;
    let top = event.clientY - rect.height - 10;
    if (left + rect.width > vw - 8) left = event.clientX - rect.width - 14;
    if (left < 8) left = 8;
    if (top < 8) top = event.clientY + 16;
    if (top + rect.height > vh - 8) top = vh - rect.height - 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }
  function hideChartTooltip() {
    const tip = $('chartTooltip');
    if (tip) tip.classList.remove('show');
  }

  // ---------- Packages view ----------
  function packageCard(p) {
    const active = p.id === state.activePackageId;
    const pctRaw = p.totalGb > 0 ? (p.usedGb / p.totalGb) * 100 : 0;
    const pct = clamp(pctRaw, 0, 100);
    const rem = Math.max(0, p.totalGb - p.usedGb);
    const left = daysLeftOf(p);
    const tone = pctRaw >= 90 ? 'danger' : pctRaw >= 75 ? 'warn' : '';
    const devIcon = p.device === 'windows' ? 'monitor' : p.device === 'android' ? 'phone' : 'wifi';
    const badge = active
      ? '<span class="badge badge-accent">بسته فعال</span>'
      : `<span class="badge ${p.device === 'windows' ? 'badge-win' : p.device === 'android' ? 'badge-and' : ''}">${DEVICE_LABEL[p.device]}</span>`;
    return `<article class="card pkg-card${active ? ' is-active' : ''}" data-pkg-id="${esc(p.id)}">
      <div class="pkg-top">
        <span class="carrier-mark">${icon(devIcon)}</span>
        <div class="pkg-title">
          <span class="pkg-carrier">${esc(p.carrier)} • ${DEVICE_LABEL[p.device]}</span>
          <h3>${esc(p.name)}</h3>
        </div>
        ${badge}
      </div>
      <div>
        <div class="pkg-usage-top">
          <span>مصرف‌شده <strong>${fmtNum(p.usedGb, 2)} GB</strong> از ${fmtNum(p.totalGb, 1)} GB</span>
          <strong>${fmtNum(pctRaw, pctRaw >= 10 ? 0 : 1)}٪</strong>
        </div>
        <div class="bar-bg"><span class="bar-fill ${tone}" style="width:${pct.toFixed(1)}%"></span></div>
      </div>
      <div class="pkg-stats">
        <div class="pkg-stat"><span>باقی‌مانده</span><strong>${fmtNum(rem, rem >= 10 ? 1 : 2)} GB</strong></div>
        <div class="pkg-stat"><span>سقف روزانه</span><strong>${fmtNum(effectiveDailyCap(p), 1)} GB</strong></div>
        <div class="pkg-stat"><span>اعتبار</span><strong>${left > 0 ? `${fmtNum(left, 0)} روز` : 'منقضی'}</strong></div>
      </div>
      <div class="pkg-foot">
        <span class="pkg-period">${icon('calendar')} از ${formatKeyShort(p.startDate)} تا ${formatKeyShort(p.endDate)}</span>
        <div class="card-actions">
          <button class="btn-chip primary" type="button" data-action="quick-package-log" data-id="${esc(p.id)}">${icon('plus')} ثبت مصرف</button>
          ${active ? '' : `<button class="btn-chip" type="button" data-action="activate-package" data-id="${esc(p.id)}">فعال‌سازی</button>`}
          <button class="btn-chip" type="button" data-action="edit-package" data-id="${esc(p.id)}">ویرایش</button>
          <button class="btn-chip push-end" type="button" data-action="delete-package" data-id="${esc(p.id)}" aria-label="حذف ${esc(p.name)}">${icon('trash')}</button>
        </div>
      </div>
    </article>`;
  }
  function renderPackages() {
    const list = getFilteredPackages();
    const grid = $('packagesGrid');
    const empty = $('packagesEmpty');
    grid.innerHTML = list.map(packageCard).join('');
    empty.hidden = list.length > 0;
    const used = state.packages.reduce((s, p) => s + p.usedGb, 0);
    const total = state.packages.reduce((s, p) => s + p.totalGb, 0);
    const active = getActivePackage();
    $('packagesSummary').textContent = list.length
      ? `${fmtNum(list.length, 0)} بسته • مجموع مصرف ${fmtNum(used, 1)} از ${fmtNum(total, 1)} GB${active ? ` • فعال: ${active.name}` : ''}`
      : 'بسته‌ای در فیلتر فعلی وجود ندارد.';
    $('navPkgCount').textContent = fmtNum(state.packages.length, 0);
  }

  // ---------- Apps view ----------
  function appCard(a) {
    const pctRaw = a.limitGb > 0 ? (a.usedGb / a.limitGb) * 100 : 0;
    const pct = clamp(pctRaw, 0, 100);
    const rem = Math.max(0, a.limitGb - a.usedGb);
    const tone = pctRaw >= 90 ? 'danger' : pctRaw >= 75 ? 'warn' : '';
    const status = pctRaw >= 100 ? 'سقف تمام شد' : pctRaw >= 90 ? 'نزدیک به سقف' : pctRaw >= 75 ? 'مصرف بالا' : 'در محدوده مجاز';
    const badgeCls = tone === 'danger' ? 'badge-danger' : tone === 'warn' ? 'badge-warn' : 'badge-ok';
    const ch = esc((a.icon || a.name || 'A').trim().charAt(0).toUpperCase() || 'A');
    const devIcon = a.device === 'windows' ? 'monitor' : 'phone';
    return `<article class="card app-card" data-app-id="${esc(a.id)}">
      <div class="app-head">
        <span class="app-avatar" style="--app-color:${esc(a.color)}">${ch}</span>
        <div class="app-meta">
          <h3>${esc(a.name)}</h3>
          <p>${esc(a.category)} • ${icon(devIcon)} ${DEVICE_LABEL[a.device]}</p>
        </div>
        <span class="badge ${badgeCls}">${status}</span>
      </div>
      <div>
        <div class="app-usage-top">
          <span><strong>${fmtNum(a.usedGb, 2)} GB</strong> از سقف ${fmtNum(a.limitGb, 1)} GB</span>
          <strong>${fmtNum(pctRaw, 0)}٪</strong>
        </div>
        <div class="bar-bg"><span class="bar-fill ${tone}" style="width:${pct.toFixed(1)}%"></span></div>
        <div class="app-quota-note"><span>باقی‌مانده: ${fmtNum(rem, 2)} GB</span><span>سقف ماهانه</span></div>
      </div>
      <div class="app-actions">
        <button class="btn-chip primary" type="button" data-action="quick-app-log" data-id="${esc(a.id)}" data-mb="100">+۱۰۰ مگابایت</button>
        <button class="btn-chip" type="button" data-action="quick-app-log" data-id="${esc(a.id)}" data-mb="500">+۵۰۰ مگابایت</button>
        <button class="btn-chip" type="button" data-action="quick-app-log" data-id="${esc(a.id)}" data-mb="1024">+۱ گیگابایت</button>
        <button class="btn-chip push-end" type="button" data-action="edit-app" data-id="${esc(a.id)}">ویرایش</button>
        <button class="btn-chip" type="button" data-action="delete-app" data-id="${esc(a.id)}" aria-label="حذف ${esc(a.name)}">${icon('trash')}</button>
      </div>
    </article>`;
  }
  function renderApps() {
    const list = getFilteredApps().slice().sort((a, b) => b.usedGb - a.usedGb);
    const grid = $('appsGrid');
    const empty = $('appsEmpty');
    grid.innerHTML = list.map(appCard).join('');
    empty.hidden = list.length > 0;
    const total = list.reduce((s, a) => s + a.usedGb, 0);
    $('appsSummary').textContent = list.length
      ? `${fmtNum(list.length, 0)} برنامه تحت پایش • مجموع مصرف ثبت‌شده ${fmtNum(total, 1)} GB`
      : 'برنامه‌ای در فیلتر فعلی وجود ندارد.';
  }

  // ---------- Alerts ----------
  function computeAlerts() {
    const alerts = [];
    const pkg = getActivePackage();
    if (!pkg) return alerts;
    const rules = state.rules;
    const pctRaw = pkg.totalGb > 0 ? (pkg.usedGb / pkg.totalGb) * 100 : 0;
    const rem = Math.max(0, pkg.totalGb - pkg.usedGb);
    const left = daysLeftOf(pkg);
    const cap = effectiveDailyCap(pkg);
    const todayPkg = todayUsageGb(pkg.id);

    // Active package thresholds: only the highest reached & enabled tier fires.
    if (pctRaw >= 90 && rules.w90) {
      alerts.push({ key: 'pkg-90', level: 'danger', icon: 'alert', title: '۹۰٪ حجم بسته فعال مصرف شد', message: `از «${pkg.name}» ${fmtNum(pctRaw, 0)}٪ مصرف شده و تنها ${fmtNum(rem, 2)} GB باقی مانده است.` });
    } else if (pctRaw >= 75 && rules.w75) {
      alerts.push({ key: 'pkg-75', level: 'warn', icon: 'bell', title: '۷۵٪ حجم بسته فعال مصرف شد', message: `از «${pkg.name}» حدود ${fmtNum(Math.max(0, 100 - pctRaw), 0)}٪ باقی مانده؛ برای جلوگیری از اتمام ناگهانی، مصرف را مدیریت کنید.` });
    } else if (pctRaw >= 50 && rules.w50) {
      alerts.push({ key: 'pkg-50', level: 'info', icon: 'info', title: 'نیمه راه بسته فعال', message: `نیمی از حجم «${pkg.name}» مصرف شده است؛ ${fmtNum(rem, 1)} GB باقی مانده.` });
    }

    // Daily cap of the active package.
    const capPct = cap > 0 ? (todayPkg / cap) * 100 : 0;
    if (capPct >= 100) {
      alerts.push({ key: 'daily-cap', level: 'danger', icon: 'zap', title: 'سقف مصرف روزانه رد شد', message: `امروز ${fmtNum(todayPkg, 2)} GB از سقف ${fmtNum(cap, 1)} GB برای «${pkg.name}» مصرف شده است.` });
    } else if (capPct >= 80) {
      alerts.push({ key: 'daily-cap-near', level: 'warn', icon: 'zap', title: 'نزدیک به سقف مصرف روزانه', message: `${fmtNum(capPct, 0)}٪ سقف روزانه «${pkg.name}» مصرف شده (${fmtNum(todayPkg, 2)} از ${fmtNum(cap, 1)} GB).` });
    }

    // Validity of the active package.
    if (left === 0) {
      alerts.push({ key: 'pkg-expired', level: 'warn', icon: 'clock', title: 'اعتبار بسته فعال به پایان رسیده', message: `اعتبار «${pkg.name}» در ${formatKeyShort(pkg.endDate)} تمام شده است.` });
    } else if (left <= 2) {
      alerts.push({ key: 'pkg-expiring', level: 'warn', icon: 'clock', title: 'بسته فعال به‌زودی تمام می‌شود', message: `تنها ${fmtNum(left, 0)} روز از اعتبار «${pkg.name}» باقی مانده است.` });
    }

    // App quotas.
    for (const a of state.apps) {
      const pct = a.limitGb > 0 ? (a.usedGb / a.limitGb) * 100 : 0;
      if (pct >= 100) {
        alerts.push({ key: `app-${a.id}-100`, level: 'danger', icon: 'apps', title: `سقف «${a.name}» تمام شد`, message: `${fmtNum(a.usedGb, 2)} از ${fmtNum(a.limitGb, 1)} GB (${fmtNum(pct, 0)}٪) مصرف شده است.` });
      } else if (pct >= 90 && rules.w90) {
        alerts.push({ key: `app-${a.id}-90`, level: 'danger', icon: 'apps', title: `«${a.name}» به ۹۰٪ سقف رسید`, message: `${fmtNum(a.usedGb, 2)} از ${fmtNum(a.limitGb, 1)} GB (${fmtNum(pct, 0)}٪) مصرف شده است.` });
      } else if (pct >= 75 && rules.w75) {
        alerts.push({ key: `app-${a.id}-75${a.device}`, level: 'warn', icon: 'apps', title: `«${a.name}» از ۷۵٪ سقف گذشت`, message: `${fmtNum(a.usedGb, 2)} از ${fmtNum(a.limitGb, 1)} GB (${fmtNum(pct, 0)}٪) مصرف شده است.` });
      }
    }

    // Other packages close to expiry.
    for (const p of state.packages) {
      if (p.id === pkg.id) continue;
      const l = daysLeftOf(p);
      if (l <= 2) {
        alerts.push({ key: `pkg-${p.id}-expiry`, level: 'warn', icon: 'clock', title: 'اعتبار یک بسته رو به پایان است', message: `«${p.name}» ${l > 0 ? `تنها ${fmtNum(l, 0)} روز دیگر` : 'همین امروز'} اعتبار دارد.` });
      }
    }

    const order = { danger: 0, warn: 1, info: 2 };
    alerts.sort((a, b) => (order[a.level] ?? 3) - (order[b.level] ?? 3));
    return alerts;
  }

  function notifyAlert(a) {
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        const n = new Notification(`نبض نت — ${a.title}`, {
          body: a.message,
          icon: './icons/icon-192.png',
          dir: 'rtl',
          lang: 'fa',
          tag: a.key
        });
        n.onclick = () => {
          try { window.focus(); n.close(); } catch {}
        };
      }
    } catch {}
    toast(a.title, a.level === 'danger' ? 'danger' : a.level === 'info' ? 'ok' : 'warn', a.icon || 'bell');
  }

  function dispatchAlertNotifs(alerts) {
    const sig = alerts.map((a) => `${a.key}:${a.level}`).join('|');
    if (alertsInitialized && sig === lastAlertSig) return;
    const firstRun = !alertsInitialized;
    alertsInitialized = true;
    lastAlertSig = sig;
    const firing = alerts.filter((a) => a.level === 'danger' || a.level === 'warn');
    const activeKeys = new Set(alerts.map((a) => a.key));
    const noted = prefs.notified || (prefs.notified = {});
    for (const k of Object.keys(noted)) {
      if (!activeKeys.has(k)) delete noted[k];
    }
    if (firstRun) {
      for (const a of firing) noted[a.key] = Date.now();
      savePrefs();
      return;
    }
    for (const a of firing) {
      if (noted[a.key]) continue;
      noted[a.key] = Date.now();
      notifyAlert(a);
    }
    savePrefs();
  }

  function updateNotifButton() {
    const btn = $('notifButton');
    const label = $('notifButtonLabel');
    if (!btn || !label) return;
    if (!('Notification' in window)) {
      btn.disabled = true;
      label.textContent = 'اعلان در این محیط پشتیبانی نمی‌شود';
      return;
    }
    if (Notification.permission === 'granted') {
      btn.disabled = false;
      label.textContent = 'ارسال اعلان آزمایشی';
    } else if (Notification.permission === 'denied') {
      btn.disabled = true;
      label.textContent = 'اعلان مسدود شده است';
    } else {
      btn.disabled = false;
      label.textContent = 'فعال‌سازی اعلان';
    }
  }

  async function requestNotifications() {
    if (!('Notification' in window)) {
      toast('این محیط از اعلان سیستمی پشتیبانی نمی‌کند؛ هشدارها داخل برنامه نمایش داده می‌شوند.', 'warn', 'bell');
      return;
    }
    if (Notification.permission === 'granted') {
      try {
        new Notification('نبض نت', { body: 'اعلان‌های نبض نت فعال است؛ هشدارهای مصرف از این پس نمایش داده می‌شوند.', icon: './icons/icon-192.png', dir: 'rtl', lang: 'fa' });
      } catch {}
      toast('اعلان آزمایشی ارسال شد.', 'ok', 'bell');
      return;
    }
    if (Notification.permission === 'denied') {
      toast('اعلان‌ها در تنظیمات مرورگر یا ویندوز مسدود شده‌اند.', 'warn', 'bell');
      return;
    }
    try {
      const result = await Notification.requestPermission();
      updateNotifButton();
      toast(result === 'granted' ? 'اعلان‌ها فعال شد.' : 'اجازه اعلان داده نشد.', result === 'granted' ? 'ok' : 'warn', 'bell');
    } catch {
      toast('درخواست اعلان ممکن نشد.', 'warn', 'bell');
    }
  }

  function renderAlerts() {
    const panel = $('activeAlertsPanel');
    if (!panel) return;
    const alerts = computeAlerts();
    if (!alerts.length) {
      panel.innerHTML = `<div class="alert-item good">
        <span class="alert-ic">${icon('shield')}</span>
        <div class="alert-copy"><strong>همه چیز تحت کنترل است</strong><p>در حال حاضر هیچ هشدار فعالی وجود ندارد؛ مصرف بسته‌ها و برنامه‌ها در محدوده تعیین‌شده است.</p></div>
        <span class="badge badge-ok">سالم</span>
      </div>`;
    } else {
      panel.innerHTML = alerts.map((a) => {
        const badgeCls = a.level === 'danger' ? 'badge-danger' : a.level === 'warn' ? 'badge-warn' : 'badge-accent';
        return `<div class="alert-item ${a.level}">
          <span class="alert-ic">${icon(a.icon || 'bell')}</span>
          <div class="alert-copy"><strong>${esc(a.title)}</strong><p>${esc(a.message)}</p></div>
          <span class="badge ${badgeCls}">${SEVERITY_LABEL[a.level] || ''}</span>
        </div>`;
      }).join('');
    }

    const banner = $('alertBanner');
    const top = alerts.find((a) => a.level === 'danger') || alerts.find((a) => a.level === 'warn');
    if (top && ui.tab !== 'alerts') {
      banner.innerHTML = `<div class="alert-banner ${top.level === 'danger' ? 'danger' : ''}">
        <span class="alert-ic">${icon(top.icon || 'alert')}</span>
        <span class="alert-copy"><strong>${esc(top.title)}</strong> — ${esc(top.message)}</span>
        <button class="btn btn-soft btn-sm" type="button" data-tab-jump="alerts">بررسی هشدارها ${icon('arrow-left')}</button>
      </div>`;
    } else {
      banner.innerHTML = '';
    }

    const firingCount = alerts.filter((a) => a.level === 'danger' || a.level === 'warn').length;
    const side = $('alertBadgeSide');
    side.hidden = firingCount === 0;
    side.textContent = fmtNum(firingCount, 0);
    $('dockAlertDot').hidden = firingCount === 0;

    const rules = state.rules;
    const pkg = getActivePackage();
    const cap = pkg ? effectiveDailyCap(pkg) : Number(rules.dailyCapGb) || 3.5;
    const capInput = $('dailyCapInput');
    if (capInput && document.activeElement !== capInput) capInput.value = String(round2(cap));
    document.querySelectorAll('[data-rule]').forEach((cb) => {
      cb.checked = Boolean(rules[cb.dataset.rule]);
    });
    updateNotifButton();
    dispatchAlertNotifs(alerts);
  }

  // ---------- Logs ----------
  function getFilteredLogs() {
    let list = state.logs;
    if (ui.deviceFilter !== 'all') list = list.filter((l) => l.device === ui.deviceFilter);
    const q = ui.logsSearch.trim().toLowerCase();
    if (q) {
      list = list.filter((l) => {
        const hay = [pkgName(l.packageId), appName(l.appId), l.note, DEVICE_LABEL[l.device], l.device].join(' ').toLowerCase();
        return hay.includes(q) || toFa(String(l.gb)).includes(q) || String(l.gb).includes(q);
      });
    }
    return list;
  }
  function renderLogs() {
    const list = getFilteredLogs();
    const shown = list.slice(0, 150);
    const totalGb = list.reduce((s, l) => s + l.gb, 0);
    $('logsSummary').textContent = `نمایش ${fmtNum(shown.length, 0)} از ${fmtNum(list.length, 0)} رکورد • مجموع ${fmtNum(totalGb, 2)} GB${list.length > shown.length ? ' • برای مشاهده همه، خروجی CSV بگیرید' : ''}`;
    const table = $('logsTableBody');
    const cards = $('logsCards');
    if (!shown.length) {
      table.innerHTML = `<tr><td colspan="7" class="logs-empty">رکوردی مطابق جستجو یا فیلتر فعلی پیدا نشد. با دکمه «ثبت مصرف» اولین رکورد را اضافه کنید.</td></tr>`;
      cards.innerHTML = `<div class="logs-empty-card">رکوردی مطابق جستجو یا فیلتر فعلی پیدا نشد.</div>`;
      return;
    }
    const dateLabel = (iso) => {
      const d = new Date(iso);
      try { return d.toLocaleDateString('fa-IR', { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return toFa(dateToKey(d)); }
    };
    const devBadge = (device) => `<span class="badge ${device === 'windows' ? 'badge-win' : 'badge-and'}">${DEVICE_LABEL[device]}</span>`;
    table.innerHTML = shown.map((l) => {
      const pn = pkgName(l.packageId) || 'بدون بسته';
      const an = appName(l.appId) || '—';
      return `<tr>
        <td>${esc(dateLabel(l.date))} <span style="color:var(--text-3)">${formatTimeFa(l.date)}</span></td>
        <td>${devBadge(l.device)}</td>
        <td>${esc(pn)}</td>
        <td>${esc(an)}</td>
        <td class="log-amount">${formatUsage(l.gb)}</td>
        <td class="log-note" title="${esc(l.note)}">${esc(l.note || '—')}</td>
        <td><button class="icon-btn sm danger" type="button" data-action="delete-log" data-id="${esc(l.id)}" aria-label="حذف رکورد">${icon('trash')}</button></td>
      </tr>`;
    }).join('');
    cards.innerHTML = shown.map((l) => {
      const pn = pkgName(l.packageId) || 'بدون بسته';
      const an = appName(l.appId);
      return `<div class="log-card">
        <div class="log-card-top"><time>${esc(dateLabel(l.date))} • ${formatTimeFa(l.date)}</time><span class="log-card-amount">${formatUsage(l.gb)}</span></div>
        <div class="log-card-meta">${devBadge(l.device)}<span>${icon('box')} ${esc(pn)}</span>${an ? `<span>${icon('apps')} ${esc(an)}</span>` : ''}</div>
        ${l.note ? `<div class="log-card-note">${esc(l.note)}</div>` : ''}
        <div class="log-card-foot"><span></span><button class="icon-btn sm danger" type="button" data-action="delete-log" data-id="${esc(l.id)}" aria-label="حذف رکورد">${icon('trash')}</button></div>
      </div>`;
    }).join('');
  }

  // ---------- Settings / connection UI ----------
  function qrSvg(text) {
    try {
      if (typeof qrcode !== 'function') return '';
      const qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      return qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    } catch {
      return '';
    }
  }
  function lanCard(url) {
    const host = (live.stats && live.stats.hostname) || (connection.info && connection.info.hostname) || 'رایانه میزبان';
    const qr = qrSvg(url);
    return `<div class="lan-card">
      <div class="lan-qr" aria-label="کد QR برای اتصال سریع">${qr || icon('qr')}</div>
      <div class="lan-info">
        <span class="lan-label">${icon('wifi')} اتصال از گوشی یا مرورگر</span>
        <span class="lan-name">${esc(host)} • شبکه محلی</span>
        <div class="lan-url">${esc(url)}</div>
        <div class="lan-actions">
          <button class="btn-chip primary" type="button" data-action="copy-text" data-copy="${esc(url)}">${icon('copy')} کپی آدرس</button>
          <a class="btn-chip" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('external')} باز کردن در مرورگر</a>
        </div>
      </div>
    </div>`;
  }
  function computeSettingsSig() {
    const info = connection.info || {};
    const s = live.stats || {};
    return JSON.stringify([
      connection.mode, connection.connected, connection.base,
      info.hostname || '', info.version || '', info.port || '',
      s.hostname || '', s.version || '', live.port || '',
      live.lanUrls, prefs.serverUrl || ''
    ]);
  }
  function renderSettings() {
    const mode = connection.mode;
    const connected = connection.connected;
    const info = connection.info || {};
    const s = live.stats || {};
    const hostname = s.hostname || info.hostname || '';
    const version = s.version || info.version || '';
    const platform = s.platform || info.platform || '';
    const port = live.port || s.port || info.port || '';

    const badge = $('serverStatusBadge');
    if (mode === 'none') { badge.textContent = 'سرور متصل نیست'; badge.className = 'badge badge-warn'; }
    else if (connected) { badge.textContent = mode === 'local' ? 'سرور محلی متصل' : 'متصل به سرور'; badge.className = 'badge badge-ok'; }
    else { badge.textContent = 'در انتظار اتصال…'; badge.className = 'badge badge-warn'; }

    const chips = [];
    const modeLabel = mode === 'local' ? 'حالت: سرور محلی' : mode === 'remote' ? 'حالت: سرور شبکه' : (isNativePlatform() ? 'حالت: اپ موبایل (محلی)' : 'حالت: وب / محلی');
    chips.push(`<span class="info-chip">${icon('shield')}${esc(modeLabel)}</span>`);
    if (hostname) chips.push(`<span class="info-chip">${icon('monitor')}میزبان: <b dir="ltr">${esc(hostname)}</b></span>`);
    if (platform) chips.push(`<span class="info-chip">${icon('globe')}سیستم‌عامل: <b>${esc(PLATFORM_LABEL[platform] || platform)}</b></span>`);
    if (version) chips.push(`<span class="info-chip">${icon('sparkles')}نسخه سرور: <b dir="ltr">v${esc(version)}</b></span>`);
    if (mode === 'local' && port) chips.push(`<span class="info-chip mono">localhost:${esc(port)}</span>`);
    if (mode === 'remote' && connection.base) chips.push(`<span class="info-chip mono">${esc(connection.base)}</span>`);
    $('serverInfoBox').innerHTML = chips.join('');

    const lanBox = $('lanUrlsBox');
    if (mode === 'local') {
      if (live.lanUrls.length) {
        lanBox.innerHTML = live.lanUrls.map(lanCard).join('');
      } else {
        lanBox.innerHTML = `<div class="connect-placeholder"><strong>${icon('wifi')} آدرس شبکه محلی در دسترس نیست.</strong> اتصال وای‌فای یا اترنت این دستگاه را بررسی کنید؛ پس از برقراری شبکه، آدرس‌ها و کد QR به‌صورت خودکار همین‌جا نمایش داده می‌شوند.</div>`;
      }
    } else if (mode === 'remote' && connected) {
      lanBox.innerHTML = `<div class="connect-placeholder"><strong>${icon('wifi')} به سرور متصل هستید.</strong> نشانی فعلی: <b dir="ltr">${esc(connection.base)}</b><br>برای اتصال گوشی دیگر، آدرس شبکه محلی نمایش‌داده‌شده در نسخه ویندوز را وارد کنید یا کد QR آن را اسکن نمایید.</div>`;
    } else if (mode === 'remote') {
      lanBox.innerHTML = `<div class="connect-placeholder"><strong>${icon('alert')} اتصال به سرور برقرار نیست.</strong> نشانی: <b dir="ltr">${esc(connection.base)}</b><br>مطمئن شوید نسخه ویندوز «نبض نت» اجرا شده و این دستگاه با رایانه روی یک شبکه وای‌فای است. برنامه به‌طور خودکار دوباره تلاش می‌کند.</div>`;
    } else {
      lanBox.innerHTML = `<div class="connect-placeholder"><strong>${icon('info')} نسخه وب / موبایل:</strong> برای پایش زنده و همگام‌سازی، نسخه ویندوز «نبض نت» را اجرا کنید و آدرس شبکه محلی را در کادر زیر وارد نمایید. اگر این صفحه از نسخه وب گیت‌هاب باز شده، مرورگر ممکن است اتصال به آدرس <span dir="ltr">HTTP</span> محلی را مسدود کند؛ در این صورت همان آدرس را مستقیماً در مرورگر گوشی باز کنید یا از اپ اندروید استفاده کنید. داده‌های فعلی روی همین دستگاه ذخیره می‌شوند.</div>`;
    }

    const form = $('serverConnectForm');
    const showForm = mode !== 'local';
    form.hidden = !showForm;
    const input = $('serverUrlInput');
    if (document.activeElement !== input) {
      input.value = prefs.serverUrl || (mode === 'remote' ? connection.base : '') || '';
    }
    $('connectionHint').textContent = isNativePlatform()
      ? 'در نسخه اندروید، آدرس شبکه محلی رایانه ویندوز (مثلاً http://192.168.1.10:8765) را وارد کنید.'
      : 'آدرس نمایش‌داده‌شده در بخش «دستگاه‌ها» روی نسخه ویندوز را وارد کنید.';
    $('connectActions').hidden = mode === 'none';
    updateSyncMeta();
  }
  function updateSyncMeta() {
    const el = $('syncMeta');
    if (!el) return;
    if (connection.mode === 'none') { el.textContent = 'برای همگام‌سازی، به سرور ویندوز متصل شوید'; return; }
    el.textContent = lastSyncedAt ? `آخرین همگام‌سازی: ${formatClockFa(lastSyncedAt)}` : (connection.connected ? 'اتصال برقرار است؛ همگام‌سازی خودکار فعال است' : 'در انتظار اتصال به سرور…');
  }

  function connectionLabel() {
    const mode = connection.mode;
    const connected = connection.connected;
    const host = (live.stats && live.stats.hostname) || (connection.info && connection.info.hostname) || '';
    if (connected && mode === 'local') {
      return { dot: 'live', sideTitle: 'پایش زنده فعال است', sideSub: `سرور محلی • ${host || 'این دستگاه'}`, mobile: 'زنده' };
    }
    if (connected && mode === 'remote') {
      return { dot: 'live', sideTitle: 'به سرور ویندوز متصل است', sideSub: `${host || 'سرور'} • همگام‌سازی خودکار`, mobile: 'متصل' };
    }
    if (mode !== 'none') {
      return { dot: 'warn', sideTitle: 'اتصال به سرور برقرار نیست', sideSub: 'در حال تلاش مجدد؛ داده‌ها روی همین دستگاه ذخیره می‌شوند.', mobile: 'قطع' };
    }
    return { dot: 'warn', sideTitle: 'حالت محلی (بدون پایش زنده)', sideSub: 'برای سرعت لحظه‌ای و همگام‌سازی، نسخه ویندوز را اجرا کنید یا آدرس سرور را در تنظیمات وارد نمایید.', mobile: 'محلی' };
  }
  function updateChrome() {
    const label = connectionLabel();
    $('connTextSide').textContent = label.sideTitle;
    $('connSubSide').textContent = label.sideSub;
    $('connTextMobile').textContent = label.mobile;
    $('connDotSide').className = `live-dot${label.dot === 'live' ? ' live' : ' warn'}`;
    $('connDotMobile').className = `live-dot${label.dot === 'live' ? ' live' : ' warn'}`;
    $('navPkgCount').textContent = fmtNum(state.packages.length, 0);
  }
  function updateConnectionUI() {
    updateChrome();
    const sig = computeSettingsSig();
    if (sig !== settingsSig) {
      settingsSig = sig;
      renderSettings();
    }
    updateSyncMeta();
  }

  // ---------- Toasts ----------
  function toast(message, type = 'ok', ic) {
    const box = $('toasts');
    if (!box) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    const name = ic || (type === 'ok' ? 'check' : type === 'danger' ? 'alert' : type === 'warn' ? 'bell' : 'info');
    el.innerHTML = `<span class="toast-ic">${icon(name)}</span><span>${esc(message)}</span>`;
    box.appendChild(el);
    while (box.children.length > 4) box.firstElementChild.remove();
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 260);
    }, 3600);
  }

  // ---------- Modal helpers ----------
  const MODAL_IDS = ['logModal', 'pkgModal', 'appModal', 'confirmModal'];
  function isAnyModalOpen() {
    return MODAL_IDS.some((id) => {
      const m = $(id);
      return m && !m.hidden;
    });
  }
  function syncBodyLock() {
    document.body.style.overflow = isAnyModalOpen() ? 'hidden' : '';
  }
  function openModal(id) {
    const m = $(id);
    if (!m) return;
    m.hidden = false;
    syncBodyLock();
    const first = m.querySelector('input:not([type="hidden"]):not([disabled]), select:not([disabled])');
    if (first) setTimeout(() => { try { first.focus(); } catch {} }, 60);
  }
  function closeModal(id) {
    const m = $(id);
    if (!m) return;
    m.hidden = true;
    syncBodyLock();
    if (id === 'confirmModal') pendingConfirm = null;
  }
  function askConfirm(opts) {
    pendingConfirm = opts.onConfirm || null;
    $('confirmTitle').textContent = opts.title || 'تأیید عملیات';
    $('confirmMessage').textContent = opts.message || '';
    $('confirmOkBtn').textContent = opts.confirmLabel || 'تأیید';
    $('confirmIcon').innerHTML = icon(opts.icon || 'alert');
    openModal('confirmModal');
  }

  function setSelectMatch(select, value) {
    const wanted = normText(value);
    let found = null;
    for (const opt of select.options) {
      if (normText(opt.value) === wanted || normText(opt.textContent) === wanted) { found = opt; break; }
    }
    if (!found) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = value;
      select.appendChild(opt);
      found = opt;
    }
    select.value = found.value;
  }

  // ---------- Logs data mutations ----------
  function addLog(entry) {
    const gb = round2(clamp(Number(entry.gb) || 0, 0, 100000));
    if (!(gb > 0)) return null;
    const log = {
      id: uid('l'),
      date: new Date().toISOString(),
      device: entry.device === 'android' ? 'android' : 'windows',
      packageId: entry.packageId || '',
      appId: entry.appId || '',
      gb,
      note: String(entry.note || '').slice(0, 140),
      source: entry.source || 'manual'
    };
    const pkg = getPackageById(log.packageId);
    if (pkg) {
      pkg.usedGb = round2(pkg.usedGb + gb);
      if (log.device === 'android') pkg.andUsedGb = round2((pkg.andUsedGb || 0) + gb);
      else pkg.winUsedGb = round2((pkg.winUsedGb || 0) + gb);
      const shares = round2((pkg.winUsedGb || 0) + (pkg.andUsedGb || 0));
      if (pkg.usedGb < shares) pkg.usedGb = shares;
    }
    const app = getAppById(log.appId);
    if (app) app.usedGb = round2(app.usedGb + gb);
    state.logs.unshift(log);
    if (state.logs.length > 5000) state.logs.length = 5000;
    commit();
    return log;
  }

  function deleteLog(id) {
    const idx = state.logs.findIndex((l) => l.id === id);
    if (idx < 0) return;
    const log = state.logs[idx];
    const pkg = getPackageById(log.packageId);
    if (pkg) {
      if (log.device === 'android') pkg.andUsedGb = round2(Math.max(0, (pkg.andUsedGb || 0) - log.gb));
      else pkg.winUsedGb = round2(Math.max(0, (pkg.winUsedGb || 0) - log.gb));
      pkg.usedGb = round2(Math.max(round2(pkg.winUsedGb + pkg.andUsedGb), pkg.usedGb - log.gb));
    }
    const app = getAppById(log.appId);
    if (app) app.usedGb = round2(Math.max(0, app.usedGb - log.gb));
    state.logs.splice(idx, 1);
    commit();
    toast('رکورد حذف شد و از مصرف بسته و برنامه کم شد.', 'ok', 'trash');
  }

  function pickPackageForDevice(device) {
    const active = getActivePackage();
    const supports = (p) => p.device === 'all' || p.device === device;
    if (active && supports(active)) return active;
    return state.packages.find(supports) || null;
  }

  function quickAppLog(appId, mb) {
    const app = getAppById(appId);
    if (!app) return;
    const gb = round2((Number(mb) || 0) / 1024);
    if (!(gb > 0)) return;
    const pkg = pickPackageForDevice(app.device);
    if (!pkg) {
      toast('برای ثبت مصرف، ابتدا یک بسته اینترنت اضافه کنید.', 'warn', 'alert');
      return;
    }
    addLog({
      gb,
      device: app.device,
      packageId: pkg.id,
      appId: app.id,
      note: `افزودن سریع ${fmtNum(mb, 0)} مگابایت از کارت برنامه`,
      source: 'quick'
    });
    toast(`${formatUsage(gb)} به «${app.name}» اضافه شد (از بسته «${pkg.name}»).`, 'ok', 'apps');
  }

  // ---------- Log modal ----------
  function refreshLogOptions(packageId, appId) {
    const device = $('logDevice').value === 'android' ? 'android' : 'windows';
    const pkgSel = $('logPackage');
    const appSel = $('logApp');
    const matches = (p) => p.device === 'all' || p.device === device;
    const pkgs = state.packages.slice().sort((a, b) => Number(matches(b)) - Number(matches(a)));
    pkgSel.innerHTML = pkgs.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} • ${DEVICE_LABEL[p.device]}</option>`).join('');
    const wantedPkg = packageId && pkgs.some((p) => p.id === packageId) ? packageId : '';
    if (wantedPkg) pkgSel.value = wantedPkg;
    else {
      const active = getActivePackage();
      if (active && pkgs.some((p) => p.id === active.id) && matches(active)) pkgSel.value = active.id;
      else {
        const first = pkgs.find(matches);
        if (first) pkgSel.value = first.id;
      }
    }
    const apps = state.apps.filter((a) => a.device === device).sort((a, b) => b.usedGb - a.usedGb);
    appSel.innerHTML = `<option value="">بدون برنامه</option>` + apps.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
    if (appId && apps.some((a) => a.id === appId)) appSel.value = appId;
  }
  function openLogModal(preset = {}) {
    let device = preset.device;
    if (!device) device = ui.deviceFilter !== 'all' ? ui.deviceFilter : 'windows';
    $('logDevice').value = device === 'android' ? 'android' : 'windows';
    refreshLogOptions(preset.packageId || '', preset.appId || '');
    $('logAmount').value = preset.amount != null ? String(preset.amount) : '';
    $('logUnit').value = preset.unit === 'MB' ? 'MB' : 'GB';
    $('logNote').value = '';
    openModal('logModal');
  }
  function handleLogSubmit(e) {
    e.preventDefault();
    const amount = Number($('logAmount').value);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast('مقدار مصرف را درست وارد کنید.', 'warn', 'alert');
      $('logAmount').focus();
      return;
    }
    const unit = $('logUnit').value === 'MB' ? 'MB' : 'GB';
    const gb = round2(unit === 'MB' ? amount / 1024 : amount);
    if (!(gb > 0)) {
      toast('مقدار مصرف بسیار کوچک است.', 'warn', 'alert');
      return;
    }
    const device = $('logDevice').value === 'android' ? 'android' : 'windows';
    const pkg = getPackageById($('logPackage').value);
    if (!pkg) {
      toast('ابتدا یک بسته اینترنت اضافه کنید.', 'warn', 'alert');
      return;
    }
    const app = getAppById($('logApp').value);
    const note = $('logNote').value.trim().slice(0, 140);
    closeModal('logModal');
    addLog({ gb, device, packageId: pkg.id, appId: app ? app.id : '', note, source: 'manual' });
    toast(`${formatUsage(gb)} به «${pkg.name}»${app ? ` برای «${app.name}»` : ''} اضافه شد.`, 'ok', 'check');
  }

  // ---------- Package modal ----------
  function openPkgModal(id) {
    editing.packageId = id || null;
    const p = id ? getPackageById(id) : null;
    $('pkgModalTitle').textContent = p ? 'ویرایش بسته اینترنت' : 'افزودن بسته اینترنت';
    $('pkgForm').querySelector('button[type="submit"]').textContent = p ? 'ذخیره تغییرات' : 'ذخیره و فعال‌سازی';
    $('pkgName').value = p ? p.name : '';
    setSelectMatch($('pkgCarrier'), p ? p.carrier : 'سفارشی');
    $('pkgDevice').value = p ? p.device : (ui.deviceFilter !== 'all' ? ui.deviceFilter : 'all');
    $('pkgTotal').value = p ? p.totalGb : 30;
    $('pkgUsed').value = p ? p.usedGb : 0;
    $('pkgDays').value = p ? pkgDurationDays(p) : 30;
    $('pkgCap').value = p ? round2(effectiveDailyCap(p)) : round2(Number(state.rules.dailyCapGb) || 3.5);
    openModal('pkgModal');
  }
  function nextShares(p, oldDevice, newDevice, newUsed) {
    const oldUsed = p.usedGb || 0;
    const oldWin = p.winUsedGb || 0;
    const oldAnd = p.andUsedGb || 0;
    if (newDevice === 'windows') return { win: newUsed, and: 0 };
    if (newDevice === 'android') return { win: 0, and: newUsed };
    const delta = newUsed - oldUsed;
    if (oldDevice === 'windows') {
      const w = clamp(round2(oldWin + delta), 0, newUsed);
      return { win: w, and: round2(newUsed - w) };
    }
    if (oldDevice === 'android') {
      const a = clamp(round2(oldAnd + delta), 0, newUsed);
      return { win: round2(newUsed - a), and: a };
    }
    const w = clamp(round2(oldWin + delta / 2), 0, newUsed);
    return { win: w, and: round2(newUsed - w) };
  }
  function handlePkgSubmit(e) {
    e.preventDefault();
    const name = $('pkgName').value.trim();
    if (!name) { toast('نام بسته را وارد کنید.', 'warn', 'alert'); $('pkgName').focus(); return; }
    const carrier = $('pkgCarrier').value || 'سفارشی';
    const device = ['windows', 'android', 'all'].includes($('pkgDevice').value) ? $('pkgDevice').value : 'all';
    const total = Number($('pkgTotal').value);
    if (!Number.isFinite(total) || total <= 0) { toast('حجم کل بسته باید بزرگ‌تر از صفر باشد.', 'warn', 'alert'); $('pkgTotal').focus(); return; }
    const used = clamp(Number($('pkgUsed').value) || 0, 0, 100000);
    const days = clamp(Math.round(Number($('pkgDays').value) || 30), 1, 3650);
    const cap = clamp(Number($('pkgCap').value) || 0, 0, 10000);

    if (editing.packageId) {
      const p = getPackageById(editing.packageId);
      if (!p) { closeModal('pkgModal'); return; }
      const oldDevice = p.device;
      const newUsed = round2(used);
      const shares = nextShares(p, oldDevice, device, newUsed);
      p.name = name.slice(0, 70);
      p.carrier = carrier.slice(0, 40);
      p.device = device;
      p.totalGb = round2(total);
      p.dailyCapGb = round2(cap);
      p.endDate = dateToKey(new Date(dateKeyMs(p.startDate) + days * DAY));
      p.winUsedGb = shares.win;
      p.andUsedGb = shares.and;
      p.usedGb = round2(shares.win + shares.and);
      editing.packageId = null;
      closeModal('pkgModal');
      commit();
      toast(`بسته «${p.name}» به‌روزرسانی شد.`, 'ok', 'box');
      return;
    }

    const startDate = daysFromNow(0);
    const endDate = dateToKey(new Date(dateKeyMs(startDate) + days * DAY));
    const shares = reconcileShares(round2(used), NaN, NaN, device);
    const pkg = {
      id: uid('p'),
      name: name.slice(0, 70),
      carrier: carrier.slice(0, 40),
      device,
      totalGb: round2(total),
      usedGb: round2(shares.win + shares.and),
      winUsedGb: shares.win,
      andUsedGb: shares.and,
      startDate,
      endDate,
      dailyCapGb: round2(cap)
    };
    state.packages.push(pkg);
    state.activePackageId = pkg.id;
    closeModal('pkgModal');
    commit();
    toast(`بسته «${pkg.name}» اضافه و فعال شد.`, 'ok', 'box');
  }
  function deletePackage(id) {
    const p = getPackageById(id);
    if (!p) return;
    if (state.packages.length <= 1) {
      toast('حداقل یک بسته باید باقی بماند؛ به‌جای حذف، آن را ویرایش کنید.', 'warn', 'alert');
      return;
    }
    askConfirm({
      title: 'حذف بسته اینترنت',
      message: `بسته «${p.name}» حذف می‌شود. رکوردهای مصرف مرتبط با آن در تاریخچه باقی می‌مانند.`,
      confirmLabel: 'حذف بسته',
      icon: 'trash',
      onConfirm: () => {
        state.packages = state.packages.filter((x) => x.id !== id);
        if (state.activePackageId === id) state.activePackageId = state.packages[0].id;
        commit();
        toast(`بسته «${p.name}» حذف شد.`, 'ok', 'trash');
      }
    });
  }
  function activatePackage(id) {
    const p = getPackageById(id);
    if (!p || state.activePackageId === id) return;
    state.activePackageId = id;
    commit();
    toast(`بسته «${p.name}» به‌عنوان بسته فعال انتخاب شد.`, 'ok', 'box');
  }

  // ---------- App modal ----------
  function openAppModal(id) {
    editing.appId = id || null;
    const a = id ? getAppById(id) : null;
    $('appModalTitle').textContent = a ? 'ویرایش برنامه' : 'افزودن برنامه به پایش';
    $('appForm').querySelector('button[type="submit"]').textContent = a ? 'ذخیره تغییرات' : 'افزودن برنامه';
    $('appName').value = a ? a.name : '';
    $('appDevice').value = a ? a.device : (ui.deviceFilter === 'android' ? 'android' : 'windows');
    setSelectMatch($('appCategory'), a ? a.category : 'مرورگر');
    $('appUsed').value = a ? a.usedGb : 0;
    $('appLimit').value = a ? a.limitGb : 5;
    openModal('appModal');
  }
  function handleAppSubmit(e) {
    e.preventDefault();
    const name = $('appName').value.trim();
    if (!name) { toast('نام برنامه را وارد کنید.', 'warn', 'alert'); $('appName').focus(); return; }
    const device = $('appDevice').value === 'android' ? 'android' : 'windows';
    const category = $('appCategory').value || 'سایر';
    const used = clamp(Number($('appUsed').value) || 0, 0, 100000);
    const limit = Number($('appLimit').value);
    if (!Number.isFinite(limit) || limit <= 0) { toast('سقف مجاز باید بزرگ‌تر از صفر باشد.', 'warn', 'alert'); $('appLimit').focus(); return; }
    if (editing.appId) {
      const a = getAppById(editing.appId);
      if (!a) { closeModal('appModal'); return; }
      a.name = name.slice(0, 50);
      a.device = device;
      a.category = category;
      a.usedGb = round2(used);
      a.limitGb = round2(limit);
      editing.appId = null;
      closeModal('appModal');
      commit();
      toast(`برنامه «${a.name}» به‌روزرسانی شد.`, 'ok', 'apps');
      return;
    }
    const app = {
      id: uid('a'),
      name: name.slice(0, 50),
      device,
      category,
      usedGb: round2(used),
      limitGb: round2(limit),
      color: APP_PALETTE[state.apps.length % APP_PALETTE.length],
      icon: name.charAt(0).toUpperCase() || 'A'
    };
    state.apps.push(app);
    closeModal('appModal');
    commit();
    toast(`برنامه «${app.name}» به پایش اضافه شد.`, 'ok', 'apps');
  }
  function deleteApp(id) {
    const a = getAppById(id);
    if (!a) return;
    askConfirm({
      title: 'حذف برنامه از پایش',
      message: `برنامه «${a.name}» از فهرست پایش حذف می‌شود. رکوردهای مصرف قبلی حفظ می‌شوند.`,
      confirmLabel: 'حذف برنامه',
      icon: 'trash',
      onConfirm: () => {
        state.apps = state.apps.filter((x) => x.id !== id);
        commit();
        toast(`برنامه «${a.name}» حذف شد.`, 'ok', 'trash');
      }
    });
  }

  // ---------- Backup / export / import ----------
  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function exportCsv() {
    const rows = [['تاریخ', 'ساعت', 'دستگاه', 'بسته', 'برنامه', 'مقدار (GB)', 'یادداشت']];
    for (const l of state.logs) {
      const d = new Date(l.date);
      const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      rows.push([dateToKey(d), time, DEVICE_LABEL[l.device] || l.device, pkgName(l.packageId) || 'بدون بسته', appName(l.appId) || '', String(round2(l.gb)), l.note || '']);
    }
    const csv = `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}`;
    downloadBlob(`nabznet-log-${stampForFile()}.csv`, csv, 'text/csv;charset=utf-8');
    toast('خروجی CSV آماده شد.', 'ok', 'download');
  }
  function exportJson() {
    const payload = { app: 'nabznet', version: 2, exportedAt: new Date().toISOString(), state };
    downloadBlob(`nabznet-backup-${stampForFile()}.json`, JSON.stringify(payload, null, 2), 'application/json');
    toast('فایل پشتیبان JSON دانلود شد.', 'ok', 'database');
  }
  async function importJsonFile(file) {
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      toast('حجم فایل پشتیبان بیش از حد مجاز است.', 'warn', 'alert');
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      toast('فایل JSON معتبر نیست.', 'danger', 'alert');
      return;
    }
    const raw = parsed && typeof parsed === 'object' && parsed.state ? parsed.state : parsed;
    const next = normalizeState(raw);
    if (!next) {
      toast('ساختار فایل پشتیبان با نبض نت سازگار نیست.', 'danger', 'alert');
      return;
    }
    next.updatedAt = new Date().toISOString();
    next.isSample = false;
    state = next;
    saveLocal();
    applyTheme(state.theme);
    renderAll();
    updateConnectionUI();
    await pushState();
    toast(`بکاپ بازیابی شد: ${fmtNum(state.packages.length, 0)} بسته، ${fmtNum(state.apps.length, 0)} برنامه و ${fmtNum(state.logs.length, 0)} رکورد.`, 'ok', 'database');
  }
  function resetData() {
    askConfirm({
      title: 'بازنشانی اطلاعات',
      message: 'همه بسته‌ها، برنامه‌ها و رکوردهای فعلی با داده‌های نمونه جایگزین می‌شوند. این عملیات قابل بازگشت نیست؛ در صورت نیاز ابتدا بکاپ بگیرید.',
      confirmLabel: 'بازنشانی',
      icon: 'refresh',
      onConfirm: () => {
        state = normalizeState(makeDefaultState());
        saveLocal();
        applyTheme(state.theme);
        renderAll();
        updateConnectionUI();
        pushState();
        toast('اطلاعات به حالت نمونه بازگشت.', 'ok', 'refresh');
      }
    });
  }

  // ---------- Server connection actions ----------
  function handleServerSubmit(e) {
    e.preventDefault();
    const input = $('serverUrlInput');
    const base = normalizeServerUrl(input.value);
    if (!base) {
      $('connectionHint').textContent = 'آدرس معتبر نیست. نمونه درست: http://192.168.1.10:8765';
      toast('آدرس سرور معتبر نیست.', 'warn', 'alert');
      input.focus();
      return;
    }
    const hint = $('connectionHint');
    hint.textContent = 'در حال بررسی سرور…';
    (async () => {
      const info = await checkHealth(base).catch(() => null);
      if (!info) {
        hint.textContent = 'اتصال برقرار نشد. مطمئن شوید نسخه ویندوز اجرا شده، آدرس درست است و هر دو دستگاه به یک شبکه متصل‌اند.';
        toast('اتصال به سرور برقرار نشد.', 'danger', 'alert');
        return;
      }
      prefs.serverUrl = base;
      savePrefs();
      connection.mode = 'remote';
      connection.base = base;
      connection.info = info;
      connection.connected = true;
      input.value = base;
      hint.textContent = 'اتصال برقرار شد؛ داده‌ها همگام‌سازی می‌شوند.';
      toast('اتصال به سرور نبض نت برقرار شد.', 'ok', 'wifi');
      updateConnectionUI();
      await syncFromServer();
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
      pollStats();
    })();
  }
  async function testServerConnection() {
    const base = normalizeServerUrl($('serverUrlInput').value.trim() || prefs.serverUrl || connection.base);
    if (!base) {
      $('connectionHint').textContent = 'ابتدا آدرس سرور را وارد کنید.';
      toast('آدرس سرور را وارد کنید.', 'warn', 'alert');
      return;
    }
    $('connectionHint').textContent = 'در حال تست اتصال…';
    const info = await checkHealth(base).catch(() => null);
    if (info) {
      $('connectionHint').textContent = `اتصال موفق بود: سرور ${info.hostname || 'نبض نت'} • نسخه ${info.version || APP_VERSION}`;
      toast('سرور در دسترس است.', 'ok', 'check');
    } else {
      $('connectionHint').textContent = 'پاسخی از سرور دریافت نشد. اجرای نسخه ویندوز و یکسان بودن شبکه وای‌فای را بررسی کنید.';
      toast('سرور در دسترس نیست.', 'danger', 'alert');
    }
  }
  function clearServer() {
    prefs.serverUrl = '';
    savePrefs();
    connection.mode = 'none';
    connection.base = '';
    connection.connected = false;
    connection.info = null;
    live.stats = null;
    live.spark = [];
    live.lanUrls = [];
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    renderSpeedCard();
    updateConnectionUI();
    settingsSig = computeSettingsSig();
    renderSettings();
    toast('آدرس سرور حذف شد؛ برنامه در حالت محلی ادامه می‌دهد.', 'ok', 'trash');
  }
  async function syncNow() {
    if (connection.mode === 'none') {
      toast('سروری متصل نیست. آدرس سرور ویندوز را وارد کنید.', 'warn', 'wifi');
      return;
    }
    const result = await syncFromServer();
    if (result === 'offline') {
      toast('اتصال به سرور برقرار نیست.', 'danger', 'alert');
      if (!pollTimer) pollStats();
      return;
    }
    if (!pollTimer) pollStats();
    const msg = result === 'adopted' ? 'داده‌های جدیدتر از سرور دریافت شد.' : result === 'pushed' ? 'داده‌های محلی با سرور همگام شد.' : 'داده‌ها به‌روز هستند.';
    toast(msg, 'ok', 'refresh');
  }

  // ---------- Clipboard / PWA ----------
  async function copyText(text) {
    if (!text) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch {
        ok = false;
      }
    }
    toast(ok ? 'آدرس کپی شد.' : 'کپی خودکار ممکن نشد؛ آدرس را دستی انتخاب و کپی کنید.', ok ? 'ok' : 'warn', 'copy');
  }
  function setupInstallPrompt() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      const b = $('installBtnSide');
      if (b) b.hidden = false;
    });
    window.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      const b = $('installBtnSide');
      if (b) b.hidden = true;
      toast('نبض نت روی این دستگاه نصب شد.', 'ok', 'download');
    });
  }
  async function promptInstall() {
    if (!deferredPrompt) {
      toast('برای نصب، از منوی مرورگر گزینه «نصب برنامه» یا «افزودن به صفحه اصلی» را انتخاب کنید.', 'ok', 'download');
      return;
    }
    deferredPrompt.prompt();
    try { await deferredPrompt.userChoice; } catch {}
    deferredPrompt = null;
    const b = $('installBtnSide');
    if (b) b.hidden = true;
  }
  function registerServiceWorker() {
    if (isNativePlatform()) return;
    if (!('serviceWorker' in navigator)) return;
    // The packaged Windows app serves assets locally; a service worker there can
    // hold stale files (or break sub-resource loading in Electron), so disable it
    // and remove any registration left by earlier preview/browser runs.
    if (isDesktopShell() || /Electron/i.test(navigator.userAgent)) {
      try {
        navigator.serviceWorker.getRegistrations()
          .then((regs) => regs.forEach((reg) => reg.unregister()))
          .catch(() => {});
      } catch {}
      return;
    }
    if (!/^https?:$/.test(location.protocol)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  // ---------- Navigation & controls ----------
  function renderSyncControls() {
    document.querySelectorAll('#deviceFilterControl [data-device]').forEach((b) => {
      const on = b.dataset.device === ui.deviceFilter;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    document.querySelectorAll('#rangeControl [data-range]').forEach((b) => {
      const on = Number(b.dataset.range) === ui.chartRange;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function setTab(tab, initial = false) {
    if (!TAB_META[tab]) tab = 'dashboard';
    ui.tab = tab;
    prefs.tab = tab;
    savePrefs();
    document.querySelectorAll('.nav-btn, .dock-btn').forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      if (b.classList.contains('nav-btn')) {
        if (on) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      }
    });
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.dataset.view === tab));
    const meta = TAB_META[tab];
    $('viewEyebrow').textContent = meta[0];
    $('viewTitle').textContent = meta[1];
    $('viewSubtitle').textContent = meta[2];
    if (tab === 'settings') { settingsSig = computeSettingsSig(); renderSettings(); }
    renderAlerts();
    try { window.scrollTo({ top: 0, behavior: initial ? 'auto' : 'smooth' }); } catch { window.scrollTo(0, 0); }
  }
  function setDeviceFilter(filter) {
    if (!['all', 'windows', 'android'].includes(filter) || ui.deviceFilter === filter) return;
    ui.deviceFilter = filter;
    prefs.deviceFilter = filter;
    savePrefs();
    renderAll();
  }
  function setChartRange(range) {
    if (![7, 14, 30].includes(range) || ui.chartRange === range) return;
    ui.chartRange = range;
    prefs.chartRange = range;
    savePrefs();
    renderSyncControls();
    renderChart();
  }

  function renderAll() {
    renderSyncControls();
    renderHero();
    renderKpis();
    renderTopApps();
    renderChart();
    renderPackages();
    renderApps();
    renderLogs();
    renderAlerts();
    $('navPkgCount').textContent = fmtNum(state.packages.length, 0);
    settingsSig = computeSettingsSig();
    if (ui.tab === 'settings') renderSettings();
    updateChrome();
    updateSyncMeta();
  }

  // ---------- Actions & events ----------
  function handleAction(action, el) {
    switch (action) {
      case 'open-log': openLogModal({}); break;
      case 'quick-log': {
        const amount = Number(el.dataset.amount) || 0;
        const unit = el.dataset.unit === 'MB' ? 'MB' : 'GB';
        $('logAmount').value = String(amount);
        $('logUnit').value = unit;
        $('logAmount').focus();
        break;
      }
      case 'close-modal': closeModal(el.dataset.modal); break;
      case 'confirm-ok': {
        const fn = pendingConfirm;
        closeModal('confirmModal');
        if (typeof fn === 'function') fn();
        break;
      }
      case 'open-package-modal': openPkgModal(null); break;
      case 'open-app-modal': openAppModal(null); break;
      case 'request-notif': requestNotifications(); break;
      case 'export-csv': exportCsv(); break;
      case 'export-json': exportJson(); break;
      case 'import-json': $('importFile').click(); break;
      case 'reset-data': resetData(); break;
      case 'test-server': testServerConnection(); break;
      case 'clear-server': clearServer(); break;
      case 'sync-now': syncNow(); break;
      case 'activate-package': activatePackage(el.dataset.id); break;
      case 'edit-package': openPkgModal(el.dataset.id); break;
      case 'delete-package': deletePackage(el.dataset.id); break;
      case 'quick-package-log': {
        const p = getPackageById(el.dataset.id);
        if (!p) break;
        const device = p.device === 'all' ? (ui.deviceFilter !== 'all' ? ui.deviceFilter : 'windows') : p.device;
        openLogModal({ packageId: p.id, device });
        break;
      }
      case 'edit-app': openAppModal(el.dataset.id); break;
      case 'delete-app': deleteApp(el.dataset.id); break;
      case 'quick-app-log': quickAppLog(el.dataset.id, Number(el.dataset.mb) || 0); break;
      case 'delete-log': deleteLog(el.dataset.id); break;
      case 'copy-text': copyText(el.dataset.copy || ''); break;
      case 'install-app': promptInstall(); break;
      default: break;
    }
  }

  function onClick(e) {
    if (!(e.target instanceof Element)) return;
    if (e.target.classList.contains('modal-layer')) {
      closeModal(e.target.id);
      return;
    }
    const target = e.target.closest('[data-theme-pick],[data-tab],[data-tab-jump],[data-device],[data-range],[data-action]');
    if (!target) return;
    if (target.dataset.themePick) { setTheme(target.dataset.themePick); return; }
    if (target.dataset.tab) { setTab(target.dataset.tab); return; }
    if (target.dataset.tabJump) { e.preventDefault(); setTab(target.dataset.tabJump); return; }
    if (target.dataset.device) { setDeviceFilter(target.dataset.device); return; }
    if (target.dataset.range) { setChartRange(Number(target.dataset.range)); return; }
    if (target.dataset.action) {
      if (target.tagName === 'A') return;
      if (target.tagName === 'BUTTON' && target.getAttribute('type') !== 'submit') e.preventDefault();
      handleAction(target.dataset.action, target);
    }
  }

  function onChange(e) {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (t.dataset && t.dataset.rule) {
      state.rules[t.dataset.rule] = Boolean(t.checked);
      commit();
      return;
    }
    if (t.id === 'dailyCapInput') {
      const val = Number(t.value);
      if (!Number.isFinite(val) || val <= 0) {
        toast('سقف مصرف روزانه باید عددی بزرگ‌تر از صفر باشد.', 'warn', 'alert');
        renderAlerts();
        return;
      }
      const cap = clamp(round2(val), 0.1, 10000);
      state.rules.dailyCapGb = cap;
      const pkg = getActivePackage();
      if (pkg) pkg.dailyCapGb = cap;
      commit();
      toast('سقف مصرف روزانه به‌روزرسانی شد.', 'ok', 'zap');
      return;
    }
    if (t.id === 'logDevice') {
      refreshLogOptions($('logPackage').value, $('logApp').value);
      return;
    }
    if (t.id === 'importFile') {
      const file = t.files && t.files[0];
      t.value = '';
      importJsonFile(file);
    }
  }
  function onInput(e) {
    const t = e.target;
    if (t instanceof HTMLElement && t.id === 'logSearch') {
      ui.logsSearch = t.value || '';
      renderLogs();
    }
  }
  function onSubmit(e) {
    const id = e.target && e.target.id;
    if (id === 'logForm') handleLogSubmit(e);
    else if (id === 'pkgForm') handlePkgSubmit(e);
    else if (id === 'appForm') handleAppSubmit(e);
    else if (id === 'serverConnectForm') handleServerSubmit(e);
  }
  function onKeydown(e) {
    if (e.key === 'Escape') {
      const open = MODAL_IDS.filter((id) => { const m = $(id); return m && !m.hidden; });
      if (open.length) {
        e.preventDefault();
        closeModal(open[open.length - 1]);
      }
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const t = e.target;
    if (t instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    if (!isAnyModalOpen()) {
      if (e.key.toLowerCase() === 'n') { e.preventDefault(); openLogModal({}); return; }
      const map = { '1': 'dashboard', '2': 'packages', '3': 'apps', '4': 'alerts', '5': 'settings', '۱': 'dashboard', '۲': 'packages', '۳': 'apps', '۴': 'alerts', '۵': 'settings' };
      const tab = map[e.key];
      if (tab) { e.preventDefault(); setTab(tab); }
    }
  }

  function bindEvents() {
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onInput);
    document.addEventListener('submit', onSubmit);
    document.addEventListener('keydown', onKeydown);
    const svg = $('usageChart');
    if (svg) {
      svg.addEventListener('pointermove', showChartTooltip);
      svg.addEventListener('pointerdown', showChartTooltip);
      svg.addEventListener('pointerleave', hideChartTooltip);
    }
    window.addEventListener('scroll', hideChartTooltip, { passive: true });
    window.addEventListener('resize', hideChartTooltip);
  }

  function resolveInitialTab() {
    let tab = prefs.tab || 'dashboard';
    try {
      const m = /[?&]tab=([a-z]+)/i.exec(location.search);
      if (m && TAB_META[m[1].toLowerCase()]) tab = m[1].toLowerCase();
    } catch {}
    return TAB_META[tab] ? tab : 'dashboard';
  }

  function init() {
    const params = new URLSearchParams(location.search);
    if (params.get('desktop') === '1' || /Electron/i.test(navigator.userAgent)) {
      document.documentElement.classList.add('is-desktop');
    }
    if (isNativePlatform()) document.documentElement.classList.add('is-native');
    if (params.get('tab') && TAB_META[params.get('tab').toLowerCase()]) ui.tab = params.get('tab').toLowerCase();
    else ui.tab = resolveInitialTab();
    applyTheme(state.theme);
    bindEvents();
    saveLocal();
    setTab(ui.tab, true);
    renderAll();
    renderSpeedCard();
    settingsSig = computeSettingsSig();
    renderSettings();
    setupInstallPrompt();
    registerServiceWorker();
    updateConnectionUI();
    bootConnection();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
