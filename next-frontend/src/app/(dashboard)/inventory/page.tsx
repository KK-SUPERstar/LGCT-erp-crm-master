'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import dayjs from 'dayjs';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Drawer, KeyValue, FilterChip } from '@/components/kit';
import { StatusTag, EmptyState, Num, Money } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PackagePlus, Search, TriangleAlert, Download } from 'lucide-react';
import { exportCsv } from '@/lib/export-csv';

const TYPE_MAP: Record<string, { text: string; sign: string; tone: 'ok' | 'warn' | 'neutral' }> = {
  in: { text: '入库', sign: '+', tone: 'ok' },
  out: { text: '出库', sign: '-', tone: 'warn' },
};

/** 库存流水来源：中文名 + 可跳转的业务页 */
const SOURCE_MAP: Record<string, { text: string; href?: string }> = {
  purchase: { text: '采购入库', href: '/purchase/orders' },
  purchaseReturn: { text: '采购退货', href: '/purchase-return' },
  sale: { text: '销售出库', href: '/sale' },
  saleReturn: { text: '销售退货', href: '/sale-return' },
  opening: { text: '期初建账' },
  manual: { text: '手工调整' },
};

export default function InventoryPage() {
  const [products, setProducts] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [flows, setFlows] = useState<any[]>([]);
  const [metaLoading, setMetaLoading] = useState(false);
  const [flowLoading, setFlowLoading] = useState(false);
  const [flowType, setFlowType] = useState<'all' | 'in' | 'out'>('all');
  const [flowSelectedKeys, setFlowSelectedKeys] = useState<string[]>([]);
  const [flowDetailTarget, setFlowDetailTarget] = useState<any | null>(null);
  const [q, setQ] = useState('');
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [productPage, setProductPage] = useState(1);
  const [detailTarget, setDetailTarget] = useState<any | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const PRODUCT_PAGE_SIZE = 20;

  const loadMeta = useCallback(async () => {
    setMetaLoading(true);
    try {
      const [prodRes, alertRes] = await Promise.all([
        http.get('product/list', { params: { page: 1, items: 1000 } }).catch(() => null),
        http.get('product/stockAlert').catch(() => null),
      ]);
      setProducts(prodRes?.data?.result || []);
      setAlerts(alertRes?.data?.result || []);
      setSelectedKeys([]);
    } catch (e: any) {
      toast.error(e?.message || '库存加载失败');
    } finally {
      setMetaLoading(false);
    }
  }, []);

  const loadFlows = useCallback(async (page: number, size: number, type: 'all' | 'in' | 'out') => {
    setFlowLoading(true);
    try {
      const flowRes = await http.get('inventory/list', {
        params: { page, items: size, ...(type === 'all' ? {} : { type }) },
      });
      setFlows(flowRes?.data?.result || []);
      if (flowRes?.data?.pagination) {
        setPagination((p) => ({ ...p, page, count: flowRes.data.pagination.count, size }));
      }
    } catch (e: any) {
      toast.error(e?.message || '流水加载失败');
    } finally {
      setFlowLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    loadFlows(pagination.page, pagination.size, flowType);
  }, [pagination.page, pagination.size, flowType, loadFlows]);

  useEffect(() => {
    setFlowSelectedKeys([]);
  }, [flowType]);

  const goFlowPage = (page: number) => {
    // 保留当前滚动位置与筛选条件，不再把页面拉回流水区顶部
    setPagination((prev) => ({ ...prev, page }));
  };

  const changeFlowSize = (size: number) => {
    setPagination((prev) => ({ ...prev, page: 1, size }));
  };

  const changeFlowType = (type: 'all' | 'in' | 'out') => {
    setFlowType(type);
    setPagination((prev) => ({ ...prev, page: 1 }));
  };

  const stats = useMemo(() => {
    const zero = products.filter((p) => Number(p.stock || 0) <= 0).length;
    const totalValue = products.reduce(
      (s, p) => s + Number(p.stock || 0) * Number(p.costPrice || p.unitPrice || 0),
      0
    );
    return { zero, totalValue };
  }, [products]);

  const filteredProducts = useMemo(() => {
    const kw = q.trim();
    if (!kw) return products;
    return products.filter((p) => `${p.name || ''}${p.barcode || ''}`.includes(kw));
  }, [products, q]);

  const pagedProducts = useMemo(
    () => filteredProducts.slice((productPage - 1) * PRODUCT_PAGE_SIZE, productPage * PRODUCT_PAGE_SIZE),
    [filteredProducts, productPage]
  );

  useEffect(() => {
    setSelectedKeys([]);
    setProductPage(1);
  }, [q]);

  const productColumns: Column[] = [
    {
      key: 'name',
      title: '商品',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate text-cn-sm text-ink">{r.name}</p>
          <p className="num truncate text-cn-xs text-ink-3">{r.barcode || '—'}</p>
        </div>
      ),
    },
    {
      key: 'stock',
      title: '库存',
      className: 'text-right',
      render: (r) => {
        const stock = Number(r.stock || 0);
        return (
          <span className={stock <= 0 ? 'text-bad' : 'text-ink'}>
            <Num>{stock.toFixed(0)}</Num>
          </span>
        );
      },
    },
    {
      key: 'minStock',
      title: '安全库存',
      className: 'text-right',
      render: (r) => <Num className="text-ink-3">{Number(r.minStock || 0).toFixed(0)}</Num>,
    },
    {
      key: 'stock',
      title: '状态',
      render: (r) => {
        const stock = Number(r.stock || 0);
        const min = Number(r.minStock || 0);
        if (stock <= 0) return <StatusTag tone="bad">无库存</StatusTag>;
        if (stock <= min) return <StatusTag tone="warn">低于安全库存</StatusTag>;
        return <StatusTag tone="ok">充足</StatusTag>;
      },
    },
  ];

  const flowColumns: Column[] = [
    {
      key: 'product',
      title: '商品',
      render: (r) => (
        <span className="block max-w-[220px] truncate text-cn-sm text-ink" title={r.product?.name || '—'}>
          {r.product?.name || '—'}
        </span>
      ),
    },
    {
      key: 'type',
      title: '类型',
      render: (r) => (
        <StatusTag tone={(TYPE_MAP[r.type] || { tone: 'neutral' }).tone}>
          {(TYPE_MAP[r.type] || { text: r.type }).text}
        </StatusTag>
      ),
    },
    {
      key: 'quantity',
      title: '数量',
      className: 'text-right',
      render: (r) => {
        const t = TYPE_MAP[r.type];
        return (
          <span className={r.type === 'out' ? 'text-warn' : 'text-ok'}>
            <Num>
              {t ? `${t.sign}${Number(r.quantity || 0)}` : Number(r.quantity || 0)}
            </Num>
          </span>
        );
      },
    },
    {
      key: 'sourceNumber',
      title: '来源单据',
      render: (r) => {
        if (!r.sourceNumber) return <span className="text-cn-xs text-ink-3">—</span>;
        const src = SOURCE_MAP[r.sourceType] || { text: r.sourceType || '未知来源' };
        const label = `${src.text} #${String(r.sourceNumber).replace(/\.0+$/, '')}`;
        return src.href ? (
          <Link
            href={src.href}
            onClick={(e) => e.stopPropagation()}
            className="num text-cn-xs text-brand-strong hover:underline"
          >
            {label}
          </Link>
        ) : (
          <span className="num text-cn-xs text-ink-2">{label}</span>
        );
      },
    },
    {
      key: 'note',
      title: '经手 / 备注',
      render: (r) => {
        const text = r.note === 'opening balance calibration' ? '期初库存校准' : r.note || r.createdBy?.name || '—';
        return (
          <span className="block max-w-[240px] truncate text-cn-xs text-ink-3" title={text}>
            {text}
          </span>
        );
      },
    },
    {
      key: 'date',
      title: '时间',
      className: 'text-right',
      render: (r) => (
        <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD HH:mm') : '—'}</span>
      ),
    },
  ];

  return (
    <PageShell
      title="库存查询与流水"
      subtitle="随时回答「哪个规格、还有多少、货从哪来、又去了哪」"
      actions={
        <Button asChild>
          <Link href="/inventory/sheet">
            <PackagePlus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 盘点 / 批量导入
          </Link>
        </Button>
      }
    >
      {/* 预警区：三列卡 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <MetricCard
          label="低于安全库存"
          tone="accent"
          value={alerts.length}
          unit="个规格"
          delta={alerts.length > 0 ? { text: '需补货', tone: 'bad' } : { text: '库存健康', tone: 'ok' }}
        />
        <MetricCard label="零库存规格" value={stats.zero} unit="个" hint="库存为 0，无法出库" />
        <MetricCard label="库存成本合计" value={`¥ ${stats.totalValue.toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`} hint="按成本价估算，仅作参考" />
      </div>

      {/* 预警清单 */}
      {alerts.length > 0 && (
        <div className="mt-4">
          <SectionCard title="库存预警" hint="低于安全库存的商品，按缺口从大到小" padding={false}>
            <ul className="divide-y divide-line-subtle">
              {alerts.slice(0, 6).map((a) => (
                <li key={a._id} className="flex items-center gap-3 px-5 py-2.5">
                  <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={1.5} />
                  <span className="min-w-0 flex-1 truncate text-cn-sm text-ink">{a.name}</span>
                  <span className="num text-cn-xs text-ink-2">现 <Num>{Number(a.stock || 0).toFixed(0)}</Num></span>
                  <span className="num text-cn-xs text-ink-3">安全 <Num>{Number(a.minStock || 0).toFixed(0)}</Num></span>
                  <span className="num w-16 text-right text-cn-xs text-bad">
                    缺口 {Math.max(0, Number(a.minStock || 0) - Number(a.stock || 0)).toFixed(0)}
                  </span>
                </li>
              ))}
            </ul>
          </SectionCard>
        </div>
      )}

      {/* 库存总览 */}
      <div className="mt-4">
        <SectionCard
          title="库存总览"
          hint="库存为账面数量，采购入库、销售出库、退货与盘点后自动更新"
          padding={false}
          extra={
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
              <Input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setProductPage(1);
                }}
                placeholder="商品名 / 条码"
                className="h-8 w-48 bg-surface pl-8 text-cn-xs"
              />
            </div>
          }
        >
          {filteredProducts.length === 0 ? (
            <EmptyState title="没有匹配的商品" description="换个关键词，或先到商品页新增" />
          ) : (
            <DataTable
              columns={productColumns}
              data={pagedProducts}
              rowKey={(r) => r._id}
              loading={metaLoading}
              onRowClick={(r) => setDetailTarget(r)}
              selectable
              selectedKeys={selectedKeys}
              onSelectionChange={setSelectedKeys}
              stickyFirstColumn
              maxHeight={440}
              bulkActions={(rows) => (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    exportCsv(
                      `库存总览-${new Date().toISOString().slice(0, 10)}`,
                      rows,
                      [
                        { key: 'name', title: '商品' },
                        { key: 'barcode', title: '条码' },
                        { key: 'stock', title: '账面库存' },
                        { key: 'minStock', title: '安全库存' },
                        { key: 'costPrice', title: '成本价' },
                        { value: (r) => Number(r.stock || 0) * Number(r.costPrice || 0), title: '库存成本' },
                      ]
                    )
                  }
                >
                  <Download className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} /> 导出所选
                </Button>
              )}
              pagination={{ page: productPage, count: filteredProducts.length, size: PRODUCT_PAGE_SIZE }}
              onPageChange={setProductPage}
            />
          )}
        </SectionCard>
      </div>

      {/* 出入库流水 */}
      <div className="mt-4">
        <SectionCard
          title="出入库流水"
          hint="按时间倒序，数量带正负号；翻页保留当前筛选与滚动位置"
          padding={false}
          extra={
            <div className="flex items-center gap-1.5">
              <FilterChip active={flowType === 'all'} onClick={() => changeFlowType('all')}>
                全部
              </FilterChip>
              <FilterChip active={flowType === 'in'} onClick={() => changeFlowType('in')}>
                入库
              </FilterChip>
              <FilterChip active={flowType === 'out'} onClick={() => changeFlowType('out')}>
                出库
              </FilterChip>
            </div>
          }
        >
          <DataTable
            columns={flowColumns}
            data={flows}
            rowKey={(r) => r._id}
            loading={flowLoading}
            pagination={pagination}
            onPageChange={goFlowPage}
            onPageSizeChange={changeFlowSize}
            onRowClick={(r) => setFlowDetailTarget(r)}
            selectable
            selectedKeys={flowSelectedKeys}
            onSelectionChange={setFlowSelectedKeys}
            stickyFirstColumn
            fixedHeight={480}
            scrollResetKey={flowType}
            bulkActions={(rows) => (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  exportCsv(
                    `出入库流水-${new Date().toISOString().slice(0, 10)}`,
                    rows,
                    [
                      { value: (r) => r.product?.name, title: '商品' },
                      { value: (r) => r.product?.barcode, title: '条码' },
                      { value: (r) => TYPE_MAP[r.type]?.text || r.type, title: '类型' },
                      { key: 'quantity', title: '数量' },
                      { key: 'unitCost', title: '单位成本' },
                      { value: (r) => r.sourceNumber, title: '来源单号' },
                      { value: (r) => SOURCE_MAP[r.sourceType]?.text || r.sourceType, title: '来源类型' },
                      { value: (r) => (r.date ? dayjs(r.date).format('YYYY-MM-DD HH:mm') : ''), title: '时间' },
                      { key: 'note', title: '备注' },
                    ]
                  )
                }
              >
                <Download className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} /> 导出所选
              </Button>
            )}
          />
        </SectionCard>
      </div>

      <Drawer
        open={!!flowDetailTarget}
        onOpenChange={(o) => !o && setFlowDetailTarget(null)}
        title={flowDetailTarget?.product?.name || '流水详情'}
        description={
          flowDetailTarget
            ? `${TYPE_MAP[flowDetailTarget.type]?.text || flowDetailTarget.type || '库存变动'} · ${
                flowDetailTarget.date ? dayjs(flowDetailTarget.date).format('YYYY-MM-DD HH:mm') : '—'
              }`
            : ''
        }
        width={560}
        footer={
          flowDetailTarget ? (
            <div className="flex justify-end gap-2">
              {flowDetailTarget.product?._id && (
                <Button variant="outline" asChild>
                  <Link href={`/product?focus=${flowDetailTarget.product._id}`}>商品档案</Link>
                </Button>
              )}
              {SOURCE_MAP[flowDetailTarget.sourceType]?.href && (
                <Button asChild>
                  <Link href={SOURCE_MAP[flowDetailTarget.sourceType]!.href!}>
                    查看{SOURCE_MAP[flowDetailTarget.sourceType]?.text || '来源单据'}
                  </Link>
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {flowDetailTarget && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-card border border-line bg-surface px-4 py-3">
                <p className="text-cn-xs text-ink-3">变动方向</p>
                <p className="mt-1 text-cn-base font-semibold">
                  <StatusTag tone={TYPE_MAP[flowDetailTarget.type]?.tone || 'neutral'}>
                    {TYPE_MAP[flowDetailTarget.type]?.text || flowDetailTarget.type || '—'}
                  </StatusTag>
                </p>
              </div>
              <div className="rounded-card border border-line bg-surface px-4 py-3">
                <p className="text-cn-xs text-ink-3">变动数量</p>
                <p
                  className={`num mt-1 text-cn-metric font-semibold ${
                    flowDetailTarget.type === 'out' ? 'text-warn' : 'text-ok'
                  }`}
                >
                  {TYPE_MAP[flowDetailTarget.type]?.sign || ''}
                  {Number(flowDetailTarget.quantity || 0)}
                </p>
              </div>
            </div>

            <div className="rounded-card border border-line px-4 py-3">
              <KeyValue label="商品">{flowDetailTarget.product?.name || '—'}</KeyValue>
              <KeyValue label="条码">
                <span className="num">{flowDetailTarget.product?.barcode || '—'}</span>
              </KeyValue>
              <KeyValue label="来源类型">
                {SOURCE_MAP[flowDetailTarget.sourceType]?.text || flowDetailTarget.sourceType || '—'}
              </KeyValue>
              <KeyValue label="来源单号">
                {flowDetailTarget.sourceNumber ? (
                  <span className="num">
                    #{String(flowDetailTarget.sourceNumber).replace(/\.0+$/, '')}
                  </span>
                ) : (
                  '—'
                )}
              </KeyValue>
              <KeyValue label="单位成本">
                <Money value={flowDetailTarget.unitCost} />
              </KeyValue>
              <KeyValue label="成本金额">
                <Money value={Number(flowDetailTarget.quantity || 0) * Number(flowDetailTarget.unitCost || 0)} />
              </KeyValue>
              <KeyValue label="发生时间">
                <span className="num">
                  {flowDetailTarget.date ? dayjs(flowDetailTarget.date).format('YYYY-MM-DD HH:mm') : '—'}
                </span>
              </KeyValue>
              <KeyValue label="经手 / 备注">
                {flowDetailTarget.note === 'opening balance calibration'
                  ? '期初库存校准'
                  : flowDetailTarget.note || flowDetailTarget.createdBy?.name || '—'}
              </KeyValue>
              <KeyValue label="当前库存">
                <Num>
                  {(() => {
                    const product = products.find((p) => p._id === flowDetailTarget.product?._id);
                    return product ? Number(product.stock || 0) : '—';
                  })()}
                </Num>
              </KeyValue>
            </div>

            {SOURCE_MAP[flowDetailTarget.sourceType]?.href && (
              <p className="rounded-control border border-line bg-page px-3 py-2 text-cn-xs leading-relaxed text-ink-3">
                该流水由业务单据自动生成，数量与成本不能在这里直接修改；需要冲销时请到来源单据处理。
              </p>
            )}
          </div>
        )}
      </Drawer>

      <Drawer
        open={!!detailTarget}
        onOpenChange={(o) => !o && setDetailTarget(null)}
        title={detailTarget?.name || '库存详情'}
        description={detailTarget?.barcode ? `条码 ${detailTarget.barcode}` : '该商品暂无条码'}
        width={480}
        footer={
          detailTarget ? (
            <div className="flex justify-end gap-2">
              <Button variant="outline" asChild>
                <Link href={`/product?focus=${detailTarget._id}`}>商品档案</Link>
              </Button>
              <Button asChild>
                <Link href="/purchase/replenish">去补货</Link>
              </Button>
            </div>
          ) : undefined
        }
      >
        {detailTarget && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-card border border-line bg-surface px-4 py-3">
                <p className="text-cn-xs text-ink-3">账面库存</p>
                <p className="num mt-1 text-cn-metric font-semibold text-ink">{Number(detailTarget.stock || 0)}</p>
                <p className="text-cn-xs text-ink-3">{detailTarget.unit || '件'} · 可用库存以出库页为准</p>
              </div>
              <div className="rounded-card border border-line bg-surface px-4 py-3">
                <p className="text-cn-xs text-ink-3">安全库存</p>
                <p className="num mt-1 text-cn-metric font-semibold text-ink">{Number(detailTarget.minStock || 0)}</p>
                <p className="text-cn-xs text-ink-3">低于该值时进入预警</p>
              </div>
            </div>

            <div className="rounded-card border border-line px-4 py-3">
              <KeyValue label="库存状态">
                {Number(detailTarget.stock || 0) <= 0 ? (
                  <StatusTag tone="bad">无库存</StatusTag>
                ) : Number(detailTarget.stock || 0) <= Number(detailTarget.minStock || 0) ? (
                  <StatusTag tone="warn">低于安全库存</StatusTag>
                ) : (
                  <StatusTag tone="ok">充足</StatusTag>
                )}
              </KeyValue>
              <KeyValue label="建议补货">
                <Num>{Math.max(0, Number(detailTarget.minStock || 0) - Number(detailTarget.stock || 0))}</Num>
              </KeyValue>
              <KeyValue label="成本价"><Money value={detailTarget.costPrice} /></KeyValue>
              <KeyValue label="零售价"><Money value={detailTarget.retailPrice} /></KeyValue>
              <KeyValue label="库存成本">
                <Money value={Number(detailTarget.stock || 0) * Number(detailTarget.costPrice || 0)} />
              </KeyValue>
              <KeyValue label="分类">{detailTarget.category || '—'}</KeyValue>
            </div>

            {Number(detailTarget.stock || 0) <= Number(detailTarget.minStock || 0) && (
              <p className="rounded-control border border-warn/30 bg-warn-bg px-3 py-2 text-cn-xs leading-relaxed text-warn">
                当前库存已低于安全线，建议补货 {Math.max(0, Number(detailTarget.minStock || 0) - Number(detailTarget.stock || 0))} {detailTarget.unit || '件'}；采购入库后库存与成本会自动更新。
              </p>
            )}
          </div>
        )}
      </Drawer>
    </PageShell>
  );
}
