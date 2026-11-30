#!/usr/bin/env python3
"""Spending dashboard — a small FastAPI web app that reads the spending ledger.

Data source: ~/.hermes/data/spending/ledger.csv (single source of truth,
written by the daily MBB email-scan cron and merged VietinBank rows).

Auth: HTTP Basic Auth (username + password stored in auth.json as an scrypt hash).
"""
import base64
import csv
import hashlib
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

from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = "/home/kross/.hermes/data/spending"
LEDGER = os.path.join(DATA_DIR, "ledger.csv")
AUTH_FILE = BASE_DIR / "auth.json"


def _load_auth():
    with open(AUTH_FILE, encoding="utf-8") as f:
        return json.load(f)


def check_auth(request: Request):
    """Verify HTTP Basic Auth; raise 401 if missing/invalid."""
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Basic "):
        raise HTTPException(
            status_code=401,
            headers={"WWW-Authenticate": 'Basic realm="spending"'},
        )
    try:
        decoded = base64.b64decode(auth[6:]).decode()
        username, password = decoded.split(":", 1)
    except Exception:
        raise HTTPException(
            status_code=401,
            headers={"WWW-Authenticate": 'Basic realm="spending"'},
        )
    auth_data = _load_auth()
    if not secrets_compare(username, password, auth_data):
        raise HTTPException(
            status_code=401,
            headers={"WWW-Authenticate": 'Basic realm="spending"'},
        )


def secrets_compare(username: str, password: str, auth_data: dict) -> bool:
    if username != auth_data.get("username"):
        return False
    salt = bytes.fromhex(auth_data.get("salt", ""))
    n = int(auth_data.get("n", 2 ** 14))
    pw_hash = hashlib.scrypt(
        password.encode(), salt=salt, n=n, r=8, p=1
    ).hex()
    import secrets

    return secrets.compare_digest(pw_hash, auth_data.get("password_hash", ""))


def load_ledger():
    with open(LEDGER, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    # Normalise numeric fields for the frontend.
    out = []
    for r in rows:
        try:
            amount = float((r.get("amount") or "0").replace(",", ""))
        except ValueError:
            amount = 0.0
        out.append(
            {
                "date": _normalize_date(r.get("date")),
                "merchant": (r.get("merchant") or "").strip(),
                "amount": amount,
                "currency": (r.get("currency") or "").strip().upper(),
                "category": (r.get("category") or "Khác").strip(),
                "bank": (r.get("bank") or "MBB").strip(),
            }
        )
    return out


app = FastAPI(title="Spending Dashboard")
app.mount("/static", StaticFiles(directory=str(BASE_DIR / "static")), name="static")


@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    check_auth(request)
    template = (BASE_DIR / "templates" / "index.html").read_text(encoding="utf-8")
    return HTMLResponse(template)


@app.get("/api/ledger")
async def api_ledger(request: Request):
    check_auth(request)
    return JSONResponse(content=load_ledger())
