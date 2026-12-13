import { describe, it, expect } from "vitest";
import type { AnnualJSON, QuarterlyJSON } from "./types";
import type { EsiAnnualJSON, EsiQuarterlyJSON } from "./esiTypes";
import { ENTITY_NAMES } from "./types";
import { MARKET_AV, MARKET_SV } from "./esiEntities";
import { CM_NAMES, cmFigures, cmLabel, cmQuarters, cmWindow } from "./capitalMarkets";
import annualJson from "../data/annual.json";
import quarterlyJson from "../data/quarterly.json";
import esiAnnualJson from "../data/esi_annual.json";
import esiQuarterlyJson from "../data/esi_quarterly.json";

const annual = annualJson as unknown as AnnualJSON;
const bank = quarterlyJson as unknown as QuarterlyJSON;
const esiA = esiAnnualJson as unknown as EsiAnnualJSON;
const esiQ = esiQuarterlyJson as unknown as EsiQuarterlyJSON;

describe("capital markets income (ROF + FX)", () => {
  it("windows cover the right quarters", () => {
    expect(cmWindow("2026-Q3", "ytd")).toEqual(["2026-Q1", "2026-Q2", "2026-Q3"]);
    expect(cmWindow("2026-Q3", "rolling")).toEqual(["2025-Q4", "2026-Q1", "2026-Q2", "2026-Q3"]);
    expect(cmLabel("2026-Q3", "ytd")).toBe("9M 2026");
    expect(cmLabel("2025-Q4", "ytd")).toBe("FY 2025");
  });

  it("year-to-date figures equal the published cumulative accounts", () => {
    const f = cmFigures(bank, esiQ, "Inversis", cmWindow("2026-Q3", "ytd"))!;
    expect(f.rof).toBeCloseTo(annual.data["2026"].Inversis.rof!, 1);
    expect(f.fx).toBeCloseTo(annual.data["2026"].Inversis.fx_result!, 1);
    expect(f.margin).toBeCloseTo(annual.data["2026"].Inversis.gross_margin!, 1);
    for (const m of [MARKET_SV, MARKET_AV]) {
      const g = cmFigures(bank, esiQ, m, cmWindow("2026-Q3", "ytd"))!;
      expect(g.total, m).toBeCloseTo(esiA.data["2026"][m].rof! + esiA.data["2026"][m].diferencias_cambio!, 1);
    }
  });

  it("keeps a bank with no ROF line and refuses windows with missing quarters", () => {
    const caceis = cmFigures(bank, esiQ, "CACEIS", cmWindow("2026-Q3", "ytd"))!;
    expect(caceis.rof).toBeNull();
    expect(caceis.total).toBeCloseTo(caceis.fx!, 5);
    expect(cmFigures(bank, esiQ, "Inversis", cmWindow("2022-Q2", "rolling"))).toBeNull();
  });

  it("has figures for every institution in every common quarter", () => {
    expect(CM_NAMES).toHaveLength(ENTITY_NAMES.length + 2);
    for (const q of cmQuarters(bank, esiQ)) for (const n of CM_NAMES) expect(cmFigures(bank, esiQ, n, [q]), `${n} ${q}`).not.toBeNull();
  });
});
