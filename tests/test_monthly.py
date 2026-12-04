import unittest

from monthly import render


def transaction(kind, amount, bank='MBB', currency='VND'):
    return dict(type=kind, amount=amount, bank=bank, currency=currency,
                date='2026-10-04', merchant=kind, category='Khác')


class ReportTest(unittest.TestCase):
    def test_mb_difference_excludes_other_banks_refunds_and_pending(self):
        rows = [transaction('spend', '1000'), transaction('spend', '400', 'VietinBank'),
                transaction('spend', '15', currency='AUD'), transaction('income', '3000'),
                transaction('refund', '700'), transaction('repayment', '600'), transaction('pending', '500')]
        report = render('2026-10', rows, 'partial')
        for line in ('Tổng chi (VND): 1,400', 'Tổng chi (AUD): 15', 'Thu thực MB: 3,000 VND',
                     'Chênh lệch MB (VND, phần đã ghi nhận): 2,000', 'Hoàn tiền: 700 VND',
                     'Tiền trả lại: 600 VND', 'Chờ duyệt: 1', 'chưa đầy đủ'):
            self.assertIn(line, report)

    def test_unknown_income_does_not_display_zero_or_net(self):
        report = render('2026-10', [transaction('spend', '1000')], 'unknown')
        self.assertIn('Thu thực MB: chưa xác minh', report)
        self.assertNotIn('Chênh lệch MB (VND, phần đã ghi nhận):', report)
