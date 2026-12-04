# Spending dashboard

The dashboard reads the local `ledger.csv`; coverages are optional month-level observations from `income-coverage.json`. The existing seven-column CSV is read as spending without a migration. New rows can specify `type` (`spend`, `income`, `refund`, `repayment`, `pending`, `excluded`) and `ref`. The storage layer deduplicates MB credits by stable bank reference and preserves review decisions on replay. Income and its comparison are MB/VND only. Unknown and partial data are observations, never a statement balance or proof of zero income.

## Operational gate

Do not run `ledger.migrate`, insert actual income, or enable automatic import until all live ledger writers use the shared locking and schema. Keep `spending_merge.py` out of the live path. The first email probe did not verify a usable external-credit template. An unsigned amount, a deposit notice, or successful outgoing-transfer wording does not prove incoming income. Keep historical coverage unknown until there is supporting evidence. No credentials, email samples, or live ledger files belong in Git.

## Checks

Run with the service's Python environment (FastAPI required) and with Node.js:

```sh
python -m unittest discover -s tests -p 'test_*.py'
node --test tests/frontend.test.cjs tests/frontend-headless.cjs
```
