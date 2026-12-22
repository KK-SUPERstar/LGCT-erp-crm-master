/** 将行数据导出为 CSV，供列表批量操作使用。 */
export function exportCsv(
  filename: string,
  rows: any[],
  columns: { key?: string; title: string; value?: (row: any) => any }[]
) {
  if (!rows.length) return;
  // CSV 公式注入防护：以 = + - @ 开头的值会被 Excel/Sheets 当作公式执行。
  // 这里统一加前置单引号，并把制表符/回车换行剥掉，避免绕过。
  const escape = (v: any) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[\t\r\n]/.test(s)) s = s.replace(/^[\t\r\n]+/, '');
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const header = columns.map((c) => escape(c.title)).join(',');
  const body = rows
    .map((row) =>
      columns
        .map((c) => escape(c.value ? c.value(row) : c.key ? row[c.key] : ''))
        .join(',')
    )
    .join('\r\n');
  const csv = `\uFEFF${header}\r\n${body}`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
