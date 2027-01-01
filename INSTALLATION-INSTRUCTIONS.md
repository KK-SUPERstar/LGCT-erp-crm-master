# 安装与部署说明

本仓库为 LGCT ERP 的主工程，生产部署由三部分组成：PostgreSQL、后端服务（`next-backend`）、前端站点（`next-frontend`）。桌面端与移动端作为客户端单独打包分发。

## 1. 准备数据库

- PostgreSQL 16 及以上，创建业务库（默认库名 `lgct_erp`）
- 备份/恢复演练步骤见 `docs/备份与恢复演练.md`

## 2. 配置后端

```bash
cd next-backend
npm install
```

在 `next-backend/.env` 中至少配置：

- `DATABASE`：PostgreSQL 连接串
- `JWT_SECRET`：至少 32 字符的随机密钥（启动时会校验强度）
- `NODE_ENV=production`
- `TRUSTED_PROXY_COUNT`：直连部署保持 0；部署在反向代理/CDN 之后时按代理层数设置（一层代理设 1）。
  不设置时所有请求的客户端 IP 都会是代理 IP：登录限流会被一个人打满而锁死全体用户，
  审计日志里的来源 IP 也全部相同（安全测试 C-02）
- 若启用对象存储：`TOS_AK` / `TOS_SK` / `TOS_BUCKET` / `TOS_REGION` / `TOS_HOST`

执行迁移并构建：

```bash
npm run db:migrate
npm run build
npm run start        # 默认监听 8890
```

桌面端本机部署（客户端与后端同机、无 Web 前端）用仓库自带脚本启动：

```bash
scripts\start-desktop-backend.cmd
```

脚本内置 `LGCT_LOCAL_BINDING=1`（等价于 `set LGCT_LOCAL_BINDING=1&& npm run start`），
是桌面单机部署的标准启动方式；客户端在未发现本机实例文件时会直接提示运行本脚本，
不再回落到明文固定端口

本机模式下后端只绑定 127.0.0.1、端口由系统随机分配，并把端口与实例令牌写入
`%APPDATA%\LGCT ERP Native\backend-instance.json`；所有 `/api` 请求（除
`/api/health`）必须携带该令牌（X-ERP-Instance），防止本机其他进程抢占固定端口
冒充后端截获登录口令。桌面客户端会自动读取该文件发现服务，无需手工填写地址。
Web 前端部署不设置该变量，行为与原先完全一致。

## 3. 配置前端

```bash
cd next-frontend
npm install
```

在 `next-frontend/.env.local` 中配置 `NEXT_PUBLIC_BACKEND_URL` 指向后端地址，然后：

```bash
npm run build
npm run start
```

## 4. 桌面端打包（Windows）

```bash
cd native-desktop
dart run tool/gen_build_info.dart   # 生成构建信息（commit + 时间），设置页可见
flutter build windows --release

# 用 Inno Setup 生成安装包
& "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" `
  "I:\LGCT-erp-crm-master\native-desktop\installer\lgct_erp_native.iss"
```

产物输出到 `native-desktop/dist/LGCT-ERP-Native-Setup-<版本>.exe`，按当前用户安装到 `%LOCALAPPDATA%\Programs\LGCT ERP Native`，不要求管理员权限。

## 5. 移动端打包（Android）

```bash
cd erp_mobile
flutter build apk --release --split-per-abi
```

签名配置放在 `android/key.properties` 与密钥库文件，均不入库。

## 6. 升级与回滚

- 升级前先备份数据库，并执行 `npm run db:migrate`
- 回滚时按备份还原数据库，再切回上一版本代码与构建产物
- 详细流程与校验点见 `docs/备份与恢复演练.md`
