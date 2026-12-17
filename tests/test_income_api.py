import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import main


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

    def test_missing_coverage_does_not_imply_zero(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(main, 'DATA_DIR', directory):
                res = asyncio.run(main.api_income_coverage())
            self.assertEqual(json.loads(res.body), {'months': {}})

    def test_review_pending_resolves_by_ref(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'ledger.csv'
            path.write_text('date,merchant,amount,currency,category,source,bank,type,ref\n'
                            '2026-10-01,Example,100,VND,Other,PRIVATE,MBB,pending,id-1\n', encoding='utf-8')
            with patch.object(main, 'LEDGER', str(path)):
                res = asyncio.run(main.api_review_pending({'ref': 'id-1', 'kind': 'income'}))
                self.assertEqual(json.loads(res.body), {'ok': True, 'month': '2026-10'})
                self.assertEqual([r['type'] for r in main.load_ledger()], ['income'])

    def test_review_pending_rejects_bad_input(self):
        from fastapi import HTTPException
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'ledger.csv'
            path.write_text('date,merchant,amount,currency,category,source,bank,type,ref\n'
                            '2026-10-01,Example,100,VND,Other,PRIVATE,MBB,pending,id-1\n', encoding='utf-8')
            with patch.object(main, 'LEDGER', str(path)):
                with self.assertRaises(HTTPException) as ctx:
                    asyncio.run(main.api_review_pending({'ref': 'id-1', 'kind': 'spend'}))
                self.assertEqual(ctx.exception.status_code, 400)
                with self.assertRaises(HTTPException) as ctx:
                    asyncio.run(main.api_review_pending({'ref': 'nope', 'kind': 'income'}))
                self.assertEqual(ctx.exception.status_code, 404)
