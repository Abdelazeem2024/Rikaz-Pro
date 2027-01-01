# WebView2 — النسخة الصغيرة فقط (light)

قرار المالك (2026-12-22): **النسخة الصغيرة فقط** تُبنى وتُنشر حاليًا.
النسخة الكبيرة الأوفلاين لا تُبنى إلا عند الاستقرار على النسخة النهائية.

| | خفيفة (light) — المبنية |
|---|---|
| ملف الإعداد | `src-tauri/tauri.light.conf.json` (والأساس `tauri.conf.json` نفسه) |
| `webviewInstallMode` | `downloadBootstrapper` |
| إنترنت وقت التثبيت | يحتاجها مرة واحدة لو WebView2 غير موجود؛ بعدها يعمل دون إنترنت |
| اسم الملف | `RikazPro-<version>-x64-light.msi` |

```
npm run tauri build -- --bundles msi --config src-tauri/tauri.light.conf.json
```

GitHub Actions (`.github/workflows/tests.yml` — البناء مدمج فيه مع الاختبارات في تشغيل واحد؛ و`build.yml` القديم الباقي في المستودع يُحذف يدويًا عند الرفع لأن حزمة الملفات المعدّلة لا تحذف ملفات) يبني light فقط ويرفعها
artifact واحدًا غير منشور، وبعد خطوة إثبات قناة التوقيع
(`tools/update/verify-ci-artifact.mjs`). التحديث داخل البرنامج يستخدم
نفس MSI الـlight موقّع المانيفست محليًا على جهاز المالك.
`tauri.full.conf.json` باقٍ في الشجرة كإعداد مستقبلي فقط — لا يُبنى ولا
يُنشر ولا يدخل المانيفست ولا تنظيف آخر نسختين (التنظيف مثبّت على light).
