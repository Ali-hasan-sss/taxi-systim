/** يحوّل 1.0 أو 1.0.32 إلى صيغة x.y.z */
export function normalizePackageVersionHint(raw: string): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const m = s.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return null;
  const version = `${m[1]}.${m[2] ?? "0"}.${m[3] ?? "0"}`;
  return version === "0.0.0" ? null : version;
}
