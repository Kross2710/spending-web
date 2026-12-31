import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

import ledger
import main

HEADER = 'date,merchant,amount,currency,category,source,bank,type,ref\n'


def row(date, merchant, amount, category, bank='MBB', type='spend', ref=''):
    return f'{date},{merchant},{amount},VND,{category},test,{bank},{type},{ref}\n'


class WriteAPITest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / 'ledger.csv'
        patcher = patch.object(main, 'LEDGER', str(self.path))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.tmp.cleanup)

    def test_assign_attributes_recipient_bucket_rows_only(self):
        self.path.write_text(
            HEADER
            + row('2026-11-01', 'LINH', '15000', 'Chuyển khoản chung')
            + row('2026-11-02', 'LINH', '20000', 'Chuyển khoản chung')
            + row('2026-11-03', 'TRUNG', '50000', 'Ăn uống')
            + row('2026-11-04', 'LINH', '30000', 'Chuyển khoản chung', bank='VietinBank')
            + row('2026-11-05', 'LINH', '90000', 'Chuyển khoản chung', type='excluded'),
            encoding='utf-8')
        result = asyncio.run(main.api_assign({'merchant': 'LINH', 'bank': 'MBB', 'category': 'Ăn uống'}))
        self.assertEqual(result, {'updated': 2})
        rows = {(r['date'], r['bank'], r['type']): r['category'] for r in main.load_ledger()}
        self.assertEqual(rows[('2026-11-01', 'MBB', 'spend')], 'Ăn uống')
        self.assertEqual(rows[('2026-11-02', 'MBB', 'spend')], 'Ăn uống')
        self.assertEqual(rows[('2026-11-03', 'MBB', 'spend')], 'Ăn uống')
        # Rows on another bank keep their old value; excluded rows are hidden from load_ledger.
        self.assertEqual(rows[('2026-11-04', 'VietinBank', 'spend')], 'Chuyển khoản chung')
        self.assertNotIn(('2026-11-05', 'MBB', 'excluded'), rows)
        self.assertIn('2026-11-05,LINH,90000,VND,Chuyển khoản chung,test,MBB,excluded,',
                      self.path.read_text(encoding='utf-8'))
        self.assertTrue(list(self.path.parent.glob('ledger.csv.bak-web-*')))

    def test_assign_rejects_unknown_category(self):
        self.path.write_text(
            HEADER + row('2026-11-01', 'LINH', '15000', 'Chuyển khoản chung'),
            encoding='utf-8')
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(main.api_assign({'merchant': 'LINH', 'bank': 'MBB', 'category': 'Category mới'}))
        self.assertEqual(ctx.exception.status_code, 400)

    def test_exclude_and_restore_roundtrip(self):
        self.path.write_text(
            HEADER
            + row('2026-11-01', 'DUP', '7000', 'Chuyển khoản chung')
            + row('2026-11-02', 'OTHER', '1000', 'Ăn uống'),
            encoding='utf-8')
        payload = {'date': '2026-11-01', 'merchant': 'DUP', 'bank': 'MBB', 'amount': 7000.0}
        self.assertEqual(asyncio.run(main.api_exclude(payload)), {'updated': 1})
        self.assertEqual([r['merchant'] for r in main.load_ledger()], ['OTHER'])
        self.assertIn('2026-11-01,DUP,7000,VND,Chuyển khoản chung,test,MBB,excluded,',
                      self.path.read_text(encoding='utf-8'))
        self.assertEqual(asyncio.run(main.api_restore(payload)), {'updated': 1})
        self.assertIn('2026-11-01,DUP,7000,VND,Chuyển khoản chung,test,MBB,spend,',
                      self.path.read_text(encoding='utf-8'))

    def test_toggle_requires_full_identity(self):
        self.path.write_text(HEADER, encoding='utf-8')
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(main.api_exclude({'merchant': 'DUP'}))
        self.assertEqual(ctx.exception.status_code, 400)

    def test_add_with_string_path_snapshots_under_lock(self):
        # Production calls ledger.add with a str path (main.LEDGER); the
        # pre-write snapshot must happen inside locked(), not before it.
        self.path.write_text(HEADER + row('2026-11-01', 'OLD', '1000', 'Ăn uống'),
                             encoding='utf-8')
        added = ledger.add(str(self.path), 'QA ADD', 1500, '2026-11-06', 'Ăn uống', 'MBB')
        self.assertEqual(added['merchant'], 'QA ADD')
        self.assertEqual([r['merchant'] for r in ledger.read(self.path)], ['OLD', 'QA ADD'])
        backup = list(self.path.parent.glob('ledger.csv.bak-web-*'))
        self.assertEqual(len(backup), 1)
        self.assertIn('OLD,1000', backup[0].read_text(encoding='utf-8'))


if __name__ == '__main__':
    unittest.main()