const { withAndroidManifest } = require("@expo/config-plugins");

/**
 * يمنع وضع تقسيم الشاشة / النوافذ المتعددة على أندرويد
 * عبر android:resizeableActivity="false".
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
      const name = activity.$?.["android:name"];
      if (name === ".MainActivity" || name?.endsWith(".MainActivity")) {
        activity.$ = activity.$ ?? {};
        activity.$["android:resizeableActivity"] = "false";
      }
    }

    return cfg;
  });
}

module.exports = withDisableSplitScreen;
