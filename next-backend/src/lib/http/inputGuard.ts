/**
 * 输入安全基线（API 层 defense-in-depth）。
 *
 * 只在写入入口拦截明显的攻击载荷形态，不改变正常文本的存储语义：
 *   - HTML 标签（如 <script>、<img onerror=...>）→ 存储型 XSS 的 payload
 *   - 路径穿越序列（../ 或 ..\）→ 文件路径类字段的穿越输入
 *   - 以 = / 制表符 / 回车开头的公式前缀 → 落库后经导出 CSV 输出时，
 *     单元格会被 Excel/WPS 当公式执行（DDE 可拉起外部程序，CWE-1236）
 *
 * 说明：前端 React 默认转义，但 API 被其他客户端/第三方消费时，
 * 这些 payload 一旦落库就会成为后续渲染层或导出层的 sink，因此在写入侧先拒绝。
 * + / - / @ 开头虽也会被表格软件当公式解析，但存在 +86 手机号等正常业务数据，
 * 不在写入侧拒绝，由导出侧 csvCell() 统一前置单引号中和。
 */
const HTML_TAG_RE = /<\s*\/?\s*[a-zA-Z][^<>]{0,300}>/;
const TRAVERSAL_RE = /(^|[\\/])\.\.([\\/]|$)/;
const FORMULA_PREFIX_RE = /^[=\t\r]/;
// 控制字符（除 \t \n \r 外）：NUL 可被旧 C/SQL 层截断，其余不可打印字符
// 在落库后经 CSV/报表/打印机输出时行为不可预测（PG 22021 类错误的上游）
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function unsafeInputReason(value: any): string | null {
  if (typeof value !== 'string') return null;
  if (HTML_TAG_RE.test(value)) return 'HTML 标签';
  if (TRAVERSAL_RE.test(value)) return '路径穿越字符';
  if (FORMULA_PREFIX_RE.test(value)) return '公式注入前缀';
  if (CONTROL_CHARS_RE.test(value)) return '控制字符';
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
