/**
 * مزامنة أماكن طرطوس من Google Places أو OpenStreetMap.
 *
 * الاستخدام:
 *   pnpm --filter @taxi/telegram-bot places:sync
 *   pnpm --filter @taxi/telegram-bot places:sync:google
 *   pnpm --filter @taxi/telegram-bot places:sync:osm
 *
 * Google يحتاج في .env:
 *   GOOGLE_PLACES_API_KEY=...   (أو GOOGLE_MAPS_API_KEY)
 * مع تفعيل Places API (New) في Google Cloud.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { syncMapPlaces } from "../src/places-google.mjs";

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
loadEnvFile(path.resolve(here, "../../../.env"));
loadEnvFile(path.resolve(here, "../.env"));

const arg = (process.argv[2] || "auto").toLowerCase();
const source = arg === "google" || arg === "osm" || arg === "auto" ? arg : "auto";

console.log(`مزامنة أماكن طرطوس (مصدر: ${source})…`);

try {
  const result = await syncMapPlaces(source, {
    onProgress: (msg) => console.log(`  · ${msg}`)
  });
  console.log(`✅ جاهز: ${result.count} مكان — المصدر ${result.source}`);
  console.log(`   ${path.resolve(here, "../data/map-places-tartous.json")}`);
} catch (error) {
  console.error("❌", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
