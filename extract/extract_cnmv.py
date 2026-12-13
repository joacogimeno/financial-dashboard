#!/usr/bin/env python3
"""
Extract CNMV ESI (Empresas de Servicios de Inversión) statistics and produce
esi_annual.json + esi_quarterly.json for the CFO Dashboard's "Securities firms"
view — benchmarking Inversis's comisiones / ROF against the Sociedades de Valores
(SV) and Agencias de Valores (AV) market.

Two public CNMV sources (quarterly, cumulative YTD "desde enero", thousands of €):

  * Aggregate P&L per entity type  (page tipo=E01-YYYYMM, "Cuenta de pérdidas y
    ganancias") → the SV-total and AV-total market lines, full rich P&L incl. ROF
    and comisiones sub-types (execution / custody / fund distribution ...).
  * Individual-entity summary       (page tipo=EA2-YYYYMM, Anexo A.2.1 SV / A.2.2 AV)
    → per-firm comisiones, margen bruto, gastos, resultado, fondos propios, activos
    for named peers and Inversis clients.

The raw workbooks are downloaded by fetch_cnmv.py into
  <inversis-dashboard>/CNMV data/raw/<period>/{pyl,ind}_<i>.xls
(run that first). This script is pure offline parsing of that cache. Both old
.xls (BIFF, single period, Total/SV/AV columns) and new .xlsx (per-entity,
trailing-5-quarter columns) layouts are handled by content, not position.

Output mirrors the banking datasets: cumulative periods are differenced into
standalone quarters (esi_quarterly.json, 2021-Q4 …) and December cumulatives are
the full-year figures (esi_annual.json, + current partial year as YTD).
"""
import json
import re
import sys
from functools import lru_cache
from pathlib import Path

import pandas as pd

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
INVERSIS_DIR = Path("/Users/joaco/inversis-dashboard")
RAW_DIR = INVERSIS_DIR / "CNMV data" / "raw"
OUTPUT_DIR = Path(__file__).resolve().parent.parent / "src" / "data"



def discover_periods(raw: Path = None) -> list[str]:
    """Quarter-end periods (YYYYMM) with both core workbooks in the raw cache.

    Drop a new quarter into the cache (fetch_cnmv.py) and it is picked up here:
    nothing in this script names a period. The oldest one only anchors the first
    standalone quarter. A gap would silently corrupt the differencing, so it stops.
    """
    raw = raw or RAW_DIR
    found = sorted(
        d.name for d in raw.iterdir()
        if d.is_dir() and re.fullmatch(r"20\d\d(03|06|09|12)", d.name)
        and any(d.glob("pyl_*.xls")) and any(d.glob("ind_*.xls"))
    )
    if not found:
        raise SystemExit(f"No CNMV periods cached in {raw} — run fetch_cnmv.py first")
    for a, b in zip(found, found[1:]):
        if next_period(a) != b:
            raise SystemExit(f"Gap in the CNMV cache between {a} and {b} — run fetch_cnmv.py {next_period(a)}")
    return found


def next_period(p: str) -> str:
    y, m = int(p[:4]), int(p[4:])
    return f"{y + 1}03" if m == 12 else f"{y}{m + 3:02d}"


def prev_in_year(p: str) -> str | None:
    """The cumulative period to subtract for a standalone quarter (None for Q1)."""
    return None if p[4:] == "03" else f"{p[:4]}{int(p[4:]) - 3:02d}"


def ytd_label(p: str) -> str:
    return {"03": "Q1", "06": "H1", "09": "9M"}[p[4:]] + f" {p[:4]}"


ROMAN = {"03": "I", "06": "II", "09": "III", "12": "IV"}


def period_to_quarter(period: str) -> str:
    """202606 -> '2026-Q2'."""
    q = {"03": "Q1", "06": "Q2", "09": "Q3", "12": "Q4"}[period[4:6]]
    return f"{period[:4]}-{q}"


# ---------------------------------------------------------------------------
# P&L line-item mapping. Matched on the leading numeric token (robust to text
# truncation / wording changes) or, for subtotal lines with no number, on an
# uppercase keyword. Values are in thousands of euros.
# ---------------------------------------------------------------------------
PYL_BY_PREFIX = {
    "1.": "margen_intereses",
    "2.": "comisiones_netas",
    "2.1.": "comisiones_percibidas",
    "2.1.1.": "com_ejecucion",          # Tramitación y ejecución de órdenes
    "2.1.3.": "com_deposito",           # Depósito y anotación de valores (custody)
    "2.1.4.": "com_gestion_carteras",   # Gestión de carteras
    "2.1.5.": "com_asesoramiento",      # Asesoramiento en materia de inversión
    "2.1.8.": "com_comercializacion_iic",  # Comercialización de IIC (fund distribution)
    "2.2.": "comisiones_satisfechas",
    "3.": "rof",                        # Resultado de inversiones financieras
    "4.": "diferencias_cambio",
    "5.": "otros_explotacion",
    "6.": "gastos_explotacion",
    "6.1.": "gastos_personal",
    "6.2.": "gastos_generales",
    "7.": "amortizaciones",
    "10.": "impuesto",
}
PYL_BY_KEYWORD = {
    "MARGEN BRUTO": "margen_bruto",
    "RESULTADO DE EXPLOTACIÓN": "resultado_explotacion",
    "RESULTADO ANTES DE IMPUESTOS": "resultado_antes_impuestos",
    "RESULTADO NETO DEL EJERCICIO": "resultado_neto",
}

# Individual-entity summary columns (Anexo A.2.x), stable positional layout after
# the "Denominación" header row.
IND_COLS = {
    1: "fondos_propios",
    2: "activos_totales",
    3: "comisiones_percibidas",
    4: "comisiones_netas",
    5: "margen_bruto",
    6: "gastos_explotacion",
    7: "resultado_antes_impuestos",
}


# ---------------------------------------------------------------------------
# Load cached raw workbooks (populated by fetch_cnmv.py)
# ---------------------------------------------------------------------------
def load_period(period: str) -> dict:
    """Return {'pyl': [paths], 'ind': [paths]} from the raw cache for a period."""
    pdir = RAW_DIR / period
    if not pdir.is_dir():
        raise SystemExit(f"No raw cache for {period} at {pdir} — run fetch_cnmv.py first")
    return {
        "pyl": sorted(pdir.glob("pyl_*.xls")),
        "ind": sorted(pdir.glob("ind_*.xls")),
    }


# ---------------------------------------------------------------------------
# Read a workbook regardless of .xls (BIFF) / .xlsx underlying format
# ---------------------------------------------------------------------------
@lru_cache(maxsize=None)
def read_any(path: Path) -> pd.DataFrame:
    head = path.read_bytes()[:4]
    engine = "openpyxl" if head[:2] == b"PK" else "xlrd"
    return pd.read_excel(path, engine=engine, header=None)


def _num(v):
    if pd.isna(v):
        return None
    if isinstance(v, str):
        v = v.strip().replace(".", "").replace(",", ".")
        if v in ("", "-", "n.d.", "N/A"):
            return None
        try:
            v = float(v)
        except ValueError:
            return None
    return float(v)


def _match_field(label: str):
    """Map a P&L row label to a metric field, longest numeric prefix first."""
    lab = label.strip()
    up = lab.upper()
    for kw, field in PYL_BY_KEYWORD.items():
        if up.startswith(kw):
            return field
    m = re.match(r"^(\d+(?:\.\d+)*\.)", lab)
    if m:
        return PYL_BY_PREFIX.get(m.group(1))
    return None


# ROF (Resultado de inversiones financieras) net result by instrument — summed
# from the 3.1.x (ganancias) and 3.2.x (pérdidas) sub-lines. Lets the dashboard
# show where the securities-firms market makes its trading result.
ROF_INSTR = {
    "3.1.1.": ("rof_renta_fija", 1), "3.1.2.": ("rof_renta_fija", 1), "3.1.3.": ("rof_renta_fija", 1),
    "3.1.4.": ("rof_acciones", 1), "3.1.5.": ("rof_acciones", 1),
    "3.1.6.": ("rof_derivados", 1),
    "3.1.7.": ("rof_otros", 1), "3.1.8.": ("rof_otros", 1),
    "3.2.1.": ("rof_renta_fija", -1), "3.2.2.": ("rof_renta_fija", -1), "3.2.3.": ("rof_renta_fija", -1),
    "3.2.4.": ("rof_acciones", -1), "3.2.5.": ("rof_acciones", -1),
    "3.2.6.": ("rof_derivados", -1),
    "3.2.7.": ("rof_otros", -1), "3.2.8.": ("rof_otros", -1),
}
ROF_INSTR_FIELDS = ("rof_renta_fija", "rof_acciones", "rof_derivados", "rof_otros")


def _rof_groups(df, col) -> dict:
    """Net ROF by instrument group for one entity column (k€). {} if none found."""
    groups = {f: 0.0 for f in ROF_INSTR_FIELDS}
    found = False
    for r in range(df.shape[0]):
        m = re.match(r"^(\d+\.\d+\.\d+\.)", str(df.iat[r, 0]).strip())
        if m and m.group(1) in ROF_INSTR:
            field, sign = ROF_INSTR[m.group(1)]
            v = _num(df.iat[r, col])
            if v is not None:
                groups[field] += sign * v
                found = True
    return {f: round(v, 3) for f, v in groups.items()} if found else {}


# ---------------------------------------------------------------------------
# Parse aggregate P&L (a period's SV-total and AV-total market lines)
# ---------------------------------------------------------------------------
def parse_pyl_period(paths: list[Path], period: str) -> dict:
    """Return {'SV': {field: value_k€}, 'AV': {...}} cumulative at `period`."""
    result = {"SV": {}, "AV": {}}
    year, roman = period[:4], ROMAN[period[4:6]]

    def norm(v):
        return re.sub(r"\s+", " ", str(v)).strip().lower() if pd.notna(v) else ""

    for path in paths:
        df = read_any(path)
        # Only P&L statements (skip balance / entity-count cuadros).
        joined = " ".join(
            norm(df.iat[r, c])
            for r in range(min(6, df.shape[0]))
            for c in range(df.shape[1])
        )
        if "pérdidas y ganancias" not in joined and "perdidas y ganancias" not in joined:
            continue

        # Old combined layout has a column-header row with "Sociedades de valores"
        # and "Agencias de valores" in DISTINCT cells. (The title row mentions both
        # in one cell — not a match.) If found, this file carries both columns.
        hdr = sv_col = av_col = None
        for r in range(min(15, df.shape[0])):
            cells = {c: norm(df.iat[r, c]) for c in range(df.shape[1])}
            s = [c for c, t in cells.items() if t == "sociedades de valores"]
            a = [c for c, t in cells.items() if t == "agencias de valores"]
            if s and a:
                hdr, sv_col, av_col = r, s[0], a[0]
                break

        if hdr is not None:
            for r in range(hdr + 1, df.shape[0]):
                field = _match_field(str(df.iat[r, 0])) if pd.notna(df.iat[r, 0]) else None
                if not field:
                    continue
                result["SV"].setdefault(field, _num(df.iat[r, sv_col]))
                result["AV"].setdefault(field, _num(df.iat[r, av_col]))
            for seg, col in (("SV", sv_col), ("AV", av_col)):
                for f, v in _rof_groups(df, col).items():
                    result[seg].setdefault(f, v)
        else:
            # New per-entity layout: one file each for Total / SV / AV, with
            # year/quarter columns. Skip the Total file; pick the column matching
            # this period (fallback: rightmost data column).
            if "total sociedades y agencias" in joined or "sociedades y agencias de valores" in joined:
                continue
            if "sociedades de valores" in joined:
                entity = "SV"
            elif "agencias de valores" in joined:
                entity = "AV"
            else:
                continue
            # Anchor on the quarter-label row (roman numerals never appear in the
            # data body, unlike 20xx-looking amounts) and read years from the row
            # directly above it.
            romans = ("I", "II", "III", "IV")
            qr_row = next(
                (r for r in range(min(8, df.shape[0]))
                 if sum(str(df.iat[r, c]).strip() in romans for c in range(df.shape[1])) >= 2),
                None,
            )
            if qr_row is None:
                continue
            yr_row = qr_row - 1
            roman_cols, target_col, cur_year = [], None, None
            for c in range(df.shape[1]):
                yv = str(df.iat[yr_row, c]).strip() if yr_row >= 0 else ""
                if re.fullmatch(r"(19|20)\d\d", yv):
                    cur_year = yv
                qv = str(df.iat[qr_row, c]).strip()
                if qv in romans:
                    roman_cols.append(c)
                    if cur_year == year and qv == roman:
                        target_col = c
            if target_col is None:  # fallback: latest cumulative column (never %Var)
                target_col = roman_cols[-1] if roman_cols else None
            if target_col is None:
                continue
            for r in range(df.shape[0]):
                field = _match_field(str(df.iat[r, 0])) if pd.notna(df.iat[r, 0]) else None
                if field:
                    result[entity].setdefault(field, _num(df.iat[r, target_col]))
            for f, v in _rof_groups(df, target_col).items():
                result[entity].setdefault(f, v)
    return result


def pyl_periods(paths: list[Path], period: str) -> set[str]:
    """Cumulative periods a P&L release carries. The .xlsx layout republishes the
    previous four quarter-ends next to its own; the old .xls has only its own."""
    month = {v: k for k, v in ROMAN.items()}
    held = {period}
    for path in paths:
        df = read_any(path)
        head = " ".join(str(v).lower() for r in range(min(6, df.shape[0])) for v in df.iloc[r])
        if "pérdidas y ganancias" in head:
            held |= {y + month[q] for y, q in _colmap(df)}
    return held


class MarketTotals:
    """SV/AV market totals, read from the release that states them consistently.

    CNMV restates the past when firms are reclassified: the December 2025 release
    moved ~EUR 2.7m of 9M 2025 net fees from AV to SV. Reading each period from its own
    release compares new figures with superseded ones, so growth here uses the newest
    release, as CNMV's own "% Var." columns do.
    """

    def __init__(self, periods: list[str]):
        self.paths = {p: load_period(p)["pyl"] for p in periods}
        self.held = {p: pyl_periods(self.paths[p], p) for p in periods}

    def _newest(self, *wanted: str) -> str | None:
        return next((p for p in sorted(self.held, reverse=True) if self.held[p].issuperset(wanted)), None)

    def cumulative(self, period: str) -> dict:
        return parse_pyl_period(self.paths[self._newest(period)], period)

    def pair(self, period: str, before: str) -> tuple[dict, dict]:
        """Both ends of a standalone quarter from ONE release, so a restatement never
        lands in a single quarter. Without one (pre-2025) each comes from its own."""
        release = self._newest(period, before)
        return tuple(parse_pyl_period(self.paths[release or p], p) for p in (period, before))


# ---------------------------------------------------------------------------
# Parse individual-entity summaries (named peers + clients)
# ---------------------------------------------------------------------------
def parse_individual_period(paths: list[Path]) -> dict:
    """Return {firm_name: {field: value_k€, '_type': 'SV'|'AV'}}."""
    firms = {}
    for path in paths:
        df = read_any(path)
        joined = " ".join(
            str(df.iat[r, c]) for r in range(min(4, df.shape[0]))
            for c in range(df.shape[1]) if pd.notna(df.iat[r, c])
        ).lower()
        etype = "SV" if "sociedades de valores" in joined else ("AV" if "agencias de valores" in joined else None)
        if etype is None:
            continue
        hdr = None
        for r in range(min(12, df.shape[0])):
            if pd.notna(df.iat[r, 0]) and str(df.iat[r, 0]).strip().lower().startswith("denominaci"):
                hdr = r
                break
        if hdr is None:
            continue
        for r in range(hdr + 1, df.shape[0]):
            name = df.iat[r, 0]
            if pd.isna(name):
                continue
            name = str(name).strip()
            if name.upper().startswith("TOTAL"):
                break  # everything below the total row is footnotes
            if not name[:1].isalpha():  # skip numbered notes / "*" / "(" markers
                continue
            rec = {"_type": etype}
            for c, field in IND_COLS.items():
                if c < df.shape[1]:
                    rec[field] = _num(df.iat[r, c])
            firms[name] = rec
    return firms


# ---------------------------------------------------------------------------
# Assemble the dashboard JSON (values converted k€ → €M to match the banking
# datasets, so the UI can plot Inversis's bank-basis figures alongside).
# ---------------------------------------------------------------------------
UNIT = 1000.0  # thousands of euros per €M
MARKET = {"SV": "Sociedades de Valores", "AV": "Agencias de Valores"}
STOCK_FIELDS = {"fondos_propios", "activos_totales"}  # balance snapshots, never differenced


def _to_m(vals: dict) -> dict:
    return {k: (round(v / UNIT, 3) if v is not None else None)
            for k, v in vals.items() if not k.startswith("_")}


def entity_records(agg_p: dict, ind_p: dict) -> dict:
    """{entity_name: {field: value_€M}} for one cumulative period (market + firms)."""
    recs = {}
    for seg, name in MARKET.items():
        recs[name] = _to_m(agg_p[seg])
    for firm, vals in ind_p.items():
        recs[firm] = _to_m(vals)
    return recs


def diff_records(cur: dict, prev: dict | None) -> dict:
    """Standalone-quarter records: flows differenced, stocks snapshot, Q1 = cumulative."""
    out = {}
    for name, cvals in cur.items():
        pvals = prev.get(name) if prev else None
        rec = {}
        for k, v in cvals.items():
            if k in STOCK_FIELDS or prev is None:
                rec[k] = v
            elif pvals is not None and v is not None and pvals.get(k) is not None:
                rec[k] = round(v - pvals[k], 3)
            else:
                rec[k] = None
        out[name] = rec
    return out


# ---------------------------------------------------------------------------
# Capítulo 2 (E02) market-scale metrics + Anexo A1 (EA1) per-firm exchange share.
# Extra strategic data, merged onto the annual dataset. These live in the newer
# multi-quarter workbooks, so a couple of period files cover the recent years.
# ---------------------------------------------------------------------------
_ROMANS = ("I", "II", "III", "IV")


def _colmap(df):
    qr = next((r for r in range(min(8, df.shape[0]))
               if sum(str(df.iat[r, c]).strip() in _ROMANS for c in range(df.shape[1])) >= 2), None)
    if qr is None:
        return {}
    m, cur = {}, None
    for c in range(df.shape[1]):
        yv = str(df.iat[qr - 1, c]).strip()
        if re.fullmatch(r"(19|20)\d\d", yv):
            cur = yv
        qv = str(df.iat[qr, c]).strip()
        if qv in _ROMANS and cur:
            m[(cur, qv)] = c
    return m


def _find_e02(period, keyword):
    """Return the first cached e02_*.xls DataFrame whose title contains keyword."""
    for path in sorted((RAW_DIR / period).glob("e02_*.xls")):
        df = read_any(path)
        title = " ".join(re.sub(r"\s+", " ", str(df.iat[r, 0])).lower()
                         for r in range(min(4, df.shape[0])) if pd.notna(df.iat[r, 0]))
        if keyword in title:
            return df
    return None


def parse_market_scale(period, yq):
    """{'SV': {...}, 'AV': {...}} of scale metrics for one (year, roman) column."""
    out = {"SV": {}, "AV": {}}
    SVN, AVN = "sociedades de valores", "agencias de valores"

    def row_after_section(df, label_prefix):
        """First col-0 value at label_prefix after each SV/AV section header."""
        res, cur = {}, None
        for r in range(df.shape[0]):
            s = re.sub(r"\s+", " ", str(df.iat[r, 0])).strip().lower()
            if s.startswith(SVN):
                cur = "SV"
            elif s.startswith(AVN):
                cur = "AV"
            if cur and s.startswith(label_prefix) and cur not in res:
                res[cur] = r
        return res

    def num(df, r, c):
        if r is None or c is None:
            return None
        v = df.iat[r, c]
        return float(v) if isinstance(v, (int, float)) and not pd.isna(v) else None

    specs = [
        ("empleados", "número de empleados", "nº de empleados"),
        ("roe_cnmv", "rentabilidad sobre fondos propios", "media"),
        ("contratos_gestion", "gestión de carteras. número de contratos", None),  # SV/AV total rows
    ]
    for field, title_kw, label in specs:
        df = _find_e02(period, title_kw)
        if df is None:
            continue
        col = _colmap(df).get(yq)
        if col is None:
            continue
        if field == "contratos_gestion":
            # rows whose col0 starts with "sociedades de valores"/"agencias de valores"
            rows = {}
            for r in range(df.shape[0]):
                s = re.sub(r"\s+", " ", str(df.iat[r, 0])).strip().lower()
                if s.startswith(SVN) and "SV" not in rows:
                    rows["SV"] = r
                if s.startswith(AVN) and "AV" not in rows:
                    rows["AV"] = r
        else:
            rows = row_after_section(df, label)
        for seg in ("SV", "AV"):
            v = num(df, rows.get(seg), col)
            if v is not None:
                out[seg][field] = round(v, 2)

    return out


def market_volumes(periods: list[str], end: str) -> dict:
    """SV cash-market volumes (€M) for the year up to `end`. Unlike the P&L, Cuadro 2.6.1
    is per quarter, not cumulative, so the quarters are added up. Empty when any quarter
    of the year is missing. Only SV is disclosed by segment."""
    total = {"volumen_rv": 0.0, "volumen_rf": 0.0}
    for month in ("03", "06", "09", "12")[: int(end[4:]) // 3]:
        yq = (end[:4], ROMAN[month])
        df = next((d for d in (_find_e02(p, "operaciones al contado") for p in reversed(periods))
                   if d is not None and yq in _colmap(d)), None)
        if df is None:
            return {}
        col = _colmap(df)[yq]
        for field, section in (("volumen_rv", "renta variable"), ("volumen_rf", "total renta fija")):
            labels = [re.sub(r"\s+", " ", str(v)).strip().lower() for v in df.iloc[:, 0]]
            start = next(i for i, t in enumerate(labels) if t.startswith(section))
            row = next(i for i in range(start + 1, len(labels)) if labels[i].startswith("sociedades de valores"))
            total[field] += _num(df.iat[row, col])
    return {k: round(v, 1) for k, v in total.items()}


def _norm_name(n):
    """Normalise a firm name for matching EA1 ↔ Anexo A2 denominaciones."""
    s = re.sub(r"[.,]", " ", str(n).upper())
    s = re.sub(r"\bSOCIEDAD DE VALORES\b|\bAGENCIA DE VALORES\b", " ", s)
    s = re.sub(r"\b(S\s*V|A\s*V|S\s*A\s*U?|S\s*L)\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _share_cols(df) -> tuple[int, int]:
    """(equity, total) columns of Anexo A1's "En lo que va de año" block. The first block
    is the latest quarter alone, which is not what a year's entry should show."""
    cell = lambda r, c: re.sub(r"\s+", " ", str(df.iat[r, c])).strip().lower()
    hdr, start = next((r, c) for r in range(8) for c in range(df.shape[1]) if cell(r, c) == "en lo que va de año")
    find = lambda text: next(c for c in range(start, df.shape[1]) if cell(hdr + 1, c) == text)
    return find("bolsas"), find("total")


def parse_firm_shares(period):
    """{normalised_name: {cuota_bolsa_rv, cuota_bolsa_total}} from Anexo A1."""
    paths = sorted((RAW_DIR / period).glob("ea1_*.xls"))
    if not paths:
        return {}
    df = read_any(paths[0])
    rv_col, tot_col = _share_cols(df)
    out = {}
    for r in range(df.shape[0]):
        n = df.iat[r, 0]
        if pd.isna(n):
            continue
        name = str(n).strip()
        if not name[:1].isalpha() or name.upper().startswith("TOTAL"):
            continue
        rv, tot = df.iat[r, rv_col], df.iat[r, tot_col]
        out[_norm_name(name)] = {
            "cuota_bolsa_rv": round(float(rv), 3) if isinstance(rv, (int, float)) and not pd.isna(rv) else None,
            "cuota_bolsa_total": round(float(tot), 3) if isinstance(tot, (int, float)) and not pd.isna(tot) else None,
        }
    return out


def exchange_members(period):
    """Full on-exchange (equity) participation ranking + Inversis's position.
    The Anexo A1 universe is ALL exchange members — SV/AV firms AND banks /
    international brokers — so it captures Inversis (as 'Banco Inversis') too."""
    paths = sorted((RAW_DIR / period).glob("ea1_*.xls"))
    if not paths:
        return None
    df = read_any(paths[0])
    rv_col, _ = _share_cols(df)
    rows = []
    for r in range(df.shape[0]):
        n = df.iat[r, 0]
        if pd.isna(n):
            continue
        name = str(n).strip()
        up = name.upper()
        if not name[:1].isalpha() or up.startswith(("TOTAL", "PRO MEMORIA", "PARTICIP", "DENOMINAC")):
            continue
        rv = df.iat[r, rv_col]
        rvf = float(rv) if isinstance(rv, (int, float)) and not pd.isna(rv) else 0.0
        if rvf <= 0:
            continue
        clean = re.sub(r"\s+", " ", re.sub(r",?\s*(S\.?A\.?U?\.?|S\.?V\.?|A\.?V\.?|PLC|B\.?V\.?|SE|AG)\.?$", "", name.title())).strip()
        rows.append({"name": clean, "rv": round(rvf, 3), "inversis": "INVERSIS" in up})
    rows.sort(key=lambda x: -x["rv"])
    inv = next(({"rv": m["rv"], "rank": i + 1} for i, m in enumerate(rows) if m["inversis"]), None)
    return {"inversis": inv, "top": [{"name": m["name"], "rv": m["rv"]} for m in rows[:8]], "count": len(rows)}


def _latest_with(tag: str, periods: list[str], test=lambda p: True) -> str | None:
    """Newest cached period that holds `tag` workbooks and passes `test`."""
    return next((p for p in reversed(periods)
                 if any((RAW_DIR / p).glob(f"{tag}_*.xls")) and test(p)), None)


def unify_names(ind: dict) -> None:
    """Give each firm one name (its latest) across periods, in place. CNMV changes
    punctuation and legal suffixes between releases, which would split a firm's history
    in two. A firm that moved between SV and AV stays split: it changed segment."""
    key = lambda name, rec: (_norm_name(name), rec["_type"])
    latest = {}
    for p in sorted(ind):
        for name, rec in ind[p].items():
            latest[key(name, rec)] = name
    for p, firms in ind.items():
        renamed = {latest[key(n, r)]: r for n, r in firms.items()}
        if len(renamed) != len(firms):
            raise SystemExit(f"{p}: two firms share one normalised name — refine _norm_name")
        ind[p] = renamed


def augment_extras(annual_data, firm_names, periods, year_end):
    """Merge Cap.2 market-scale + Anexo A1 per-firm exchange share onto annual_data.
    Returns the on-exchange participation ranking to store in metadata."""
    exchange = {}
    market = {"SV": MARKET["SV"], "AV": MARKET["AV"]}
    try:
        for year, end in year_end.items():
            yq = (year, ROMAN[end[4:]])
            period = _latest_with("e02", periods, lambda p: yq in _colmap(_find_e02(p, "número de empleados")))
            if period is None:
                continue
            scale = parse_market_scale(period, yq)
            scale["SV"].update(market_volumes(periods, end))
            for seg, mname in market.items():
                annual_data[year][mname].update(scale[seg])
            if end[4:] != "12":  # same period last year, for like-for-like growth
                yq = (str(int(year) - 1), ROMAN[end[4:]])
                period = _latest_with("e02", periods, lambda p: yq in _colmap(_find_e02(p, "número de empleados")))
                prior = parse_market_scale(period, yq) if period else {"SV": {}, "AV": {}}
                prior["SV"].update(market_volumes(periods, yq[0] + end[4:]))
                for seg, mname in market.items():
                    annual_data[year][mname]["ytd_prior"].update(prior[seg])
        # Per-firm exchange share (SV/AV firms), matched by normalised name.
        norm_to_entity = {_norm_name(n): n for n in firm_names}
        for year, period in year_end.items():
            if not any((RAW_DIR / period).glob("ea1_*.xls")):
                continue
            for nkey, share in parse_firm_shares(period).items():
                ent = norm_to_entity.get(nkey)
                if ent and ent in annual_data[year]:
                    annual_data[year][ent].update(share)
            # Full on-exchange ranking (incl. banks/international brokers + Inversis).
            ranking = exchange_members(period)
            if ranking:
                exchange[year] = ranking
    except Exception as exc:  # extras are optional — never break the core dataset
        print(f"  (extras skipped: {exc})")
    return exchange


def main():
    periods = discover_periods()
    latest = periods[-1]
    # Year -> the cumulative period that represents it: December, or the latest
    # quarter-end while the year is still open (shown as year-to-date).
    year_end = {p[:4]: p for p in periods if p.endswith("12")}
    ytd_year = None if latest.endswith("12") else latest[:4]
    if ytd_year:
        year_end[ytd_year] = latest
    # Standalone quarters need the cumulative before them in the same year; the
    # oldest cached period is only an anchor unless it is a first quarter.
    quarters = [p for p in periods if prev_in_year(p) is None or prev_in_year(p) in periods]

    market = MarketTotals(periods)
    agg, ind = {}, {}
    for p in periods:
        print(f"· {p} …", end=" ", flush=True)
        files = load_period(p)
        agg[p] = market.cumulative(p)
        ind[p] = parse_individual_period(files["ind"])
        print(f"SV mb={agg[p]['SV'].get('margen_bruto')} "
              f"AV mb={agg[p]['AV'].get('margen_bruto')} firms={len(ind[p])}")
    unify_names(ind)
    # Firms publishing accounts per period, by the segment they belonged to at the time.
    firms = {p: {seg: sum(r["_type"] == seg and r.get("comisiones_netas") is not None for r in recs.values())
                 for seg in MARKET} for p, recs in ind.items()}

    # Entity metadata: market aggregates + every individual firm seen (union).
    segment = {MARKET["SV"]: "SV", MARKET["AV"]: "AV"}
    kind = {MARKET["SV"]: "market", MARKET["AV"]: "market"}
    for p in periods:
        for firm, vals in ind[p].items():
            segment[firm] = vals["_type"]  # latest wins: some firms moved from AV to SV
            kind.setdefault(firm, "firm")
    entities_meta = [{"name": n, "segment": segment[n], "kind": kind[n]}
                     for n in [MARKET["SV"], MARKET["AV"]] + sorted(
                         n for n in segment if kind[n] == "firm")]

    source = "CNMV - Estadísticas ESI (Sociedades y Agencias de Valores)"

    # Annual: FY (December cumulative) + an open year as YTD, with a same-period
    # prior-year snapshot (ytd_prior) per entity for like-for-like growth.
    annual_data = {y: entity_records(agg[p], ind[p]) for y, p in year_end.items()}
    if ytd_year:
        before = f"{int(ytd_year) - 1}{latest[4:]}"
        ytd_prior = entity_records(agg[before], ind[before])
        for name, rec in annual_data[ytd_year].items():
            rec["ytd_prior"] = ytd_prior.get(name)

    # Merge Capítulo 2 market-scale + Anexo A1 per-firm exchange share.
    exchange = augment_extras(annual_data, [e["name"] for e in entities_meta if e["kind"] == "firm"],
                              periods, year_end)

    annual = {
        "_metadata": {
            "description": "Annual CNMV ESI data (December = full year; an open year = year to date). Amounts in EUR millions.",
            "source": source,
            "unit": "EUR millions",
            "entities": entities_meta,
            "firm_counts": {y: firms[p] for y, p in year_end.items()},
            "exchange_participation": exchange,
            "years": [int(y) for y in year_end],
            "ytd": {ytd_year: {
                "period": latest, "months": int(latest[4:]), "label": ytd_label(latest),
                "quarters": [period_to_quarter(p) for p in periods if p[:4] == ytd_year],
            }} if ytd_year else {},
        },
        "data": annual_data,
    }

    # Quarterly: standalone quarters (cumulative differences).
    quarterly_data = {}
    for p in quarters:
        prev = prev_in_year(p)
        now, before = market.pair(p, prev) if prev else (agg[p], None)
        quarterly_data[period_to_quarter(p)] = diff_records(
            entity_records(now, ind[p]),
            entity_records(before, ind[prev]) if prev else None,
        )
    quarterly = {
        "_metadata": {
            "description": "Standalone quarterly CNMV ESI data (YTD differences). Amounts in EUR millions.",
            "source": source,
            "unit": "EUR millions",
            "entities": entities_meta,
            "firm_counts": {period_to_quarter(p): firms[p] for p in quarters},
        },
        "quarters": list(quarterly_data),
        "data": quarterly_data,
    }

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUTPUT_DIR / "esi_annual.json").write_text(
        json.dumps(annual, ensure_ascii=False, indent=1))
    (OUTPUT_DIR / "esi_quarterly.json").write_text(
        json.dumps(quarterly, ensure_ascii=False, indent=1))
    print(f"\nWrote esi_annual.json ({len(annual_data)} years) + "
          f"esi_quarterly.json ({len(quarterly_data)} quarters), "
          f"{len(entities_meta)} entities.")


if __name__ == "__main__":
    main()
