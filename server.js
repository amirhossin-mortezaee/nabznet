'use strict';

/**
 * NabzNet standalone server.
 * Usage: node server.js            -> http://localhost:8765
 *        PORT=9000 node server.js
 */

const path = require('path');
const { startNabzServer } = require('./server/server-core.cjs');

let pkg = { version: '2.0.1' };
try {
  pkg = require('./package.json');
} catch {}

const preferredPort = Number(process.env.PORT) || 8765;

startNabzServer({
  port: preferredPort,
  host: '0.0.0.0',
  rootDir: path.join(__dirname, 'web'),
  dataDir: __dirname,
  version: pkg.version
})
  .then((info) => {
    const line = '='.repeat(58);
    console.log(`\n${line}`);
    console.log('   نبض نت (NabzNet) — سرور محلی و پایش زنده اینترنت');
    console.log(line);
    console.log(`   نسخه            : ${pkg.version}`);
    console.log(`   ویندوز (همین PC) : ${info.url}`);
    if (info.lanUrls.length > 0) {
      console.log('   موبایل / اندروید (روی همان وای‌فای):');
      info.lanUrls.forEach((url) => console.log(`   -> ${url}`));
    } else {
      console.log('   آدرس شبکه محلی پیدا نشد؛ اتصال وای‌فای را بررسی کنید.');
    }
    console.log(`   ذخیره داده‌ها    : ${info.dataFile}`);
    console.log('   برای توقف: Ctrl+C');
    console.log(`${line}\n`);

    let stopping = false;
    const shutdown = async () => {
      if (stopping) return;
      stopping = true;
      await info.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  })
  .catch((err) => {
    console.error('راه‌اندازی سرور نبض نت ناموفق بود:', err.message);
    process.exit(1);
  });
