import { useMemo, useState } from "react";
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import type { QuarterlyJSON } from "../../lib/types";
import type { EsiQuarterlyJSON } from "../../lib/esiTypes";
import { INVERSIS, MARKET_AV, MARKET_SV } from "../../lib/esiEntities";
import { eurM, fmtChange } from "../../lib/format";
import { quarterShift } from "../../lib/rolling";
import {
  CM_NAMES, cmColor, cmFigures, cmLabel, cmQuarters, cmWindow, isMarket, type Basis,
} from "../../lib/capitalMarkets";
import ChartTooltip from "../../components/ChartTooltip";

// Checked as a pair for colour-blind readers on the dark surface.
const ROF_COLOR = "#d97706";
const FX_COLOR = "#0d9488";
const AXIS = { fill: "#94a3b8", fontSize: 12 };

const pct1 = (v: number) => `${v.toFixed(1)}%`;
const ppChange = (a: number, b: number) => {
  const d = Math.round((a - b) * 10) / 10 || 0; // "|| 0" turns -0 into 0
  return `${d > 0 ? "+" : ""}${d.toFixed(1)}pp`;
};
const NEUTRAL = "#94a3b8";
const tone = (now: number, then: number) => (Math.abs(now - then) < 0.05 ? NEUTRAL : now > then ? "#34d399" : "#f87171");
// Neutral when the change itself reads "n.m." (a loss on either side).
const amountTone = (now: number, then: number) => (now < 0 || then < 0 ? NEUTRAL : tone(now, then));

interface Props {
  bank: QuarterlyJSON;
  quarterly: EsiQuarterlyJSON;
}

export default function CapitalMarkets({ bank, quarterly }: Props) {
  const quarters = useMemo(() => cmQuarters(bank, quarterly), [bank, quarterly]);
  const [q, setQ] = useState(quarters[quarters.length - 1]);
  const [basis, setBasis] = useState<Basis>("ytd");
  const [focus, setFocus] = useState<string>(INVERSIS);

  const ends = quarters.filter((x) => cmWindow(x, basis).every((w) => quarters.includes(w)));
  const end = ends.includes(q) ? q : ends[ends.length - 1];
  const label = cmLabel(end, basis);
  const priorLabel = cmLabel(quarterShift(end, -4), basis);

  const rows = CM_NAMES.map((name) => ({
    name,
    now: cmFigures(bank, quarterly, name, cmWindow(end, basis)),
    then: cmFigures(bank, quarterly, name, cmWindow(quarterShift(end, -4), basis)),
  }));
  const inv = rows.find((r) => r.name === INVERSIS)!;

  // Quarter by quarter for the chosen institution; gaps are dropped, never drawn as zero.
  const bars = quarters.map((x) => {
    const f = cmFigures(bank, quarterly, focus, [x]);
    return { period: x, ROF: f?.rof ?? null, FX: f?.fx ?? null };
  });
  // Weight in gross margin is always on rolling 12 months: single quarters are too jumpy to compare.
  const lineNames = CM_NAMES.filter((n) => n !== MARKET_AV);
  const weight = quarters
    .filter((x) => cmWindow(x, "rolling").every((w) => quarters.includes(w)))
    .map((x) => ({
      period: x,
      ...Object.fromEntries(lineNames.map((n) => [n, cmFigures(bank, quarterly, n, cmWindow(x, "rolling"))?.share ?? null])),
    }));

  // Inversis's last eight quarters up to the chosen period: range and swing relative to size.
  const recent = quarters.slice(0, quarters.indexOf(end) + 1).slice(-8).map((x) => cmFigures(bank, quarterly, INVERSIS, [x]));
  const spread = (k: "rof" | "fx") => {
    const v = recent.map((f) => f?.[k]).filter((x): x is number => x != null);
    const mean = v.reduce((s, x) => s + x, 0) / v.length;
    const sd = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / v.length);
    return { text: `${eurM(Math.min(...v))} to ${eurM(Math.max(...v))}`, swing: sd / Math.abs(mean) };
  };
  const fxSpread = spread("fx"), rofSpread = spread("rof");
  const fxShare = inv.now?.fx != null && (inv.now.rof ?? 0) >= 0 && inv.now.total > 0 ? (inv.now.fx / inv.now.total) * 100 : null;
  const byShare = rows.filter((r) => !isMarket(r.name) && r.now).sort((a, b) => b.now!.share - a.now!.share);
  const sv = rows.find((r) => r.name === MARKET_SV)!;

  const tiles = inv.now ? [
    { label: "ROF + FX", value: eurM(inv.now.total), now: inv.now.total, then: inv.then?.total },
    { label: "ROF", value: eurM(inv.now.rof ?? 0), now: inv.now.rof ?? 0, then: inv.then?.rof },
    { label: "FX differences", value: eurM(inv.now.fx ?? 0), now: inv.now.fx ?? 0, then: inv.then?.fx },
  ] : [];

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">Capital markets income — ROF plus FX</h2>
          <p className="text-sm text-slate-400 mt-1">
            Inversis against the peer banks and the securities-firm market, {label}
            {inv.then ? ` vs ${priorLabel}` : ""}.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center rounded-lg bg-slate-800/70 p-0.5 ring-1 ring-slate-700 text-xs">
            {([["ytd", "Year to date"], ["rolling", "Rolling 12 months"]] as const).map(([id, text]) => (
              <button key={id} onClick={() => setBasis(id)}
                className={`px-2.5 py-1 rounded-md transition-all ${basis === id ? "bg-slate-700 text-white" : "text-slate-400 hover:text-slate-200"}`}>
                {text}
              </button>
            ))}
          </div>
          <select value={end} onChange={(e) => setQ(e.target.value)} aria-label="Period end"
            className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-slate-200">
            {[...ends].reverse().map((x) => <option key={x} value={x}>{cmLabel(x, basis)}</option>)}
          </select>
        </div>
      </div>

      {inv.now && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {tiles.map((t) => (
            <div key={t.label} className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-5">
              <p className="text-xs text-slate-400 uppercase tracking-wider font-medium">{t.label}</p>
              <p className="text-2xl font-bold text-white mt-2">{t.value}</p>
              {t.then != null && (
                <p className="text-xs font-medium mt-1" style={{ color: amountTone(t.now, t.then) }}>
                  {fmtChange(t.now, t.then)} <span className="text-slate-500 font-normal">from {eurM(t.then)}</span>
                </p>
              )}
            </div>
          ))}
          <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-5">
            <p className="text-xs text-slate-400 uppercase tracking-wider font-medium">Share of gross margin</p>
            <p className="text-2xl font-bold text-white mt-2">{pct1(inv.now.share)}</p>
            {inv.then && (
              <p className="text-xs font-medium mt-1" style={{ color: tone(inv.now.share, inv.then.share) }}>
                {ppChange(inv.now.share, inv.then.share)} <span className="text-slate-500 font-normal">from {pct1(inv.then.share)}</span>
              </p>
            )}
          </div>
        </div>
      )}

      {inv.now && (
        <div className="rounded-lg border border-slate-700/50 bg-slate-800/40 px-4 py-3 text-sm text-slate-300 leading-relaxed">
          {fxShare != null && (
            <>FX brings in {fxShare.toFixed(0)}% of Inversis's ROF + FX{fxShare > 50 ? ", so ROF alone misses most of it" : ""}. </>
          )}
          {recent.length === 8 && fxSpread.swing < rofSpread.swing && (
            <>For its size, FX also swings less: over eight quarters it ranged from {fxSpread.text}, against {rofSpread.text} for ROF. </>
          )}
          {byShare[0] && (
            <>
              As a share of gross margin, Inversis ranks #{byShare.findIndex((r) => r.name === INVERSIS) + 1} of {byShare.length} banks
              {byShare[0].name !== INVERSIS ? ` (${byShare[0].name} leads with ${pct1(byShare[0].now!.share)})` : ""}
              {sv.now ? `; for the Sociedades de Valores as a whole it is ${pct1(sv.now.share)}` : ""}.
            </>
          )}
        </div>
      )}

      <div className="bg-slate-800/30 rounded-xl border border-slate-700/50 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-700/50">
          <h3 className="text-sm font-semibold text-slate-300">Who earns what — {label}</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-700/50 text-xs text-slate-400 uppercase tracking-wider">
                <th className="text-left px-5 py-3 font-medium">Institution</th>
                <th className="text-right px-4 py-3 font-medium">ROF</th>
                <th className="text-right px-4 py-3 font-medium">FX</th>
                <th className="text-right px-4 py-3 font-medium">ROF + FX</th>
                <th className="text-right px-4 py-3 font-medium">On the year</th>
                <th className="text-right px-4 py-3 font-medium">% of gross margin</th>
                <th className="text-right px-4 py-3 font-medium">Change</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ name, now, then }) => (
                <tr key={name} className={`border-b border-slate-700/30 ${name === INVERSIS ? "bg-blue-950/30" : ""} ${name === MARKET_SV ? "border-t-2 border-t-slate-600/60" : ""}`}>
                  <td className="px-5 py-2.5 whitespace-nowrap">
                    <span className="w-2 h-2 rounded-full inline-block mr-2" style={{ background: cmColor(name) }} />
                    <span className={name === INVERSIS ? "text-blue-300 font-semibold" : "text-slate-300"}>{name}</span>
                    {isMarket(name) && <span className="text-slate-500 text-xs"> · whole market</span>}
                  </td>
                  <td className="text-right px-4 py-2.5 font-mono text-slate-300">{now?.rof != null ? eurM(now.rof) : "—"}</td>
                  <td className="text-right px-4 py-2.5 font-mono text-slate-300">{now?.fx != null ? eurM(now.fx) : "—"}</td>
                  <td className="text-right px-4 py-2.5 font-mono text-white font-semibold">{now ? eurM(now.total) : "—"}</td>
                  <td className="text-right px-4 py-2.5 font-mono" style={{ color: now && then ? amountTone(now.total, then.total) : NEUTRAL }}>
                    {now && then ? fmtChange(now.total, then.total) : "—"}
                  </td>
                  <td className="text-right px-4 py-2.5 font-mono text-slate-200">{now ? pct1(now.share) : "—"}</td>
                  <td className="text-right px-4 py-2.5 font-mono" style={{ color: now && then ? tone(now.share, then.share) : NEUTRAL }}>
                    {now && then ? ppChange(now.share, then.share) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-5 py-3 text-[11px] text-slate-500 leading-relaxed">
          ROF = result on financial operations; FX = exchange differences. They are added because a hedge can book its gain in one line
          and the matching loss in the other. The public accounts do not separate client FX from own positions. CACEIS reports no ROF line.
          Banks: Banco de España. Markets: CNMV totals, not averages.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-slate-800/30 rounded-xl border border-slate-700/50 p-5">
          <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
            <h3 className="text-sm font-semibold text-slate-300">ROF and FX by quarter (€M)</h3>
            <select value={focus} onChange={(e) => setFocus(e.target.value)} aria-label="Institution"
              className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-slate-200">
              {CM_NAMES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={bars} stackOffset="sign" margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
              <CartesianGrid stroke="#334155" vertical={false} />
              <XAxis dataKey="period" tick={AXIS} />
              <YAxis tick={AXIS} tickFormatter={(v) => `€${v}M`} />
              <Tooltip cursor={{ fill: "#33415555" }} content={<ChartTooltip formatter={(v) => eurM(v, 2)} />} />
              <Legend wrapperStyle={{ fontSize: 12, color: "#94a3b8" }} iconType="circle" iconSize={8} />
              <ReferenceLine y={0} stroke="#64748b" />
              <Bar dataKey="FX" stackId="cm" fill={FX_COLOR} stroke="#111a2e" strokeWidth={1} maxBarSize={24} />
              <Bar dataKey="ROF" stackId="cm" fill={ROF_COLOR} stroke="#111a2e" strokeWidth={1} maxBarSize={24} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="bg-slate-800/30 rounded-xl border border-slate-700/50 p-5">
          <h3 className="text-sm font-semibold text-slate-300 mb-4">ROF + FX as % of gross margin, rolling 12 months</h3>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={weight} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
              <CartesianGrid stroke="#334155" vertical={false} />
              <XAxis dataKey="period" tick={AXIS} />
              <YAxis tick={AXIS} tickFormatter={(v) => `${v}%`} />
              <Tooltip content={<ChartTooltip formatter={(v) => pct1(v)} />} />
              <Legend wrapperStyle={{ fontSize: 12, color: "#94a3b8" }} iconType="circle" iconSize={8} />
              <ReferenceLine y={0} stroke="#64748b" />
              {lineNames.map((n) => (
                <Line key={n} dataKey={n} type="linear" stroke={cmColor(n)} strokeWidth={n === INVERSIS ? 3 : 1.5}
                  strokeDasharray={isMarket(n) ? "5 4" : undefined} dot={false} activeDot={{ r: 5 }} opacity={n === INVERSIS ? 1 : 0.75} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      <p className="text-[11px] text-slate-500">
        The Agencias are left out of the right-hand chart because they earn almost none of this income.
      </p>
    </div>
  );
}
