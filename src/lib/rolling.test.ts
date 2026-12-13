import { describe, it, expect } from "vitest";
import type { AnnualJSON, QuarterlyJSON } from "./types";
import { ENTITY_NAMES } from "./types";
import { largeWriteDowns, quarterShift, rollingDataset, rollingGrowth, rollingLabel } from "./rolling";
import annualJson from "../data/annual.json";
import quarterlyJson from "../data/quarterly.json";

const annual = annualJson as unknown as AnnualJSON;
const quarterly = quarterlyJson as unknown as QuarterlyJSON;
const rolling = rollingDataset(quarterly);

describe("rolling 12 months", () => {
  it("equals the published full year at every December", () => {
    for (const year of ["2022", "2023", "2024", "2025"]) {
      for (const e of ENTITY_NAMES) {
        const r = rolling.data[`${year}-Q4`][e], fy = annual.data[year][e];
        for (const k of ["gross_margin", "nii", "net_fee_income", "admin_expenses", "net_profit", "pre_tax_profit"] as const) {
          expect(Math.abs((r[k] as number) - (fy[k] as number)), `${e} ${year} ${k}`).toBeLessThan(0.1);
        }
        expect(Math.abs(r.cost_to_income_pct! - fy.cost_to_income_pct!), `${e} ${year} C/I`).toBeLessThan(0.2);
      }
    }
  });

  it("reproduces figures worked out separately for September 2026", () => {
    const now = rolling.data["2026-Q3"], then = rolling.data["2025-Q3"];
    expect(now.Inversis.gross_margin).toBeCloseTo(129.32, 1);
    expect((now.Inversis.gross_margin! / then.Inversis.gross_margin! - 1) * 100).toBeCloseTo(10.9, 1);
    expect(now.Inversis.cost_to_income_pct).toBeCloseTo(71.3, 1);
    expect(now.Inversis.roe_pct).toBeCloseTo(13.3, 1);
    expect(now["Renta 4"].roe_pct).toBeCloseTo(32.9, 1);
    expect(now.Allfunds.net_profit).toBeCloseTo(65.2, 1);
  });

  it("starts only once four real quarters exist", () => {
    expect(rolling.quarters[0]).toBe(quarterShift(quarterly.quarters[0], 3));
    expect(quarterShift("2026-Q1", -1)).toBe("2025-Q4");
    expect(quarterShift("2025-Q4", 1)).toBe("2026-Q1");
    expect(rollingLabel("2026-Q3")).toBe("12 months to Sep 2026");
  });

  it("flags only the windows holding Allfunds' Q4 2024 and Q4 2025 write-downs", () => {
    const flagged = rolling.quarters.flatMap((q) => largeWriteDowns(rolling, q).map((w) => `${w.entity} ${q}`));
    expect(flagged).toEqual(rolling.quarters.filter((q) => q >= "2024-Q4").map((q) => `Allfunds ${q}`));
  });

  it("measures growth against the 12 months a year earlier", () => {
    const g = rollingGrowth(rolling, "gross_margin");
    expect(g.data["2026-Q3"].Inversis.gross_margin).toBeCloseTo(10.9, 1);
    expect(g.quarters[0]).toBe(quarterShift(rolling.quarters[0], 4));
  });
});

describe("quarterly data", () => {
  it("never shows a year-to-date figure as a single quarter", () => {
    for (const e of ENTITY_NAMES) {
      expect(quarterly.data["2021-Q4"][e].gross_margin!).toBeLessThan(annual.data["2021"][e].gross_margin! * 0.5);
    }
  });
});
