@echo off
rem LGCT ERP 桌面端单机部署的标准后端启动方式。
rem 安全模式：仅绑定 127.0.0.1、端口随机分配、实例令牌在监听成功后写入
rem   用户目录 AppData\Roaming\LGCT ERP Native\backend-instance.json，
rem 桌面客户端自动发现并携带令牌访问，防止本机其他进程抢占固定端口冒充后端
rem 截获登录口令（安全测试 P2-05 / R-01）。
rem Web 前端部署请勿使用本脚本，直接 npm run start 并按需配置 TRUSTED_PROXY_COUNT。
cd /d "%~dp0..\next-backend"
set "LGCT_LOCAL_BINDING=1"
echo [LGCT] 正在以安全模式启动本机后端（仅 127.0.0.1 + 随机端口，桌面端将自动发现）...
node server.js
