-- 商品图片字段：只保存 TOS 对象 key，不保存完整 URL。
-- 幂等迁移，可重复执行。
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "image" VARCHAR(1024);
