export const PREPAID_TOPUP_METHODS = ["OFFICE", "SHAM_CASH", "DEBT"] as const;

export type PrepaidTopupMethod = (typeof PREPAID_TOPUP_METHODS)[number];

export const PREPAID_TOPUP_METHOD_OPTIONS: Array<{ id: PrepaidTopupMethod; label: string }> = [
  { id: "OFFICE", label: "بالمكتب" },
  { id: "SHAM_CASH", label: "شام كاش" },
  { id: "DEBT", label: "دين" }
];

export function isPrepaidTopupMethod(value: string): value is PrepaidTopupMethod {
  return (PREPAID_TOPUP_METHODS as readonly string[]).includes(value);
}

export function prepaidTopupMethodLabel(method: PrepaidTopupMethod | string | null | undefined): string {
  if (method === "OFFICE") return "بالمكتب";
  if (method === "SHAM_CASH") return "شام كاش";
  if (method === "DEBT") return "دين";
  return "—";
}
