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
- 若启用对象存储：`TOS_AK` / `TOS_SK` / `TOS_BUCKET` / `TOS_REGION` / `TOS_HOST`

执行迁移并构建：

```bash
npm run db:migrate
npm run build
npm run start        # 默认监听 8890
```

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
