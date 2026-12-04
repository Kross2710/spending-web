import csv
import tempfile
import unittest
from pathlib import Path

import ledger


class LedgerTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'ledger.csv'
        self.path.write_text('date,merchant,amount,currency,category,source,bank\n2026-10-01,Example,100,VND,Food,legacy,MBB\n', encoding='utf-8')

    def entry(self, ref, kind='income'):
        return dict(date='2026-10-01', merchant='Example', amount='100', currency='VND', category='Other', source='mail', bank='MBB', type=kind, ref=ref)

    def test_preserve_legacy_and_deduplicate_by_reference_not_amount(self):
        self.assertTrue(ledger.append(self.path, self.entry('x')))
        self.assertTrue(ledger.append(self.path, self.entry('y')))
        self.assertFalse(ledger.append(self.path, self.entry('x')))
        rows = ledger.read(self.path)
        self.assertEqual([r['type'] for r in rows], ['spend', 'income', 'income'])
        self.assertEqual(rows[0]['source'], 'legacy')
        with self.path.open(encoding='utf-8') as stream:
            self.assertEqual(next(csv.DictReader(stream))['type'], 'spend')

    def test_review_changes_pending_once_and_rescan_does_not_reset(self):
        ledger.append(self.path, self.entry('review', 'pending'))
        self.assertEqual(ledger.review(self.path, 'review', 'repayment'), '2026-10')
        self.assertFalse(ledger.append(self.path, self.entry('review', 'pending')))
        with self.assertRaises(ValueError):
            ledger.review(self.path, 'review', 'income')
        self.assertEqual(ledger.read(self.path)[-1]['type'], 'repayment')

    def test_incoming_requires_reference_and_positive_vnd(self):
        for change in ({'ref': ''}, {'currency': 'AUD'}, {'amount': 'NaN'}, {'amount': '-1'}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                ledger.append(self.path, self.entry('x') | change)
        self.assertEqual(len(ledger.read(self.path)), 1)
