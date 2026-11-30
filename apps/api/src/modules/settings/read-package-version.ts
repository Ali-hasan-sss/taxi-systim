import { createRequire } from "node:module";
import { normalizePackageVersionHint } from "./package-version-normalize";

const require = createRequire(import.meta.url);

type AppInfoResult = {
  versionName?: string;
  CFBundleShortVersionString?: string;
  version?: string;
};

/**
 * يقرأ رقم الإصدار من APK/IPA المحفوظ على القرص.
 */
export async function readVersionFromPackageFile(filePath: string): Promise<string | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const AppInfoParser = require("app-info-parser") as new (file: string) => {
      parse: () => Promise<AppInfoResult>;
    };
    const parser = new AppInfoParser(filePath);
    const info = await parser.parse();
    const raw =
      (typeof info.versionName === "string" && info.versionName) ||
      (typeof info.CFBundleShortVersionString === "string" && info.CFBundleShortVersionString) ||
      (typeof info.version === "string" && info.version) ||
      "";
    return normalizePackageVersionHint(raw);
  } catch {
    return null;
  }
}

export { normalizePackageVersionHint };
