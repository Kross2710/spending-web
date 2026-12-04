"""Render scope-aware spending and MB income reports, without mixing currencies."""
import json
import os
import re
import tempfile
from collections import defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

import ledger


def normalized_date(value):
    if re.fullmatch(r'\d{2}-\d{2}-\d{4}', value):
        d, m, y = value.split('-')
        return f'{y}-{m}-{d}'
    return value


def amount_of(value):
    try:
        amount = Decimal(value.replace(',', ''))
        return amount if amount.is_finite() else Decimal(0)
    except InvalidOperation:
        return Decimal(0)


def money(amount):
    return f'{amount:,f}'


def render(month, rows, coverage):
    date.fromisoformat(f'{month}-01')
    rows = [row for row in rows if normalized_date(row['date']).startswith(month + '-')]
    spends = [row for row in rows if row.get('type', 'spend') == 'spend']
    incoming = [row for row in rows if row.get('type') in ledger.INCOMING - {'excluded'}
                and row['currency'] == 'VND' and row['bank'] == 'MBB']
    totals, categories, received = defaultdict(Decimal), defaultdict(Decimal), defaultdict(Decimal)
    mb_vnd_spends = []
    for row in spends:
        amount = amount_of(row['amount'])
        currency = row['currency']
        totals[currency] += amount
        categories[(currency, row['category'])] += amount
        if currency == 'VND' and (row['bank'] or 'MBB') == 'MBB':
            mb_vnd_spends.append(amount)
    for row in incoming:
        received[row['type']] += amount_of(row['amount'])
    pending = sum(row['type'] == 'pending' for row in incoming)
    lines = [f'# Báo cáo thu–chi {month}', '', '## Chi tiêu — các ngân hàng',
             f'- Số giao dịch chi: {len(spends)}']
    lines.extend(f'- Tổng chi ({currency}): {money(total)}' for currency, total in sorted(totals.items()))
    lines.extend(['', '### Theo danh mục'])
    lines.extend(f'- {category}: {money(total)} {currency}' for (currency, category), total in sorted(categories.items()))
    lines.extend(['', '## Tiền vào — chỉ MB, VND',
                  '- Nguồn: thông báo đã kiểm tra; không phải sao kê đầy đủ.'])
    if coverage != 'observed':
        lines.append('- Phạm vi quét chưa đầy đủ hoặc chưa xác minh.')
    if 'income' in received:
        lines.append(f"- Thu thực MB: {money(received['income'])} VND")
        if mb_vnd_spends:
            lines.append(f"- Chênh lệch MB (VND, phần đã ghi nhận): {money(received['income'] - sum(mb_vnd_spends))}")
    elif coverage == 'observed' and not pending:
        lines.append('- Thu thực MB: chưa thấy khoản thu đã xác minh trong email đã quét.')
    else:
        lines.append('- Thu thực MB: chưa xác minh')
    for kind, label in [('refund', 'Hoàn tiền'), ('repayment', 'Tiền trả lại')]:
        if kind in received:
            lines.append(f'- {label}: {money(received[kind])} VND (không tính vào thu thực)')
    if pending:
        lines.append(f'- Chờ duyệt: {pending} (chưa tính vào tổng)')
    lines.extend(['', '## Giao dịch chi tiết'])
    for row in sorted(spends + incoming, key=lambda r: (normalized_date(r['date']), r['merchant'])):
        label = {'spend': 'Chi', 'income': 'Thu', 'refund': 'Hoàn tiền', 'repayment': 'Tiền trả lại', 'pending': 'Chờ duyệt'}[row.get('type', 'spend')]
        lines.append(f"- {normalized_date(row['date'])} · {label} · {row['merchant']} — {row['amount']} {row['currency']} [{row['category']}]")
    return '\n'.join(lines) + '\n'


def write_report(data_dir, month):
    root = Path(data_dir)
    try:
        status = json.loads((root / 'income-coverage.json').read_text(encoding='utf-8'))['months'].get(month)
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        status = None
    text = render(month, ledger.read(root / 'ledger.csv'), status)
    reports = root / 'reports'
    reports.mkdir(exist_ok=True, parents=True)
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=reports, delete=False) as out:
        temp = Path(out.name)
        try:
            out.write(text)
            out.close()
            os.replace(temp, reports / f'{month}.md')
        finally:
            temp.unlink(missing_ok=True)
    return text
