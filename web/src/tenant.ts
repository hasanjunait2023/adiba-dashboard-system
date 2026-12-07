// C3 tenant pattern (same as TaskFlow fix): tenant comes from the
// URL ?tenant= first, then the saved tenant view — never hardcoded
// in a fetch URL. Fallback mirrors old state.tenantView default.
export function tenantView(): string {
  try {
    const q = new URLSearchParams(window.location.search).get("tenant");
    if (q) return q;
    return localStorage.getItem("adiba-tenant-view") || "adiba";
  } catch { return "adiba"; }
}
export const tenantParam = () => "tenant=" + encodeURIComponent(tenantView());
export async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "same-origin" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || String(r.status));
  return j as T;
}
export const num = (v: unknown): number => {
  const n = Number(v); return Number.isFinite(n) ? n : 0;
};
export const fmtMoney = (v: unknown): string =>
  "$" + num(v).toLocaleString("en-US", { maximumFractionDigits: 2 });
export const fmtDate = (v?: string | null): string =>
  v ? new Date(v).toLocaleString() : "—";
