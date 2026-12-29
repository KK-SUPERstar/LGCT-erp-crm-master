/**
 * 库存业务逻辑：手工调整 + 批量导入（原子 + 事务）。
 *
 * 多租户：商品与库存流水均限定在当前租户。
 */
import { NextResponse } from 'next/server';
import { queryOne, execute, withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { genId, round2, round4 } from '@/lib/db/num';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import type { Ctx } from '@/lib/http/crudHandler';

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const { product, type, quantity, unitCost, note, date } = body;
  if (!product || !type || !quantity) return fail('产品、类型和数量为必填项', 202);
  const qty = round4(Number(quantity));
  if (qty <= 0) return fail('数量必须大于 0', 202);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);

  try {
    return await withTransaction(async (tx) => {
      const cur = await tx.query(
        `SELECT * FROM "products" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [product, tenant]
      );
      if (!cur.rows.length) throw Object.assign(new Error('未找到该产品'), { status: 202 });

      if (type === 'in') {
        await tx.query(
          `UPDATE "products" SET "stock" = COALESCE("stock",0) + $2, "updated" = now()
           WHERE "_id" = $1 AND "tenant_id" = $3`,
          [product, qty, tenant]
        );
      } else if (type === 'out') {
        // 可用库存统一口径：只认 stock（reserved 列已停用，见 bulkCreate 注释）
        const available = round2(Number(cur.rows[0].stock) || 0);
        if (available < qty) throw Object.assign(new Error(`可用库存不足，当前可用 ${available}`), { status: 202 });
        const r = await tx.query(
          `UPDATE "products" SET "stock" = COALESCE("stock",0) - $2, "updated" = now()
           WHERE "_id" = $1 AND "tenant_id" = $3 AND COALESCE("stock",0) >= $2`,
          [product, qty, tenant]
        );
        if ((r.rowCount ?? 0) === 0) throw Object.assign(new Error(`库存不足，当前库存为 ${cur.rows[0].stock || 0}`), { status: 202 });
      } else {
        throw Object.assign(new Error('无效的库存类型'), { status: 202 });
      }

      const invId = genId();
      await tx.query(
        `INSERT INTO "inventories"
         ("_id","removed","tenant_id","createdBy","product","type","quantity","sourceType","unitCost","date","note","updated","created")
         VALUES ($1,false,$2,$3,$4,$5,$6,'manual',$7,$8,$9,$10,now(),now())`,
        [invId, tenant, ctx.admin._id, product, type, qty, round2(unitCost), date ? new Date(date) : new Date(), note || null]
      );
      const created = await tx.query(
        `SELECT * FROM "inventories" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [invId, tenant]
      );
      return ok(created.rows[0], '库存记录创建成功');
    });
  } catch (err: any) {
    return fail(err.message || '创建失败', err.status || 500);
  }
}

export async function bulkCreate(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const items: any[] = body.items || [];
  const type = body.type === 'out' ? 'out' : 'in';
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);

  const created: string[] = [];
  const failures: { row: number; barcode: string; reason: string }[] = [];
  let autoCreatedProducts = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i] || {};
    const barcode = (item.barcode || '').trim();
    if (!barcode) { failures.push({ row: i + 1, barcode: '', reason: '条码为空' }); continue; }
    const qty = round4(Number(item.quantity));
    if (!qty || qty <= 0) { failures.push({ row: i + 1, barcode, reason: '数量无效' }); continue; }
    if (qty > 100000) { failures.push({ row: i + 1, barcode, reason: '单行数量超过上限 100000' }); continue; }

    try {
      await withTransaction(async (tx) => {
        const dup = await tx.query(
          `SELECT count(*)::int AS c FROM "products"
           WHERE "barcode" = $1 AND "removed" = false AND "tenant_id" = $2`,
          [barcode, tenant]
        );
        if (Number(dup.rows[0]?.c || 0) > 1) {
          throw Object.assign(new Error(`条码 ${barcode} 对应多个商品，请先合并或在商品页指定`), { status: 202 });
        }
        let product = (await tx.query(
          `SELECT * FROM "products"
           WHERE "barcode" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
          [barcode, tenant]
        )).rows[0];
        if (!product) {
          const newName = (item.name || '').trim();
          if (!newName) throw Object.assign(new Error('商品不存在，且未填写商品名称'), { status: 202 });
          const pid = genId();
          await tx.query(
            `INSERT INTO "products"
             ("_id","removed","tenant_id","name","barcode","stock","costPrice","retailPrice","createdBy","updated","created")
             VALUES ($1,false,$2,$3,$4,0,$5,$6,$7,now(),now())`,
            [pid, tenant, newName, barcode, round2(item.costPrice), round2(item.retailPrice), ctx.admin._id]
          );
          product = { _id: pid, stock: 0, reserved: 0 };
          autoCreatedProducts++;
        }

        if (type === 'in') {
          if (item.costPrice !== undefined && item.costPrice !== '' && !Number.isNaN(Number(item.costPrice))) {
            await tx.query(
              `UPDATE "products" SET "costPrice" = $2, "updated" = now() WHERE "_id" = $1 AND "tenant_id" = $3`,
              [product._id, round2(item.costPrice), tenant]
            );
          }
          if (item.retailPrice !== undefined && item.retailPrice !== '' && !Number.isNaN(Number(item.retailPrice))) {
            await tx.query(
              `UPDATE "products" SET "retailPrice" = $2, "updated" = now() WHERE "_id" = $1 AND "tenant_id" = $3`,
              [product._id, round2(item.retailPrice), tenant]
            );
          }
          await tx.query(
            `UPDATE "products" SET "stock" = COALESCE("stock",0) + $2, "updated" = now()
             WHERE "_id" = $1 AND "tenant_id" = $3`,
            [product._id, qty, tenant]
          );
        } else {
          // 可用库存统一口径：只认 stock。
          // 历史实现按 stock - reserved 判定，但 reserved 全仓只读不写（无预占/释放逻辑），
          // 于是销售出库按 stock 判定、手工出库按 stock-reserved 判定，形成两套口径。
          // 这里统一为 stock；reserved 列保留但已停用，待确认需要预占能力时再落地写入方。
          const available = Number(product.stock) || 0;
          if (available < qty) throw Object.assign(new Error(`可用库存不足，可用 ${available}，需要 ${qty}`), { status: 202 });
          await tx.query(
            `UPDATE "products" SET "stock" = COALESCE("stock",0) - $2, "updated" = now()
             WHERE "_id" = $1 AND "tenant_id" = $3`,
            [product._id, qty, tenant]
          );
        }

        const invId = genId();
        await tx.query(
          `INSERT INTO "inventories"
           ("_id","removed","tenant_id","createdBy","product","type","quantity","sourceType","date","note","updated","created")
           VALUES ($1,false,$2,$3,$4,$5,$6,'import',$7,$8,$9,now(),now())`,
          [invId, tenant, ctx.admin._id, product._id, type, qty, item.date ? new Date(item.date) : new Date(), (item.note || '').trim() || null]
        );
        created.push(invId);
      });
    } catch (e: any) {
      failures.push({ row: i + 1, barcode, reason: e.message });
    }
  }

  // 逐行独立事务 → 部分成功是常态，必须在响应里显式标记，
  // 否则前端拿到 200 会当成整单成功（历史问题：一半失败但界面提示「成功」）
  const partial = failures.length > 0;
  const label = type === 'in' ? '入库' : '出库';
  return ok(
    {
      successCount: created.length,
      failCount: failures.length,
      autoCreatedProducts,
      failures,
      partial,
    },
    partial
      ? `批量${label}部分成功：成功 ${created.length} 条，失败 ${failures.length} 条`
      : `批量${label}成功 ${created.length} 条`,
    partial ? { partial: true } : {}
  );
}