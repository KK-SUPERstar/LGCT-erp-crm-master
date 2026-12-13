'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { Drawer } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Upload, FileDown } from 'lucide-react';

/** CSV 列：条码, 名称, 零售价, 成本价, 供应商编号 */
type ImportRow = {
  barcode: string;
  name: string;
  retailPrice: string;
  costPrice: string;
  supplierCode: string;
};

type ImportResult = {
  successCount: number;
  failCount: number;
  autoCreatedProducts: number;
  failures: { row: number; barcode: string; reason: string }[];
};

function parseCsv(text: string): ImportRow[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const rows: ImportRow[] = [];
  for (const line of lines) {
    if (/^\s*条码|barcode/i.test(line)) continue; // 跳过表头
    const cells = line.split(/[,;，；\t]/).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (!cells[0]) continue;
    rows.push({
      barcode: cells[0],
      name: cells[1] || cells[0],
      retailPrice: cells[2] || '',
      costPrice: cells[3] || '',
      supplierCode: (cells[4] || '').toUpperCase(),
    });
  }
  return rows;
}

export function ProductImportDrawer({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone?: () => void;
}) {
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  const reset = () => {
    setRows([]);
    setFileName('');
    setResult(null);
  };

  const onFile = async (file: File) => {
    setFileName(file.name);
    const parsed = parseCsv(await file.text());
    setRows(parsed);
    setResult(null);
    if (parsed.length === 0) toast.error('没有解析到有效数据行，请检查 CSV 格式');
  };

  const submit = async () => {
    if (rows.length === 0) return;
    setBusy(true);
    try {
      const res = await http.post('product/bulkCreate', { items: rows });
      const data = res.data?.result || {};
      setResult({
        successCount: data.successCount || 0,
        failCount: data.failCount || 0,
        autoCreatedProducts: data.autoCreatedProducts || 0,
        failures: data.failures || [],
      });
      // 批量导入是逐行事务，部分成功是常态：有失败就必须给 warning，
      // 不能一律 toast.success（历史问题：一半失败但界面提示「导入完成」）
      const success = Number(data.successCount || 0);
      const fail = Number(data.failCount || 0);
      if (fail > 0) {
        toast.warning(`导入完成：成功 ${success} 条，失败 ${fail} 条`, {
          description: data.failures?.length
            ? data.failures
                .slice(0, 3)
                .map((f: any) => `第${f.row}行 ${f.barcode || ''} ${f.reason}`)
                .join('；')
            : undefined,
        });
      } else {
        toast.success(`导入完成：成功 ${success} 条`);
      }
      onDone?.();
      setRows([]);
      setFileName('');
    } catch (e: any) {
      toast.error(e?.message || '导入失败');
    } finally {
      setBusy(false);
    }
  };

  const downloadTemplate = () => {
    const csv = '条码,名称,零售价,成本价,供应商编号\n690000000001,示例商品,199,120,GYS0001\n';
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '商品导入模板.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Drawer
      open={open}
      onOpenChange={(v) => {
        if (!v) reset();
        onOpenChange(v);
      }}
      title="导入商品"
      description="CSV 五列：条码、名称、零售价、成本价、供应商编号"
      width={560}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={downloadTemplate}>
            <FileDown className="mr-1 h-4 w-4" strokeWidth={1.5} /> 下载模板
          </Button>
          <Button disabled={busy || rows.length === 0} onClick={submit}>
            {busy ? '导入中…' : rows.length ? `导入 ${rows.length} 行` : '导入'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <label
          className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-card border-2 border-dashed border-line-strong px-6 py-8 text-center transition-colors hover:border-brand hover:bg-brand-bg/40"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) onFile(f);
          }}
        >
          <Upload className="h-5 w-5 text-ink-3" strokeWidth={1.5} />
          <p className="text-cn-sm text-ink">拖入 CSV 文件，或点击选择</p>
          <p className="text-cn-xs text-ink-3">
            按条码匹配：已存在的商品会跳过，不会覆盖价格；供应商编号可留空
          </p>
          <input
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onFile(f);
              e.target.value = '';
            }}
          />
        </label>

        {rows.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-cn-sm">
              <span className="truncate text-ink">{fileName}</span>
              <span className="num text-cn-xs text-ink-3">{rows.length} 行待导入</span>
            </div>
            <div className="scroll-thin max-h-64 overflow-y-auto rounded-control border border-line">
              <table className="w-full border-collapse text-cn-xs">
                <thead className="bg-raised text-ink-2">
                  <tr>
                    <th className="px-2 py-1.5 text-left">条码</th>
                    <th className="px-2 py-1.5 text-left">名称</th>
                    <th className="px-2 py-1.5 text-right">零售价</th>
                    <th className="px-2 py-1.5 text-right">成本价</th>
                    <th className="px-2 py-1.5 text-left">供应商编号</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 50).map((r, i) => (
                    <tr key={`${r.barcode}-${i}`} className="border-t border-line-subtle">
                      <td className="num px-2 py-1.5 text-ink">{r.barcode}</td>
                      <td className="px-2 py-1.5 text-ink-2">{r.name}</td>
                      <td className="num px-2 py-1.5 text-right text-ink-2">{r.retailPrice || '—'}</td>
                      <td className="num px-2 py-1.5 text-right text-ink-2">{r.costPrice || '—'}</td>
                      <td className="num px-2 py-1.5 text-ink-3">{r.supplierCode || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {result && (
          <div className="space-y-2 rounded-control border border-line px-3 py-3">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div>
                <p className="num text-cn-title font-semibold text-ok">{result.successCount}</p>
                <p className="text-cn-xs text-ink-3">成功</p>
              </div>
              <div>
                <p className="num text-cn-title font-semibold text-ink">{result.autoCreatedProducts}</p>
                <p className="text-cn-xs text-ink-3">新增商品</p>
              </div>
              <div>
                <p className="num text-cn-title font-semibold text-bad">{result.failCount}</p>
                <p className="text-cn-xs text-ink-3">失败</p>
              </div>
            </div>
            {result.failures.length > 0 && (
              <div className="scroll-thin max-h-40 space-y-1 overflow-y-auto border-t border-line-subtle pt-2 text-cn-xs">
                {result.failures.map((f, i) => (
                  <p key={i} className="text-ink-2">
                    第 {f.row} 行 {f.barcode ? `（${f.barcode}）` : ''}：{f.reason}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Drawer>
  );
}
