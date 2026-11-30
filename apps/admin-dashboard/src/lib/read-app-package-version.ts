/**
 * يقرأ رقم الإصدار الحقيقي من APK/IPA في المتصفح بدون مكتبات خارجية.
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
      /* التالي */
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
  const limit = Math.min(buf.length, 512 * 1024);
  const asLatin = Array.from(buf.slice(0, limit))
    .map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : "\0"))
    .join("");
  const asciiHit = asLatin.match(/(\d+\.\d+\.\d+)/);

  const u16: string[] = [];
  for (let i = 0; i < limit - 1; i += 2) {
    const lo = buf[i] ?? 0;
    const hi = buf[i + 1] ?? 0;
    if (hi === 0 && lo >= 32 && lo < 127) u16.push(String.fromCharCode(lo));
    else u16.push("\0");
  }
  const candidates = [
    ...u16.join("").matchAll(/(\d+\.\d+\.\d+)/g),
    ...(asciiHit ? [asciiHit] : [])
  ].map((m) => m[1] ?? "");

  for (const c of candidates) {
    const version = normalizePackageVersion(c);
    if (version) return version;
  }
  return null;
}

function u16le(view: DataView, offset: number) {
  return view.getUint16(offset, true);
}

function u32le(view: DataView, offset: number) {
  return view.getUint32(offset, true);
}

function decodeName(bytes: Uint8Array) {
  return new TextDecoder("utf-8").decode(bytes);
}

type ZipEntry = {
  name: string;
  compression: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
};

/** قراءة جدول المجلد المركزي لـ ZIP فقط (بدون مكتبة) */
function listZipEntries(buf: Uint8Array): ZipEntry[] {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // ابحث عن EOCD من النهاية
  let eocd = -1;
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i--) {
    if (u32le(view, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];

  const totalEntries = u16le(view, eocd + 10);
  const centralOffset = u32le(view, eocd + 16);
  const entries: ZipEntry[] = [];
  let offset = centralOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > buf.length || u32le(view, offset) !== 0x02014b50) break;
    const compression = u16le(view, offset + 10);
    const compressedSize = u32le(view, offset + 20);
    const uncompressedSize = u32le(view, offset + 24);
    const nameLen = u16le(view, offset + 28);
    const extraLen = u16le(view, offset + 30);
    const commentLen = u16le(view, offset + 32);
    const localHeaderOffset = u32le(view, offset + 42);
    const name = decodeName(buf.subarray(offset + 46, offset + 46 + nameLen));
    entries.push({ name, compression, compressedSize, uncompressedSize, localHeaderOffset });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("المتصفح لا يدعم فك الضغط");
  }
  // ZIP يستخدم deflate خام (بدون zlib header) — نلفّه كـ raw عبر CompressionStream غير متاح؛
  // في المتصفحات الحديثة: 'deflate-raw'
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

async function readZipEntry(buf: Uint8Array, entry: ZipEntry): Promise<Uint8Array | null> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const local = entry.localHeaderOffset;
  if (local + 30 > buf.length || u32le(view, local) !== 0x04034b50) return null;
  const nameLen = u16le(view, local + 26);
  const extraLen = u16le(view, local + 28);
  const dataStart = local + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) return null;
  const compressed = buf.subarray(dataStart, dataEnd);
  if (entry.compression === 0) return compressed;
  if (entry.compression === 8) return inflateRaw(compressed);
  return null;
}

async function readViaZip(file: File): Promise<string | null> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const entries = listZipEntries(buf);
  if (entries.length === 0) return null;

  const wantedConfig = entries.filter(
    (e) =>
      e.name === "assets/app.config" ||
      e.name === "assets/app.config.json" ||
      (e.name.startsWith("assets/") && /app\.config/i.test(e.name) && !e.name.endsWith("/"))
  );

  for (const entry of wantedConfig) {
    const raw = await readZipEntry(buf, entry);
    if (!raw) continue;
    const text = new TextDecoder("utf-8", { fatal: false }).decode(raw);
    const version = versionFromExpoConfigText(text);
    if (version) return version;
  }

  const plist = entries.find((e) => /^Payload\/[^/]+\.app\/Info\.plist$/i.test(e.name));
  if (plist) {
    const raw = await readZipEntry(buf, plist);
    if (raw) {
      const head = String.fromCharCode(...Array.from(raw.slice(0, 8)));
      if (!head.startsWith("bplist")) {
        const text = new TextDecoder("utf-8").decode(raw);
        const version = versionFromPlistText(text);
        if (version) return version;
      }
    }
  }

  const manifest = entries.find((e) => e.name === "AndroidManifest.xml");
  if (manifest) {
    const raw = await readZipEntry(buf, manifest);
    if (raw) {
      const asText = new TextDecoder("utf-8", { fatal: false }).decode(raw);
      const fromText = versionFromManifestText(asText);
      if (fromText) return fromText;
      const fromBinary = versionFromBinaryAndroidManifest(raw);
      if (fromBinary) return fromBinary;
    }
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
