#!/usr/bin/env python3
"""
Is there a quarter on the Banco de España or CNMV websites that the dashboard
does not show yet? Compares both sites with src/data/*.json and prints what to run.

Exit code: 0 = up to date, 1 = new data published, 2 = a site could not be checked.
Standard library + curl only.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "src" / "data"
BDE_FILE = "https://www.bde.es/app/sif/documentosAsociaciones/periodos/{p}/{code}/{code}_{p}.xls"
BDE_CODES = ("2701", "2702", "2703", "4701", "4702")
CNMV_PAGE = "https://www.cnmv.es/portal/publicaciones/ConsultasEstadisticas?id=ESI"


def get(url: str) -> bytes:
    """Fetch with curl, which verifies CNMV's certificate chain where Python's CA bundle fails."""
    r = subprocess.run(["curl", "-fsSL", "--retry", "2", "-m", "60", "-A", "Mozilla/5.0", url],
                       capture_output=True)
    if r.returncode:
        raise ConnectionError(f"{url}: {r.stderr.decode(errors='replace').strip()}")
    return r.stdout


def cnmv_published() -> list[str]:
    """Quarter-ends in the period selector of CNMV's ESI statistics page. The page needs
    a period in its address; any one works, and the selector always lists them all."""
    html = get(f"{CNMV_PAGE}&tipo=E01-{shown('esi_quarterly.json')}").decode("utf-8", "replace")
    found = sorted(set(re.findall(r'<option[^>]*value="(20\d\d(?:03|06|09|12))"', html)))
    if not found:
        raise ConnectionError("CNMV page has no period selector: its layout may have changed")
    return found


def bde_published(period: str) -> bool:
    """True once all five statements exist for `period` (they appear together)."""
    for code in BDE_CODES:
        r = subprocess.run(["curl", "-sSL", "-m", "60", "-A", "Mozilla/5.0", "-o", "/dev/null", "-w", "%{http_code}",
                            BDE_FILE.format(p=period, code=code)], capture_output=True, text=True)
        if r.returncode or r.stdout not in ("200", "404"):
            raise ConnectionError(f"BdE {code}_{period}: HTTP {r.stdout or '?'} {r.stderr.strip()}")
        if r.stdout == "404":
            return False
    return True


def shown(name: str) -> str:
    """Latest quarter in a dataset, as YYYYMM."""
    year, q = json.loads((DATA / name).read_text())["quarters"][-1].split("-Q")
    return f"{year}{int(q) * 3:02d}"


def following(p: str) -> str:
    y, m = int(p[:4]), int(p[4:])
    return f"{y + 1}03" if m == 12 else f"{y}{m + 3:02d}"


def main() -> int:
    new, failed = False, False

    have = shown("quarterly.json")
    try:
        nxt = following(have)
        if bde_published(nxt):
            new = True
            print(f"BdE:  NEW {nxt} (dashboard ends at {have}). Download {', '.join(BDE_CODES)} into "
                  "'Financial data', then run extract_bde.py and check_ci.py")
        else:
            print(f"BdE:  up to date at {have}")
    except ConnectionError as e:
        failed = True
        print(f"BdE:  could not check. {e}")

    have = shown("esi_quarterly.json")
    try:
        later = [p for p in cnmv_published() if p > have]
        if later:
            new = True
            print(f"CNMV: NEW {', '.join(later)} (dashboard ends at {have}). Run fetch_cnmv.py, then extract_cnmv.py")
        else:
            print(f"CNMV: up to date at {have}")
    except ConnectionError as e:
        failed = True
        print(f"CNMV: could not check. {e}")

    return 1 if new else 2 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
