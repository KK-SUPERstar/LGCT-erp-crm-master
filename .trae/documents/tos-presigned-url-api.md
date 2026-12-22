# TOS 预签名 URL 接口实施计划

## Context

当前 `next-backend` 没有对象存储或预签名实现。需要新增火山引擎 TOS 预签名 URL 服务，让登录用户可为指定对象生成短期有效的上传、下载 URL；AK/SK 只从服务端环境变量读取，不硬编码、不通过接口接收或返回。

## 实施方案

### 1. 新增纯签名服务

新增 `next-backend/src/lib/storage/tos-signer.ts`，只使用 Node 原生 `node:crypto`，不引入 SDK：

- 读取并校验 `TOS_AK`、`TOS_SK`、`TOS_BUCKET`、`TOS_REGION`、`TOS_HOST`、`TOS_EXPIRE`；有效期默认 300 秒且必须为正整数。
- 仅允许 `PUT`（上传）和 `GET`（下载），不开放 `DELETE`。
- 使用虚拟主机地址：`https://<bucket>.<host>/<object-key>`。
- 按 RFC 3986 编码对象路径与查询参数；对象路径逐段编码并保留 `/`，空格使用 `%20`，Credential 内的 `/` 编码为 `%2F`。
- CanonicalQueryString 排序且不含 `X-Tos-Signature`；CanonicalHeaders 只包含实际 `host`，SignedHeaders 固定为 `host`，Payload 固定为 `UNSIGNED-PAYLOAD`。
- SigningKey 第一级 HMAC 直接使用 `TOS_SK`，不添加 `TOS4` 前缀；随后依次派生 region、`tos`、`request` 密钥并计算十六进制签名。
- 当前未提供临时凭证，因此不加入 `X-Tos-Security-Token`。
- 校验空对象键、控制字符、前导 `/`、`.`/`..` 路径段及异常 Host 配置；签名时间只由服务端生成。

### 2. 新增后端接口

新增 `next-backend/src/app/api/storage/presign/route.ts`：

- `POST /api/storage/presign`，请求体为 `{ "method": "PUT" | "GET", "key": "对象键" }`。
- 复用 `src/lib/auth/index.ts` 的 `authenticate`，所有已登录且账号有效的用户可调用；未登录返回统一 401。
- 复用 `src/lib/http/req.ts` 的 `json` 与 `src/lib/http/response.ts` 的 `ok/fail`，参数错误返回 400，配置缺失返回明确的服务端配置错误。
- 成功返回 `url`、`method`、`key`、`expiresIn`、`expiresAt`；响应设置 `Cache-Control: no-store`，不记录密钥或完整预签名 URL。
- 使用 Node.js runtime，并禁用路由静态缓存。

### 3. 配置环境变量

在现有 `next-backend/.env` 中配置用户提供的六项 `TOS_*` 值；代码和测试示例均不使用真实生产密钥。仓库不新增 README 或其他说明文档，不修改前端、数据库及部署配置。

## 验证

1. 用用户给出的官方固定示例（`testAK/testSK`、2022-01-01、examplebucket/exampleobject）验证最终签名严格等于 `353aa55583eceb222aad4bdcb70d4045a202a4af9a3096f25a656b82c8ec2f56`。
2. 验证中文、空格、`+`、`%`、`! ' ( ) *` 和多级对象路径的编码，以及 GET/PUT 不可混用、非法参数和未登录响应。
3. 在 `next-backend` 执行 `npx tsc --noEmit`，并执行生产构建检查。
4. 获得真实 TOS 配置后，在本地通过登录态调用接口，分别用生成的 PUT/GET URL 对一个测试小对象执行实际上传与下载，再清理测试对象。
