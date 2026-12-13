// Auto-generated Capital-Markets commentary for the ESI benchmark: the
// ahead/at-pace/behind verdict on Inversis vs the market selected on screen (so the
// text can never contradict the verdict cards above it), plus which peers and
// clients are outperforming and a data-grounded hypothesis on why.
import type { Commentary } from "./types";
import type { EsiAnnualJSON } from "./esiTypes";
import { INVERSIS, MARKET_SV, MARKET_AV, PEERS, CLIENTS, esiDisplayName, esiTag } from "./esiEntities";
import { annualGrowth, val, verdict, fmtPct, marketShare } from "./esiKpis";

function pacePhrase(label: string): string {
  return label === "AHEAD" ? "ahead of" : label === "BEHIND" ? "behind" : "in line with";
}

interface PeerMove {
  name: string;
  comG: number;
  resG: number | null;
  tag: string;
  mktG: number | null;
}

export function esiCommentary(annual: EsiAnnualJSON, year: string, market: "SV" | "AV" = "AV"): Commentary[] {
  const marketName = market === "AV" ? MARKET_AV : MARKET_SV;
  const out: Commentary[] = [];
  const isYtd = annual._metadata.ytd?.[year] != null;
  const basis = isYtd ? `${annual._metadata.ytd![year].label} vs same period prior year` : `FY ${year} vs prior year`;

  // 1) Headline: comisiones netas vs the selected market.
  const invCom = annualGrowth(annual, INVERSIS, year, "comisiones_netas");
  const mktCom = annualGrowth(annual, marketName, year, "comisiones_netas");
  const vCom = verdict(invCom, mktCom);
  const share = marketShare(annual, INVERSIS, marketName, year, "comisiones_netas");
  if (invCom != null && mktCom != null) {
    out.push({
      type: vCom.label === "BEHIND" ? "warning" : "insight",
      title: `Comisiones netas ${pacePhrase(vCom.label)} the ${market} market`,
      text:
        `Inversis net commissions grew ${fmtPct(invCom)} (${basis}) vs the ${marketName} ` +
        `market total at ${fmtPct(mktCom)} — a ${vCom.gap! >= 0 ? "+" : ""}${vCom.gap!.toFixed(1)}pp gap. ` +
        (share != null ? `Inversis's net commissions are equivalent to ~${share.toFixed(0)}% of that market's total. ` : "") +
        `Inversis is bank-basis (Banco de España); net commissions map directly to the CNMV line and are comparable across all years.`,
    });
  }

  // 2) ROF vs the selected market.
  const invRof = annualGrowth(annual, INVERSIS, year, "rof");
  const mktRof = annualGrowth(annual, marketName, year, "rof");
  const vRof = verdict(invRof, mktRof);
  const mktRofLevel = val(annual.data[year]?.[marketName], "rof");
  const rofShare = marketShare(annual, INVERSIS, marketName, year, "rof");
  if (invRof != null && mktRof != null) {
    out.push({
      type: vRof.label === "BEHIND" ? "warning" : "insight",
      title: `ROF ${pacePhrase(vRof.label)} the ${market} market`,
      text:
        `Inversis ROF (resultado de operaciones financieras) moved ${fmtPct(invRof)} vs the ${market} market at ` +
        `${fmtPct(mktRof)}. ` +
        (rofShare != null && rofShare > 100
          ? `The whole ${market} market earns only €${mktRofLevel!.toFixed(1)}M of ROF, less than Inversis alone, so this comparison says little; the Sociedades are the better yardstick for trading.`
          : `ROF is volatile, so read the trajectory rather than any single quarter.`),
    });
  }

  // 3) Who's outperforming — peers (and any tagged clients) by comisiones growth.
  const universe = [...PEERS.map((p) => p.name), ...CLIENTS];
  const moves: PeerMove[] = [];
  const segmentOf = new Map(annual._metadata.entities.map((e) => [e.name, e.segment]));
  for (const name of universe) {
    const comG = annualGrowth(annual, name, year, "comisiones_netas");
    const cur = val(annual.data[year]?.[name], "comisiones_netas");
    if (comG == null || cur == null || cur < 1) continue; // ignore sub-€1M noise
    moves.push({
      name,
      comG,
      resG: annualGrowth(annual, name, year, "resultado_antes_impuestos"),
      tag: esiTag(name),
      // Each firm is judged against its own segment, whichever market is on screen.
      mktG: annualGrowth(annual, segmentOf.get(name) === "AV" ? MARKET_AV : MARKET_SV, year, "comisiones_netas"),
    });
  }
  moves.sort((a, b) => b.comG - a.comG);
  const leaders = moves.slice(0, 3);
  if (leaders.length) {
    const parts = leaders.map((m) => {
      // A pre-tax growth beyond ±200% is a small-base artifact, not real leverage —
      // suppress it so the commentary doesn't quote misleading four-digit percentages.
      const showRes = m.resG != null && Math.abs(m.resG) <= 200;
      const driver =
        showRes && m.resG! > m.comG + 5
          ? "operating leverage"
          : m.mktG != null && m.comG > m.mktG + 10
            ? "strong fee momentum"
            : "steady growth";
      const clientTag = m.tag === "client" ? " (client)" : "";
      return `${esiDisplayName(m.name)}${clientTag} ${fmtPct(m.comG)}${showRes ? `, pre-tax ${fmtPct(m.resG!)}` : ""} — ${driver}`;
    });
    out.push({
      type: "recommendation",
      title: "Peers pulling ahead — worth studying",
      text:
        `Fastest comisiones growth among tracked peers (${basis}): ${parts.join("; ")}. ` +
        `Where a name is beating the market, dig into what changed — client wins, pricing, or a product mix shift.`,
    });
  }

  if (!CLIENTS.length) {
    out.push({
      type: "insight",
      title: "Tag Inversis clients to track them here",
      text:
        "No CNMV firms are tagged as Inversis clients yet. Add their exact denominaciones to CLIENTS in " +
        "src/lib/esiEntities.ts and they'll be highlighted across the league table and this commentary, so you " +
        "can see how your own clients are performing versus the market.",
    });
  }

  return out;
}
