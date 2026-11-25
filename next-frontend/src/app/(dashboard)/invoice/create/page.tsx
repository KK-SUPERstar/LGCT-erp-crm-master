'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, useFieldArray, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { get, post } from '@/lib/api';
import { PageShell, SectionCard, MetricCard } from '@/components/kit';
import { Money } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Eye, FileText, Loader2, Plus, Trash2, Upload } from 'lucide-react';

const itemSchema = z.object({
  itemName: z.string().min(1, '明细名称不能为空'),
  quantity: z.coerce.number().min(0, '数量不能为负'),
  price: z.coerce.number().min(0, '单价不能为负'),
});

const schema = z.object({
  client: z.string().min(1, '请选择客户'),
  date: z.string().min(1, '请选择开票日期'),
  expiredDate: z.string().optional().or(z.literal('')),
  taxRate: z.coerce.number().min(0, '税率不能为负'),
  discount: z.coerce.number().min(0, '折扣不能为负'),
  items: z.array(itemSchema).min(1, '至少添加一条明细'),
});

type FormValues = z.infer<typeof schema>;

export default function InvoiceCreatePage() {
  const router = useRouter();
  const [clients, setClients] = useState<any[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [invoiceFile, setInvoiceFile] = useState<{ key: string; name: string; size: number; type: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema as any),
    defaultValues: {
      client: '',
      date: new Date().toISOString().slice(0, 10),
      expiredDate: '',
      taxRate: 0,
      discount: 0,
      items: [{ itemName: '', quantity: 1, price: 0 }],
    },
  });

  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'items' });
  const watchedItems = useWatch({ control: form.control, name: 'items' });
  const taxRate = useWatch({ control: form.control, name: 'taxRate' });
  const discount = useWatch({ control: form.control, name: 'discount' });

  const loadClients = useCallback(async () => {
    try {
      const list = await get<any[]>('client/list', { page: 1, items: 1000 });
      setClients(list || []);
    } catch {
      /* 忽略客户加载失败 */
    }
  }, []);

  useEffect(() => {
    loadClients();
  }, [loadClients]);

  const subtotal = (watchedItems || []).reduce((sum, it) => sum + Number(it?.quantity || 0) * Number(it?.price || 0), 0);
  const taxAmount = (subtotal * Number(taxRate || 0)) / 100;
  const discountAmount = (subtotal * Number(discount || 0)) / 100;
  const total = subtotal + taxAmount - discountAmount;

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(file.name);
    if (!isPdf && !isImage) {
      toast.error('仅支持 PDF 或图片格式');
      return;
    }

    const now = new Date();
    const nameExtension = file.name.includes('.')
      ? file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '')
      : '';
    const extension =
      nameExtension || (isPdf ? 'pdf' : file.type.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'png');
    const key = `bill/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}.${extension}`;

    setUploading(true);
    try {
      const { url } = await post<{ url: string }>('storage/presign', { method: 'PUT', key });
      const response = await fetch(url, { method: 'PUT', body: file });
      if (!response.ok) throw new Error(`上传失败，状态码：${response.status}`);
      setInvoiceFile({ key, name: file.name, size: file.size, type: file.type });
      toast.success('发票文件上传成功');
    } catch (e: any) {
      toast.error(e?.message || '发票文件上传失败');
    } finally {
      setUploading(false);
    }
  };

  const openFilePreview = async () => {
    if (!invoiceFile) return;
    const previewWindow = window.open('about:blank', '_blank');
    if (!previewWindow) {
      toast.error('请允许浏览器打开新窗口后重试');
      return;
    }
    previewWindow.opener = null;
    setPreviewing(true);
    try {
      const { url } = await post<{ url: string }>('storage/presign', {
        method: 'GET',
        key: invoiceFile.key,
      });
      previewWindow.location.href = url;
    } catch (e: any) {
      previewWindow.close();
      toast.error(e?.message || '获取预览地址失败');
    } finally {
      setPreviewing(false);
    }
  };

  const onSubmit = async (values: FormValues) => {
    if (uploading) {
      toast.error('请等待发票文件上传完成');
      return;
    }
    setSubmitting(true);
    try {
      const payload: any = {
        client: values.client,
        items: values.items.map((it) => ({
          itemName: it.itemName,
          quantity: Number(it.quantity),
          price: Number(it.price),
        })),
        taxRate: Number(values.taxRate),
        discount: Number(values.discount),
        date: new Date(values.date).toISOString(),
        expiredDate: values.expiredDate ? new Date(values.expiredDate).toISOString() : undefined,
        files: invoiceFile ? [invoiceFile] : [],
      };
      await post('invoice/create', payload);
      toast.success('发票创建成功');
      router.push('/invoice');
    } catch (e: any) {
      toast.error(e?.message || '创建失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageShell
      title="新建发票"
      subtitle="按明细开票，自动计算税额与折扣"
      actions={
        <Button variant="outline" onClick={() => router.push('/invoice')}>
          返回发票列表
        </Button>
      }
    >
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <MetricCard label="不含税小计" value={`¥ ${subtotal.toFixed(2)}`} hint={`${(watchedItems || []).length} 条明细`} />
            <MetricCard label="税额" value={`¥ ${taxAmount.toFixed(2)}`} hint={`税率 ${Number(taxRate || 0)}%`} />
            <MetricCard label="应收合计" tone="accent" value={`¥ ${total.toFixed(2)}`} hint={`折扣 ${Number(discount || 0)}%`} />
          </div>

          <SectionCard title="基本信息" hint="客户与开票日期为必填">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="client"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-cn-xs text-ink-2">客户</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="h-9 w-full">
                          <SelectValue placeholder="选择客户" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {clients.map((c) => (
                          <SelectItem key={c._id} value={c._id}>
                            {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="grid grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="date"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-cn-xs text-ink-2">开票日期</FormLabel>
                      <FormControl>
                        <Input type="date" {...field} className="h-9" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="expiredDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-cn-xs text-ink-2">到期日期</FormLabel>
                      <FormControl>
                        <Input type="date" {...field} value={field.value ?? ''} className="h-9" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <FormField
                control={form.control}
                name="taxRate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-cn-xs text-ink-2">税率（%）</FormLabel>
                    <FormControl>
                      <Input type="number" {...field} className="num h-9" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="discount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-cn-xs text-ink-2">折扣（%）</FormLabel>
                    <FormControl>
                      <Input type="number" {...field} className="num h-9" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </SectionCard>

          <SectionCard title="发票原件" hint="支持 PDF 或图片，文件直传 TOS，不经过后端中转">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,image/*"
              className="hidden"
              onChange={handleFileChange}
            />
            <div className="flex flex-col gap-3 rounded-control border border-dashed border-line-subtle p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <FileText className="h-5 w-5 shrink-0 text-ink-3" strokeWidth={1.5} />
                <div className="min-w-0">
                  <p className="truncate text-cn-sm text-ink">{invoiceFile?.name || '导入发票文件'}</p>
                  <p className="text-cn-xs text-ink-3">
                    {invoiceFile
                      ? `${Math.max(1, Math.round(invoiceFile.size / 1024))} KB · 已上传`
                      : 'PDF、PNG、JPG、WEBP 等格式'}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                {invoiceFile && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={openFilePreview}
                    disabled={previewing || uploading}
                  >
                    <Eye className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} />
                    {previewing ? '获取中…' : '预览'}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                >
                  {uploading ? (
                    <Loader2 className="mr-1 h-3.5 w-3.5 motion-safe:animate-spin" strokeWidth={1.5} />
                  ) : (
                    <Upload className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} />
                  )}
                  {uploading ? '上传中…' : invoiceFile ? '更换文件' : '导入发票'}
                </Button>
              </div>
            </div>
          </SectionCard>

          <SectionCard
            title="开票明细"
            hint="名称、数量、单价逐行填写，小计随行更新"
            extra={
              <Button type="button" variant="outline" size="sm" onClick={() => append({ itemName: '', quantity: 1, price: 0 })}>
                <Plus className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} /> 添加明细
              </Button>
            }
          >
            <div className="space-y-3">
              {fields.map((field, index) => (
                <div key={field.id} className="grid grid-cols-[1fr_90px_110px_36px] items-end gap-3 rounded-control border border-line-subtle p-3">
                  <FormField
                    control={form.control}
                    name={`items.${index}.itemName`}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-cn-xs text-ink-3">名称</FormLabel>
                        <FormControl>
                          <Input {...field} placeholder="项目 / 商品名称" className="h-8 text-cn-sm" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={`items.${index}.quantity`}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-cn-xs text-ink-3">数量</FormLabel>
                        <FormControl>
                          <Input type="number" {...field} className="num h-8 text-cn-sm" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={`items.${index}.price`}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-cn-xs text-ink-3">单价</FormLabel>
                        <FormControl>
                          <Input type="number" {...field} className="num h-8 text-cn-sm" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => remove(index)}
                    disabled={fields.length <= 1}
                    className="mb-0.5"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.5} />
                  </Button>
                </div>
              ))}
            </div>
            <div className="mt-4 space-y-1 border-t border-line-subtle pt-3 text-cn-sm">
              <div className="flex justify-end gap-8 text-ink-2">
                <span>小计</span>
                <Money value={subtotal} className="w-28 text-right text-ink" />
              </div>
              <div className="flex justify-end gap-8 text-ink-2">
                <span>税额</span>
                <Money value={taxAmount} className="w-28 text-right text-ink" />
              </div>
              <div className="flex justify-end gap-8 text-ink-2">
                <span>折扣</span>
                <span className="num w-28 text-right text-warn">- ¥ {discountAmount.toFixed(2)}</span>
              </div>
              <div className="flex justify-end gap-8 pt-1">
                <span className="text-ink">合计</span>
                <Money value={total} className="w-28 text-right text-cn-lg font-semibold text-ink" />
              </div>
            </div>
          </SectionCard>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => router.push('/invoice')}>
              取消
            </Button>
            <Button type="submit" disabled={submitting || uploading}>
              {uploading ? '等待文件上传…' : submitting ? '提交中…' : '创建发票'}
            </Button>
          </div>
        </form>
      </Form>
    </PageShell>
  );
}
