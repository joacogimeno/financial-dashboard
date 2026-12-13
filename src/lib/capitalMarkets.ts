// Capital markets income = ROF (result on financial operations) + FX differences, for the
// banks (Banco de España) and the securities-firm market (CNMV). The two lines are shown
// together because a hedge can book its gain in one and the matching loss in the other.
//
// Everything is built from standalone quarters over the same window for both sources, so
// a date gap between the two publications can never compare nine months with six.
import type { EsiQuarterlyJSON } from "./esiTypes";
import type { QuarterlyJSON } from "./types";
import { ENTITY_NAMES } from "./types";
import { ENTITY_COLORS } from "./colors";
import { MARKET_AV, MARKET_SV, esiColor } from "./esiEntities";
import { quarterShift, rollingLabel } from "./rolling";

export type Basis = "ytd" | "rolling";

export interface CmFigures {
  rof: number | null; // null: the institution reports no ROF line
  fx: number | null;
  total: number;
  margin: number;
  share: number; // total as % of gross margin
}

export const CM_NAMES: string[] = [...ENTITY_NAMES, MARKET_SV, MARKET_AV];
export const isMarket = (name: string) => name === MARKET_SV || name === MARKET_AV;
export const cmColor = (name: string) => (isMarket(name) ? esiColor(name) : ENTITY_COLORS[name as keyof typeof ENTITY_COLORS]);

/** Quarters present in both sources, oldest first. */
export function cmQuarters(bank: QuarterlyJSON, esi: EsiQuarterlyJSON): string[] {
  return bank.quarters.filter((q) => esi.quarters.includes(q));
}

export function cmWindow(end: string, basis: Basis): string[] {
  const n = basis === "rolling" ? 4 : Number(end.slice(6));
  return Array.from({ length: n }, (_, i) => quarterShift(end, i - n + 1));
}

/** "9M 2026", "FY 2025" or "12 months to Sep 2026" */
export function cmLabel(end: string, basis: Basis): string {
  if (basis === "rolling") return rollingLabel(end);
  return `${["Q1", "H1", "9M", "FY"][Number(end.slice(6)) - 1]} ${end.slice(0, 4)}`;
}

export function cmFigures(bank: QuarterlyJSON, esi: EsiQuarterlyJSON, name: string, quarters: string[]): CmFigures | null {
  let rof: number | null = null, fx: number | null = null, margin = 0;
  for (const q of quarters) {
    const m = isMarket(name) ? esi.data[q]?.[name] : undefined;
    const b = isMarket(name) ? undefined : bank.data[q]?.[name as (typeof ENTITY_NAMES)[number]];
    const [r, f, g] = m ? [m.rof, m.diferencias_cambio, m.margen_bruto] : [b?.rof, b?.fx_result, b?.gross_margin];
    if (g == null || (r == null && f == null)) return null; // a missing quarter would understate the sum
    if (r != null) rof = (rof ?? 0) + r;
    if (f != null) fx = (fx ?? 0) + f;
    margin += g;
  }
  const total = (rof ?? 0) + (fx ?? 0);
  return { rof, fx, total, margin, share: (total / margin) * 100 };
}
