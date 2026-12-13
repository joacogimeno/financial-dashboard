import type { Commentary, EntityName, MetricKey, QuarterlyJSON } from "./types";
import { ENTITY_NAMES } from "./types";
import { eurM, fmtChange, pctChange } from "./format";

// ---------------------------------------------------------------------------
// Quarterly automated intelligence.
//
// Unlike the annual generator (lib/commentary.ts), this operates on the
// standalone-quarter dataset and frames every statement around the two
// comparisons a CFO cares about each reporting cycle:
//   • QoQ  — the selected quarter vs the immediately prior quarter
//   • YoY  — the selected quarter vs the same quarter one year earlier
// Peer positioning uses ratios and YoY growth rates rather than absolute €M,
// so a small specialist (Inversis) is judged on efficiency and momentum
// instead of being penalised purely for scale.
// ---------------------------------------------------------------------------

function qv(
  data: QuarterlyJSON,
  q: string | null,
  entity: EntityName,
  metric: MetricKey,
): number | null {
  if (!q) return null;
  return (data.data[q]?.[entity]?.[metric] as number) ?? null;
}

// ECB deposit facility rate, daily average per quarter (%). Add a row each quarter —
// source: ECB Data Portal, series FM.D.U2.EUR.4F.KR.DFR.LEV. A quarter missing here
// just gets neutral wording.
const ECB_DFR_AVG: Record<string, number> = {
  "2021-Q4": -0.5,
  "2022-Q1": -0.5, "2022-Q2": -0.5, "2022-Q3": 0.0, "2022-Q4": 1.3,
  "2023-Q1": 2.34, "2023-Q2": 3.17, "2023-Q3": 3.69, "2023-Q4": 4.0,
  "2024-Q1": 4.0, "2024-Q2": 3.95, "2024-Q3": 3.71, "2024-Q4": 3.27,
  "2025-Q1": 2.79, "2025-Q2": 2.26, "2025-Q3": 2.0, "2025-Q4": 2.0,
  "2026-Q1": 2.0, "2026-Q2": 2.04, "2026-Q3": 2.29,
};

// Quarter-on-quarter move in the effective tax rate that is worth explaining.
const TAX_SWING_PP = 5;

// Direction of ECB rates vs the year-ago quarter, with a ready-made comparison text.
function ratesYoY(q: string, yq: string | null): { dir: "up" | "down" | "flat"; text: string } | null {
  const now = ECB_DFR_AVG[q];
  const then = yq ? ECB_DFR_AVG[yq] : undefined;
  if (now == null || then == null) return null;
  const diff = now - then;
  return {
    dir: diff > 0.05 ? "up" : diff < -0.05 ? "down" : "flat",
    text: `${now.toFixed(2)}% vs ${then.toFixed(2)}% a year earlier`,
  };
}

function priorQuarter(quarters: string[], q: string): string | null {
  const i = quarters.indexOf(q);
  return i > 0 ? quarters[i - 1] : null;
}

function yearAgoQuarter(quarters: string[], q: string): string | null {
  const [y, qq] = q.split("-");
  const candidate = `${Number(y) - 1}-${qq}`;
  return quarters.includes(candidate) ? candidate : null;
}

// Rank entities by a point-in-time metric value in a given quarter.
function levelRank(
  data: QuarterlyJSON,
  q: string,
  metric: MetricKey,
  higherIsBetter: boolean,
): EntityName[] {
  const entries = ENTITY_NAMES.map((e) => ({ entity: e, value: qv(data, q, e, metric) })).filter(
    (e) => e.value != null,
  ) as { entity: EntityName; value: number }[];
  entries.sort((a, b) => (higherIsBetter ? b.value - a.value : a.value - b.value));
  return entries.map((e) => e.entity);
}

// Rank entities by YoY growth of a metric (higher growth is better). An entity whose
// current figure is a loss ranks last: a smaller loss is not earnings growth.
function growthRank(
  data: QuarterlyJSON,
  q: string,
  yq: string,
  metric: MetricKey,
): EntityName[] {
  const LOSS_RANK_BASE = -1e6;
  const entries = ENTITY_NAMES.map((e) => {
    const now = qv(data, q, e, metric);
    return {
      entity: e,
      value: now != null && now < 0 ? LOSS_RANK_BASE + now : pctChange(now, qv(data, yq, e, metric)),
    };
  }).filter((e) => e.value != null) as { entity: EntityName; value: number }[];
  entries.sort((a, b) => b.value - a.value);
  return entries.map((e) => e.entity);
}

export function generateQuarterlyCommentary(
  data: QuarterlyJSON,
  entity: EntityName,
  selectedQ: string,
): Commentary[] {
  const quarters = data.quarters;
  if (!quarters.includes(selectedQ)) return [];

  const pq = priorQuarter(quarters, selectedQ);
  const yq = yearAgoQuarter(quarters, selectedQ);
  const rates = ratesYoY(selectedQ, yq);
  const out: Commentary[] = [];

  // 1. Revenue momentum — Gross Margin with driver attribution ----------------
  const gm = qv(data, selectedQ, entity, "gross_margin");
  if (gm != null) {
    const gmQoQText = fmtChange(gm, qv(data, pq, entity, "gross_margin"));
    const gmYoY = pctChange(gm, qv(data, yq, entity, "gross_margin"));
    const gmYoYText = fmtChange(gm, qv(data, yq, entity, "gross_margin"));
    const niiPair = [qv(data, selectedQ, entity, "nii"), qv(data, yq, entity, "nii")] as const;
    const nfiPair = [
      qv(data, selectedQ, entity, "net_fee_income"),
      qv(data, yq, entity, "net_fee_income"),
    ] as const;
    const niiYoY = pctChange(...niiPair);
    const nfiYoY = pctChange(...nfiPair);
    const niiText = fmtChange(...niiPair);
    const nfiText = fmtChange(...nfiPair);

    let driver = "";
    if (niiYoY != null && nfiYoY != null) {
      if (niiYoY < 0 && nfiYoY > 0) {
        const rateText =
          rates?.dir === "down" ? " as ECB easing compressed rate income"
          : rates?.dir === "up" ? `, which came despite a higher ECB deposit rate (average ${rates.text})`
          : "";
        driver = ` Net fee income (${nfiText} YoY) offset an NII decline (${niiText} YoY)${rateText}.`;
      } else if (niiYoY >= 0 && nfiYoY >= 0) {
        driver = ` Both engines contributed — fees ${nfiText} and NII ${niiText} YoY.`;
      } else if (nfiYoY < 0 && niiYoY >= 0) {
        driver = ` NII (${niiText} YoY) carried the quarter while fee income softened (${nfiText} YoY).`;
      } else {
        driver = ` Both fees (${nfiText} YoY) and NII (${niiText} YoY) contracted.`;
      }
    }

    const growing = (gmYoY ?? 0) >= 0;
    out.push({
      type: growing ? "insight" : "warning",
      title: "Revenue Momentum",
      text: `${entity} gross margin was €${gm.toFixed(1)}M in ${selectedQ} (${gmQoQText} QoQ, ${gmYoYText} YoY).${driver}`,
    });
  }

  // 2. Earnings & ROE positioning --------------------------------------------
  // Pre-tax leads: a swing in the quarter's tax rate can move net profit the opposite
  // way to the business, so any large swing is called out explicitly.
  const np = qv(data, selectedQ, entity, "net_profit");
  const pt = qv(data, selectedQ, entity, "pre_tax_profit");
  const roe = qv(data, selectedQ, entity, "roe_pct");
  if (np != null && pt != null && roe != null) {
    const change = (metric: MetricKey, now: number) =>
      `${fmtChange(now, qv(data, pq, entity, metric))} QoQ, ${fmtChange(now, qv(data, yq, entity, metric))} YoY`;
    const etr = qv(data, selectedQ, entity, "effective_tax_rate_pct");
    const etrPrior = qv(data, pq, entity, "effective_tax_rate_pct");
    const rateText = (r: number) => (r < 0 ? "a tax credit" : `${r.toFixed(0)}%`);
    let taxText = "";
    if (etr != null && etrPrior != null && Math.abs(etr - etrPrior) >= TAX_SWING_PP) {
      taxText =
        etr < 0
          ? `, helped by a tax credit (${rateText(etrPrior)} in the prior quarter)`
          : `, ${etr < etrPrior ? "helped by a lower" : "held back by a higher"} tax rate (${rateText(etr)} vs ${rateText(etrPrior)} in the prior quarter)`;
    }
    const roeR = levelRank(data, selectedQ, "roe_pct", true);
    const pos = roeR.indexOf(entity) + 1;
    const leader = roeR[0];
    const leaderVal = qv(data, selectedQ, leader, "roe_pct");
    const leaderText =
      entity === leader
        ? `${entity} leads the peer group on annualised ROE.`
        : `${leader} leads at ${leaderVal?.toFixed(1)}%.`;

    out.push({
      type: "recommendation",
      title: "Earnings & Returns",
      text: `Pre-tax ${pt < 0 ? "loss" : "profit"} was ${eurM(Math.abs(pt))} (${change("pre_tax_profit", pt)}). Net ${np < 0 ? "loss" : "profit"} was ${eurM(Math.abs(np))} (${change("net_profit", np)})${taxText}. Annualised ROE is ${roe.toFixed(1)}%, ranking #${pos}/${roeR.length} of peers. ${leaderText}`,
    });
  }

  // 3. Cost efficiency vs peers (pp deltas) ----------------------------------
  const cti = qv(data, selectedQ, entity, "cost_to_income_pct");
  if (cti != null) {
    const ctiPrior = qv(data, pq, entity, "cost_to_income_pct");
    const ctiYear = qv(data, yq, entity, "cost_to_income_pct");
    const qoqPp = ctiPrior != null ? cti - ctiPrior : null;
    const yoyPp = ctiYear != null ? cti - ctiYear : null;
    const ctiR = levelRank(data, selectedQ, "cost_to_income_pct", false);
    const pos = ctiR.indexOf(entity) + 1;
    const best = ctiR[0];
    const bestVal = qv(data, selectedQ, best, "cost_to_income_pct");
    const gap = bestVal != null ? cti - bestVal : null;

    const ppText = (pp: number | null): string =>
      pp == null ? "n/a" : `${pp <= 0 ? "" : "+"}${pp.toFixed(1)}pp`;

    const gapText =
      entity === best
        ? `${entity} runs the leanest cost base in the peer set.`
        : `${best} leads at ${bestVal?.toFixed(1)}% — a ${gap?.toFixed(0)}pp gap. Holding admin-cost growth below revenue growth is the primary route to closing it.`;

    const lagging = pos >= ctiR.length - 1;
    out.push({
      type: lagging ? "warning" : "insight",
      title: "Cost Efficiency",
      text: `Cost-to-income was ${cti.toFixed(1)}% (${ppText(qoqPp)} QoQ, ${ppText(yoyPp)} YoY), ranking #${pos}/${ctiR.length}. ${gapText}`,
    });
  }

  // 4. Rate sensitivity (NII) -------------------------------------------------
  const nii = qv(data, selectedQ, entity, "nii");
  if (nii != null && gm != null && gm !== 0) {
    const niiText = fmtChange(nii, qv(data, yq, entity, "nii"));
    const niiShare = (nii / gm) * 100;
    const peersDown = yq
      ? ENTITY_NAMES.filter((e) => {
          const c = pctChange(qv(data, selectedQ, e, "nii"), qv(data, yq, e, "nii"));
          return c != null && c < 0;
        }).length
      : 0;
    const sectorText = yq
      ? ` ${peersDown} of ${ENTITY_NAMES.length} peers posted lower NII YoY.`
      : "";

    const easing = rates?.dir === "down";
    if (niiShare > 40) {
      out.push({
        type: "warning",
        title: "Interest-Rate Dependency",
        text: `NII of €${nii.toFixed(1)}M is ${niiShare.toFixed(0)}% of gross margin (${niiText} YoY) — a high exposure ${easing ? "as the ECB eases" : "to ECB rate moves"}.${sectorText} ${easing ? "Each leg of rate normalisation puts" : "A turn to rate cuts would put"} a material slice of revenue at risk; fee diversification is the structural hedge.`,
      });
    } else {
      out.push({
        type: "insight",
        title: "Rate Resilience",
        text: `NII is only ${niiShare.toFixed(0)}% of ${entity}'s gross margin (${eurM(nii)}, ${niiText} YoY).${sectorText} ${
          rates?.dir === "up"
            ? "A fee-dominated mix captures less of the uplift from higher ECB rates, but leaves earnings less exposed when they fall."
            : "A fee-dominated mix cushions the earnings base against ECB rate cuts — a structural advantage over more rate-geared peers."
        }`,
      });
    }
  }

  // 5. Peer scorecard — where the entity over/under-performs ------------------
  type Card = { label: string; rankArr: EntityName[] };
  const cards: Card[] = [
    { label: "ROE", rankArr: levelRank(data, selectedQ, "roe_pct", true) },
    { label: "cost efficiency", rankArr: levelRank(data, selectedQ, "cost_to_income_pct", false) },
  ];
  if (yq) {
    cards.push(
      { label: "revenue growth", rankArr: growthRank(data, selectedQ, yq, "gross_margin") },
      { label: "fee-income growth", rankArr: growthRank(data, selectedQ, yq, "net_fee_income") },
      { label: "earnings growth", rankArr: growthRank(data, selectedQ, yq, "net_profit") },
    );
  }

  const scored = cards
    .map((c) => ({ label: c.label, pos: c.rankArr.indexOf(entity) + 1, total: c.rankArr.length }))
    .filter((c) => c.pos > 0);

  if (scored.length) {
    const over = scored.filter((c) => c.pos <= 2).map((c) => c.label);
    const under = scored.filter((c) => c.pos >= c.total - 1).map((c) => c.label);
    const worst = scored.reduce((a, b) => (b.pos > a.pos ? b : a));

    const overText = over.length
      ? `${entity} overperforms peers on ${list(over)}.`
      : `${entity} does not rank top-2 on any core metric this quarter.`;
    const underText = under.length
      ? ` It underperforms on ${list(under)}.`
      : ` It holds a mid-pack position across the remaining metrics.`;
    const watchText = ` Subject to scrutiny: ${worst.label} (#${worst.pos}/${worst.total}) — the clearest gap to the peer frontier and the priority lever for the next quarter.`;

    out.push({
      type: "recommendation",
      title: "Peer Positioning Scorecard",
      text: `${overText}${underText}${watchText}`,
    });
  }

  return out;
}

// Join a list with commas and a trailing "and" ("a, b and c").
function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
