import { describe, it, expect } from "vitest";
import type { EsiAnnualJSON, EsiQuarterlyJSON } from "./esiTypes";
import annualJson from "../data/esi_annual.json";
import quarterlyJson from "../data/esi_quarterly.json";

// Integrity checks on the generated CNMV datasets — these fail loudly if a future
// re-extraction breaks an invariant.
const A = annualJson as unknown as EsiAnnualJSON;
const Q = quarterlyJson as unknown as EsiQuarterlyJSON;
const MARKETS = ["Sociedades de Valores", "Agencias de Valores"];
const num = (v: unknown): number | null => (typeof v === "number" ? v : null);

describe("esi_annual.json integrity", () => {
  it("ROF by instrument sums to total ROF for each market/year", () => {
    for (const mkt of MARKETS) {
      for (const [year, byEnt] of Object.entries(A.data)) {
        const d = byEnt[mkt] as Record<string, number | null> | undefined;
        if (!d) continue;
        const parts = ["rof_renta_fija", "rof_acciones", "rof_derivados", "rof_otros"].map((k) => num(d[k]));
        if (parts.every((p) => p != null) && d.rof != null) {
          const sum = parts.reduce((s, p) => s + (p as number), 0);
          expect(Math.abs(sum - d.rof), `${mkt} ${year}`).toBeLessThan(0.15);
        }
      }
    }
  });

  it("market net commissions are never negative", () => {
    for (const mkt of MARKETS) {
      for (const [year, byEnt] of Object.entries(A.data)) {
        const v = num((byEnt[mkt] as Record<string, unknown>)?.comisiones_netas);
        if (v != null) expect(v, `${mkt} ${year}`).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("has no duplicate entity names and does not list Inversis (a bank)", () => {
    const names = A._metadata.entities.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain("Inversis");
  });
});

describe("market scale (Cap.2) + exchange participation (Anexo A1)", () => {
  it("SV market carries scale metrics for recent years", () => {
    for (const yr of ["2025", "2026"]) {
      const sv = A.data[yr]["Sociedades de Valores"] as Record<string, unknown>;
      for (const k of ["empleados", "roe_cnmv", "volumen_rv", "volumen_rf", "contratos_gestion"]) {
        expect(num(sv[k]), `${yr}.${k}`).not.toBeNull();
        expect(num(sv[k])!, `${yr}.${k}`).toBeGreaterThan(0);
      }
    }
  });
  it("the open year equals the sum of its quarters, and so does the year-ago base", () => {
    for (const [year, window] of Object.entries(A._metadata.ytd ?? {})) {
      for (const mkt of MARKETS) {
        const rec = A.data[year][mkt];
        for (const k of ["comisiones_netas", "margen_bruto", "rof"] as const) {
          const sum = (back: number) =>
            window.quarters.reduce((s, q) => s + Q.data[`${Number(q.slice(0, 4)) - back}${q.slice(4)}`][mkt][k]!, 0);
          expect(rec[k]!, `${mkt} ${k}`).toBeCloseTo(sum(0), 1);
          expect(rec.ytd_prior![k]!, `${mkt} ${k} a year earlier`).toBeCloseTo(sum(1), 1);
        }
      }
    }
  });
  it("volumes cover the whole period, not its last quarter", () => {
    const sv = (y: string) => A.data[y]["Sociedades de Valores"];
    expect(sv("2025").volumen_rv!).toBeCloseTo(107674.4, 0); // four quarters of Cuadro 2.6.1
    expect(sv("2024").volumen_rv ?? null).toBeNull(); // only its last quarter is available
  });
  it("exchange participation includes Inversis with a plausible rank", () => {
    const ex = A._metadata.exchange_participation?.["2026"];
    expect(ex).toBeTruthy();
    expect(ex!.inversis).toBeTruthy();
    expect(ex!.inversis!.rv).toBeGreaterThan(0);
    expect(ex!.inversis!.rank).toBeGreaterThan(0);
    expect(ex!.inversis!.rank).toBeLessThanOrEqual(ex!.count);
    expect(ex!.top.length).toBeGreaterThan(0);
  });
});

describe("esi_quarterly.json reconciles to annual", () => {
  it("FY = Σ of the 4 standalone quarters (market comisiones netas & margen bruto)", () => {
    for (const mkt of MARKETS) {
      for (const yr of ["2022", "2023", "2024", "2025"]) {
        const qs = [1, 2, 3, 4].map((i) => `${yr}-Q${i}`);
        if (!qs.every((q) => Q.data[q])) continue;
        for (const k of ["comisiones_netas", "margen_bruto"] as const) {
          const sum = qs.reduce((s, q) => s + (num((Q.data[q][mkt] as Record<string, unknown>)?.[k]) ?? 0), 0);
          const annual = num((A.data[yr][mkt] as Record<string, unknown>)?.[k]);
          // FY2024 is the total CNMV restated in December 2025; its quarters were never
          // restated, so they add up to the original, up to 2% away.
          const tolerance = yr === "2024" ? annual! * 0.02 : 0.6;
          if (annual != null) expect(Math.abs(sum - annual), `${mkt} ${yr} ${k}`).toBeLessThan(tolerance);
        }
      }
    }
  });
});
