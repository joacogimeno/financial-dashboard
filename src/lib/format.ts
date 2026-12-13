// Sign-safe formatting for P&L figures. Never strip a minus sign: on a profit line it
// is a loss, and on a cost line it is a release or tax credit (a gain).

export function eurM(v: number, digits = 1): string {
  const s = Math.abs(v).toFixed(digits);
  return `${v < 0 && Number(s) !== 0 ? "-" : ""}€${s}M`;
}

// Signed percentage change; null when there is no usable base.
export function pctChange(now: number | null | undefined, then: number | null | undefined): number | null {
  if (now == null || then == null || then === 0) return null;
  return ((now - then) / Math.abs(then)) * 100;
}

export function fmtPct(p: number | null): string {
  if (p == null) return "n/a";
  const r = Math.round(p);
  if (r > 999) return ">+999%"; // tiny base: the exact figure is noise
  return `${r > 0 ? "+" : ""}${r === 0 ? 0 : r}%`;
}

// A percentage change means nothing once either side is negative (profit to loss,
// charge to release), so those cases read "n.m." (not meaningful).
export function fmtChange(now: number | null | undefined, then: number | null | undefined): string {
  if (now != null && then != null && (now < 0 || then < 0)) return "n.m.";
  return fmtPct(pctChange(now, then));
}
