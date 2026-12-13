// Rolling 12-month figures for the banks: the last four standalone quarters added up.
// Every point covers a full year, so a part-year never sits next to a full one and
// seasonality (Q4 costs, dividend dates) drops out of every comparison.
import type { EntityMetrics, EntityName, MetricKey, PeriodData, QuarterlyJSON } from "./types";
import { ENTITY_NAMES } from "./types";
import { pctChange } from "./format";

const FLOWS = [
  "nii", "net_fee_income", "trading_and_other", "gross_margin", "admin_expenses", "depreciation",
  "total_provisions_impairments", "pre_tax_profit", "tax_charge", "net_profit",
  "rof", "fx_result",
] as const satisfies readonly MetricKey[];

// Lines a bank leaves blank when it has nothing to report: blank adds zero. Any other
// missing quarter leaves the 12-month figure empty instead of understating it.
const BLANK_IS_ZERO = new Set<MetricKey>(["total_provisions_impairments", "rof", "fx_result"]);

const num = (m: EntityMetrics | undefined, k: MetricKey): number | null => {
  const v = m?.[k];
  return typeof v === "number" ? v : null;
};
const pct = (a: number | null | undefined, b: number | null | undefined) =>
  a == null || b == null || b === 0 ? null : (a / b) * 100;

export function quarterShift(q: string, by: number): string {
  const i = Number(q.slice(0, 4)) * 4 + Number(q.slice(6)) - 1 + by;
  return `${Math.floor(i / 4)}-Q${(i % 4) + 1}`;
}

/** "2026-Q3" → "12 months to Sep 2026" */
export function rollingLabel(q: string): string {
  return `12 months to ${["Mar", "Jun", "Sep", "Dec"][Number(q.slice(6)) - 1]} ${q.slice(0, 4)}`;
}

function rollingEntity(quarterly: QuarterlyJSON, entity: EntityName, end: string): EntityMetrics | null {
  const window = [-3, -2, -1, 0].map((i) => quarterly.data[quarterShift(end, i)]?.[entity]);
  if (window.some((m) => !m)) return null;

  const out: EntityMetrics = {};
  for (const k of FLOWS) {
    const vals = window.map((m) => num(m, k));
    const complete = BLANK_IS_ZERO.has(k) ? vals.some((v) => v != null) : vals.every((v) => v != null);
    out[k] = complete ? vals.reduce<number>((s, v) => s + (v ?? 0), 0) : null;
  }
  const equity = window.map((m) => num(m, "total_equity"));
  const avgEquity = equity.every((v) => v != null) ? equity.reduce<number>((s, v) => s + v!, 0) / 4 : null;

  out.cost_to_income_pct =
    out.admin_expenses == null || out.depreciation == null
      ? null
      : pct(out.admin_expenses + out.depreciation, out.gross_margin);
  out.fee_mix_pct = pct(out.net_fee_income, out.gross_margin);
  out.effective_tax_rate_pct = out.pre_tax_profit != null && out.pre_tax_profit > 0 ? pct(out.tax_charge, out.pre_tax_profit) : null;
  out.roe_pct = pct(out.net_profit, avgEquity); // on the average of the four quarter-end balances
  return out;
}

/** Same shape as quarterly.json, so the shared charts and tables can plot it directly. */
export function rollingDataset(quarterly: QuarterlyJSON): QuarterlyJSON {
  const quarters = quarterly.quarters.filter((q) => quarterly.data[quarterShift(q, -3)]);
  const data: Record<string, PeriodData> = {};
  for (const q of quarters) {
    data[q] = Object.fromEntries(ENTITY_NAMES.map((e) => [e, rollingEntity(quarterly, e, q) ?? {}])) as PeriodData;
  }
  return { ...quarterly, quarters, data };
}

/** Year-on-year growth (%) of one rolling metric, in the dataset shape the charts read. */
export function rollingGrowth(rolling: QuarterlyJSON, metric: MetricKey): QuarterlyJSON {
  const quarters = rolling.quarters.filter((q) => rolling.data[quarterShift(q, -4)]);
  const data: Record<string, PeriodData> = {};
  for (const q of quarters) {
    data[q] = Object.fromEntries(ENTITY_NAMES.map((e) => [e, {
      [metric]: pctChange(num(rolling.data[q][e], metric), num(rolling.data[quarterShift(q, -4)][e], metric)),
    }])) as unknown as PeriodData;
  }
  return { ...rolling, quarters, data };
}

/** Banks whose 12 months carry provisions and write-downs above 10% of gross margin.
 *  Ordinary years stay at 5% or less, so this only catches one-offs big enough to swamp
 *  the profit and ROE comparison (Allfunds in Q4 2024 and Q4 2025). */
export function largeWriteDowns(rolling: QuarterlyJSON, q: string): { entity: EntityName; amount: number }[] {
  return ENTITY_NAMES.flatMap((entity) => {
    const m = rolling.data[q]?.[entity];
    const amount = num(m, "total_provisions_impairments");
    const margin = num(m, "gross_margin");
    return amount != null && margin != null && amount > margin * 0.1 ? [{ entity, amount }] : [];
  });
}
