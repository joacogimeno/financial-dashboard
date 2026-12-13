import { useMemo, useState } from "react";
import type { EntityName, MetricKey, QuarterlyJSON } from "../lib/types";
import { ENTITY_NAMES } from "../lib/types";
import { ENTITY_COLORS } from "../lib/colors";
import { eurM, fmtPct, pctChange } from "../lib/format";
import { largeWriteDowns, quarterShift, rollingDataset, rollingGrowth, rollingLabel } from "../lib/rolling";
import TrendChart from "../components/TrendChart";

interface Props {
  quarterly: QuarterlyJSON;
  entity: EntityName;
}

interface Item {
  key: MetricKey;
  label: string;
  kind: "eur" | "pct"; // pct: already a ratio, so the change is in percentage points
  lowerIsBetter?: boolean;
}

const TILES: Item[] = [
  { key: "gross_margin", label: "Gross margin", kind: "eur" },
  { key: "net_fee_income", label: "Net fee income", kind: "eur" },
  { key: "nii", label: "Net interest income", kind: "eur" },
  { key: "cost_to_income_pct", label: "Cost-to-income", kind: "pct", lowerIsBetter: true },
  { key: "pre_tax_profit", label: "Pre-tax profit", kind: "eur" },
  { key: "net_profit", label: "Net profit", kind: "eur" },
  { key: "roe_pct", label: "ROE", kind: "pct" },
  { key: "fee_mix_pct", label: "Fees / gross margin", kind: "pct" },
];
const COLUMNS: Item[] = TILES.filter((t) => t.key !== "fee_mix_pct");

const show = (item: Item, v: number | null) => (v == null ? "—" : item.kind === "eur" ? eurM(v) : `${v.toFixed(1)}%`);

// Change on the 12 months a year earlier. No percentage when either side is a loss.
function change(item: Item, now: number | null, then: number | null): { text: string; good: boolean | null } {
  if (now == null || then == null) return { text: "", good: null };
  const delta = now - then;
  const good = Math.abs(delta) < 0.05 ? null : item.lowerIsBetter ? delta < 0 : delta > 0;
  if (item.kind === "pct") return { text: `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}pp`, good };
  if (now < 0 || then < 0) return { text: "n.m.", good: null };
  return { text: fmtPct(pctChange(now, then)), good };
}
const tone = (good: boolean | null) => (good == null ? "#94a3b8" : good ? "#34d399" : "#f87171");

export default function RollingView({ quarterly, entity }: Props) {
  const rolling = useMemo(() => rollingDataset(quarterly), [quarterly]);
  const growth = useMemo(() => rollingGrowth(rolling, "gross_margin"), [rolling]);
  const quarters = rolling.quarters;
  const [q, setQ] = useState(quarters[quarters.length - 1]);

  const value = (e: EntityName, when: string, key: MetricKey) => (rolling.data[when]?.[e]?.[key] as number | null) ?? null;
  const before = quarterShift(q, -4);
  const hasPrior = rolling.data[before] != null;
  const oneOffs = [
    ...largeWriteDowns(rolling, q).map((w) => ({ ...w, when: q })),
    ...(hasPrior ? largeWriteDowns(rolling, before).map((w) => ({ ...w, when: before })) : []),
  ];

  return (
    <div className="space-y-8">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-lg font-semibold text-slate-200">{entity} — {rollingLabel(q)}</h2>
          <p className="text-xs text-slate-500 mt-1">
            The last four quarters added up, so every figure covers a full year.{" "}
            {hasPrior ? `Changes are against the ${rollingLabel(before)}.` : "No earlier 12 months to compare with."}
          </p>
        </div>
        <label className="text-sm text-slate-400 flex items-center gap-2">
          12 months ending
          <select
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-slate-200"
          >
            {[...quarters].reverse().map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {TILES.map((t) => {
          const now = value(entity, q, t.key);
          const c = change(t, now, value(entity, before, t.key));
          return (
            <div key={t.key} className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-5">
              <p className="text-xs text-slate-400 uppercase tracking-wider font-medium">{t.label}</p>
              <p className="text-2xl font-bold text-white mt-2">{show(t, now)}</p>
              {c.text && <p className="text-xs font-medium mt-1" style={{ color: tone(c.good) }}>{c.text} on the year</p>}
            </div>
          );
        })}
      </div>

      <div className="bg-slate-800/30 rounded-xl border border-slate-700/50 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-700/50">
          <h3 className="text-sm font-semibold text-slate-300">Peer comparison — {rollingLabel(q)}</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-700/50 text-xs text-slate-400 uppercase tracking-wider">
                <th className="text-left px-5 py-3 font-medium">Bank</th>
                {COLUMNS.map((c) => <th key={c.key} className="text-right px-4 py-3 font-medium">{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {ENTITY_NAMES.map((e) => (
                <tr key={e} className={`border-b border-slate-700/30 ${e === entity ? "bg-blue-950/30" : ""}`}>
                  <td className="px-5 py-3 whitespace-nowrap">
                    <span className="w-2 h-2 rounded-full inline-block mr-2" style={{ background: ENTITY_COLORS[e] }} />
                    <span className={e === entity ? "text-blue-300 font-semibold" : "text-slate-300"}>{e}</span>
                    {oneOffs.some((o) => o.entity === e) && <span className="text-amber-400"> *</span>}
                  </td>
                  {COLUMNS.map((c) => {
                    const now = value(e, q, c.key);
                    const d = change(c, now, value(e, before, c.key));
                    return (
                      <td key={c.key} className="text-right px-4 py-3 font-mono text-slate-200 whitespace-nowrap">
                        {show(c, now)}
                        <span className="block text-[11px]" style={{ color: tone(d.good) }}>{d.text || " "}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-5 py-3 text-[11px] text-slate-500 leading-relaxed space-y-1">
          {oneOffs.length > 0 && (
            <p>
              <span className="text-amber-400">*</span> Distorted by provisions and write-downs:{" "}
              {oneOffs.map((o) => `${o.entity} ${eurM(o.amount, 0)} in the ${rollingLabel(o.when)}`).join("; ")}.
              Read its profit and ROE with care.
            </p>
          )}
          <p>ROE uses the average of the four quarter-end equity balances. n.m. = change not meaningful (loss in either period).</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <TrendChart data={growth} metric="gross_margin" title="Gross margin growth, rolling 12 months (% on the year)"
          formatValue={(v) => `${v.toFixed(0)}%`} highlightEntity={entity} height={260} />
        <TrendChart data={rolling} metric="cost_to_income_pct" title="Cost-to-income, rolling 12 months (%)"
          formatValue={(v) => `${v.toFixed(0)}%`} highlightEntity={entity} height={260} />
        <TrendChart data={rolling} metric="roe_pct" title="ROE, rolling 12 months (%)"
          formatValue={(v) => `${v.toFixed(0)}%`} highlightEntity={entity} height={260} />
      </div>
    </div>
  );
}
