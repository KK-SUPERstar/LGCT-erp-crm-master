'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CreditCard, Eye, EyeOff } from 'lucide-react';

interface SettingField {
  key: string;
  label: string;
}

const COMPANY_FIELDS: SettingField[] = [
  { key: 'company_name', label: '公司名称' },
  { key: 'company_address', label: '公司地址' },
  { key: 'company_phone', label: '公司电话' },
  { key: 'company_email', label: '公司邮箱' },
  { key: 'company_website', label: '公司网站' },
];

const FINANCE_FIELDS: SettingField[] = [
  { key: 'currency_symbol', label: '货币符号' },
  { key: 'currency_name', label: '货币名称' },
  { key: 'currency_decimal', label: '小数位数' },
];

/** 多币种（B-023）：本位币与汇率表（相对本位币，如 {"USD": 7.1, "HKD": 0.91}） */
const CURRENCY_KEYS: SettingField[] = [
  { key: 'default_currency', label: '本位币' },
  { key: 'exchange_rates', label: '汇率表（JSON）' },
];

const CURRENCY_OPTIONS = ['CNY', 'USD', 'EUR', 'HKD', 'JPY', 'GBP', 'SGD', 'TWD'];

const LOGIN_FIELDS: SettingField[] = [
  { key: 'login_page_brand_name', label: '品牌名称' },
  { key: 'login_page_title', label: '标题' },
  { key: 'login_page_subtitle', label: '副标题' },
  { key: 'login_page_logo', label: 'Logo 地址' },
];

const SHOW_INTRO_KEY = 'login_page_show_intro';

/** 支付渠道配置：每个渠道一个开关 + 若干凭证字段 */
interface PaymentChannel {
  id: string;
  name: string;
  desc: string;
  fields: { key: string; label: string; secret?: boolean; placeholder?: string }[];
}

const PAYMENT_CHANNELS: PaymentChannel[] = [
  {
    id: 'wechat',
    name: '微信支付',
    desc: '公众号/小程序/扫码支付，凭证在微信支付商户平台获取',
    fields: [
      { key: 'payment_wechat_mchid', label: '商户号 (mch_id)', placeholder: '如 1900000001' },
      { key: 'payment_wechat_appid', label: 'AppID', placeholder: '微信应用 AppID' },
      { key: 'payment_wechat_apikey', label: 'API 密钥 (v2)', secret: true, placeholder: '商户平台设置的 API 密钥' },
      { key: 'payment_wechat_apiv3key', label: 'API v3 密钥', secret: true, placeholder: 'API v3 密钥（可选）' },
    ],
  },
  {
    id: 'alipay',
    name: '支付宝',
    desc: '电脑网站/当面付，凭证在支付宝开放平台获取',
    fields: [
      { key: 'payment_alipay_appid', label: 'AppID', placeholder: '支付宝应用 AppID' },
      { key: 'payment_alipay_privatekey', label: '应用私钥', secret: true, placeholder: '应用私钥 (PKCS8)' },
      { key: 'payment_alipay_publickey', label: '支付宝公钥', secret: true, placeholder: '支付宝公钥' },
    ],
  },
  {
    id: 'unionpay',
    name: '银联',
    desc: '银联商务/云闪付，凭证在银联商户平台获取',
    fields: [
      { key: 'payment_unionpay_merid', label: '商户号', placeholder: '银联商户号' },
      { key: 'payment_unionpay_appid', label: 'AppID', placeholder: '银联应用 AppID' },
      { key: 'payment_unionpay_secretkey', label: '密钥', secret: true, placeholder: '银联商户密钥' },
    ],
  },
];

const paymentKey = (id: string) => `payment_${id}_enabled`;

const DEFAULTS: Record<string, string> = {
  company_name: '',
  company_address: '',
  company_phone: '',
  company_email: '',
  company_website: '',
  currency_symbol: '¥',
  currency_name: '人民币',
  currency_decimal: '2',
  default_currency: 'CNY',
  exchange_rates: '{}',
  login_page_brand_name: '',
  login_page_title: '',
  login_page_subtitle: '',
  login_page_logo: '',
  [SHOW_INTRO_KEY]: 'true',
  ...Object.fromEntries(PAYMENT_CHANNELS.flatMap((ch) => [
    [paymentKey(ch.id), 'false'],
    ...ch.fields.map((f) => [f.key, '']),
  ])),
};

const ALL_KEYS = [
  ...COMPANY_FIELDS,
  ...FINANCE_FIELDS,
  ...CURRENCY_KEYS,
  ...LOGIN_FIELDS,
  { key: SHOW_INTRO_KEY, label: '显示简介' },
  ...PAYMENT_CHANNELS.flatMap((ch) => [
    { key: paymentKey(ch.id), label: `${ch.name}启用` },
    ...ch.fields.map((f) => ({ key: f.key, label: f.label })),
  ]),
];

export default function SettingsPage() {
  const [values, setValues] = useState<Record<string, string>>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});

  useEffect(() => {
    http
      .get('setting/listAll')
      .then((r) => {
        const list = r.data?.result || [];
        const map: Record<string, string> = {};
        for (const item of list) {
          if (item?.settingKey) {
            // settingValue 为 JSONB：对象（如 exchange_rates）序列化为 JSON 字符串回显
            const v = item.settingValue;
            map[item.settingKey] = typeof v === 'object' && v !== null ? JSON.stringify(v) : (v ?? '');
          }
        }
        setValues((prev) => ({ ...prev, ...map }));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const setValue = (key: string, v: string) =>
    setValues((prev) => ({ ...prev, [key]: v }));

  const save = async () => {
    setSaving(true);
    try {
      const settings = ALL_KEYS.map((f) => ({
        settingKey: f.key,
        settingValue: values[f.key] ?? '',
      }));
      await http.patch('setting/updateManySetting', { settings });
      toast.success('设置已保存');
    } catch (e: any) {
      toast.error(e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const renderFields = (fields: SettingField[]) => (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {fields.map((f) => (
        <div key={f.key} className="space-y-2">
          <Label>{f.label}</Label>
          <Input
            value={values[f.key] ?? ''}
            onChange={(e) => setValue(f.key, e.target.value)}
            placeholder={f.label}
          />
        </div>
      ))}
    </div>
  );

  return (
    <PageShell
      title="设置"
      subtitle="公司、财务与登录页配置"
      actions={
        <Button onClick={save} disabled={saving || loading}>
          {saving ? '保存中…' : '保存设置'}
        </Button>
      }
    >

      <Tabs defaultValue="company">
        <TabsList>
        <TabsTrigger value="company">公司设置</TabsTrigger>
        <TabsTrigger value="finance">财务设置</TabsTrigger>
        <TabsTrigger value="currency">多币种</TabsTrigger>
        <TabsTrigger value="login">登录页设置</TabsTrigger>
          <TabsTrigger value="payment">支付设置</TabsTrigger>
        </TabsList>

        <TabsContent value="company" className="mt-4">
          <SectionCard title="公司信息" hint="用于单据与报表展示">
            <div>{renderFields(COMPANY_FIELDS)}</div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="finance" className="mt-4">
          <SectionCard title="财务设置" hint="货币与金额格式">
            <div>{renderFields(FINANCE_FIELDS)}</div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="currency" className="mt-4">
          <SectionCard title="多币种" hint="本位币与汇率表：业务单据按建单汇率折算为本位币，报表禁止跨币种直接相加">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>本位币</Label>
                <select
                  className="h-9 w-full rounded-control border bg-raised px-2 text-cn-sm"
                  value={values['default_currency'] || 'CNY'}
                  onChange={(e) => setValue('default_currency', e.target.value)}
                >
                  {CURRENCY_OPTIONS.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label>汇率表（相对本位币）</Label>
                <textarea
                  className="min-h-[88px] w-full rounded-control border bg-raised px-2 py-2 font-mono text-cn-xs"
                  placeholder='{"USD": 7.1, "HKD": 0.91}'
                  value={values['exchange_rates'] || '{}'}
                  onChange={(e) => setValue('exchange_rates', e.target.value)}
                />
                <p className="text-cn-xs text-ink-3">币种代码 → 1 单位外币折合本位币的数量；本位币自身固定为 1</p>
              </div>
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="login" className="mt-4">
          <SectionCard title="登录页设置" hint="品牌与欢迎信息">
            <div className="space-y-4">
              {renderFields(LOGIN_FIELDS)}
              <div className="flex items-center justify-between rounded-control border p-3">
                <div>
                  <Label>显示简介</Label>
                  <p className="text-cn-sm text-ink-3">在登录页显示副标题简介</p>
                </div>
                <Switch
                  checked={(values[SHOW_INTRO_KEY] ?? '') === 'true'}
                  onCheckedChange={(c) => setValue(SHOW_INTRO_KEY, c ? 'true' : 'false')}
                />
              </div>
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="payment" className="mt-4">
          <div className="mb-4 flex items-start gap-2 rounded-control border border-line bg-brand-bg p-3 text-cn-sm text-brand-strong">
            <CreditCard className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              配置第三方支付渠道。启用并填写凭证后，POS 收银时对应收款方式即可发起在线支付。
              凭证仅保存在服务端，前端以密码框脱敏显示。当前支付网关接口为预留骨架，需后端实现适配器后方可实际收款。
            </p>
          </div>
          <div className="space-y-4">
            {PAYMENT_CHANNELS.map((ch) => {
              const enabled = (values[paymentKey(ch.id)] ?? 'false') === 'true';
              return (
                <SectionCard
                  key={ch.id}
                  title={ch.name}
                  hint={ch.desc}
                  extra={
                    <div className="flex items-center gap-2">
                      <span className="text-cn-xs text-ink-3">{enabled ? '已启用' : '未启用'}</span>
                      <Switch
                        checked={enabled}
                        onCheckedChange={(c) => setValue(paymentKey(ch.id), c ? 'true' : 'false')}
                      />
                    </div>
                  }
                >
                  <div className={enabled ? '' : 'pointer-events-none opacity-50'}>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      {ch.fields.map((f) => (
                        <div key={f.key} className="space-y-2">
                          <Label>{f.label}</Label>
                          <div className="relative">
                            <Input
                              type={f.secret && !showSecrets[f.key] ? 'password' : 'text'}
                              value={values[f.key] ?? ''}
                              onChange={(e) => setValue(f.key, e.target.value)}
                              placeholder={f.placeholder || f.label}
                              className={f.secret ? 'pr-10' : ''}
                              autoComplete="off"
                            />
                            {f.secret && (
                              <button
                                type="button"
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink"
                                onClick={() => setShowSecrets((prev) => ({ ...prev, [f.key]: !prev[f.key] }))}
                                title={showSecrets[f.key] ? '隐藏' : '显示'}
                              >
                                {showSecrets[f.key] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </SectionCard>
              );
            })}
          </div>
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
