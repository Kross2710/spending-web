#!/usr/bin/env python3
"""Spending dashboard — a small FastAPI web app that reads the spending ledger.

Data source: ~/.hermes/data/spending/ledger.csv (single source of truth,
written by the daily MBB email-scan cron and merged VietinBank rows).
"""
import math

import ledger
import json
import os
import re
from pathlib import Path

# Matches DD-MM-YYYY (e.g. "28-11-2026") so we can normalise to YYYY-MM-DD.
_DDMMYYYY = re.compile(r"^(\d{2})-(\d{2})-(\d{4})$")


def _normalize_date(value: str) -> str:
    """Return the date as YYYY-MM-DD, converting DD-MM-YYYY if needed."""
    d = (value or "").strip()
    m = _DDMMYYYY.match(d)
    if m and int(m.group(1)) <= 31 and int(m.group(2)) <= 12:
        return f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
    return d

from fastapi import FastAPI
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = "/home/kross/.hermes/data/spending"
LEDGER = os.path.join(DATA_DIR, "ledger.csv")


def load_ledger():
    out = []
    for r in ledger.read(LEDGER):
        if r['type'] == 'excluded':
            continue
        try:
            amount = float((r.get("amount") or "0").replace(",", ""))
        except ValueError:
            continue
        if not math.isfinite(amount):
            continue
        out.append(
            {
                "date": _normalize_date(r.get("date")),
                "merchant": (r.get("merchant") or "").strip(),
                "amount": amount,
                "currency": (r.get("currency") or "").strip().upper(),
                "category": (r.get("category") or "Khác").strip(),
                "bank": (r.get("bank") or "MBB").strip(),
                "type": r['type'],
                "ref": r['ref'] if r['type'] == 'pending' else '',
            }
        )
    return out


app = FastAPI(title="Spending Dashboard")
app.mount("/static", StaticFiles(directory=str(BASE_DIR / "static")), name="static")


@app.get("/", response_class=HTMLResponse)
async def index():
    template = (BASE_DIR / "templates" / "index.html").read_text(encoding="utf-8")
    # Cache-bust asset URLs so browsers never run stale JS/CSS after a redeploy.
    v = str(max((BASE_DIR / "static" / f).stat().st_mtime for f in ("app.js", "style.css")))
    template = template.replace("/static/style.css", f"/static/style.css?v={v}")
    template = template.replace("/static/app.js", f"/static/app.js?v={v}")
    return HTMLResponse(template, headers={"Cache-Control": "no-store"})


@app.get("/api/ledger")
async def api_ledger():
    return JSONResponse(content=load_ledger(), headers={'Cache-Control': 'no-store'})


@app.get('/api/income-coverage')
async def api_income_coverage():
    try:
        data = json.loads((Path(DATA_DIR) / 'income-coverage.json').read_text(encoding='utf-8'))
        months = data.get('months', {})
        if not isinstance(months, dict):
            months = {}
    except (OSError, ValueError, AttributeError):
        months = {}
    result = {m: status for m, status in months.items()
              if re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])', m)
              and status in ('observed', 'partial', 'unknown')}
    return JSONResponse({'months': result}, headers={'Cache-Control': 'no-store'})
