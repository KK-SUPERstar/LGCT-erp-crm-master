# IDURAR ERP Windows 客户端

第一阶段是 **Electron 桌面客户端**：复用现有 Next.js 页面，连接本机或局域网中已运行的 ERP 服务。安装包内暂不内置 PostgreSQL、前端和后端，后续一体化阶段再补齐。

## 当前能力

- Windows 桌面窗口，独立任务栏图标和应用身份
- 单实例：重复启动只聚焦已有窗口
- NSIS 安装包：可选安装目录、桌面/开始菜单快捷方式、正常卸载
- 服务不可用时显示离线页，启动服务后点“重试连接”即可
- 记住窗口大小和最大化状态
- 外部链接交给系统浏览器打开，业务页面不出客户端
- F5 / Ctrl+R 刷新，F11 全屏，开发模式 Ctrl+Shift+I 打开 DevTools

## 开发运行

先确保 ERP 服务已启动：

- 前端 `http://127.0.0.1:3000`
- 后端 `http://127.0.0.1:8890`
- PostgreSQL `5432`

```powershell
cd I:\idurar-erp-crm-master\desktop
npm install
npm start
```

如果要连接局域网服务器，在启动前覆盖地址：

```powershell
$env:ERP_CLIENT_URL = "http://192.168.1.4:3000"
npm start
```

## 构建安装包

```powershell
cd I:\idurar-erp-crm-master\desktop
npm install
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
npm run dist
```

产物：`desktop\release\IDURAR-ERP-Setup-1.0.0.exe`

当前安装包约 116 MB，按当前用户安装到 `%LOCALAPPDATA%\Programs\IDURAR ERP`，不强制管理员权限。

安装包默认按当前用户安装，不强制管理员权限；卸载不会删除应用数据目录，重新安装后仍保留窗口设置。

## 下一阶段：一体化

当前客户端不负责启动服务。后续一体化会按以下顺序补：

1. 将前端、后端 `standalone` 产物放入 `resources`
2. 内置 portable PostgreSQL，首次启动执行 `initdb` 和项目迁移
3. Electron 主进程拉起前端/后端/数据库，健康检查通过后打开窗口
4. 动态选择空闲端口，退出时优雅停止子进程
5. 自动更新与数据备份/恢复

这样安装后就不需要用户手动启动 3000、8890、5432。
