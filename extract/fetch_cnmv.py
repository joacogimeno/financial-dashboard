#!/usr/bin/env python3
"""
Download CNMV ESI (Sociedades / Agencias de Valores) quarterly statistics into
the raw cache consumed by extract_cnmv.py.

With no arguments it asks CNMV which quarter-ends are published and downloads
every one newer than the cache, so no period is typed in anywhere.

Four CNMV pages per quarter, whose Excel links are opaque /webservices tokens:
  * E01-YYYYMM  → aggregate P&L cuadros ("Cuenta de pérdidas y ganancias")
  * EA2-YYYYMM  → individual-entity anexos A.2.1 (SV) / A.2.2 (AV)
  * E02-YYYYMM  → Capítulo 2 market scale (staff, ROE, contracts, volumes)
  * EA1-YYYYMM  → Anexo A1 stock-exchange participation
cached as <inversis-dashboard>/CNMV data/raw/<period>/{pyl,ind,e02,ea1}_<i>.xls

Idempotent: files already on disk are kept. Run before extract_cnmv.py.

Usage:  python extract/fetch_cnmv.py [YYYYMM ...]   (default: all new quarters)
"""
import re
import sys

from check_new_data import CNMV_PAGE, cnmv_published, get
from extract_cnmv import RAW_DIR, discover_periods

PAGES = {"pyl": "E01", "ind": "EA2", "e02": "E02", "ea1": "EA1"}


def excel_links(html: str) -> list[str]:
    """Excel links carry the …F7mr05 token suffix; PDF links end …ONkBCrD."""
    links = re.findall(r'https://www\.cnmv\.es/webservices/verdocumento/ver\?e=[^"]+', html)
    return [u for u in links if u.endswith("F7mr05")]


def fetch_period(period: str) -> None:
    links = {tag: excel_links(get(f"{CNMV_PAGE}&tipo={code}-{period}").decode("utf-8", "replace"))
             for tag, code in PAGES.items()}
    if not links["pyl"] or not links["ind"]:
        raise SystemExit(f"{period}: CNMV lists no Excel files yet for the P&L or the individual accounts")
    pdir = RAW_DIR / period
    pdir.mkdir(parents=True, exist_ok=True)
    for tag, urls in links.items():
        (pdir / f"{tag}_links.txt").write_text("\n".join(urls))
        for i, url in enumerate(urls):
            dest = pdir / f"{tag}_{i}.xls"
            if dest.exists() and dest.stat().st_size:
                continue
            body = get(url)
            if body[:2] != b"PK" and body[:4] != b"\xd0\xcf\x11\xe0":
                raise SystemExit(f"{period}/{tag}_{i}: the server did not return a workbook")
            dest.write_bytes(body)
        print(f"  {period}/{tag}: {len(urls)} files" + ("" if urls else "  (none published)"))


def main():
    periods = sys.argv[1:]
    if not periods:
        latest = discover_periods()[-1]
        periods = [p for p in cnmv_published() if p > latest]
        if not periods:
            print(f"Nothing new: the cache and CNMV both end at {latest}")
    for p in periods:
        print(f"[{p}]")
        fetch_period(p)


if __name__ == "__main__":
    main()
