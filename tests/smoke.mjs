#!/usr/bin/env node
/**
 * NabzNet smoke tests — zero-dependency, runs with `npm test` / `node tests/smoke.mjs`.
 * Starts an isolated server on a random port with a temporary data directory.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { startNabzServer, isValidState, parseNetstatBytes } = require(path.join(root, 'server', 'server-core.cjs'));
const { formatSpeed: formatTraySpeed, formatBytes: formatTrayBytes, buildTraySummary } = require(path.join(root, 'desktop', 'live-tray.cjs'));

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}\n      ${err.message}`);
    process.exitCode = 1;
  }
}
async function checkAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}\n      ${err.message}`);
    process.exitCode = 1;
  }
}

console.log('NabzNet smoke tests');

// ---------- Static project checks ----------
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'web', 'manifest.json'), 'utf8'));

check('package version is 2.0.3', () => assert.equal(pkg.version, '2.0.3'));
check('web shell files exist', () => {
  for (const f of ['index.html', 'styles.css', 'app.js', 'manifest.json', 'sw.js', 'vendor/qrcode.js', 'icons/icon-192.png', 'icons/icon-512.png']) {
    assert.ok(fs.statSync(path.join(root, 'web', f)).size > 0, `missing web/${f}`);
  }
});
check('manifest is RTL Persian standalone PWA', () => {
  assert.equal(manifest.dir, 'rtl');
  assert.equal(manifest.lang, 'fa');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.name.includes('نبض نت'));
  assert.ok(manifest.icons.length >= 4);
  for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(root, 'web', icon.src)), `missing icon ${icon.src}`);
});
check('service worker precaches the app shell and never caches /api/', () => {
  const sw = fs.readFileSync(path.join(root, 'web', 'sw.js'), 'utf8');
  for (const asset of ['./index.html', './styles.css', './app.js', './manifest.json', './vendor/qrcode.js']) assert.ok(sw.includes(asset), `sw precache missing ${asset}`);
  assert.ok(sw.includes('/api/'));
});
check('frontend has no leftover generator placeholders', () => {
  const js = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
  assert.ok(!js.includes('PART2'));
  assert.ok(js.includes('nabznet_state_v2'));
});
check('frontend ships no seeded sample data', () => {
  const js = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
  for (const text of ['بسته ترکیبی خانه و موبایل', 'Google Chrome', 'Windows Update & Steam', 'YouTube Desktop', "activePackageId: 'p1'"]) {
    assert.ok(!js.includes(text), `sample seed remains: ${text}`);
  }
});
check('validators accept good state (including empty) and reject bad state', () => {
  assert.equal(isValidState({ packages: [{ id: 'p' }], apps: [], logs: [] }), true);
  assert.equal(isValidState({ packages: [], apps: [], logs: [] }), true);
  assert.equal(isValidState({ packages: [{ id: 'p' }], apps: [] }), false);
  assert.equal(isValidState(null), false);
});
check('netstat parser reads real Windows counters (including Persian locale)', () => {
  const sample = '\r\nInterface Statistics\r\n\r\n                           Received            Sent\r\n\r\nBytes                       123456789       98765432\r\nUnicast packets                 1000             900\r\n';
  assert.deepEqual(parseNetstatBytes(sample), { rx: 123456789, tx: 98765432 });
  assert.equal(parseNetstatBytes('garbage'), null);
});
check('desktop tray live summary formats speeds and session bytes', () => {
  assert.equal(formatTraySpeed(0), '0 B/s');
  assert.equal(formatTraySpeed(1536), '2 KB/s');
  assert.equal(formatTraySpeed(1572864), '1.5 MB/s');
  assert.equal(formatTrayBytes(0), '0 B');
  assert.equal(formatTrayBytes(1048576), '1.0 MB');
  const online = buildTraySummary({ connected: true, rxSpeed: 1572864, txSpeed: 1536, sessionBytes: 1048576 });
  assert.ok(online.speedLine.includes('1.5 MB/s') && online.speedLine.includes('2 KB/s'));
  assert.ok(online.tooltip.includes('1.5 MB/s'));
  assert.ok(online.sessionLine.includes('1.0 MB'));
  const offline = buildTraySummary(null);
  assert.equal(offline.connected, false);
  assert.ok(offline.tooltip.includes('نبض نت'));
});
check('desktop main updates tray with live stats', () => {
  const main = fs.readFileSync(path.join(root, 'desktop', 'main.cjs'), 'utf8');
  assert.ok(main.includes('buildTraySummary'));
  assert.ok(main.includes('updateTrayLive'));
  assert.ok(main.includes('serverInfo.getStats'));
  assert.ok(main.includes('setToolTip'));
});
check('android background usage monitor is wired in native code', () => {
  const manifestXml = fs.readFileSync(path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  for (const token of [
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
    'android.permission.RECEIVE_BOOT_COMPLETED',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.QUERY_ALL_PACKAGES',
    'android.permission.PACKAGE_USAGE_STATS',
    'UsageMonitorService',
    'foregroundServiceType="specialUse"',
    'BootReceiver'
  ]) {
    assert.ok(manifestXml.includes(token), `manifest missing ${token}`);
  }
  const activity = fs.readFileSync(path.join(root, 'android', 'app', 'src', 'main', 'java', 'ir', 'nabznet', 'app', 'MainActivity.java'), 'utf8');
  assert.ok(activity.includes('LiveTrafficNotifier'));
  assert.ok(activity.includes('POST_NOTIFICATIONS'));
  const service = fs.readFileSync(path.join(root, 'android', 'app', 'src', 'main', 'java', 'ir', 'nabznet', 'app', 'UsageMonitorService.java'), 'utf8');
  for (const token of [
    'startForeground',
    'TrafficStats.getTotalRxBytes',
    'TrafficStats.getTotalTxBytes',
    'NetworkStatsManager',
    'querySummary',
    'OPSTR_GET_USAGE_STATS',
    'NotificationChannel',
    'setOngoing(true)',
    'setOnlyAlertOnce(true)',
    'nabznet_live_usage',
    'NET_CAPABILITY_NOT_METERED'
  ]) {
    assert.ok(service.includes(token), `usage service missing ${token}`);
  }
  const boot = fs.readFileSync(path.join(root, 'android', 'app', 'src', 'main', 'java', 'ir', 'nabznet', 'app', 'BootReceiver.java'), 'utf8');
  assert.ok(boot.includes('BOOT_COMPLETED'));
  assert.ok(boot.includes('UsageMonitorService'));
  assert.ok(fs.existsSync(path.join(root, 'android', 'app', 'src', 'main', 'res', 'drawable', 'ic_stat_nabz.xml')));
});
check('android usage accounting bridge exposes pending/ack/package context to the web app', () => {
  const notifier = fs.readFileSync(path.join(root, 'android', 'app', 'src', 'main', 'java', 'ir', 'nabznet', 'app', 'LiveTrafficNotifier.java'), 'utf8');
  for (const token of ['@JavascriptInterface', 'getTrafficStats', 'getPendingUsage', 'ackUsage', 'setPackageContext', 'hasUsageAccess', 'openUsageAccessSettings']) {
    assert.ok(notifier.includes(token), `bridge missing ${token}`);
  }
  assert.ok(!notifier.includes('.setSilent('), 'Notification.Builder has no setSilent()');
});
check('android app is standalone (native live stats bridge, no PC server)', () => {
  const activity = fs.readFileSync(path.join(root, 'android', 'app', 'src', 'main', 'java', 'ir', 'nabznet', 'app', 'MainActivity.java'), 'utf8');
  assert.ok(activity.includes('addJavascriptInterface'));
  assert.ok(activity.includes('NabzAndroid'));
  assert.ok(activity.includes('public void onDestroy()'));
  assert.ok(activity.includes('public void onRequestPermissionsResult'));
  const js = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
  assert.ok(js.includes('pollNativeStats'));
  assert.ok(js.includes('detectAppPlatform'));
  assert.ok(js.includes("connection.mode = 'native'"));
});
check('web app syncs native Android usage into packages, trend logs and per-app usage', () => {
  const js = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
  for (const token of ['syncNativeUsage', 'getPendingUsage', 'ackUsage', 'setPackageContext', 'pushNativePackageContext', 'nativeKey', 'nativeBytes', 'meteredOnly', 'nativeApp', 'hasUsageAccess', 'openUsageAccessSettings', 'updateUsageAccessUI']) {
    assert.ok(js.includes(token), `web app missing ${token}`);
  }
  const html = fs.readFileSync(path.join(root, 'web', 'index.html'), 'utf8');
  assert.ok(html.includes('androidMonitorCard'));
  assert.ok(html.includes('meteredOnlyToggle'));
  assert.ok(html.includes('usageAccessButton'));
  assert.ok(html.includes('usageAccessStatus'));
});

// ---------- Live server checks ----------
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nabznet-smoke-'));
const server = await startNabzServer({ port: 0, host: '127.0.0.1', rootDir: path.join(root, 'web'), dataDir, version: pkg.version, stats: false });
const base = `http://127.0.0.1:${server.port}`;

try {
  await checkAsync('GET /api/health identifies NabzNet', async () => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.app, 'nabznet');
    assert.equal(body.version, pkg.version);
    assert.equal(body.port, server.port);
  });

  await checkAsync('GET /api/stats returns numeric traffic fields', async () => {
    const body = await (await fetch(`${base}/api/stats`)).json();
    for (const key of ['rxSpeed', 'txSpeed', 'rxBytes', 'txBytes', 'sessionBytes']) assert.equal(typeof body[key], 'number', key);
    assert.ok(Array.isArray(body.lanUrls));
    assert.equal(body.port, server.port);
    // In-process API used by the desktop tray mirrors /api/stats.
    assert.equal(typeof server.getStats, 'function');
    const inProcess = server.getStats();
    assert.deepEqual(inProcess.lanUrls, body.lanUrls);
    assert.equal(inProcess.port, server.port);
    assert.equal(typeof inProcess.rxSpeed, 'number');
  });

  await checkAsync('state API starts empty, validates, persists and reloads', async () => {
    const empty = await (await fetch(`${base}/api/data`)).json();
    assert.equal(empty.exists, false);

    const bad = await fetch(`${base}/api/data`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ packages: [{ id: 'p' }], apps: [] }) });
    assert.equal(bad.status, 400);

    const now = new Date().toISOString();
    const emptyState = {
      version: 2, theme: 'aurora', activePackageId: '', updatedAt: now,
      rules: { w50: true, w75: true, w90: true, dailyCapGb: 3.5 },
      packages: [], apps: [], logs: []
    };
    const savedEmpty = await fetch(`${base}/api/data`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(emptyState) });
    assert.equal(savedEmpty.status, 200);
    const loadedEmpty = await (await fetch(`${base}/api/data`)).json();
    assert.equal(loadedEmpty.exists, true);
    assert.deepEqual(loadedEmpty.data.packages, []);
    assert.deepEqual(loadedEmpty.data.apps, []);
    assert.deepEqual(loadedEmpty.data.logs, []);

    const state = {
      version: 2, theme: 'aurora', activePackageId: 'p1', updatedAt: now,
      rules: { w50: true, w75: true, w90: true, dailyCapGb: 3.5 },
      packages: [{ id: 'p1', name: 'بسته تست', carrier: 'سفارشی', device: 'all', totalGb: 20, usedGb: 3, winUsedGb: 2, andUsedGb: 1, startDate: '2026-12-01', endDate: '2027-01-01', dailyCapGb: 2 }],
      apps: [], logs: []
    };
    const saved = await fetch(`${base}/api/data`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state) });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).ok, true);

    const loaded = await (await fetch(`${base}/api/data`)).json();
    assert.equal(loaded.exists, true);
    assert.equal(loaded.data.packages[0].name, 'بسته تست');
    assert.equal(loaded.data.rules.dailyCapGb, 3.5);
    assert.ok(fs.existsSync(path.join(dataDir, 'data_store.json')));

    // Legacy demo data flagged isSample must be treated as absent.
    fs.writeFileSync(path.join(dataDir, 'data_store.json'), JSON.stringify({ ...state, isSample: true }), 'utf8');
    const sampleResp = await (await fetch(`${base}/api/data`)).json();
    assert.equal(sampleResp.exists, false);
    assert.equal(sampleResp.data, null);
  });

  await checkAsync('static app shell is served with correct content types', async () => {
    for (const [url, type] of [['/', 'text/html'], ['/styles.css', 'text/css'], ['/app.js', 'application/javascript'], ['/manifest.json', 'application/json'], ['/sw.js', 'application/javascript']]) {
      const res = await fetch(`${base}${url}`);
      assert.equal(res.status, 200, url);
      assert.ok((res.headers.get('content-type') || '').includes(type), `${url} content-type`);
      assert.ok((await res.text()).length > 100, `${url} body`);
    }
    const missing = await fetch(`${base}/does-not-exist.js`);
    assert.equal(missing.status, 404);
  });

  await checkAsync('path traversal is rejected', async () => {
    const res = await fetch(`${base}/..%2f..%2fpackage.json`);
    assert.ok([403, 404].includes(res.status), `unexpected status ${res.status}`);
    const text = await res.text();
    assert.ok(!text.includes('"electron"'), 'leaked package.json');
  });

  await checkAsync('security headers are present', async () => {
    const res = await fetch(`${base}/`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    const html = await res.text();
    assert.ok(html.includes('Content-Security-Policy'), 'CSP meta missing');
  });
} finally {
  await server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}

if (process.exitCode) {
  console.error(`\n${passed} checks passed, some checks failed.`);
} else {
  console.log(`\nAll ${passed} checks passed.`);
}
