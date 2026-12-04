import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import main
from starlette.requests import Request
from fastapi import HTTPException


class IncomeAPITest(unittest.TestCase):
    def test_ledger_classifications_and_no_evidence_disclosure(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'ledger.csv'
            path.write_text('date,merchant,amount,currency,category,source,bank,type,ref\n2026-10-01,Example,100,VND,Other,PRIVATE,MBB,pending,id-1\n2026-10-01,Example,100,VND,Other,PRIVATE,MBB,excluded,id-2\n', encoding='utf-8')
            with patch.object(main, 'LEDGER', str(path)):
                rows = main.load_ledger()
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]['type'], 'pending')
            self.assertEqual(rows[0]['ref'], 'id-1')
            self.assertNotIn('PRIVATE', repr(rows))

    def test_coverage_requires_auth(self):
        req = Request({'type': 'http', 'headers': []})
        with self.assertRaises(HTTPException) as error:
            asyncio.run(main.api_income_coverage(req))
        self.assertEqual(error.exception.status_code, 401)

    def test_missing_coverage_does_not_imply_zero(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(main, 'DATA_DIR', directory), patch.object(main, 'check_auth'):
                res = asyncio.run(main.api_income_coverage(None))
            self.assertEqual(json.loads(res.body), {'months': {}})
