/** The client previews invoices with shared/billing.ts; the database assigns them in SQL. They must agree. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sql } from './harness.ts';
import { invoiceForPurchase } from '../../shared/billing.ts';

test('SQL invoice_for_purchase matches shared/billing.ts', async () => {
  const cases: [number, number, string][] = [];
  for (const [closing, due] of [[25, 5], [1, 10], [31, 7], [28, 28], [10, 30], [15, 15], [30, 5]])
    for (let i = 0; i < 400; i += 3) cases.push([closing, due, new Date(Date.UTC(2025, 11, 20 + i)).toISOString().slice(0, 10)]);
  const rows = await sql(`select (p).reference_month, (p).closing_date::text, (p).due_date::text from (
      select private.invoice_for_purchase(c, d, x::date) p, o from unnest($1::int[], $2::int[], $3::text[]) with ordinality as t(c, d, x, o)) s order by o`,
    [cases.map((c) => c[0]), cases.map((c) => c[1]), cases.map((c) => c[2])]);
  assert.equal(rows.length, cases.length);
  cases.forEach(([closingDay, dueDay, date], i) => {
    const js = invoiceForPurchase({ closingDay, dueDay }, date);
    assert.deepEqual([rows[i].reference_month, rows[i].closing_date, rows[i].due_date], [js.referenceMonth, js.closingDate, js.dueDate], `closing ${closingDay}, due ${dueDay}, purchase ${date}`);
  });
});
