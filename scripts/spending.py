#!/usr/bin/env python3
"""
Spending tracker — scans Gmail (via himalaya IMAP) for daily transactions,
stores them in a CSV ledger, and generates monthly reports.

Subcommands:
  search <YYYY-MM-DD>
       JSON list of candidate envelopes for that calendar day (new only,
       deduped by message-id across All Mail / Spam / Bin).
  body <envelope-id>
       Plain-text body (+ subject) of one candidate, for amount extraction.
  append <date> <merchant> <amount> <currency> <category> <source>
       Append one transaction to the ledger (deduped by date+merchant+amount+cur).
  summary <YYYY-MM-DD>
       Brief one-line-per-transaction summary for a day.
  report <YYYY> <MM>
       Generate a monthly report markdown file (also printed to stdout).

Data lives under ~/.hermes/data/spending/ (ledger.csv + reports/YYYY-MM.md).
"""
import csv
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from html import unescape
from zoneinfo import ZoneInfo

# Target timezone for "which calendar day" a transaction belongs to.
# All of the user's spending is in Vietnam, so default to Asia/Ho_Chi_Minh.
# Override with env SPENDING_TZ (e.g. Australia/Sydney) if needed.
TARGET_TZ = ZoneInfo(os.environ.get("SPENDING_TZ", "Asia/Ho_Chi_Minh"))


def parse_dt(iso):
    """Parse an ISO-8601 timestamp (with Z or offset) into an aware datetime."""
    s = (iso or "").strip()
    if not s:
        return None
    s = s.replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def local_date(iso):
    """The transaction's date in the target timezone."""
    dt = parse_dt(iso)
    return dt.astimezone(TARGET_TZ).strftime("%Y-%m-%d") if dt else ""


def local_dt(iso):
    dt = parse_dt(iso)
    return dt.astimezone(TARGET_TZ) if dt else None

HOME = os.path.expanduser("~")
DATA = os.environ.get("SPENDING_DATA_DIR", os.path.join(HOME, ".hermes", "data", "spending"))
LEDGER = os.path.join(DATA, "ledger.csv")
REPORTS = os.path.join(DATA, "reports")

COLUMNS = ["date", "merchant", "amount", "currency", "category", "source", "bank", "type", "ref"]

# Keywords that mark an email as a spending / transaction notice.
# Gmail's `or` chain is unreliable with long clause lists (it silently drops
# clauses), so keep it short and verified. Quoted subject terms only.
TEXT_QUERY = (
    'subject "thông báo" or subject "thẻ" or subject "gao dịch" '
    'or subject "chi tiêu" or subject "thanh toán" or subject "MB Bank"'
)

MAILBOXES = ["[Gmail]/All Mail", "[Gmail]/Spam", "[Gmail]/Bin"]

MONTH_NAMES = {
    1: "tháng 1", 2: "tháng 2", 3: "tháng 3", 4: "tháng 4",
    5: "tháng 5", 6: "tháng 6", 7: "tháng 7", 8: "tháng 8",
    9: "tháng 9", 10: "tháng 10", 11: "tháng 11", 12: "tháng 12",
}


def run_himalaya(args):
    r = subprocess.run(["himalaya", "--json"] + args,
                       capture_output=True, text=True)
    if r.returncode != 0:
        return []
    try:
        data = json.loads(r.stdout)
    except Exception:
        return []
    return data.get("envelopes", []) if isinstance(data, dict) else data


def ensure_dirs():
    os.makedirs(DATA, exist_ok=True)
    os.makedirs(REPORTS, exist_ok=True)
    if not os.path.exists(LEDGER):
        with open(LEDGER, "w", newline="") as f:
            csv.writer(f).writerow(COLUMNS)


def load_rows(ledger_path=None):
    ensure_dirs()
    ledger = ledger_path or LEDGER
    if not os.path.exists(ledger):
        return []
    with open(ledger, newline="") as f:
        return list(csv.DictReader(f))


def is_float(x):
    try:
        float(x)
        return True
    except (TypeError, ValueError):
        return False


def amount_of(x):
    return float(x) if is_float(x) else 0.0


def norm_merchant(m):
    """Normalize a merchant name for dedup: lowercase, drop punctuation like
    '*', '.', ',', '/', '-', keep letters/digits/spaces. So 'Grab*' and
    'Grab' both become 'grab'."""
    s = re.sub(r"[*./,\-()&]+", " ", m or "")
    return re.sub(r"\s+", " ", s).strip().lower() or "?"


def html_to_text(html):
    if not html:
        return ""
    html = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", html)
    html = re.sub(r"(?i)<(br|/p|/div|/li|/tr|hr)>", "\n", html)
    text = re.sub(r"(?s)<[^>]+>", " ", html)
    text = unescape(text)
    text = re.sub(r"[ \t\u00a0]+", " ", text)
    text = re.sub(r"\n[ \t]*\n[ \t]*\n+", "\n\n", text)
    return text.strip()


def cmd_search(date_str):
    """Candidates whose transaction date == date_str in the target timezone.

    Uses a generous 'after' bound (host TZ) just as a recency filter, then
    keeps only emails whose timestamp converts to date_str in TARGET_TZ.
    """
    seen, cands = set(), []
    since = (parse_dt(date_str) or datetime.now(TARGET_TZ)).replace(
        day=1) - timedelta(days=2)
    since_str = since.strftime("%Y-%m-%d")
    for mb in MAILBOXES:
        q = f"(({TEXT_QUERY}) and after {since_str})"
        for e in run_himalaya(["envelope", "search", "-m", mb, q]):
            mid = e.get("message-id") or e.get("id")
            if mid in seen:
                continue
            if local_date(e.get("date")) != date_str:
                continue
            seen.add(mid)
            frm = (e.get("from") or [{}])[0]
            cands.append({
                "id": e.get("id"),
                "mailbox": mb,
                "message_id": mid,
                "subject": e.get("subject", ""),
                "from_name": frm.get("name") or frm.get("email") or "",
                "from_email": frm.get("email") or "",
                "date": local_date(e.get("date")),
                "iso_date": e.get("date"),
            })
    print(json.dumps(cands, ensure_ascii=False, indent=2))


def cmd_body(arg, mailbox=None):
    mb = mailbox or "[Gmail]/All Mail"
    r = subprocess.run(
        ["himalaya", "--json", "message", "read", "-m", mb, arg],
        capture_output=True, text=True)
    if r.returncode != 0:
        print(f"ERROR: {r.stderr[:300]}")
        return
    msg = json.loads(r.stdout)
    parts = msg.get("parts") or []

    text_parts, html_parts = [], []

    def walk(node):
        if not isinstance(node, dict):
            return
        if "body" in node and isinstance(node["body"], dict):
            node = node["body"]
        if isinstance(node.get("Text"), str):
            text_parts.append(node["Text"])
        if isinstance(node.get("Html"), str):
            html_parts.append(node["Html"])
        for idx in node.get("Multipart", []) or []:
            try:
                walk(parts[idx])
            except Exception:
                pass

    for p in msg.get("parts") or []:
        walk(p)
    text = "\n".join(text_parts).strip()
    if not text and html_parts:
        text = html_to_text(" ".join(html_parts))
    subject = ""
    for p in msg.get("parts") or []:
        for h in (p.get("headers") or []):
            if isinstance(h, dict) and str(h.get("name", "")).lower() == "subject":
                v = h.get("value")
                if isinstance(v, dict):
                    subject = v.get("Text", "")
                break
    sender = ""
    for p in msg.get("parts") or []:
        for h in (p.get("headers") or []):
            if isinstance(h, dict) and str(h.get("name", "")).lower() == "from":
                v = h.get("value")
                if isinstance(v, dict):
                    sender = v.get("Text", "")
                break
    print(f"SUBJECT: {subject}")
    print(f"FROM: {sender}")
    print("BODY_START")
    print(text[:5000])
    print("BODY_END")


def _row_key(r):
    return (r["date"], norm_merchant(r["merchant"]),
            str(r["amount"]).strip(), r["currency"].strip().upper())


def cmd_append(date_str, merchant, amount, currency="AUD",
               category="Khác", source="", ledger_path=None, bank="MBB"):
    ledger = ledger_path or LEDGER
    rows = load_rows(ledger)
    key = (date_str, norm_merchant(merchant), str(amount).strip(),
           currency.strip().upper())
    for r in rows:
        if _row_key(r) == key:
            print(json.dumps({"status": "duplicate", "row": r}))
            return
    rows.append({"date": date_str, "merchant": merchant.strip(),
                 "amount": str(amount), "currency": currency.strip().upper(),
                 "category": category, "source": source, "bank": bank})
    with open(ledger, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(rows)
    print(json.dumps({"status": "appended", "row": rows[-1]}))


def cmd_summary(date_str):
    rows = [r for r in load_rows() if r["date"] == date_str]
    curs = {}
    for r in rows:
        curs[r["currency"]] = curs.get(r["currency"], 0.0) + amount_of(r["amount"])
    print(f"Ngày {date_str}: {len(rows)} giao dịch")
    for cur, tot in curs.items():
        print(f"  Tổng ({cur}): {tot:,.2f}")
    for r in rows:
        print(f"  - {r['merchant']}: {r['amount']} {r['currency']} "
              f"[{r['category']}]")


def cmd_update(date_str, merchant, category):
    """Update the category of the matching transaction(s) (by date + normalized
    merchant name)."""
    rows = load_rows()
    updated = 0
    for r in rows:
        if r["date"] == date_str and norm_merchant(r["merchant"]) == norm_merchant(merchant):
            r["category"] = category
            updated += 1
    if updated == 0:
        print(f"No matching transaction for {date_str} {merchant}")
        return 1
    with open(LEDGER, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(rows)
    print(f"Updated {updated} transaction(s) -> category '{category}'")
    return 0


def cmd_report(year, month):
    # The dashboard repo owns the shared thu–chi report renderer.
    sys.path.insert(0, os.path.join(HOME, "spending-web"))
    from monthly import write_report
    prefix = f"{int(year):04d}-{int(month):02d}"
    text = write_report(DATA, prefix)
    print(f"# (report written to {os.path.join(DATA, 'reports', prefix + '.md')})\n")
    print(text)


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    cmd = sys.argv[1]
    if cmd == "search":
        cmd_search(sys.argv[2])
    elif cmd == "body":
        cmd_body(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
    elif cmd == "append":
        rest = sys.argv[2:]
        ledger_override = None
        if "--ledger" in rest:
            i = rest.index("--ledger")
            ledger_override = rest[i + 1]
            rest = rest[:i] + rest[i + 2:]
        cmd_append(rest[0], rest[1], rest[2],
                   rest[3] if len(rest) > 3 else "AUD",
                   rest[4] if len(rest) > 4 else "Khác",
                   rest[5] if len(rest) > 5 else "",
                   ledger_override,
                   rest[6] if len(rest) > 6 else "MBB")
    elif cmd == "summary":
        cmd_summary(sys.argv[2])
    elif cmd == "update":
        cmd_update(sys.argv[2], sys.argv[3], sys.argv[4])
    elif cmd == "report":
        cmd_report(sys.argv[2], sys.argv[3])
    else:
        print(f"Unknown command: {cmd}")
        sys.exit(1)


if __name__ == "__main__":
    main()
