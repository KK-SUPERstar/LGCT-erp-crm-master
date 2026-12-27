/**
 * 输入安全基线（API 层 defense-in-depth）。
 *
 * 只在写入入口拦截明显的攻击载荷形态，不改变正常文本的存储语义：
 *   - HTML 标签（如 <script>、<img onerror=...>）→ 存储型 XSS 的 payload
 *   - 路径穿越序列（../ 或 ..\）→ 文件路径类字段的穿越输入
 *
 * 说明：前端 React 默认转义，但 API 被其他客户端/第三方消费时，
 * 这些 payload 一旦落库就会成为后续渲染层的 sink，因此在写入侧先拒绝。
 */
const HTML_TAG_RE = /<\s*\/?\s*[a-zA-Z][^<>]{0,300}>/;
const TRAVERSAL_RE = /(^|[\\/])\.\.([\\/]|$)/;

export function unsafeInputReason(value: any): string | null {
  if (typeof value !== 'string') return null;
  if (HTML_TAG_RE.test(value)) return 'HTML 标签';
  if (TRAVERSAL_RE.test(value)) return '路径穿越字符';
  return null;
}

/** 扫描指定字段（缺省为对象全部字符串字段），返回首个不安全字段名；全部安全返回 null */
export function findUnsafeField(body: any, keys?: string[]): string | null {
  if (!body || typeof body !== 'object') return null;
  const list = keys ?? Object.keys(body);
  for (const k of list) {
    if (unsafeInputReason(body[k])) return String(k);
  }
  return null;
}