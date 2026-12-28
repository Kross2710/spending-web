# AGENTS.md

Spending dashboard: a personal FastAPI app over a CSV ledger, with a web UI (Vietnamese labels) and an optional Gmail scanner. These rules apply to every issue, pull request and agent working on this repo, whether a person or an agent writes the text.

## Repo map

- `main.py` — FastAPI app and routes.
- `templates/`, `static/` — web UI; Tailwind, rebuild the CSS with `npm` after UI changes.
- `ledger.py`, `monthly.py` — ledger parsing and monthly aggregation.
- `scripts/spending.py` — optional: scans bank-transaction emails from Gmail into the ledger.
- `tests/` — Python tests; run with pytest.

## Rules for issues and pull requests

- The title must start with its area: `[UI]`, `[Server]`, `[Ledger]`, `[Scanner]`, `[Docs]` or `[Other]`. CI fails anything else.
- Search open and closed issues and PRs first; add new evidence to an existing thread instead of opening a duplicate. Do not resubmit a declined proposal under a different title.
- One problem per PR. Keep unrelated formatting, cleanup and dependency changes out of it.
- Bug reports: the smallest reproduction steps, expected vs actual behavior, environment, and the exact error. State whether you reproduced it yourself; label a finding based only on reading code as **unconfirmed static analysis**. Never invent steps, errors or severity.
- PR validation: list the exact commands you ran, on what revision, and the observed result. Keep **Passed**, **Failed** and **Not run** apart. A command you suggest running is not evidence that it passed; never claim a check you did not run.
- Issue and PR text in English.