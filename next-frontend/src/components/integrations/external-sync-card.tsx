'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { SectionCard, FilterChip } from '@/components/kit';
import { StatusTag, ActionLink } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { RefreshCw } from 'lucide-react';

const STORE_KEY = 'erp.integration.config';
const PLATFORMS = ['自建外部系统', '电商平台', '线下门店 POS'];

/** 外部系统对接：配置仅存浏览器本地，不落库、不显示明文密钥 */
export function ExternalSyncCard() {
  const [enabled, setEnabled] = useState(false);
  const [platform, setPlatform] = useState(PLATFORMS[0]);

  useEffect(() => {
    try {
      const cfg = window.localStorage.getItem(STORE_KEY);
      if (!cfg) return;
      const parsed = JSON.parse(cfg);
      setEnabled(Boolean(parsed.enabled));
      if (parsed.platform) setPlatform(parsed.platform);
    } catch {
      /* 本地配置损坏时忽略，使用默认值 */
    }
  }, []);

  const persist = (next: { enabled: boolean; platform: string }) => {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
  };

  return (
    <SectionCard title="外部系统对接" hint="密钥只存浏览器本地，不显示明文">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3 rounded-control border border-line px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-cn-sm text-ink">启用数据同步</p>
            <p className="text-cn-xs text-ink-3">关闭后不再拉取外部商品与库存快照</p>
          </div>
          <Switch
            checked={enabled}
            onCheckedChange={(v) => {
              setEnabled(v);
              persist({ enabled: v, platform });
              toast.success(v ? '已启用同步' : '已停用同步');
            }}
          />
        </div>

        <div>
          <p className="mb-1.5 text-cn-xs text-ink-2">平台类型</p>
          <div className="flex flex-wrap gap-2">
            {PLATFORMS.map((p) => (
              <FilterChip
                key={p}
                active={platform === p}
                onClick={() => {
                  setPlatform(p);
                  persist({ enabled, platform: p });
                }}
              >
                {p}
              </FilterChip>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-cn-xs text-ink-2">接口密钥</p>
          <div className="flex gap-2">
            <Input readOnly value="••••••••••••••••" className="num text-ink-3" />
            <Button variant="outline" onClick={() => toast.info('密钥由管理员在服务端配置，前端只做掩码展示')}>
              更换
            </Button>
          </div>
          <p className="mt-1.5 text-cn-xs text-ink-3">出于安全考虑，页面不回显明文密钥，也不写入日志。</p>
        </div>

        <div className="flex items-center gap-2 border-t border-line-subtle pt-3">
          <StatusTag tone={enabled ? 'ok' : 'neutral'}>{enabled ? '同步已启用' : '同步已停用'}</StatusTag>
          <ActionLink onClick={() => toast.info('手动同步为演示动作：真实环境由服务端定时任务执行')}>
            <RefreshCw className="mr-1 inline h-3 w-3" strokeWidth={1.5} /> 立即同步
          </ActionLink>
        </div>
      </div>
    </SectionCard>
  );
}
