/**
 * 生产启动入口（npm start / node server.js），替代 `next start`。
 *
 * 目的 1：在请求进入 Next 之前，用 socket 对端地址（或可信代理链计算出的真实客户端 IP）
 * 覆盖客户端可伪造的转发头（X-Forwarded-For / X-Real-IP），使 rateLimit 的 clientIp()
 * 获得可信 IP，堵住「伪造 XFF 绕过登录限流」。
 *
 * 拓扑配置（环境变量 TRUSTED_PROXY_COUNT，默认 0 = 直连部署）：
 *   - 0：忽略请求携带的 XFF，直接使用 socket 对端地址；
 *   - N（>0）：本服务位于 N 层可信反向代理之后，取 XFF 右侧第 N 跳为客户端地址。
 *
 * 目的 2（本机桌面部署防冒充，设置 LGCT_LOCAL_BINDING=1 启用）：
 *   - 只绑定 127.0.0.1，未显式指定 PORT 时端口由系统随机分配；
 *   - 启动时生成 32 字节实例令牌，监听成功后把端口与令牌写入
 *     %APPDATA%\LGCT ERP Native\backend-instance.json（用户配置目录默认仅本人可读），
 *     桌面端读取该文件发现服务，并在每个请求携带 X-ERP-Instance 令牌；
 *   - 除 /api/health 外，所有 /api 请求必须携带正确令牌，否则 403——
 *     防止本机其他进程抢占固定端口冒充后端截获明文口令（安全测试 P2-05）；
 *   - 进程退出时删除实例文件，避免残留指向死端口。
 *   Web 前端部署不设置该变量，行为与原先完全一致。
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const next = require('next');

const port = Number(process.env.PORT || 8890);
const trustedProxyCount = Math.max(0, Math.floor(Number(process.env.TRUSTED_PROXY_COUNT || 0)) || 0);

// 本机桌面模式：随机端口 + 实例令牌 + 仅回环（P2-05）
const localBinding = String(process.env.LGCT_LOCAL_BINDING || '').trim() === '1';
const instanceToken = localBinding ? crypto.randomBytes(32).toString('hex') : '';

function instanceFilePath() {
  const appData =
    process.env.APPDATA ||
    (process.env.USERPROFILE ? path.join(process.env.USERPROFILE, 'AppData', 'Roaming') : '');
  return path.join(appData, 'LGCT ERP Native', 'backend-instance.json');
}

function writeInstanceFile(actualPort) {
  const file = instanceFilePath();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify(
        {
          port: actualPort,
          token: instanceToken,
          pid: process.pid,
          startedAt: new Date().toISOString(),
        },
        null,
        2
      ) + '\n',
      { mode: 0o600 }
    );
    console.log(`> 本机实例已登记：${file} (port=${actualPort})`);
  } catch (err) {
    console.error('> 写入本机实例文件失败，桌面端将无法自动发现服务：', err.message);
  }
}

function removeInstanceFile() {
  if (!instanceToken) return;
  try {
    fs.unlinkSync(instanceFilePath());
  } catch (_) {}
}
process.on('exit', removeInstanceFile);
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

function resolveClientIp(req) {
  const socketIp = String((req.socket && req.socket.remoteAddress) || '');
  if (trustedProxyCount > 0) {
    const xff = String(req.headers['x-forwarded-for'] || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (xff.length) {
      const idx = Math.max(0, xff.length - trustedProxyCount);
      return String(xff[idx] || socketIp).slice(0, 64);
    }
  }
  return socketIp.slice(0, 64);
}

function isHealthPath(url) {
  return String(url || '/').split('?')[0] === '/api/health';
}

const app = next({ dev: false, dir: path.resolve(__dirname) });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const server = http.createServer((req, res) => {
    // 本机模式：先校验实例令牌再进入 Next，登录口令绝不发给未通过校验的进程
    if (
      instanceToken &&
      !isHealthPath(req.url) &&
      req.headers['x-erp-instance'] !== instanceToken
    ) {
      res.statusCode = 403;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          success: false,
          code: 'instance_mismatch',
          message: '本机实例校验失败，请重启客户端后重试',
        })
      );
      return;
    }
    // 请求体上限（安全测试 V-05）：1MB，防超大 JSON 拖垮解析/内存
    const contentLength = Number(req.headers['content-length'] || 0);
    if (
      (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT') &&
      contentLength > 1024 * 1024
    ) {
      res.statusCode = 413;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          success: false,
          code: 'payload_too_large',
          message: '请求体超过 1MB 上限',
        })
      );
      return;
    }
    const ip = resolveClientIp(req);
    // 覆盖而非追加：客户端自带的转发头一律丢弃，handler 只看到可信来源
    req.headers['x-real-ip'] = ip;
    req.headers['x-forwarded-for'] = ip;
    handle(req, res);
  });
  if (!localBinding && trustedProxyCount === 0) {
    console.warn('> 提示：TRUSTED_PROXY_COUNT=0（直连部署）。若本服务部署在反向代理/CDN 之后，');
    console.warn('> 请按实际代理层数设置该值（一层代理设 1），否则限流与审计会把代理 IP 当成客户端 IP：');
    console.warn('> 全体用户共享一个来源，登录限流可被一人打满而锁死所有人（安全测试 C-02）。');
  }
  const listenPort = localBinding && !process.env.PORT ? 0 : port;
  const listenHost = localBinding ? '127.0.0.1' : undefined;
  server.listen(listenPort, listenHost, () => {
    const actualPort = server.address().port;
    console.log(
      `> ERP backend ready on ${listenHost || '0.0.0.0'}:${actualPort} (TRUSTED_PROXY_COUNT=${trustedProxyCount}${localBinding ? ', LOCAL_BINDING=on' : ''})`
    );
    if (localBinding) writeInstanceFile(actualPort);
  });
});
