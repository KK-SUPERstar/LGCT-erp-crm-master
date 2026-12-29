/**
 * 财务统计（原生 pg）。
 * 修复旧版口径：销售退货纳入应收冲减（关联销售单的 returnDeducted 已实时维护，
 * 这里应收 = 销售未收（含退货冲减）+ 发票未收）。
 * 多币种（B-023）：所有金额一律先按单据 exchangeRate 折算为本位币再聚合，
 * 禁止跨币种直接相加；响应附带币种口径（本位币 + 实际出现的币种）。
 */
import { NextResponse } from 'next/server';
import { query } from '@/lib/db/pool';
import { ok } from '@/lib/http/response';
import { round2 } from '@/lib/db/num';
import { resolveTenant } from '@/lib/db/tenant';
import { toBaseAmount, readCurrencySettings } from '@/lib/db/currency';
import type { Ctx } from '@/lib/http/crudHandler';

/** 单据原币金额 → 本位币金额（汇率缺省按 1，存量数据兼容）。 */
function base(amount: number, row: any): number {
  return toBaseAmount(amount, row?.exchangeRate);
}

export async function analytics(ctx: Ctx): Promise<NextResponse> {
  const from = ctx.req.nextUrl.searchParams.get('from');
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const dateWhere = from ? `AND "date" >= $2` : '';
  const dateParams = from ? [tenant, new Date(from)] : [tenant];

  const [sales, invoices, payments, paymentouts, expenses, otherincomes, purchases, purchaseReturns, products, clients, suppliers] =
    await Promise.all([
      query(`SELECT s.*, c."name" AS "clientName" FROM "sales" s
             LEFT JOIN "clients" c ON c."_id" = s."client" AND c."tenant_id" = s."tenant_id"
             WHERE s."removed" = false AND s."status" <> 'cancelled' AND s."tenant_id" = $1`, [tenant]),
      query(`SELECT i.*, c."name" AS "clientName" FROM "invoices" i
             LEFT JOIN "clients" c ON c."_id" = i."client" AND c."tenant_id" = i."tenant_id"
             WHERE i."removed" = false AND i."status" NOT IN ('cancelled','refunded') AND i."tenant_id" = $1`, [tenant]),
      query(`SELECT * FROM "payments" WHERE "removed" = false AND "tenant_id" = $1 ${dateWhere}`, dateParams),
      query(`SELECT po.*, s."name" AS "supplierName" FROM "paymentouts" po
             LEFT JOIN "suppliers" s ON s."_id" = po."supplier" AND s."tenant_id" = po."tenant_id"
             WHERE po."removed" = false AND po."tenant_id" = $1 ${dateWhere}`, dateParams),
      query(`SELECT * FROM "expenses" WHERE "removed" = false AND "tenant_id" = $1 ${dateWhere}`, dateParams),
      query(`SELECT * FROM "otherincomes" WHERE "removed" = false AND "tenant_id" = $1 ${dateWhere}`, dateParams),
      query(`SELECT p.*, s."name" AS "supplierName" FROM "purchases" p
             LEFT JOIN "suppliers" s ON s."_id" = p."supplier" AND s."tenant_id" = p."tenant_id"
             WHERE p."removed" = false AND p."status" = 'received' AND p."tenant_id" = $1`, [tenant]),
      query(`SELECT r.*, s."name" AS "supplierName" FROM "purchasereturns" r
             LEFT JOIN "suppliers" s ON s."_id" = r."supplier" AND s."tenant_id" = r."tenant_id"
             WHERE r."removed" = false AND r."tenant_id" = $1`, [tenant]),
      query(`SELECT * FROM "products" WHERE "removed" = false AND "tenant_id" = $1`, [tenant]),
      query(`SELECT * FROM "clients" WHERE "removed" = false AND "tenant_id" = $1`, [tenant]),
      query(`SELECT * FROM "suppliers" WHERE "removed" = false AND "tenant_id" = $1`, [tenant]),
    ]);

  // 币种口径：本位币 + 参与聚合的实际币种（报表按本位币折算，跨币种不直接相加）
  const settings = await readCurrencySettings(tenant);
  const currencies = new Set<string>([settings.defaultCurrency]);
  const trackCurrency = (row: any) => {
    const cur = String(row?.currency || '').trim().toUpperCase();
    if (cur) currencies.add(cur);
  };
  sales.forEach(trackCurrency); invoices.forEach(trackCurrency); payments.forEach(trackCurrency);
  paymentouts.forEach(trackCurrency); purchases.forEach(trackCurrency); purchaseReturns.forEach(trackCurrency);

  // 往来单位应收应付（本位币）
  const partyMap = new Map<string, any>();
  const ensureParty = (id: any, name: any, type: string) => {
    const key = `${type}:${id ? String(id) : 'unknown:' + (name || '未指定')}`;
    if (!partyMap.has(key)) {
      partyMap.set(key, { partyId: id || null, partyType: type, partyName: name || (type === 'supplier' ? '未指定供应商' : '未指定客户'), receivable: 0, payable: 0 });
    }
    return partyMap.get(key);
  };

  sales.forEach((s: any) => {
    const outstanding = base(Number(s.totalAmount) - Number(s.paidAmount) - Number(s.returnDeducted || 0), s);
    if (Math.abs(outstanding) < 0.005) return;
    ensureParty(s.client, s.clientName, 'customer').receivable += outstanding;
  });
  invoices.forEach((inv: any) => {
    const outstanding = base(Number(inv.total) - Number(inv.discount) - Number(inv.credit), inv);
    if (Math.abs(outstanding) < 0.005) return;
    ensureParty(inv.client, inv.clientName, 'customer').receivable += outstanding;
  });
  purchases.forEach((p: any) => {
    ensureParty(p.supplier, p.supplierName, 'supplier').payable += base(Number(p.totalAmount), p);
  });
  purchaseReturns.forEach((r: any) => {
    ensureParty(r.supplier, r.supplierName, 'supplier').payable -= base(Number(r.totalAmount), r);
  });
  paymentouts.forEach((p: any) => {
    ensureParty(p.supplier, p.supplierName || p.payToName, 'supplier').payable -= base(Number(p.amount), p);
  });

  const receivablePayable = Array.from(partyMap.values())
    .map((c) => ({ ...c, receivable: round2(c.receivable), payable: round2(c.payable), balance: round2(c.receivable - c.payable), clientName: c.partyName }))
    .filter((c) => Math.abs(c.receivable) > 0.005 || Math.abs(c.payable) > 0.005)
    .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));

  // 现金流按日（本位币）
  const dayMap = new Map<string, any>();
  const addFlow = (date: any, inflow: number, outflow: number, row: any) => {
    if (!date) return;
    const d = new Date(date);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (!dayMap.has(key)) dayMap.set(key, { date: key, inflow: 0, outflow: 0 });
    const row0 = dayMap.get(key);
    row0.inflow += base(inflow || 0, row);
    row0.outflow += base(outflow || 0, row);
  };
  payments.forEach((p: any) => addFlow(p.date, p.amount, 0, p));
  otherincomes.forEach((o: any) => addFlow(o.date, o.amount, 0, o));
  paymentouts.forEach((p: any) => addFlow(p.date, 0, p.amount, p));
  expenses.forEach((e: any) => addFlow(e.date, 0, e.amount, e));

  const cashFlow = Array.from(dayMap.values())
    .map((r) => ({ ...r, inflow: round2(r.inflow), outflow: round2(r.outflow), net: round2(r.inflow - r.outflow) }))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .slice(-90);

  // 费用/收入（本位币）
  const groupByCategory = (list: any[]) => {
    const m = new Map<string, number>();
    list.forEach((x) => m.set(x.category || '未分类', (m.get(x.category || '未分类') || 0) + base(Number(x.amount), x)));
    return Array.from(m.entries()).map(([category, amount]) => ({ category, amount: round2(amount) })).sort((a, b) => b.amount - a.amount);
  };
  const totalExpense = round2(expenses.reduce((s, x) => s + base(Number(x.amount), x), 0));
  const totalIncome = round2(otherincomes.reduce((s, x) => s + base(Number(x.amount), x), 0));

  // 利润（本位币）
  const productCostMap = new Map(products.map((p: any) => [String(p._id), Number(p.costPrice) || 0]));
  const costOfSale = (sale: any) => {
    const snapshot = Number(sale.totalCost) || 0;
    if (snapshot > 0) return base(snapshot, sale);
    return (sale.items || []).reduce((acc: number, it: any) => {
      const pid = it.product ? it.product._id || it.product : null;
      return acc + (pid ? productCostMap.get(String(pid)) || 0 : 0) * (Number(it.quantity) || 0);
    }, 0);
  };
  const salesRevenue = round2(sales.reduce((s, x) => s + base(Number(x.totalAmount), x), 0));
  const salesCost = round2(sales.reduce((s, x) => s + costOfSale(x), 0));
  const grossProfit = round2(salesRevenue - salesCost);

  // 资产（本位币）
  const totalIn = round2(payments.reduce((s, x) => s + base(Number(x.amount), x), 0) + totalIncome);
  const totalOut = round2(paymentouts.reduce((s, x) => s + base(Number(x.amount), x), 0) + totalExpense);
  const cash = round2(totalIn - totalOut);
  const inventoryValue = round2(products.reduce((s, p: any) => s + (Number(p.stock) || 0) * (Number(p.costPrice) || 0), 0));
  const receivableTotal = round2(receivablePayable.reduce((s, p) => s + Math.max(0, p.receivable), 0));
  const payableTotal = round2(receivablePayable.reduce((s, p) => s + Math.max(0, p.payable), 0));
  const assetsTotal = round2(cash + inventoryValue + receivableTotal);

  return ok({
    currency: { base: settings.defaultCurrency, rates: settings.exchangeRates, present: Array.from(currencies) },
    receivablePayable,
    cashFlow,
    expenseIncome: { totalExpense, totalIncome, expenses: groupByCategory(expenses), incomes: groupByCategory(otherincomes) },
    profit: {
      salesRevenue, salesCost, grossProfit,
      otherIncome: totalIncome, expenses: totalExpense,
      netProfit: round2(grossProfit + totalIncome - totalExpense),
      invoiceRevenue: round2(invoices.reduce((s, x) => s + base(Number(x.total), x), 0)),
      estimatedCostCount: sales.filter((s: any) => !(Number(s.totalCost) > 0)).length,
    },
    balance: {
      assets: { cash, inventory: inventoryValue, receivable: receivableTotal, total: assetsTotal },
      liabilities: { payable: payableTotal, total: payableTotal },
      equity: round2(assetsTotal - payableTotal),
      total: round2(assetsTotal - payableTotal),
    },
  });
}
