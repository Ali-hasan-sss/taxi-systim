const path = require("path");

function packageRootFrom(projectRoot, packageName) {
  return path.dirname(require.resolve(`${packageName}/package.json`, { paths: [projectRoot] }));
}

/**
 * Expo + pnpm monorepo: watch workspace packages, resolve @taxi/* from packages/,
 * and pin react/react-native to the app copy (avoids duplicate React runtime).
 */
function applyMonorepoMetroConfig(config, projectRoot) {
  const monorepoRoot = path.resolve(projectRoot, "../..");
  const ramGb = require("os").totalmem() / 1024 / 1024 / 1024;
  // أجهزة 8GB: عامل واحد يقلل انهيار Metro أثناء bundle الإصدار
  if (ramGb <= 8.5) {
    config.maxWorkers = 1;
  }

  config.watchFolders = [...new Set([...(config.watchFolders ?? []), monorepoRoot])];

  const nodeModulesPaths = [
    path.resolve(projectRoot, "node_modules"),
    path.resolve(monorepoRoot, "node_modules")
  ];
  config.resolver.nodeModulesPaths = [
    ...new Set([...(config.resolver.nodeModulesPaths ?? []), ...nodeModulesPaths])
  ];

  config.resolver.extraNodeModules = {
    ...(config.resolver.extraNodeModules ?? {}),
    react: packageRootFrom(projectRoot, "react"),
    "react-native": packageRootFrom(projectRoot, "react-native"),
    "@taxi/expo-theme": path.resolve(monorepoRoot, "packages/expo-theme"),
    "@taxi/expo-api-base": path.resolve(monorepoRoot, "packages/expo-api-base"),
    "@taxi/expo-branding": path.resolve(monorepoRoot, "packages/expo-branding"),
    "@taxi/expo-push": path.resolve(monorepoRoot, "packages/expo-push"),
    "react-native-reanimated": path.resolve(monorepoRoot, "scripts/metro-stubs/react-native-reanimated"),
    "react-native-worklets": path.resolve(monorepoRoot, "scripts/metro-stubs/react-native-worklets")
  };

  // بعد بناء أندرويد محلي، Metro يحاول مراقبة android/build و.cxx ويفشل بـ ENOENT
  config.resolver.blockList = [
    ...(Array.isArray(config.resolver.blockList) ? config.resolver.blockList : []),
    /[/\\]android[/\\]build[/\\]/,
    /[/\\]\.cxx[/\\]/,
    /[/\\]node_modules[/\\]\.pnpm[/\\]react-native-reanimated@/,
    /[/\\]node_modules[/\\]\.pnpm[/\\]react-native-worklets@/
  ];

  const stubReanimated = path.resolve(
    monorepoRoot,
    "scripts/metro-stubs/react-native-reanimated/index.js"
  );
  const stubWorklets = path.resolve(monorepoRoot, "scripts/metro-stubs/react-native-worklets/index.js");
  const appRequire = require("module").createRequire(path.join(projectRoot, "package.json"));
  const pinToApp = (moduleName) => {
    try {
      return { type: "sourceFile", filePath: appRequire.resolve(moduleName) };
    } catch {
      return null;
    }
  };
  const prevResolve = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    if (moduleName === "react-native-reanimated" || moduleName.startsWith("react-native-reanimated/")) {
      return { type: "sourceFile", filePath: stubReanimated };
    }
    if (moduleName === "react-native-worklets" || moduleName.startsWith("react-native-worklets/")) {
      return { type: "sourceFile", filePath: stubWorklets };
    }
    // packages/* قد تحصل على symlink لنسخة React مختلفة (مثلاً 18 من admin-dashboard).
    // نفرض نسخة التطبيق دائماً لتفادي: Cannot read property 'useState' of null
    if (
      moduleName === "react" ||
      moduleName === "react/jsx-runtime" ||
      moduleName === "react/jsx-dev-runtime" ||
      moduleName === "react/compiler-runtime" ||
      moduleName === "react-dom" ||
      moduleName === "react-dom/client" ||
      moduleName === "react-native"
    ) {
      const pinned = pinToApp(moduleName);
      if (pinned) return pinned;
    }
    if (typeof prevResolve === "function") {
      return prevResolve(context, moduleName, platform);
    }
    return context.resolveRequest(context, moduleName, platform);
  };

  config.resolver.blockList = [
    ...(Array.isArray(config.resolver.blockList) ? config.resolver.blockList : []),
    // منع سحب React 18 (من لوحة الأدمن) داخل تطبيقات Expo 54 / React 19
    /[/\\]node_modules[/\\]\.pnpm[/\\]react@18[^/\\]*[/\\]/
  ];

  return config;
}

module.exports = { applyMonorepoMetroConfig };
