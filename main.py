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
from decimal import Decimal, InvalidOperation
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

from fastapi import Body, FastAPI, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent
# Data dir: override with SPENDING_DATA_DIR; default keeps the historical location.
DATA_DIR = os.environ.get("SPENDING_DATA_DIR", os.path.join(str(Path.home()), ".hermes", "data", "spending"))
LEDGER = os.path.join(DATA_DIR, "ledger.csv")
BUDGET_FILE = os.path.join(DATA_DIR, "budget.json")
# The catch-all bucket the /transfers page attributes row by row.
BUCKET = "Chuyển khoản chung"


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


def _render_page(template_name: str, assets: tuple[str, ...]) -> HTMLResponse:
    template = (BASE_DIR / "templates" / template_name).read_text(encoding="utf-8")
    # Cache-bust asset URLs so browsers never run stale JS/CSS after a redeploy.
    v = str(max((BASE_DIR / "static" / name).stat().st_mtime for name in assets))
    for name in assets:
        template = template.replace(f"/static/{name}", f"/static/{name}?v={v}")
    return HTMLResponse(template, headers={"Cache-Control": "no-store"})


@app.get("/", response_class=HTMLResponse)
async def index():
    return _render_page("index.html", ("style.css", "app.js"))


@app.get("/transfers", response_class=HTMLResponse)
async def transfers():
    return _render_page("transfers.html", ("style.css", "transfers.js"))


@app.get("/dashboard", response_class=HTMLResponse)
async def dashboard():
    return _render_page("dashboard.html", ("style.css", "dashboard.js"))


@app.post("/api/assign")
async def api_assign(payload: dict = Body(...)):
    merchant = str(payload.get("merchant") or "").strip()
    bank = str(payload.get("bank") or "").strip()
    category = str(payload.get("category") or "").strip()
    if not merchant or not bank or not category:
        raise HTTPException(status_code=400, detail="merchant, bank and category are required")
    allowed = {row["category"] for row in load_ledger() if row["type"] == "spend"} - {BUCKET}
    if category not in allowed:
        raise HTTPException(status_code=400, detail="Unknown category")
    return {"updated": ledger.assign_category(LEDGER, merchant, bank, category, BUCKET)}


@app.post("/api/exclude")
async def api_exclude(payload: dict = Body(...)):
    return await _toggle_type(payload, True)


@app.post("/api/restore")
async def api_restore(payload: dict = Body(...)):
    return await _toggle_type(payload, False)


@app.post("/api/review-pending")
async def api_review_pending(payload: dict = Body(...)):
    ref = str(payload.get("ref") or "").strip()
    kind = str(payload.get("kind") or "").strip()
    if not ref or kind not in {"income", "refund", "repayment", "excluded"}:
        raise HTTPException(status_code=400, detail="ref and kind (income|refund|repayment|excluded) are required")
    try:
        month = ledger.review(LEDGER, ref, kind)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return JSONResponse({"ok": True, "month": month}, headers={'Cache-Control': 'no-store'})


@app.post("/api/add")
async def api_add(payload: dict = Body(...)):
    merchant = str(payload.get("merchant") or "").strip()
    category = str(payload.get("category") or "").strip()
    bank = str(payload.get("bank") or "").strip()
    date = str(payload.get("date") or "").strip()
    amount = payload.get("amount")
    source = str(payload.get("source") or "").strip()
    if not merchant or not category or not bank:
        raise HTTPException(status_code=400, detail="merchant, category and bank are required")
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])", date):
        raise HTTPException(status_code=400, detail="date must be YYYY-MM-DD")
    try:
        amt = Decimal(str(amount))
    except InvalidOperation:
        raise HTTPException(status_code=400, detail="amount must be a positive integer")
    if not amt.is_finite() or amt <= 0 or amt != amt.to_integral_value():
        raise HTTPException(status_code=400, detail="amount must be a positive integer")
    amount = int(amt)
    try:
        ledger.add(LEDGER, merchant=merchant, amount=amount, row_date=date,
                   category=category, bank=bank, source=source)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return JSONResponse({"ok": True}, headers={'Cache-Control': 'no-store'})


async def _toggle_type(payload: dict, excluded: bool) -> dict:
    merchant = str(payload.get("merchant") or "").strip()
    bank = str(payload.get("bank") or "").strip()
    row_date = str(payload.get("date") or "").strip()
    amount = payload.get("amount")
    if not merchant or not bank or not row_date or amount is None:
        raise HTTPException(status_code=400, detail="date, merchant, bank and amount are required")
    return {"updated": ledger.set_excluded(LEDGER, merchant, bank, row_date, amount, excluded)}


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


@app.get("/api/budget")
async def api_budget():
    try:
        value = json.loads(Path(BUDGET_FILE).read_text(encoding="utf-8")).get("budget")
        if not isinstance(value, (int, float)) or isinstance(value, bool) or value <= 0:
            value = None
    except (OSError, ValueError, AttributeError):
        value = None
    return JSONResponse({"budget": value}, headers={"Cache-Control": "no-store"})


@app.post("/api/budget")
async def api_budget_set(payload: dict = Body(...)):
    amount = payload.get("budget")
    try:
        amt = Decimal(str(amount))
    except InvalidOperation:
        raise HTTPException(status_code=400, detail="budget must be a positive integer")
    if not amt.is_finite() or amt <= 0 or amt != amt.to_integral_value():
        raise HTTPException(status_code=400, detail="budget must be a positive integer")
    path = Path(BUDGET_FILE)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"budget": int(amt)}), encoding="utf-8")
    os.replace(tmp, path)
    return JSONResponse({"ok": True}, headers={"Cache-Control": "no-store"})


@app.get("/{path:path}")
async def not_found_page(path: str):
    if path.startswith("api/") or path.startswith("static/"):
        raise HTTPException(status_code=404, detail="Not Found")
    resp = _render_page("404.html", ("style.css",))
    resp.status_code = 404
    return resp
