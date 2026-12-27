# Spending Dashboard

Personal spending dashboard over a CSV ledger. Dark-first Linear/Vercel-style UI
(Vietnamese labels), mobile bottom-dock navigation, light/dark toggle.

- **Web UI** (`/`): KPI cards, category / monthly-trend / cumulative charts, top
  recipients, sortable paginated transactions table with inline category reassign
  and exclude, quick-add modal.
- **`/dashboard`**: month-over-month comparison with pending-income awareness.
- **`/transfers`**: per-recipient attribution for shared transfers.
- **`scripts/spending.py`** (optional): scans bank-transaction emails from Gmail
  via [himalaya](https://himalaya.github.io) into the ledger.

## Quick start

Requires Python ≥ 3.11 with FastAPI + uvicorn. Node.js is only needed to rebuild
the CSS after UI changes.

```sh
git clone https://github.com/<you>/spending-web && cd spending-web
python3 -m venv .venv
.venv/bin/pip install fastapi uvicorn

export SPENDING_DATA_DIR="$HOME/.local/share/spending"   # where ledger.csv lives
mkdir -p "$SPENDING_DATA_DIR"

.venv/bin/uvicorn main:app --host 127.0.0.1 --port 8081
```

Open http://127.0.0.1:8081. `SPENDING_DATA_DIR` defaults to
`~/.hermes/data/spending` when unset.

Rebuild CSS after editing `static/tailwind-input.css`:

```sh
npx @tailwindcss/cli -i static/tailwind-input.css -o static/style.css
```

### Run as a service (optional)

```ini
# ~/.config/systemd/user/spending-web.service
[Unit]
Description=Spending dashboard
After=network.target

[Service]
WorkingDirectory=%h/spending-web
Environment=SPENDING_DATA_DIR=%h/.local/share/spending
ExecStart=%h/spending-web/.venv/bin/uvicorn main:app --host 127.0.0.1 --port 8081
Restart=on-failure

[Install]
WantedBy=default.target
```

### Reach it from other devices — Tailscale only

```sh
tailscale serve --bg 8081
```

**The app has no authentication.** Bind it to loopback and expose it only over
your tailnet (or LAN). Never expose it to the public internet.

## Data

`ledger.csv` columns: `date,merchant,amount,currency,category,bank,type`
(optional `ref`, `source`). `type` is one of `spend`, `income`, `refund`,
`repayment`, `pending`, `excluded`. MB credit rows are deduplicated by stable
bank reference; review decisions survive replays. Unknown or partial data stays
an observation, never a claimed balance.

Add rows from the UI quick-add modal or `POST /api/add`
(`{merchant, amount, date, category?, bank?}` — validated, snapshot taken).

### Gmail scanner (optional)

`scripts/spending.py` reads bank-transaction email through himalaya IMAP:

- configure himalaya for **your own** Gmail account;
- `search <YYYY-MM-DD>` lists candidate envelopes, `append …` writes a row,
  `report <YYYY> <MM>` writes a monthly report;
- schedule it daily with cron; honours `SPENDING_DATA_DIR` and `SPENDING_TZ`.

Scanning is best-effort: unverified amounts land as `pending` for human review —
the tool never auto-books income.

## Tests

```sh
.venv/bin/python -m unittest discover -s tests -p 'test_*.py'
node --test tests/frontend.test.cjs          # VM harness, no browser needed
node --test tests/frontend-headless.cjs      # optional; needs headless Firefox
```

## Security

- No auth, single-user: run one personal instance per person, tailnet-only.
- Never commit the data directory, ledger CSVs, backups, or credentials.

## License

MIT — see [LICENSE](LICENSE).