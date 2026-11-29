const { withAndroidManifest } = require("@expo/config-plugins");

/**
 * يمنع تقسيم الشاشة / النوافذ المتعددة / Picture-in-Picture على أندرويد.
 * ملاحظة: فقاعات واتساب (chat heads) قد تبقى فوق التطبيق دون تصغير نافذتنا —
 * لا يمكن منعها بالكامل من جانب التطبيق.
 */
function withDisableSplitScreen(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    const app = manifest.application?.[0];
    if (!app) return cfg;

    app.$ = app.$ ?? {};
    app.$["android:resizeableActivity"] = "false";

    const activities = app.activity ?? [];
    for (const activity of activities) {
      activity.$ = activity.$ ?? {};
      activity.$["android:resizeableActivity"] = "false";
      activity.$["android:supportsPictureInPicture"] = "false";

      const name = activity.$["android:name"];
      if (name === ".MainActivity" || name?.endsWith(".MainActivity")) {
        // يُبقي النشاط يستجيب لتغيّر التخطيط لكشف التقسيم
        const existing = activity.$["android:configChanges"];
        const needed = ["screenSize", "smallestScreenSize", "screenLayout", "orientation"];
        const parts = new Set(
          String(existing ?? "")
            .split("|")
            .map((s) => s.trim())
            .filter(Boolean)
        );
        for (const item of needed) parts.add(item);
        activity.$["android:configChanges"] = [...parts].join("|");
      }
    }

    return cfg;
  });
}

module.exports = withDisableSplitScreen;
