'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/auth';
import { get } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const loginSchema = z.object({
  email: z.string().min(1, '请输入账号'),
  password: z.string().min(1, '请输入密码'),
  remember: z.boolean().optional(),
});

type LoginForm = z.infer<typeof loginSchema>;

interface Branding {
  brandName?: string;
  title?: string;
  subtitle?: string;
  logo?: string;
}

export default function LoginPage() {
  const router = useRouter();
  const login = useAuthStore((s) => s.login);
  const isLoggedIn = useAuthStore((s) => s.isLoggedIn);
  const [branding, setBranding] = useState<Branding>({});
  const [serverUrl, setServerUrl] = useState('');
  const [showServer, setShowServer] = useState(false);

  useEffect(() => {
    if (isLoggedIn) router.replace('/');
  }, [isLoggedIn, router]);

  useEffect(() => {
    get<Branding>('public/site-branding')
      .then(setBranding)
      .catch(() => {});
    try {
      setServerUrl(window.localStorage.getItem('server_url') || '');
    } catch {
      /* ignore */
    }
  }, []);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '', remember: false },
  });

  const onSubmit = async (values: LoginForm) => {
    try {
      await login(values);
      toast.success('登录成功');
      router.replace('/');
    } catch (err: any) {
      toast.error(err?.message || '登录失败，请检查账号密码');
    }
  };

  const saveServerUrl = () => {
    try {
      const v = serverUrl.trim();
      if (v) window.localStorage.setItem('server_url', v);
      else window.localStorage.removeItem('server_url');
      toast.success('服务器地址已保存，请刷新页面');
    } catch {
      /* ignore */
    }
  };

  const brandName = branding.brandName || 'MY ERP';

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-rail">
      {/* 背景：深夜仓库（无文字无水印的干净素材），实色铺底无遮罩 */}
      <div
        className="absolute inset-0 bg-cover bg-center"
        style={{ backgroundImage: 'url(/images/warehouse-clean.png)' }}
        aria-hidden
      />
      {/* Blueprint 冷调压暗，左深右浅保留仓库层次 */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            'linear-gradient(90deg, rgba(11,20,36,0.97) 0%, rgba(11,20,36,0.84) 46%, rgba(11,20,36,0.42) 100%)',
        }}
        aria-hidden
      />

      {/* 品牌区与登录面板并排，避免两个 min-h-screen 竖排把表单顶出首屏 */}
      <div className="relative z-10 flex min-h-screen flex-col lg:flex-row">
      {/* 左侧品牌区：落在图片自带的安静暗面 */}
      <div className="hidden flex-1 flex-col justify-between p-12 lg:flex lg:w-[58%] lg:flex-none">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-control bg-brand text-cn-base font-semibold text-brand-on">
            {brandName.slice(0, 1).toUpperCase()}
          </div>
          <div>
            <span className="block text-cn-sm text-rail-ink-2">仓储管理系统</span>
            <span className="num block text-[10px] uppercase tracking-[0.18em] text-rail-muted">OPS CONSOLE / 05</span>
          </div>
        </div>

        <div className="max-w-md pb-24">
          <p className="num mb-4 text-[10px] uppercase tracking-[0.18em] text-brand-rail">INVENTORY · SALES · FINANCE</p>
          <h1 className="text-cn-hero font-semibold tracking-[-0.02em] text-rail-ink">{brandName}</h1>
          <p className="mt-4 text-cn-lg text-rail-ink-2">
            {branding.title || '进销存与财务对账'}
          </p>
          {branding.subtitle && (
            <p className="mt-2 text-cn-sm text-rail-muted">{branding.subtitle}</p>
          )}
          <div className="mt-8 h-[2px] w-12 bg-brand-rail" />
          <p className="mt-6 text-cn-sm leading-relaxed text-rail-muted">
            库存、采购、销售与财务在同一套单据上协作
          </p>
          <div className="mt-6 inline-flex items-center gap-2 border border-rail-line px-2.5 py-1">
            <span className="h-1.5 w-1.5 bg-ok" />
            <span className="num text-[10px] uppercase tracking-[0.14em] text-rail-ink-2">SYSTEM ONLINE</span>
          </div>
        </div>

        <div className="num text-cn-xs text-rail-muted">v5.0 / BLUEPRINT</div>
      </div>

      {/* 登录面板：实色 raised surface + hairline，圆角走 control/card，无磨砂无阴影 */}
      <div className="flex min-h-screen flex-1 items-center justify-center px-6 py-10 lg:justify-end lg:pr-16">
        <div className="relative w-full max-w-sm overflow-hidden rounded-card border border-line-strong bg-surface p-8">
          <span className="absolute inset-x-0 top-0 h-[3px] bg-brand" aria-hidden />
          <div className="mb-7">
            <p className="num text-[10px] uppercase tracking-[0.16em] text-ink-3">SECURE ACCESS</p>
            <h2 className="mt-2 flex items-center text-cn-title font-semibold tracking-[-0.01em] text-ink">
              <span className="section-mark" aria-hidden />
              登录
            </h2>
            <p className="mt-2 text-cn-sm text-ink-3">输入账号与密码以继续</p>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="email" className="text-cn-sm text-ink-2">账号</Label>
              <Input
                id="email"
                placeholder="邮箱或姓名"
                {...register('email')}
                autoFocus
                className="h-10 rounded-control border-line bg-page"
              />
              {errors.email && <p className="text-cn-xs text-bad">{errors.email.message}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="password" className="text-cn-sm text-ink-2">密码</Label>
              <Input
                id="password"
                type="password"
                placeholder="密码"
                {...register('password')}
                className="h-10 rounded-control border-line bg-page"
              />
              {errors.password && <p className="text-cn-xs text-bad">{errors.password.message}</p>}
            </div>
            <label className="flex items-center gap-2 text-cn-sm text-ink-2">
              <input type="checkbox" {...register('remember')} className="h-4 w-4" />
              记住我（14 天内免登录）
            </label>
            <Button
              type="submit"
              className="h-11 w-full rounded-control bg-brand text-cn-base font-medium text-brand-on hover:bg-brand-strong"
              disabled={isSubmitting}
            >
              {isSubmitting ? '登录中…' : '登录'}
            </Button>
          </form>

          <div className="mt-6 border-t border-line pt-4">
            <button
              type="button"
              className="text-cn-xs text-ink-3 hover:text-ink-2"
              onClick={() => setShowServer((v) => !v)}
            >
              服务器设置 {showServer ? '−' : '+'}
            </button>
            {showServer && (
              <div className="mt-3 flex gap-2">
                <Input
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="http://localhost:8890"
                  className="h-9 rounded-control bg-raised text-cn-sm"
                />
                <Button type="button" variant="outline" size="sm" onClick={saveServerUrl} className="h-9 rounded-control">
                  保存
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
