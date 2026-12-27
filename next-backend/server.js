/**
 * 生产启动入口（npm start / node server.js），替代 `next start`。
 *
 * 目的：在请求进入 Next 之前，用 socket 对端地址（或可信代理链计算出的真实客户端 IP）
 * 覆盖客户端可伪造的转发头（X-Forwarded-For / X-Real-IP），使 rateLimit 的 clientIp()
 * 获得可信 IP，堵住「伪造 XFF 绕过登录限流」。
 *
 * 拓扑配置（环境变量 TRUSTED_PROXY_COUNT，默认 0 = 直连部署）：
 *   - 0：忽略请求携带的 XFF，直接使用 socket 对端地址；
 *   - N（>0）：本服务位于 N 层可信反向代理之后，取 XFF 右侧第 N 跳为客户端地址。
 */
const http = require('http');
const path = require('path');
const next = require('next');

const port = Number(process.env.PORT || 8890);
const trustedProxyCount = Math.max(0, Math.floor(Number(process.env.TRUSTED_PROXY_COUNT || 0)) || 0);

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

const app = next({ dev: false, dir: path.resolve(__dirname) });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const server = http.createServer((req, res) => {
    const ip = resolveClientIp(req);
    // 覆盖而非追加：客户端自带的转发头一律丢弃，handler 只看到可信来源
    req.headers['x-real-ip'] = ip;
    req.headers['x-forwarded-for'] = ip;
    handle(req, res);
  });
  server.listen(port, () => {
    console.log(`> ERP backend ready on :${port} (TRUSTED_PROXY_COUNT=${trustedProxyCount})`);
  });
});