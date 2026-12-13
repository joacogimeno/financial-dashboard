import { describe, it, expect } from "vitest";
import type { AnnualJSON, EntityMetrics, EntityName, QuarterlyJSON } from "./types";
import { ENTITY_NAMES } from "./types";
import type { EsiAnnualJSON } from "./esiTypes";
import { eurM, fmtChange, fmtPct } from "./format";
import { generateQuarterlyCommentary } from "./quarterlyCommentary";
import { esiAnnualWithInversis, MARKET_AV, MARKET_SV, INVERSIS } from "./esiEntities";
import { annualGrowth, reportingFirmCount, verdict } from "./esiKpis";
import { esiCommentary } from "./esiCommentary";
import annualJson from "../data/annual.json";
import quarterlyJson from "../data/quarterly.json";
import esiAnnualJson from "../data/esi_annual.json";

const annual = annualJson as unknown as AnnualJSON;
const quarterly = quarterlyJson as unknown as QuarterlyJSON;
const esi = esiAnnualWithInversis(esiAnnualJson as unknown as EsiAnnualJSON, annual, quarterly);

const periods: [string, EntityMetrics][] = [
  ...Object.entries(annual.data),
  ...Object.entries(quarterly.data),
].flatMap(([p, byEntity]) =>
  ENTITY_NAMES.map((e): [string, EntityMetrics] => [`${e} ${p}`, byEntity[e]]),
);

describe("bank P&L signs", () => {
  it("operating profit bridges to pre-tax profit with signed provisions", () => {
    for (const [label, d] of periods) {
      const bridged =
        (d.net_operating_income as number) - ((d.total_provisions_impairments as number) ?? 0) +
        ((d.gains_disposal_nfa as number) ?? 0) + ((d.gains_held_for_sale as number) ?? 0);
      expect(Math.abs(bridged - (d.pre_tax_profit as number)), label).toBeLessThan(0.1);
    }
  });

  it("a tax credit gives a negative effective rate", () => {
    for (const [label, d] of periods) {
      if (d.effective_tax_rate_pct == null || Math.abs(d.tax_charge as number) < 0.05) continue;
      expect(Math.sign(d.effective_tax_rate_pct as number), label).toBe(Math.sign(d.tax_charge as number));
    }
  });

  it("the prior-year YTD snapshot is annualised like the current one", () => {
    for (const [year, ytd] of Object.entries(annual._metadata.ytd ?? {})) {
      for (const e of ENTITY_NAMES) {
        const p = annual.data[year][e].ytd_prior!;
        const expected = ((p.net_profit as number) / (p.total_equity as number)) * 100 * (12 / ytd.months);
        expect(Math.abs((p.roe_pct as number) - expected), e).toBeLessThan(0.15);
      }
    }
  });
});

describe("sign-safe formatting", () => {
  it("keeps losses and releases visible", () => {
    expect(eurM(-97.37)).toBe("-€97.4M");
    expect(eurM(-0.02)).toBe("€0.0M");
    expect(fmtPct(-0.03)).toBe("0%");
  });
  it("does not quote a % across a sign change", () => {
    expect(fmtChange(-97.4, 36.1)).toBe("n.m.");
    expect(fmtChange(12, 10)).toBe("+20%");
  });
});

describe("quarterly earnings commentary", () => {
  const earnings = (e: EntityName, q: string) =>
    generateQuarterlyCommentary(quarterly, e, q).find((c) => c.title === "Earnings & Returns")!.text;

  it("leads with pre-tax profit and calls out a tax-rate swing", () => {
    const t = earnings("Inversis", "2026-Q3");
    expect(t).toMatch(/^Pre-tax profit was €9\.6M \(-5% QoQ, \+7% YoY\)/);
    expect(t).toContain("helped by a lower tax rate (14% vs 25% in the prior quarter)");
  });
  it("describes a loss as a loss", () => {
    expect(earnings("Allfunds", "2025-Q4")).toContain("Net loss was €97.4M");
    const score = generateQuarterlyCommentary(quarterly, "Allfunds", "2025-Q4").find((c) => c.title === "Peer Positioning Scorecard")!.text;
    expect(score).not.toMatch(/overperforms[^.]*earnings growth/);
  });
});

describe("ESI commentary and market size", () => {
  it("agrees with the verdict card for whichever market is selected", () => {
    const word = { AHEAD: "ahead of", "AT PACE": "in line with", BEHIND: "behind" };
    for (const [market, name] of [["AV", MARKET_AV], ["SV", MARKET_SV]] as const) {
      const titles = esiCommentary(esi, "2026", market).map((c) => c.title);
      for (const [key, label] of [["comisiones_netas", "Comisiones netas"], ["rof", "ROF"]] as const) {
        const v = verdict(annualGrowth(esi, INVERSIS, "2026", key), annualGrowth(esi, name, "2026", key));
        expect(titles).toContain(`${label} ${word[v.label]} the ${market} market`);
      }
    }
  });
  it("counts the firms CNMV lists in the period, in the segment they belong to, never Inversis", () => {
    for (const seg of ["SV", "AV"] as const) {
      const listed = esi._metadata.entities.filter(
        (e) => e.kind === "firm" && e.segment === seg && e.name !== INVERSIS && esi.data["2026"][e.name]?.comisiones_netas != null,
      );
      expect(reportingFirmCount(esi, "2026", seg)).toBe(listed.length);
      expect(listed.length).toBeGreaterThan(30);
    }
  });
});
