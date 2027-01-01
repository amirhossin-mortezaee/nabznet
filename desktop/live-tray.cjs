'use strict';

/**
 * Pure helpers for the Windows tray live-traffic display.
 * Kept free of Electron imports so they can be unit-tested with plain Node.
 */

function formatSpeed(bytesPerSec) {
  const value = Math.max(0, Number(bytesPerSec) || 0);
  if (value >= 1073741824) return `${(value / 1073741824).toFixed(2)} GB/s`;
  if (value >= 1048576) return `${(value / 1048576).toFixed(1)} MB/s`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB/s`;
  return `${Math.round(value)} B/s`;
}

function formatBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value >= 1073741824) return `${(value / 1073741824).toFixed(2)} GB`;
  if (value >= 1048576) return `${(value / 1048576).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${Math.round(value)} B`;
}

function buildTraySummary(stats) {
  const connected = Boolean(stats && stats.connected);
  if (!connected) {
    const detail = stats && stats.adapter ? String(stats.adapter) : 'در انتظار داده زنده…';
    return {
      connected: false,
      speedLine: 'پایش زنده در دسترس نیست',
      sessionLine: detail,
      tooltip: `نبض نت — ${detail}`,
      signature: `offline:${detail}`
    };
  }

  const dl = formatSpeed(stats.rxSpeed);
  const ul = formatSpeed(stats.txSpeed);
  const session = formatBytes(stats.sessionBytes);
  const speedLine = `دانلود: ${dl}  •  آپلود: ${ul}`;
  const sessionLine = `مصرف این نشست: ${session}`;
  const tooltip = `نبض نت — ↓ ${dl}  ↑ ${ul}`;
  return {
    connected: true,
    speedLine,
    sessionLine,
    tooltip,
    signature: `${dl}|${ul}|${session}`
  };
}

module.exports = {
  formatSpeed,
  formatBytes,
  buildTraySummary
};
