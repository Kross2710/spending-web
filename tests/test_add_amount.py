import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

import main


class AddAmountValidationTest(unittest.TestCase):
    """POST /api/add must reject amounts that are not whole positive VND."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / 'ledger.csv'
        patcher = patch.object(main, 'LEDGER', str(self.path))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.tmp.cleanup)
        self.path.write_text(
            'date,merchant,amount,currency,category,source,bank,type,ref\n',
            encoding='utf-8')

    def payload(self, amount):
        return {'merchant': 'X', 'category': 'Ăn uống', 'bank': 'MBB',
                'date': '2026-11-06', 'amount': amount}

    def test_rejects_float_amount(self):
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(main.api_add(self.payload(1.9)))
        self.assertEqual(ctx.exception.status_code, 400)

    def test_rejects_bool_garbage_and_non_positive(self):
        for bad in (True, 'abc', None, -5, 0):
            with self.subTest(amount=bad):
                with self.assertRaises(HTTPException):
                    asyncio.run(main.api_add(self.payload(bad)))

    def test_accepts_whole_amount(self):
        result = asyncio.run(main.api_add(self.payload(1500)))
        self.assertEqual(json.loads(result.body), {'ok': True})
        self.assertIn('X,1500,VND,Ăn uống', self.path.read_text(encoding='utf-8'))


if __name__ == '__main__':
    unittest.main()