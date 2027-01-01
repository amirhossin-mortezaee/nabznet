# تاریخچه تغییرات

همه تغییرات قابل توجه پروژه در این فایل ثبت می‌شوند.

قالب این فایل بر پایه [Keep a Changelog](https://keepachangelog.com/fa/1.1.0/) است و نسخه‌گذاری از [Semantic Versioning](https://semver.org/lang/fa/) پیروی می‌کند.

## [Unreleased]

## [2.0.3] - 2027-01-01

### Added

- **پایش زنده بومی در اپ اندروید:** پل `NabzAndroid.getTrafficStats()` روی `LiveTrafficNotifier` برای نمایش سرعت دانلود/آپلود و مصرف نشست بدون نیاز به سرور.
- **پروفایل‌های مستقل اپلیکیشن:** تشخیص خودکار `android` / `windows` / `all` و قفل شدن دستگاه و داده‌ها روی نسخه بومی.
- تست دودی استقلال اپ اندروید، `.editorconfig`، `.gitattributes` و قالب‌های Issue و Pull Request.
- گردش‌کار CI برای اجرای تست‌ها، بررسی سینتکس و همگامی assetهای Capacitor.
- `SECURITY.md`، `CONTRIBUTING.md`، `CODE_OF_CONDUCT.md`، `CHANGELOG.md` و پیکربندی Dependabot.

### Changed

- **اپ اندروید کاملاً مستقل شد:** حذف کارت و فرم اتصال به سرور ویندوز، پاک شدن آدرس سرور ذخیره‌شده و حذف وابستگی به رایانه؛ داده‌ها فقط در حافظه گوشی ذخیره می‌شوند.
- **اپ ویندوز مستقل شد:** مخفی شدن کنترل‌های اتصال گوشی، QR و همگام‌سازی و قفل شدن دستگاه روی «ویندوز».
- به‌روزرسانی متن‌های داشبورد، تنظیمات، نمودار و راهنمای فارسی برای هر دو اپ مستقل.
- به‌روزرسانی `README.md` برای توضیح استقلال اپ‌ها و حذف راهنمای همگام‌سازی قدیمی.

### Fixed

- جلوگیری از ثبت اشتباه داده‌های دستگاه دیگر در اپ‌های بومی و حذف پیام‌های وابسته به «اجرای نسخه ویندوز» در اپ موبایل.

## [2.0.2] - 2027-01-01

### Added

- اعلان زنده مصرف اینترنت در اندروید (`LiveTrafficNotifier`) و نمایش زنده در Tray ویندوز.

### Changed

- شروع برنامه با وضعیت خالی و حذف تمام داده‌های نمونه.

### Fixed

- رفع مسیر keystore در گردش‌کار انتشار.

## [2.0.1] - 2026-12-31

### Added

- انتشار APK امضاشده با کلید پایدار و لینک‌های دانلود مستقیم.

## [2.0.0] - 2026-12-31

### Added

- نسخه اولیه نبض نت ۲.۰: PWA فارسی و راست‌به‌چپ، اپ دسکتاپ Electron، پروژه اندروید Capacitor و گردش‌کارهای انتشار خودکار.

[Unreleased]: https://github.com/amirhossin-mortezaee/nabznet/compare/v2.0.3...HEAD
[2.0.3]: https://github.com/amirhossin-mortezaee/nabznet/compare/v2.0.2...v2.0.3
[2.0.2]: https://github.com/amirhossin-mortezaee/nabznet/compare/v2.0.1...v2.0.2
[2.0.1]: https://github.com/amirhossin-mortezaee/nabznet/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/amirhossin-mortezaee/nabznet/releases/tag/v2.0.0
