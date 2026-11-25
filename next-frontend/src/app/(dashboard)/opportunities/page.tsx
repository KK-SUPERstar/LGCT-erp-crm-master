'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import dayjs from 'dayjs';
import { get, post, patch, del } from '@/lib/api';
import { PageShell, Drawer, FormGroup, FilterChip, MetricCard, Timeline } from '@/components/kit';
import { Money, ActionLink, StatusTag } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Plus } from 'lucide-react';

interface Opportunity {
  _id: string;
  name: string;
  client?: { _id: string; name: string } | string;
  stage: string;
  amount: number;
  probability: number;
  expectedDate?: string;
  owner?: string;
  source?: string;
  note?: string;
  lostReason?: string;
  stageChangedAt?: string;
  created?: string;
}

const STAGES = [
  { key: 'lead', label: '线索', bar: 'bg-info', prob: 10 },
  { key: 'qualified', label: '初步接洽', bar: 'bg-viz-bar-soft', prob: 30 },
  { key: 'proposal', label: '方案报价', bar: 'bg-viz-bar', prob: 50 },
  { key: 'negotiation', label: '商务谈判', bar: 'bg-warn', prob: 70 },
  { key: 'won', label: '赢单', bar: 'bg-ok', prob: 100 },
];

const LOST_STAGE = { key: 'lost', label: '输单', bar: 'bg-bad' };

export default function OpportunitiesPage() {
  const router = useRouter();
  const [rows, setRows] = useState<Opportunity[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showLost, setShowLost] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Opportunity | null>(null);

  // 跟进记录抽屉
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteRow, setNoteRow] = useState<Opportunity | null>(null);
  const [notes, setNotes] = useState<any[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [noteForm, setNoteForm] = useState({ type: 'call', content: '', result: '', nextAction: '', nextDate: '' });
  const [noteSaving, setNoteSaving] = useState(false);
  const [form, setForm] = useState({
    name: '',
    client: '',
    amount: '',
    expectedDate: '',
    owner: '',
    source: '',
    note: '',
    stage: 'lead',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await get<Opportunity[]>('opportunity/list', { items: 200, sortBy: 'amount', sortValue: '-1' });
      setRows(list || []);
    } catch (e: any) {
      toast.error(e?.message || '商机加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    get<any[]>('client/list', { items: 200 })
      .then((list) => setClients(list || []))
      .catch(() => setClients([]));
  }, [load]);

  const grouped = useMemo(() => {
    const map: Record<string, Opportunity[]> = {};
    [...STAGES.map((s) => s.key), LOST_STAGE.key].forEach((k) => (map[k] = []));
    rows.forEach((r) => {
      const k = map[r.stage] ? r.stage : 'lead';
      map[k].push(r);
    });
    return map;
  }, [rows]);

  const listFor = (key: string) => (key === LOST_STAGE.key && !showLost ? [] : grouped[key] || []);

  const stats = useMemo(() => {
    const open = rows.filter((r) => r.stage !== 'won' && r.stage !== 'lost');
    const pipeline = open.reduce((s, r) => s + Number(r.amount || 0), 0);
    const weighted = open.reduce((s, r) => s + (Number(r.amount || 0) * Number(r.probability || 0)) / 100, 0);
    const won = rows.filter((r) => r.stage === 'won');
    const wonAmount = won.reduce((s, r) => s + Number(r.amount || 0), 0);
    const thisMonth = dayjs().format('YYYY-MM');
    const wonThisMonth = won.filter((r) => r.stageChangedAt && dayjs(r.stageChangedAt).format('YYYY-MM') === thisMonth);
    const lost = rows.filter((r) => r.stage === 'lost');
    return { open: open.length, pipeline, weighted, wonAmount, wonCount: won.length, wonMTD: wonThisMonth.length, lostCount: lost.length };
  }, [rows]);

  const toOrder = (row: Opportunity) => {
    const clientId = typeof row.client === 'string' ? row.client : row.client?._id || '';
    const qs = new URLSearchParams();
    if (clientId) qs.set('client', clientId);
    if (row.amount) qs.set('amount', String(row.amount));
    qs.set('note', `由商机「${row.name}」转入`);
    router.push(`/sale/create?${qs.toString()}`);
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ name: '', client: '', amount: '', expectedDate: '', owner: '', source: '', note: '', stage: 'lead' });
    setOpen(true);
  };

  const openEdit = (row: Opportunity) => {
    setEditing(row);
    setForm({
      name: row.name || '',
      client: typeof row.client === 'string' ? row.client : row.client?._id || '',
      amount: String(row.amount ?? ''),
      expectedDate: row.expectedDate ? dayjs(row.expectedDate).format('YYYY-MM-DD') : '',
      owner: row.owner || '',
      source: row.source || '',
      note: row.note || '',
      stage: row.stage || 'lead',
    });
    setOpen(true);
  };

  const submit = async () => {
    if (!form.name.trim()) {
      toast.error('请填写商机名称');
      return;
    }
    const payload = {
      name: form.name.trim(),
      client: form.client || null,
      amount: Number(form.amount || 0),
      expectedDate: form.expectedDate ? new Date(form.expectedDate).toISOString() : null,
      owner: form.owner.trim(),
      source: form.source.trim(),
      note: form.note.trim(),
      stage: form.stage,
      probability: STAGES.find((s) => s.key === form.stage)?.prob ?? 10,
    };
    try {
      if (editing) {
        await patch(`opportunity/update/${editing._id}`, payload);
        toast.success('商机已更新');
      } else {
        await post('opportunity/create', payload);
        toast.success('商机已创建');
      }
      setOpen(false);
      load();
    } catch (e: any) {
      toast.error(e?.message || '保存失败');
    }
  };

  const loadNotes = useCallback(async (id: string) => {
    setNotesLoading(true);
    try {
      const list = await get<any[]>('opportunitynote/list', { opportunity: id, items: 50, sortBy: 'date', sortValue: '-1' });
      setNotes(list || []);
    } catch {
      setNotes([]);
    } finally {
      setNotesLoading(false);
    }
  }, []);

  const openNotes = (row: Opportunity) => {
    setNoteRow(row);
    setNoteForm({ type: 'call', content: '', result: '', nextAction: '', nextDate: '' });
    setNoteOpen(true);
    loadNotes(row._id);
  };

  const saveNote = async () => {
    if (!noteRow) return;
    if (!noteForm.content.trim()) {
      toast.error('请填写跟进内容');
      return;
    }
    setNoteSaving(true);
    try {
      const clientId = typeof noteRow.client === 'string' ? noteRow.client : noteRow.client?._id || null;
      await post('opportunitynote/create', {
        opportunity: noteRow._id,
        client: clientId,
        type: noteForm.type,
        content: noteForm.content.trim(),
        result: noteForm.result.trim() || null,
        nextAction: noteForm.nextAction.trim() || null,
        nextDate: noteForm.nextDate ? new Date(noteForm.nextDate).toISOString() : null,
        owner: noteRow.owner || null,
        date: new Date().toISOString(),
      });
      toast.success('跟进记录已保存');
      setNoteForm({ type: 'call', content: '', result: '', nextAction: '', nextDate: '' });
      loadNotes(noteRow._id);
    } catch (e: any) {
      toast.error(e?.message || '保存失败');
    } finally {
      setNoteSaving(false);
    }
  };

  /** 阶段推进后自动留一条跟进记录，保证商机时间轴是真的 */
  const logStage = async (row: Opportunity, toStage: string, reason?: string) => {
    const fromLabel = [...STAGES, LOST_STAGE].find((s) => s.key === row.stage)?.label || row.stage;
    const toLabel = [...STAGES, LOST_STAGE].find((s) => s.key === toStage)?.label || toStage;
    const clientId = typeof row.client === 'string' ? row.client : row.client?._id || null;
    try {
      await post('opportunitynote/create', {
        opportunity: row._id,
        client: clientId,
        type: 'stage',
        content: `阶段推进：「${fromLabel}」→「${toLabel}」`,
        result: reason || null,
        owner: row.owner || null,
        date: new Date().toISOString(),
      });
    } catch {
      /* 留痕失败不影响主流程 */
    }
  };

  const move = async (row: Opportunity, stage: string) => {
    if (row.stage === stage) return;
    if (stage === 'lost') {
      const reason = window.prompt('请输入输单原因（必填）');
      if (!reason?.trim()) return;
      try {
        await patch(`opportunity/update/${row._id}`, {
          stage,
          lostReason: reason.trim(),
          stageChangedAt: new Date().toISOString(),
        });
        toast.success('已标记为输单');
        logStage(row, 'lost', reason.trim());
        load();
      } catch (e: any) {
        toast.error(e?.message || '更新失败');
      }
      return;
    }
    // 乐观更新，失败回滚
    setRows((prev) => prev.map((r) => (r._id === row._id ? { ...r, stage } : r)));
    try {
      await patch(`opportunity/update/${row._id}`, {
        stage,
        probability: STAGES.find((s) => s.key === stage)?.prob ?? 10,
        stageChangedAt: new Date().toISOString(),
      });
      toast.success(`已推进到「${STAGES.find((s) => s.key === stage)?.label}」`);
      logStage(row, stage);
    } catch (e: any) {
      toast.error(e?.message || '推进失败');
      load();
    }
  };

  const remove = async (row: Opportunity) => {
    if (!window.confirm(`确认删除商机「${row.name}」？`)) return;
    try {
      await del(`opportunity/delete/${row._id}`);
      toast.success('已删除');
      load();
    } catch (e: any) {
      toast.error(e?.message || '删除失败');
    }
  };

  return (
    <PageShell
      title="商机看板"
      subtitle="按阶段推进销售机会，赢单可直接转成销售订单"
      range={
        <FilterChip active={showLost} onClick={() => setShowLost((v) => !v)}>
          显示输单
        </FilterChip>
      }
      actions={
        <Button onClick={openCreate}>
          <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新建商机
        </Button>
      }
    >
      {!loading && (
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard label="在跟商机" value={stats.open} unit="个" tone="accent" hint={`输单 ${stats.lostCount} 个`} />
          <MetricCard label="管道总额" value={stats.pipeline} unit="元" />
          <MetricCard label="加权金额" value={stats.weighted} unit="元" hint="按阶段概率折算" />
          <MetricCard label="赢单金额" value={stats.wonAmount} unit="元" hint={`本月赢单 ${stats.wonMTD} 个`} />
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-6">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="h-[320px] animate-pulse rounded-card border border-line bg-surface" />
          ))}
        </div>
      ) : (
        <div className="scroll-thin -mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
          {[...STAGES, ...(showLost ? [LOST_STAGE] : [])].map((stage) => {
            const items = listFor(stage.key);
            const total = items.reduce((s, r) => s + Number(r.amount || 0), 0);
            return (
              <div
                key={stage.key}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(stage.key);
                }}
                onDragLeave={() => setDragOver((v) => (v === stage.key ? null : v))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(null);
                  const id = dragId;
                  setDragId(null);
                  const row = rows.find((r) => r._id === id);
                  if (row) move(row, stage.key);
                }}
                className={
                  'flex w-[280px] shrink-0 flex-col rounded-card border bg-raised/60 transition-colors ' +
                  (dragOver === stage.key ? 'border-brand bg-brand-bg' : 'border-line')
                }
              >
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`h-3 w-1 rounded-tag ${stage.bar}`} />
                    <span className="truncate text-cn-sm font-medium text-ink">{stage.label}</span>
                    <span className="num text-cn-xs text-ink-3">{items.length}</span>
                  </div>
                  <span className="num shrink-0 text-cn-xs text-ink-2">
                    ¥{total.toLocaleString('zh-CN', { maximumFractionDigits: 0 })}
                  </span>
                </div>

                <div className="scroll-thin flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                  {items.length === 0 ? (
                    <p className="px-2 py-8 text-center text-cn-xs text-ink-3">拖动卡片到此列即可推进</p>
                  ) : (
                    items.map((row) => (
                      <article
                        key={row._id}
                        draggable
                        onDragStart={() => setDragId(row._id)}
                        onDragEnd={() => setDragId(null)}
                        className="cursor-grab rounded-card border border-line bg-surface p-3 shadow-card transition-colors hover:border-line-strong active:cursor-grabbing"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="min-w-0 truncate text-cn-sm font-medium text-ink">{row.name}</p>
                          <StatusTag tone={row.stage === 'won' ? 'ok' : row.stage === 'lost' ? 'bad' : 'warn'}>
                            {Number(row.probability || 0)}%
                          </StatusTag>
                        </div>
                        <p className="mt-1 truncate text-cn-xs text-ink-2">
                          {typeof row.client === 'string' ? row.client : row.client?.name || '未关联客户'}
                        </p>
                        <div className="mt-2 flex items-baseline justify-between">
                          <Money value={row.amount} className="text-cn-sm text-ink" />
                          <span className="num text-cn-xs text-ink-3">
                            {row.expectedDate ? dayjs(row.expectedDate).format('MM-DD') : '—'}
                          </span>
                        </div>
                        <div className="mt-2 flex items-center gap-1 border-t border-line-subtle pt-2">
                          <ActionLink onClick={() => openEdit(row)}>编辑</ActionLink>
                          <ActionLink onClick={() => openNotes(row)}>跟进</ActionLink>
                          {row.stage !== 'won' && row.stage !== 'lost' && (
                            <ActionLink
                              tone="primary"
                              onClick={() => move(row, STAGES[Math.min(STAGES.length - 1, STAGES.findIndex((s) => s.key === row.stage) + 1)].key)}
                            >
                              推进
                            </ActionLink>
                          )}
                          {row.stage === 'won' && (
                            <ActionLink tone="primary" onClick={() => toOrder(row)}>
                              转订单
                            </ActionLink>
                          )}
                          <ActionLink tone="danger" onClick={() => remove(row)}>
                            删除
                          </ActionLink>
                        </div>
                      </article>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Drawer
        open={open}
        onOpenChange={setOpen}
        title={editing ? '编辑商机' : '新建商机'}
        description="阶段推进后会自动刷新概率，赢单可直接转销售订单"
        width={560}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button onClick={submit}>{editing ? '保存' : '创建'}</Button>
          </div>
        }
      >
        <FormGroup title="基本信息">
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">商机名称</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例：Q4 老客户复购" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">关联客户</Label>
              <Select value={form.client} onValueChange={(v) => setForm({ ...form, client: v })}>
                <SelectTrigger>
                  <SelectValue placeholder="选择客户" />
                </SelectTrigger>
                <SelectContent>
                  {clients.map((c) => (
                    <SelectItem key={c._id} value={c._id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">预计金额（元）</Label>
              <Input
                type="number"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                placeholder="0"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">预计成交日期</Label>
              <Input type="date" value={form.expectedDate} onChange={(e) => setForm({ ...form, expectedDate: e.target.value })} />
            </div>
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">阶段</Label>
              <Select value={form.stage} onValueChange={(v) => setForm({ ...form, stage: v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STAGES.map((s) => (
                    <SelectItem key={s.key} value={s.key}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </FormGroup>

        <FormGroup title="归属与备注">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">负责人</Label>
              <Input value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} placeholder="销售负责人" />
            </div>
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">来源</Label>
              <Input value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} placeholder="例：老客户转介绍" />
            </div>
          </div>
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">备注</Label>
            <Textarea rows={3} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="推进要点、客户关注点" />
          </div>
        </FormGroup>
      </Drawer>

      <Drawer
        open={noteOpen}
        onOpenChange={setNoteOpen}
        title={noteRow ? `跟进：${noteRow.name}` : '跟进记录'}
        description="记录每次沟通结果与下一步动作，阶段推进会自动留痕"
        width={560}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setNoteOpen(false)}>
              关闭
            </Button>
            <Button onClick={saveNote} disabled={noteSaving}>
              保存跟进
            </Button>
          </div>
        }
      >
        <FormGroup title="新增跟进">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">跟进方式</Label>
              <Select value={noteForm.type} onValueChange={(v) => setNoteForm({ ...noteForm, type: v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="call">电话</SelectItem>
                  <SelectItem value="visit">上门拜访</SelectItem>
                  <SelectItem value="wechat">微信/在线</SelectItem>
                  <SelectItem value="email">邮件</SelectItem>
                  <SelectItem value="other">其他</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">下次跟进日期</Label>
              <Input
                type="date"
                value={noteForm.nextDate}
                onChange={(e) => setNoteForm({ ...noteForm, nextDate: e.target.value })}
              />
            </div>
          </div>
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">沟通内容</Label>
            <Textarea
              rows={3}
              value={noteForm.content}
              onChange={(e) => setNoteForm({ ...noteForm, content: e.target.value })}
              placeholder="客户反馈、价格谈判要点"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">本次结果</Label>
              <Input
                value={noteForm.result}
                onChange={(e) => setNoteForm({ ...noteForm, result: e.target.value })}
                placeholder="例：同意下周寄样"
              />
            </div>
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">下一步动作</Label>
              <Input
                value={noteForm.nextAction}
                onChange={(e) => setNoteForm({ ...noteForm, nextAction: e.target.value })}
                placeholder="例：报价单确认"
              />
            </div>
          </div>
        </FormGroup>

        <FormGroup title="跟进时间轴">
          {notesLoading ? (
            <p className="py-6 text-center text-cn-sm text-ink-3">加载中…</p>
          ) : (
            <Timeline
              empty="还没有跟进记录，先记一条"
              items={notes.map((n) => {
                const TYPE_LABEL: Record<string, string> = {
                  call: '电话',
                  visit: '上门',
                  wechat: '在线',
                  email: '邮件',
                  other: '沟通',
                };
                return {
                  title: n.type === 'stage' ? n.content : `${TYPE_LABEL[n.type] || '沟通'}：${n.content}`,
                  time: n.date ? dayjs(n.date).format('YYYY-MM-DD HH:mm') : undefined,
                  meta: [n.result, n.nextAction ? `下一步：${n.nextAction}` : '', n.owner]
                    .filter(Boolean)
                    .join(' · '),
                  tone: (n.type === 'stage' ? 'brand' : 'neutral') as 'brand' | 'neutral',
                };
              })}
            />
          )}
        </FormGroup>
      </Drawer>
    </PageShell>
  );
}
