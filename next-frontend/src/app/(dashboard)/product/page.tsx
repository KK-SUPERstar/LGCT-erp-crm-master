'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar, FilterChip, Drawer, FormGroup } from '@/components/kit';
import { StatusTag, Money, Num, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Plus, Search, Upload, Download } from 'lucide-react';
import { ProductImportDrawer } from '@/components/product-import-drawer';
import { ProductImageField, ProductThumbnail } from '@/components/product-image';
import { exportCsv } from '@/lib/export-csv';

const emptyForm = {
  name: '',
  barcode: '',
  category: '',
  unit: '件',
  costPrice: 0,
  retailPrice: 0,
  minStock: 0,
  maxStock: 0,
  moq: 0,
  packSize: 0,
  leadTimeDays: 0,
  safetyStock: 0,
  description: '',
  image: '',
};

type ChipKey = 'all' | 'low' | 'pending';

export default function ProductPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 20 });
  const [productPage, setProductPage] = useState(1);
  const [productSize, setProductSize] = useState(20);
  const [chip, setChip] = useState<ChipKey>('all');
  const [q, setQ] = useState('');
  const [kw, setKw] = useState('');
  const [editing, setEditing] = useState<any | null>(null);
  const [open, setOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const pendingFocus = useRef<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await http.get('product/list', { params: { page: 1, items: 1000 } });
      const body = res.data;
      if (body.success) {
        setData(body.result || []);
        setPagination((p) => ({ ...p, count: (body.result || []).length }));
        setSelectedKeys([]);
      }
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const summary = useMemo(() => {
    const low = data.filter((r) => Number(r.minStock || 0) > 0 && Number(r.stock || 0) <= Number(r.minStock || 0)).length;
    const pending = data.filter((r) => (r.auditStatus || 'approved') === 'pending').length;
    return { low, pending };
  }, [data]);

  const rows = useMemo(() => {
    let list = data;
    if (chip === 'low') list = list.filter((r) => Number(r.minStock || 0) > 0 && Number(r.stock || 0) <= Number(r.minStock || 0));
    if (chip === 'pending') list = list.filter((r) => (r.auditStatus || 'approved') === 'pending');
    if (kw.trim()) {
      const k = kw.trim();
      list = list.filter((r) => `${r.name || ''}${r.barcode || ''}${r.category || ''}`.includes(k));
    }
    return list;
  }, [data, chip, kw]);

  const pagedRows = useMemo(
    () => rows.slice((productPage - 1) * productSize, productPage * productSize),
    [rows, productPage, productSize]
  );

  useEffect(() => {
    setProductPage(1);
    setSelectedKeys([]);
  }, [chip, kw]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setOpen(true);
  };

  const openEdit = (row: any) => {
    setEditing(row);
    setForm({
      name: row.name || '',
      barcode: row.barcode || '',
      category: row.category || '',
      unit: row.unit || '件',
      costPrice: Number(row.costPrice || 0),
      retailPrice: Number(row.retailPrice || 0),
      minStock: Number(row.minStock || 0),
      maxStock: Number(row.maxStock || 0),
      moq: Number(row.moq || 0),
      packSize: Number(row.packSize || 0),
      leadTimeDays: Number(row.leadTimeDays || 0),
      safetyStock: Number(row.safetyStock || 0),
      description: row.description || '',
      image: row.image || '',
    });
    setOpen(true);
  };

  const submit = async () => {
    if (uploadingImage) return toast.warning('商品图片仍在上传，请等待上传完成');
    if (!form.name.trim()) return toast.warning('请输入商品名称');
    setSaving(true);
    try {
      if (editing) {
        const res = await http.patch(`product/update/${editing._id}`, form);
        toast.success(res.data?.message || '更新成功');
      } else {
        await http.post('product/create', form);
        toast.success('创建成功');
      }
      setOpen(false);
      load();
    } catch (e: any) {
      toast.error(e?.message || '提交失败');
    } finally {
      setSaving(false);
    }
  };

  // 支持命令面板 / 首页指标卡带参数直达：?create=1、?filter=low、?focus=<商品id>
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const filter = params.get('filter');
    if (filter === 'low' || filter === 'pending') setChip(filter);
    if (params.get('create') === '1') openCreate();
    pendingFocus.current = params.get('focus');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!pendingFocus.current || data.length === 0) return;
    const idx = data.findIndex((r) => r._id === pendingFocus.current);
    const row = idx >= 0 ? data[idx] : null;
    if (row) {
      setProductPage(Math.floor(idx / productSize) + 1);
      openEdit(row);
    }
    pendingFocus.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const columns: Column[] = [
    {
      key: 'name',
      title: '商品',
      render: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <ProductThumbnail imageKey={r.image} size={36} />
          <div className="min-w-0">
            <p className="truncate text-cn-sm text-ink">{r.name}</p>
            <p className="num truncate text-cn-xs text-ink-3">{r.barcode || '—'}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'category',
      title: '分类',
      render: (r) => <span className="text-cn-xs text-ink-2">{r.category || '—'}</span>,
    },
    {
      key: 'unit',
      title: '单位',
      render: (r) => <span className="text-cn-xs text-ink-3">{r.unit || '—'}</span>,
    },
    {
      key: 'stock',
      title: '库存',
      className: 'text-right',
      render: (r) => {
        const low = Number(r.minStock || 0) > 0 && Number(r.stock || 0) <= Number(r.minStock || 0);
        return <Num className={low ? 'text-bad' : 'text-ink'}>{Number(r.stock || 0)}</Num>;
      },
    },
    {
      key: 'minStock',
      title: '安全库存',
      className: 'text-right',
      render: (r) => <Num className="text-ink-3">{Number(r.minStock || 0)}</Num>,
    },
    {
      key: 'costPrice',
      title: '成本价',
      className: 'text-right',
      render: (r) => (
        <div className="flex flex-col items-end">
          <Money value={r.costPrice} className="text-ink-2" />
          {Number(r.pendingCostPrice || 0) > 0 && (
            <span className="num text-cn-xs text-warn">待审 ¥{Number(r.pendingCostPrice).toFixed(2)}</span>
          )}
        </div>
      ),
    },
    {
      key: 'retailPrice',
      title: '零售价',
      className: 'text-right',
      render: (r) => (
        <div className="flex flex-col items-end">
          <Money value={r.retailPrice} className="text-ink" />
          {Number(r.pendingRetailPrice || 0) > 0 && (
            <span className="num text-cn-xs text-warn">待审 ¥{Number(r.pendingRetailPrice).toFixed(2)}</span>
          )}
        </div>
      ),
    },
    {
      key: 'auditStatus',
      title: '审核',
      render: (r) =>
        (r.auditStatus || 'approved') === 'pending' ? (
          <StatusTag tone="warn">待审核</StatusTag>
        ) : (
          <StatusTag tone="ok">已通过</StatusTag>
        ),
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <ActionLink onClick={() => openEdit(r)}>编辑</ActionLink>
          <Link
            href={`/finance/product-audit`}
            className="rounded-control px-2 py-1 text-cn-xs font-medium text-ink-2 hover:bg-raised hover:text-ink"
          >
            审核台
          </Link>
        </div>
      ),
    },
  ];

  return (
    <PageShell
      title="商品管理"
      subtitle="规格、条码、成本与零售价；改价需财务审核后生效"      actions={
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setImportOpen(true)}>
            <Upload className="mr-1 h-4 w-4" strokeWidth={1.5} /> 导入商品
          </Button>
          <Button onClick={openCreate}>
            <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新建商品
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="商品总数" value={pagination.count} unit="个" tone="accent" />
        <MetricCard label="低于安全库存" value={summary.low} unit="个" delta={summary.low > 0 ? { text: '需补货', tone: 'bad' } : undefined} />
        <MetricCard label="待审核改价" value={summary.pending} unit="个" />
      </div>

      <div className="mt-4">
        <Toolbar>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && setKw(q)}
              placeholder="名称 / 条码 / 分类，回车搜索"
              className="h-8 w-60 bg-surface pl-8 text-cn-xs"
            />
          </div>
          <FilterChip active={chip === 'all'} onClick={() => setChip('all')} count={data.length}>
            全部
          </FilterChip>
          <FilterChip active={chip === 'low'} onClick={() => setChip('low')} count={summary.low}>
            库存预警
          </FilterChip>
          <FilterChip active={chip === 'pending'} onClick={() => setChip('pending')} count={summary.pending}>
            待审核
          </FilterChip>
          <Link href="/inventory/sheet" className="ml-auto text-cn-xs text-brand-strong hover:underline">
            批量导入 / 盘点
          </Link>
        </Toolbar>
      </div>

      <SectionCard padding={false}>
        {rows.length === 0 ? (
          <EmptyState title="没有匹配的商品" description="换个关键词，或新建一个规格" />
        ) : (
          <DataTable
            columns={columns}
            data={pagedRows}
            rowKey={(r) => r._id}
            loading={loading}
            onRowClick={(r) => openEdit(r)}
            selectable
            selectedKeys={selectedKeys}
            onSelectionChange={setSelectedKeys}
            stickyFirstColumn
            maxHeight="calc(100vh - 360px)"
            bulkActions={(rows) => (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  exportCsv(
                    `商品清单-${new Date().toISOString().slice(0, 10)}`,
                    rows,
                    [
                      { key: 'name', title: '商品' },
                      { key: 'barcode', title: '条码' },
                      { key: 'category', title: '分类' },
                      { key: 'unit', title: '单位' },
                      { key: 'stock', title: '库存' },
                      { key: 'minStock', title: '安全库存' },
                      { key: 'costPrice', title: '成本价' },
                      { key: 'retailPrice', title: '零售价' },
                    ]
                  )
                }
              >
                <Download className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} /> 导出所选
              </Button>
            )}
            pagination={{ page: productPage, count: rows.length, size: productSize }}
            onPageChange={setProductPage}
            onPageSizeChange={(size) => {
              setProductPage(1);
              setProductSize(size);
            }}
          />
        )}
      </SectionCard>

      <Drawer
        open={open}
        onOpenChange={(next) => {
          if (!next && uploadingImage) return;
          setOpen(next);
        }}
        title={editing ? '编辑商品' : '新建商品'}
        description={editing ? `#${editing.name}` : '条码可留空，后续导入自动生成'}
        width={560}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={saving || uploadingImage} onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button onClick={submit} disabled={saving || uploadingImage}>
              {uploadingImage ? '上传图片中…' : saving ? '保存中…' : editing ? '保存' : '创建'}
            </Button>
          </div>
        }
      >
        <FormGroup title="商品图片">
          <ProductImageField
            value={form.image}
            onChange={(image) => setForm((f) => ({ ...f, image }))}
            onBusyChange={setUploadingImage}
          />
        </FormGroup>

        <FormGroup title="基本信息">
          <Input
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="商品名称 *"
            className="h-9 text-cn-sm"
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              value={form.barcode}
              onChange={(e) => setForm((f) => ({ ...f, barcode: e.target.value }))}
              placeholder="条码"
              className="num h-9 text-cn-sm"
            />
            <Input
              value={form.category}
              onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
              placeholder="分类"
              className="h-9 text-cn-sm"
            />
          </div>
          <Input
            value={form.unit}
            onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}
            placeholder="单位（件 / 箱 / kg）"
            className="h-9 text-cn-sm"
          />
        </FormGroup>

        <FormGroup title="价格与库存">
          <div className="grid grid-cols-2 gap-3">
            <Input
              type="number"
              step="0.01"
              value={form.costPrice || ''}
              onChange={(e) => setForm((f) => ({ ...f, costPrice: Number(e.target.value) }))}
              placeholder="成本价"
              className="num h-9 text-cn-sm"
            />
            <Input
              type="number"
              step="0.01"
              value={form.retailPrice || ''}
              onChange={(e) => setForm((f) => ({ ...f, retailPrice: Number(e.target.value) }))}
              placeholder="零售价"
              className="num h-9 text-cn-sm"
            />
          </div>
          <Input
            type="number"
            value={form.minStock || ''}
            onChange={(e) => setForm((f) => ({ ...f, minStock: Number(e.target.value) }))}
            placeholder="安全库存"
            className="num h-9 text-cn-sm"
          />
          <Input
            type="number"
            value={form.maxStock || ''}
            onChange={(e) => setForm((f) => ({ ...f, maxStock: Number(e.target.value) }))}
            placeholder="最大库存（补货目标）"
            className="num h-9 text-cn-sm"
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="number"
              value={form.moq || ''}
              onChange={(e) => setForm((f) => ({ ...f, moq: Number(e.target.value) }))}
              placeholder="最小起订量"
              className="num h-9 text-cn-sm"
            />
            <Input
              type="number"
              value={form.packSize || ''}
              onChange={(e) => setForm((f) => ({ ...f, packSize: Number(e.target.value) }))}
              placeholder="包装倍数"
              className="num h-9 text-cn-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="number"
              value={form.leadTimeDays || ''}
              onChange={(e) => setForm((f) => ({ ...f, leadTimeDays: Number(e.target.value) }))}
              placeholder="提前期（天）"
              className="num h-9 text-cn-sm"
            />
            <Input
              type="number"
              value={form.safetyStock || ''}
              onChange={(e) => setForm((f) => ({ ...f, safetyStock: Number(e.target.value) }))}
              placeholder="安全库存"
              className="num h-9 text-cn-sm"
            />
          </div>
          {form.retailPrice > 0 && form.costPrice > 0 && (
            <p className="text-cn-xs text-ink-3">
              毛利率 {(((form.retailPrice - form.costPrice) / form.retailPrice) * 100).toFixed(1)}% ·
              单件毛利 ¥{(form.retailPrice - form.costPrice).toFixed(2)}
            </p>
          )}
        </FormGroup>

        <FormGroup title="描述">
          <Textarea
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            placeholder="规格说明、包装、保质期等"
            className="min-h-24 text-cn-sm"
          />
        </FormGroup>
      </Drawer>

      <ProductImportDrawer open={importOpen} onOpenChange={setImportOpen} onDone={load} />
    </PageShell>
  );
}
