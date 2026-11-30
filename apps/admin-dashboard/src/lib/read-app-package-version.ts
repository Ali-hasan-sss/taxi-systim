/**
 * يقرأ رقم الإصدار الحقيقي من ملف APK/IPA في المتصفح عبر JSZip فقط.
 */

export function normalizePackageVersion(raw: string): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const m = s.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return null;
  const version = `${m[1]}.${m[2] ?? "0"}.${m[3] ?? "0"}`;
  return version === "0.0.0" ? null : version;
}

function versionFromExpoConfigText(text: string): string | null {
  const trimmed = text.trim();
  const jsonCandidates = [trimmed];
  const exportMatch = trimmed.match(/module\.exports\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
  if (exportMatch?.[1]) jsonCandidates.push(exportMatch[1]);
  const assignMatch = trimmed.match(/export\s+default\s+(\{[\s\S]*\})\s*;?\s*$/);
  if (assignMatch?.[1]) jsonCandidates.push(assignMatch[1]);

  for (const candidate of jsonCandidates) {
    try {
      const json = JSON.parse(candidate) as { version?: string; expo?: { version?: string } };
      const version = normalizePackageVersion(json.version || json.expo?.version || "");
      if (version) return version;
    } catch {
      /* جرّب التالي */
    }
  }

  const loose = trimmed.match(/"version"\s*:\s*"(\d+(?:\.\d+){0,3})"/);
  return loose ? normalizePackageVersion(loose[1] ?? "") : null;
}

function versionFromPlistText(text: string): string | null {
  const match = text.match(
    /<key>\s*CFBundleShortVersionString\s*<\/key>\s*<string>\s*([^<]+?)\s*<\/string>/i
  );
  return match ? normalizePackageVersion(match[1] ?? "") : null;
}

function versionFromManifestText(text: string): string | null {
  const named = text.match(/android:versionName\s*=\s*"([^"]+)"/i);
  if (named) return normalizePackageVersion(named[1] ?? "");
  return null;
}

function versionFromBinaryAndroidManifest(buf: Uint8Array): string | null {
  const asLatin = Array.from(buf.slice(0, Math.min(buf.length, 512 * 1024)))
    .map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : "\0"))
    .join("");
  const asciiHit = asLatin.match(/(\d+\.\d+\.\d+)/);
  const u16: string[] = [];
  const limit = Math.min(buf.length - 1, 512 * 1024);
  for (let i = 0; i < limit; i += 2) {
    const lo = buf[i] ?? 0;
    const hi = buf[i + 1] ?? 0;
    if (hi === 0 && lo >= 32 && lo < 127) u16.push(String.fromCharCode(lo));
    else u16.push("\0");
  }
  const utf16 = u16.join("");
  const candidates = [
    ...utf16.matchAll(/(\d+\.\d+\.\d+)/g),
    ...(asciiHit ? [asciiHit] : [])
  ].map((m) => m[1] ?? "");
  for (const c of candidates) {
    const version = normalizePackageVersion(c);
    if (version) return version;
  }
  return null;
}

async function readViaZip(file: File): Promise<string | null> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(file);

  const candidatePaths = [
    "assets/app.config",
    "assets/app.config.json",
    ...Object.keys(zip.files).filter(
      (n) => n.startsWith("assets/") && !zip.files[n]?.dir && /app\.config/i.test(n)
    )
  ];
  const seen = new Set<string>();
  for (const path of candidatePaths) {
    if (seen.has(path)) continue;
    seen.add(path);
    const entry = zip.file(path);
    if (!entry) continue;
    const text = await entry.async("string");
    const version = versionFromExpoConfigText(text);
    if (version) return version;
  }

  const plistPath = Object.keys(zip.files).find(
    (n) => /^Payload\/[^/]+\.app\/Info\.plist$/i.test(n) && !zip.files[n]?.dir
  );
  if (plistPath) {
    const entry = zip.file(plistPath);
    if (entry) {
      const buf = await entry.async("uint8array");
      const head = String.fromCharCode(...Array.from(buf.slice(0, 8)));
      if (!head.startsWith("bplist")) {
        const text = new TextDecoder("utf-8").decode(buf);
        const version = versionFromPlistText(text);
        if (version) return version;
      }
    }
  }

  const manifest = zip.file("AndroidManifest.xml");
  if (manifest) {
    const buf = await manifest.async("uint8array");
    const asText = new TextDecoder("utf-8", { fatal: false }).decode(buf);
    const fromText = versionFromManifestText(asText);
    if (fromText) return fromText;
    const fromBinary = versionFromBinaryAndroidManifest(buf);
    if (fromBinary) return fromBinary;
  }

  const fromName = file.name.match(/(\d+\.\d+\.\d+)/);
  if (fromName) return normalizePackageVersion(fromName[1] ?? "");

  return null;
}

export async function readVersionFromAppPackage(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (!name.endsWith(".apk") && !name.endsWith(".ipa")) {
    throw new Error("اختر ملف .apk أو .ipa");
  }

  const version = await readViaZip(file);
  if (version) return version;

  throw new Error("تعذر قراءة رقم الإصدار من الملف");
}
