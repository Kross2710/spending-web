import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

import main


class BudgetApiTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        patcher = patch.object(main, 'BUDGET_FILE', Path(self.tmp.name) / 'budget.json')
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_get_returns_null_when_unset(self):
        res = asyncio.run(main.api_budget())
        self.assertEqual(json.loads(res.body), {'budget': None})

    def test_post_rejects_invalid_budgets(self):
        for value in (1.9, True, 'abc', None, -5, 0):
            with self.subTest(value=value):
                with self.assertRaises(HTTPException) as ctx:
                    asyncio.run(main.api_budget_set({'budget': value}))
                self.assertEqual(ctx.exception.status_code, 400)

    def test_post_then_get_roundtrip(self):
        res = asyncio.run(main.api_budget_set({'budget': 15000000}))
        self.assertEqual(json.loads(res.body), {'ok': True})
        self.assertEqual(json.loads(main.BUDGET_FILE.read_text(encoding='utf-8')), {'budget': 15000000})
        res = asyncio.run(main.api_budget())
        self.assertEqual(json.loads(res.body), {'budget': 15000000})

    def test_get_ignores_corrupt_file(self):
        main.BUDGET_FILE.write_text('not json', encoding='utf-8')
        res = asyncio.run(main.api_budget())
        self.assertEqual(json.loads(res.body), {'budget': None})


if __name__ == '__main__':
    unittest.main()