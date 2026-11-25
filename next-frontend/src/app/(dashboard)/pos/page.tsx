'use client';

import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CheckCircle2, Minus, Plus, ShoppingCart, Trash2, QrCode, Loader2 } from 'lucide-react';
import {
  pay as gatewayPay,
  pollPaymentStatus,
  resolveGateway,
  type PayResult,
} from '@/lib/payment/gateway';

interface CartItem {
  productId: string;
  name: string;
  price: number;
  quantity: number;
}

export default function PosPage() {
  const [products, setProducts] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [paymentModes, setPaymentModes] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [client, setClient] = useState('');
  const [paymentMode, setPaymentMode] = useState('');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<any | null>(null);
  const [paying, setPaying] = useState(false);
  const [payState, setPayState] = useState<{ result: PayResult; gateway: ReturnType<typeof resolveGateway> } | null>(null);
  const [polling, setPolling] = useState(false);

  useEffect(() => {
    http
      .get('product/list', { params: { items: 1000 } })
      .then((r) => setProducts(r.data?.result || []))
      .catch(() => {});
    http
      .get('client/listAll')
      .then((r) => {
        const list = r.data?.result || [];
        setClients(list);
        // 默认选中「散客」，收银无需每次手选
        const walkIn = list.find((c: any) => c.name === '散客');
        if (walkIn) setClient(walkIn._id);
      })
      .catch(() => {});
    http
      .get('paymentmode/listAll')
      .then((r) => setPaymentModes(r.data?.result || []))
      .catch(() => {});
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q)
    );
  }, [products, search]);

  const addToCart = (p: any) => {
    setCart((prev) => {
      const exist = prev.find((c) => c.productId === p._id);
      if (exist) {
        return prev.map((c) =>
          c.productId === p._id ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      return [
        ...prev,
        {
          productId: p._id,
          name: p.name,
          price: Number(p.retailPrice ?? p.unitPrice ?? 0),
          quantity: 1,
        },
      ];
    });
  };

  const changeQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) =>
          c.productId === productId
            ? { ...c, quantity: Math.max(0, c.quantity + delta) }
            : c
        )
        .filter((c) => c.quantity > 0)
    );
  };

  const total = useMemo(
    () => cart.reduce((s, c) => s + c.price * c.quantity, 0),
    [cart]
  );

  const checkout = async () => {
    if (!client) {
      toast.warning('请选择客户');
      return;
    }
    if (!cart.length) {
      toast.warning('购物车为空');
      return;
    }
    setChecking(true);
    try {
      const res = await http.post('sale/create', {
        client,
        items: cart.map((c) => ({
          product: c.productId,
          quantity: c.quantity,
          price: c.price,
        })),
        date: new Date().toISOString(),
        // POS 是先建单后收款，建单即确认应收，否则会被「待确认」关卡拦住
        autoReceivableConfirm: true,
      });
      setResult(res.data?.result || {});
      toast.success('销售单创建成功');
    } catch (e: any) {
      toast.error(e?.message || '创建失败');
    } finally {
      setChecking(false);
    }
  };

  const submitPay = async () => {
    if (!result) return;
    setPaying(true);
    try {
      const mode = paymentModes.find((m: any) => m._id === paymentMode);
      const gateway = resolveGateway(mode);
      const payResult = await gatewayPay(
        {
          saleId: result._id,
          clientId: client,
          amount: total,
          paymentMode,
          description: `POS 收银 单号#${result.number}`,
        },
        gateway
      );

      if (payResult.status === 'success') {
        toast.success(payResult.message || '收款成功');
        resetAll();
      } else if (payResult.status === 'pending') {
        // 在线支付：展示二维码，等待用户扫码后轮询结果
        setPayState({ result: payResult, gateway });
      } else {
        toast.error(payResult.message || '支付失败');
      }
    } catch (e: any) {
      toast.error(e?.message || '收款失败');
    } finally {
      setPaying(false);
    }
  };

  /** 在线支付：轮询第三方结果，成功后本地完成收银 */
  const waitOnlinePayment = async () => {
    if (!payState?.result.externalTradeNo) return;
    setPolling(true);
    try {
      const final = await pollPaymentStatus(payState.gateway, payState.result.externalTradeNo!);
      if (final.status === 'success') {
        toast.success('支付成功');
        setPayState(null);
        resetAll();
      } else {
        toast.error(final.message || '支付未完成');
      }
    } catch (e: any) {
      toast.error(e?.message || '支付状态查询失败');
    } finally {
      setPolling(false);
    }
  };

  const resetAll = () => {
    setResult(null);
    setCart([]);
    setPayState(null);
    // 收银完成后仍默认散客
    const walkIn = clients.find((c: any) => c.name === '散客');
    setClient(walkIn?._id || '');
    setPaymentMode('');
  };

  /** 放弃收款：作废刚创建的销售单并回滚库存/出库流水 */
  const cancelSale = async () => {
    if (!result?._id) return;
    if (!window.confirm('取消本单？库存与出库流水会一并回滚。')) return;
    try {
      await http.delete(`sale/delete/${result._id}`);
      toast.success('本单已取消，库存已回滚');
      resetAll();
    } catch (e: any) {
      toast.error(e?.message || '取消失败');
    }
  };

  /** 关闭/完成结账弹窗：本单未收款且无进行中的在线支付时，自动作废回滚库存，避免残留扣库存单 */
  const closeResultDialog = async () => {
    if (payState) return; // 在线支付进行中：保持弹窗，等扫码结果
    if (result?._id) {
      try {
        await http.delete(`sale/delete/${result._id}`);
      } catch (e: any) {
        toast.error(e?.message || '作废本单失败');
      }
    }
    resetAll();
  };

  return (
    <PageShell title="前台收银" subtitle="选择商品加入购物车，选择客户与收款方式后结账">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        {/* 商品区 */}
        <div className="flex-1 space-y-4">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索商品名称或条码…"
            className="max-w-sm"
          />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {filtered.map((p) => (
              <button
                key={p._id}
                type="button"
                onClick={() => addToCart(p)}
                className="flex flex-col items-start gap-1 rounded-card border p-3 text-left transition-colors hover:border-ring hover:bg-muted/50"
              >
                <span className="line-clamp-2 font-medium">{p.name}</span>
                {p.barcode ? (
                  <span className="text-cn-xs text-ink-3">{p.barcode}</span>
                ) : null}
                <span className="font-medium text-brand-strong">
                  ¥ {Number(p.retailPrice ?? p.unitPrice ?? 0).toFixed(2)}
                </span>
              </button>
            ))}
          </div>
          {filtered.length === 0 && (
            <div className="py-10 text-center text-cn-sm text-ink-3">暂无商品</div>
          )}
        </div>

        {/* 购物车区 */}
        <Card className="w-full shrink-0 self-start lg:w-96">
          <CardContent className="space-y-4 pt-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-medium">
                <ShoppingCart className="h-4 w-4" /> 购物车
              </div>
              <Badge variant="secondary">{cart.length} 种</Badge>
            </div>

            <div className="space-y-2">
              <Label>客户 *</Label>
              <Select value={client} onValueChange={setClient}>
                <SelectTrigger className="w-full">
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

            <div className="space-y-2">
              <Label>收款方式</Label>
              <Select value={paymentMode} onValueChange={setPaymentMode}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="选择收款方式" />
                </SelectTrigger>
                <SelectContent>
                  {paymentModes.map((m) => (
                    <SelectItem key={m._id} value={m._id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="max-h-72 space-y-2 overflow-auto">
              {cart.map((c) => (
                <div
                  key={c.productId}
                  className="flex items-center gap-2 rounded-control border p-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-cn-sm">{c.name}</div>
                    <div className="text-cn-xs text-ink-3">
                      ¥ {c.price.toFixed(2)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="icon-sm"
                      onClick={() => changeQty(c.productId, -1)}
                    >
                      <Minus className="h-3 w-3" />
                    </Button>
                    <span className="w-7 text-center text-cn-sm">{c.quantity}</span>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      onClick={() => changeQty(c.productId, 1)}
                    >
                      <Plus className="h-3 w-3" />
                    </Button>
                  </div>
                  <div className="w-16 text-right text-cn-sm font-medium">
                    ¥ {(c.price * c.quantity).toFixed(2)}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => changeQty(c.productId, -c.quantity)}
                  >
                    <Trash2 className="h-3 w-3 text-bad" />
                  </Button>
                </div>
              ))}
              {!cart.length && (
                <div className="py-8 text-center text-cn-sm text-ink-3">
                  购物车为空
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t pt-4">
              <span className="text-base font-medium">合计</span>
              <span className="text-cn-base font-medium">¥ {total.toFixed(2)}</span>
            </div>

            <Button
              className="w-full"
              size="lg"
              onClick={checkout}
              disabled={checking || !cart.length}
            >
              {checking ? '结账中…' : '结账'}
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* 结账成功弹窗 */}
      <Dialog open={!!result} onOpenChange={(o) => !o && closeResultDialog()}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-ok" /> 销售单创建成功
            </DialogTitle>
            <DialogDescription>
              单号 #{result?.number || '-'}，合计金额 ¥ {total.toFixed(2)}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={cancelSale}>
              取消本单
            </Button>
            <Button variant="outline" onClick={closeResultDialog}>
              完成
            </Button>
            <Button onClick={submitPay} disabled={paying || !paymentMode}>
              {paying ? '收款中…' : '立即收款'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {/* 在线支付二维码弹窗（微信/支付宝/银联，待后端网关实现后自动生效） */}
      <Dialog open={!!payState} onOpenChange={(o) => !o && setPayState(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <QrCode className="h-5 w-5 text-brand-strong" /> 请使用{payState?.gateway.name}
            </DialogTitle>
            <DialogDescription>
              扫码完成支付，金额 ¥ {total.toFixed(2)}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-4 py-2">
            {payState?.result.qrCode ? (
              <div className="rounded-card border bg-white p-4">
                {/* 后端返回二维码图片/链接时在此渲染；纯文本码则显示码内容 */}
                {/^https?:\/\//.test(payState.result.qrCode) ? (
                  <img src={payState.result.qrCode} alt="支付二维码" className="h-48 w-48 object-contain" />
                ) : (
                  <code className="block max-w-[240px] break-all text-center text-cn-xs">{payState.result.qrCode}</code>
                )}
              </div>
            ) : (
              <div className="flex h-40 w-40 items-center justify-center rounded-card border border-dashed text-ink-3">
                <QrCode className="h-16 w-16 opacity-30" />
              </div>
            )}
            <p className="text-cn-xs text-ink-3 text-center">
              支付通道已预留。后端接入{payState?.gateway.name}网关并返回二维码后，此处即可扫码支付。
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPayState(null)}>取消</Button>
            <Button onClick={waitOnlinePayment} disabled={polling}>
              {polling ? <><Loader2 className="mr-1 h-4 w-4 animate-spin" /> 查询中…</> : '我已完成支付'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
