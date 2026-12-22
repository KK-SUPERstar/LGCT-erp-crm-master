/**
 * 原子计数器：基于 PostgreSQL 单条 UPSERT 原子自增，用于生成并发安全单号。
 *
 * 旧版依赖 mongoose 的 findOneAndUpdate + $inc + upsert，在适配层是
 * "先 find 再 insert"，并发首次取号会主键冲突。这里用 PG 原生
 * INSERT ... ON CONFLICT DO UPDATE ... RETURNING，单条语句原子完成。
 */
import { queryOne } from './pool';

export interface CounterRow {
  _id: string;
  seq: number;
}

/** 原子取下一个单号（自增 1 并返回新值） */
export async function nextSeq(key: string): Promise<number> {
  const row = await queryOne<CounterRow>(
    `INSERT INTO "counters" ("_id", "seq") VALUES ($1, 1)
     ON CONFLICT ("_id") DO UPDATE SET "seq" = "counters"."seq" + 1
     RETURNING "seq"`,
    [key]
  );
  return row ? Number(row.seq) : 0;
}

/** 将计数器至少提升到 value（避免与历史单号冲突），取 max */
export async function ensureAtLeast(key: string, value: number): Promise<void> {
  await queryOne(
    `INSERT INTO "counters" ("_id", "seq") VALUES ($1, $2)
     ON CONFLICT ("_id") DO UPDATE SET "seq" = GREATEST("counters"."seq", $2)
     RETURNING "seq"`,
    [key, Number(value) || 0]
  );
}

/** 业务侧生成单号的标准流程：对齐历史最大值后原子取号 */
export async function allocateNumber(key: string, currentMax: number): Promise<number> {
  await ensureAtLeast(key, currentMax);
  return nextSeq(key);
}
