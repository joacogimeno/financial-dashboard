import { describe, it, expect } from "vitest";
import type { AnnualJSON, QuarterlyJSON } from "./types";
import type { EsiAnnualJSON } from "./esiTypes";
import { esiAnnualWithInversis, INVERSIS } from "./esiEntities";
import { generateQuarterlyCommentary } from "./quarterlyCommentary";
import annualJson from "../data/annual.json";
import quarterlyJson from "../data/quarterly.json";
import esiAnnualJson from "../data/esi_annual.json";

const bank = annualJson as unknown as AnnualJSON;
const bankQ = quarterlyJson as unknown as QuarterlyJSON;
const esi = esiAnnualJson as unknown as EsiAnnualJSON;

describe("Inversis is injected into the ESI view on the CNMV window", () => {
  const merged = esiAnnualWithInversis(esi, bank, bankQ);

  it("YTD flows cover exactly the CNMV quarters, for the current and prior year", () => {
    for (const [year, window] of Object.entries(esi._metadata.ytd ?? {})) {
      const sum = (shift: number) =>
        window.quarters
          .map((q) => `${Number(q.slice(0, 4)) - shift}${q.slice(4)}`)
          .reduce((s, q) => s + (bankQ.data[q].Inversis.net_fee_income as number), 0);
      const inv = merged.data[year][INVERSIS];
      expect(inv.comisiones_netas!).toBeCloseTo(sum(0), 1);
      expect(inv.ytd_prior!.comisiones_netas!).toBeCloseTo(sum(1), 1);
      const last = window.quarters[window.quarters.length - 1];
      expect(inv.fondos_propios).toBe(bankQ.data[last].Inversis.total_equity);
    }
  });

  it("full years still come straight from the annual dataset", () => {
    expect(merged.data["2025"][INVERSIS].comisiones_netas).toBe(bank.data["2025"].Inversis.net_fee_income);
  });
});

describe("quarterly commentary follows the actual ECB rate direction", () => {
  const text = (q: string) => generateQuarterlyCommentary(bankQ, "Inversis", q).map((c) => c.text).join(" ");

  it("does not blame ECB easing in a quarter when rates rose YoY", () => {
    expect(text("2026-Q3")).not.toMatch(/easing|ECB rate cuts/);
    expect(text("2026-Q3")).toContain("2.29% vs 2.00%");
  });
  it("still attributes to easing when rates fell YoY", () => {
    expect(text("2026-Q1")).toMatch(/easing|ECB rate cuts/);
  });
});
