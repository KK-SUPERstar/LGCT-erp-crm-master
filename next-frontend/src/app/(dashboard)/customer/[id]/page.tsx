'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import dayjs from 'dayjs';
import { get, patch } from '@/lib/api';
import { PageShell, SectionCard, Drawer, Timeline, KeyValue, FormGroup, StatusAxis } from '@/components/kit';
import { Money, StatusTag, ActionLink, EmptyState } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ArrowLeft, Mail, Phone, MapPin, UserRound } from 'lucide-react';

const SALE_STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' }> = {
  draft: { label: '草稿', tone: 'neutral' },
  pending: { label: '待审核', tone: 'warn' },
  approved: { label: '已审核', tone: 'ok' },
  shipped: { label: '已发货', tone: 'ok' },
  completed: { label: '已完成', tone: 'ok' },
  cancelled: { label: '已取消', tone: 'bad' },
};

export default function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  const [client, setClient] = useState<any>(null);
  const [sales, setSales] = useState<any[]>([]);
  const [opportunities, setOpportunities] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [receivables, setReceivables] = useState<any[]>([]);
  const [notes, setNotes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', email: '', address: '', country: '', enabled: true });

  useEffect(() => {
    let alive = true;
    setLoading(true);
    (async () => {
      const [c, s, o, p, r, n] = await Promise.all([
        get<any>(`client/read/${id}`).catch(() => null),
        get<any[]>('sale/list', { items: 100, client: id }).catch(() => []),
        get<any[]>('opportunity/list', { items: 100, client: id }).catch(() => []),
        get<any[]>('payment/list', { items: 100, client: id }).catch(() => []),
        get<any[]>('sale/receivables').catch(() => []),
        get<any[]>('opportunitynote/list', { items: 100, client: id }).catch(() => []),
      ]);
      if (!alive) return;
      setClient(c);
      setSales(s || []);
      setOpportunities(o || []);
      setPayments(p || []);
      setReceivables((r || []).filter((x) => String(x.client?._id || x.client) === String(id)));
      setNotes(n || []);
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [id]);

  const openEdit = () => {
    if (!client) return;
    setForm({
      name: client.name || '',
      phone: client.phone || '',
      email: client.email || '',
      address: client.address || '',
      country: client.country || '',
      enabled: client.enabled !== false,
    });
    setOpen(true);
  };

  const submit = async () => {
    try {
      await patch(`client/update/${id}`, form);
      toast.success('客户资料已更新');
      setOpen(false);
      const c = await get<any>(`client/read/${id}`);
      setClient(c);
    } catch (e: any) {
      toast.error(e?.message || '保存失败');
    }
  };

  const totals = useMemo(() => {
    const turnover = sales
      .filter((s) => s.status !== 'cancelled')
      .reduce((sum, s) => sum + Number(s.totalAmount || 0), 0);
    const unpaid = receivables.reduce(
      (sum, s) =>
        sum +
        Math.max(
          0,
          Number(s.totalAmount || 0) -
            Number(s.paidAmount || 0) -
            Number((s as any).returnDeducted || 0)
        ),
      0
    );
    const pipeline = opportunities
      .filter((o) => o.stage !== 'lost')
      .reduce((sum, o) => sum + Number(o.amount || 0), 0);
    return { turnover, unpaid, pipeline, openOrders: sales.filter((s) => s.status !== 'completed' && s.status !== 'cancelled').length };
  }, [sales, receivables, opportunities]);

  const timeline = useMemo(() => {
    const items: { title: string; meta: string; time: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' | 'brand' }[] = [];
    const TYPE_LABEL: Record<string, string> = {
      call: '电话',
      visit: '上门',
      wechat: '在线',
      email: '邮件',
      other: '沟通',
      stage: '阶段',
    };
    notes.forEach((n) => {
      if (n.type === 'stage') {
        items.push({
          title: n.content,
          meta: n.owner || '',
          time: dayjs(n.date || n.created).format('YYYY-MM-DD'),
          tone: 'brand',
        });
        return;
      }
      items.push({
        title: `${TYPE_LABEL[n.type] || '沟通'}：${n.content}`,
        meta: [n.result, n.nextAction ? `下一步：${n.nextAction}` : '', n.owner].filter(Boolean).join(' · '),
        time: dayjs(n.date || n.created).format('YYYY-MM-DD'),
        tone: 'neutral',
      });
    });
    sales.forEach((s) => {
      items.push({
        title: `创建销售单 SO-${s.number}`,
        meta: `${s.client?.name || client?.name || ''} · ¥${Number(s.totalAmount || 0).toFixed(2)}`,
        time: dayjs(s.date || s.created).format('YYYY-MM-DD'),
        tone: 'brand',
      });
    });
    payments.forEach((p) => {
      items.push({
        title: `登记收款 ¥${Number(p.amount || 0).toFixed(2)}`,
        meta: p.description || p.ref || '回款登记',
        time: dayjs(p.date).format('YYYY-MM-DD'),
        tone: 'ok',
      });
    });
    opportunities.forEach((o) => {
      items.push({
        title: `商机「${o.name}」进入${o.stage === 'won' ? '赢单' : '推进'}`,
        meta: `预计 ¥${Number(o.amount || 0).toFixed(2)}`,
        time: dayjs(o.stageChangedAt || o.created).format('YYYY-MM-DD'),
        tone: o.stage === 'lost' ? 'bad' : o.stage === 'won' ? 'ok' : 'warn',
      });
    });
    return items.sort((a, b) => (a.time < b.time ? 1 : -1)).slice(0, 16);
  }, [sales, payments, opportunities, notes, client]);

  if (loading) {
    return (
      <PageShell title="客户详情" subtitle="加载中…">
        <Skeleton className="h-40 rounded-card" />
      </PageShell>
    );
  }

  if (!client) {
    return (
      <PageShell title="客户详情" subtitle="未找到该客户">
        <EmptyState title="客户不存在" description="可能已被删除，返回客户列表重新选择" />
        <div className="mt-4">
          <Button variant="outline" onClick={() => router.push('/customer')}>
            <ArrowLeft className="mr-1 h-4 w-4" strokeWidth={1.5} /> 返回客户列表
          </Button>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell
      title={client.name}
      subtitle={`${client.country || '未填写地区'} · 负责人 ${client.assigned || '未指派'}`}
      actions={
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => router.push('/customer')}>
            <ArrowLeft className="mr-1 h-4 w-4" strokeWidth={1.5} /> 返回列表
          </Button>
          <Button onClick={openEdit}>编辑客户</Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* 左：基本信息 + 跟进时间线（8 栅格） */}
        <div className="space-y-4 lg:col-span-8">
          <SectionCard title="基本信息" hint="客户资料唯一入口">
            <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
              <div>
                <KeyValue label="客户名称">{client.name}</KeyValue>
                <KeyValue label="联系电话">
                  <span className="inline-flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.5} />
                    {client.phone || '—'}
                  </span>
                </KeyValue>
                <KeyValue label="邮箱">
                  <span className="inline-flex items-center gap-1.5">
                    <Mail className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.5} />
                    {client.email || '—'}
                  </span>
                </KeyValue>
              </div>
              <div>
                <KeyValue label="地区">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.5} />
                    {client.country || '—'}
                  </span>
                </KeyValue>
                <KeyValue label="地址">{client.address || '—'}</KeyValue>
                <KeyValue label="合作状态">
                  <StatusTag tone={client.enabled === false ? 'neutral' : 'ok'}>
                    {client.enabled === false ? '已停用' : '合作中'}
                  </StatusTag>
                </KeyValue>
              </div>
            </div>
          </SectionCard>

          <SectionCard
            title="跟进时间线"
            hint={`销售单、收款、商机推进、跟进记录共 ${timeline.length} 条，按时间倒序`}
            extra={<ActionLink onClick={() => router.push('/opportunities')}>去商机里记跟进</ActionLink>}
          >
            {timeline.length === 0 ? (
              <EmptyState title="还没有跟进记录" description="创建销售单、推进商机或记录跟进后，时间线会自动追加" />
            ) : (
              <Timeline
                items={timeline.map((t) => ({
                  title: t.title,
                  meta: t.meta,
                  time: t.time,
                  tone: t.tone,
                }))}
              />
            )}
          </SectionCard>

          <SectionCard title="关联销售订单" hint={`共 ${sales.length} 张`} padding={false}>
            {sales.length === 0 ? (
              <EmptyState title="还没有销售订单" description="从客户详情发起第一张订单" />
            ) : (
              <table className="w-full border-collapse">
                <thead>
                  <tr className="bg-raised text-cn-xs font-medium text-ink-2">
                    <th className="h-10 px-5 text-left">单号</th>
                    <th className="h-10 px-4 text-left">日期</th>
                    <th className="h-10 px-4 text-right">金额</th>
                    <th className="h-10 px-4 text-left">发货</th>
                    <th className="h-10 px-4 text-left">状态</th>
                  </tr>
                </thead>
                <tbody>
                  {sales.map((s) => (
                    <tr key={s._id} className="h-12 border-b border-line-subtle last:border-0 hover:bg-raised/60">
                      <td className="px-5">
                        <button
                          type="button"
                          className="num text-cn-sm text-brand-strong hover:underline"
                          onClick={() => router.push(`/sale/print/${s._id}`)}
                        >
                          #{s.number}
                        </button>
                      </td>
                      <td className="num px-4 text-cn-xs text-ink-3">{dayjs(s.date || s.created).format('YYYY-MM-DD')}</td>
                      <td className="px-4 text-right"><Money value={s.totalAmount} className="text-cn-sm" /></td>
                      <td className="px-4 text-cn-sm text-ink-2">
                        {s.deliveryStatus === 'confirmed' ? '已发货' : '待发货'}
                      </td>
                      <td className="px-4">
                        <StatusTag tone={(SALE_STATUS[s.status] || SALE_STATUS.draft).tone}>
                          {(SALE_STATUS[s.status] || SALE_STATUS.draft).label}
                        </StatusTag>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </SectionCard>
        </div>

        {/* 右：三张摘要卡（4 栅格） */}
        <div className="space-y-4 lg:col-span-4">
          <SectionCard title="商机">
            <p className="num text-cn-metric font-semibold text-brand-rail">¥ {totals.pipeline.toLocaleString('zh-CN')}</p>
            <p className="mt-1 text-cn-xs text-ink-3">未输单商机金额合计 · {opportunities.length} 个</p>
            <div className="mt-3 space-y-2 border-t border-line-subtle pt-3">
              {opportunities.slice(0, 4).map((o) => (
                <div key={o._id} className="flex items-center justify-between gap-2 text-cn-sm">
                  <span className="min-w-0 truncate text-ink">{o.name}</span>
                  <span className="num shrink-0 text-cn-xs text-ink-2">¥{Number(o.amount || 0).toFixed(0)}</span>
                </div>
              ))}
              {opportunities.length === 0 && <p className="text-cn-sm text-ink-3">暂无商机</p>}
            </div>
            <div className="mt-3">
              <ActionLink tone="primary" onClick={() => router.push('/opportunities')}>
                打开商机看板
              </ActionLink>
            </div>
          </SectionCard>

          <SectionCard title="订单">
            <p className="num text-cn-metric font-semibold text-ink">¥ {totals.turnover.toLocaleString('zh-CN')}</p>
            <p className="mt-1 text-cn-xs text-ink-3">累计成交额 · {totals.openOrders} 张在途</p>
            <div className="mt-3 border-t border-line-subtle pt-3">
              <StatusAxis steps={['下单', '审核', '发货', '收款']} current={Math.min(3, totals.openOrders > 0 ? 1 : 0)} />
            </div>
          </SectionCard>

          <SectionCard title="应收">
            <p
              className={
                'num text-cn-metric font-semibold ' + (totals.unpaid > 0 ? 'text-bad' : 'text-ok')
              }
            >
              ¥ {totals.unpaid.toLocaleString('zh-CN')}
            </p>
            <p className="mt-1 text-cn-xs text-ink-3">
              {receivables.length} 张未核销单据{totals.unpaid > 0 ? ' · 需跟进回款' : ''}
            </p>
            <div className="mt-3 border-t border-line-subtle pt-3">
              <KeyValue label="最近收款">
                {payments[0] ? (
                  <span className="num">¥{Number(payments[0].amount || 0).toFixed(2)}</span>
                ) : (
                  '—'
                )}
              </KeyValue>
            </div>
          </SectionCard>

          <SectionCard title="联系人">
            <div className="space-y-2 text-cn-sm">
              <div className="flex items-center gap-2 text-ink">
                <UserRound className="h-4 w-4 text-ink-3" strokeWidth={1.5} />
                <span className="truncate">{client.name}</span>
              </div>
              <p className="text-cn-xs text-ink-3">{client.phone || '未填写电话'}</p>
              <p className="text-cn-xs text-ink-3">{client.email || '未填写邮箱'}</p>
            </div>
          </SectionCard>
        </div>
      </div>

      <Drawer
        open={open}
        onOpenChange={setOpen}
        title="编辑客户"
        description="字段分「基本信息 / 联系与地址」两组"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button onClick={submit}>保存</Button>
          </div>
        }
      >
        <FormGroup title="基本信息">
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">客户名称</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">合作状态</Label>
            <div className="flex gap-2">
              <Button
                variant={form.enabled ? 'default' : 'outline'}
                size="sm"
                onClick={() => setForm({ ...form, enabled: true })}
              >
                合作中
              </Button>
              <Button
                variant={!form.enabled ? 'default' : 'outline'}
                size="sm"
                onClick={() => setForm({ ...form, enabled: false })}
              >
                已停用
              </Button>
            </div>
          </div>
        </FormGroup>
        <FormGroup title="联系与地址">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">电话</Label>
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">邮箱</Label>
              <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
          </div>
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">地区</Label>
            <Input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} />
          </div>
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">地址</Label>
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </div>
        </FormGroup>
      </Drawer>
    </PageShell>
  );
}
