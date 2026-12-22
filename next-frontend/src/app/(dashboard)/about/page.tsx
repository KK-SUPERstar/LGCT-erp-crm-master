'use client';

import { PageShell, SectionCard, KeyValue } from '@/components/kit';
import { Package, LayoutDashboard, ShieldCheck, Database } from 'lucide-react';

export default function AboutPage() {
  return (
    <PageShell title="关于" subtitle="系统信息与模块说明">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <SectionCard title="MY ERP / CRM 管理系统" hint="企业资源计划与客户关系管理">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-control bg-brand text-brand-on">
                <Package className="h-5 w-5" strokeWidth={1.5} />
              </span>
              <div className="space-y-2">
                <KeyValue label="系统名称">MY ERP / CRM 管理系统</KeyValue>
                <KeyValue label="版本">v1.0.0</KeyValue>
                <KeyValue label="技术栈">Next.js · TypeScript · Tailwind CSS</KeyValue>
                <KeyValue label="数据层">PostgreSQL · 通用实体 CRUD + 业务动作</KeyValue>
              </div>
            </div>
            <p className="mt-4 text-cn-sm leading-relaxed text-ink-2">
              覆盖销售、采购、库存、财务、客户、审批等模块，支持多角色权限与前台收银（POS）。单据从创建到审核、
              出库、收款全程留痕，金额与库存变更均可回溯。
            </p>
          </SectionCard>
        </div>

        <div>
          <SectionCard title="模块一览">
            <div className="space-y-3">
              {[
                { icon: LayoutDashboard, title: '经营概览', desc: '指标、待办与趋势' },
                { icon: Database, title: '进销存', desc: '采购、库存、销售、出库、退货' },
                { icon: ShieldCheck, title: '财务审核', desc: '价格、报价、应收与结算' },
                { icon: Package, title: '客户与商机', desc: '客户档案、跟进与商机看板' },
              ].map((m) => (
                <div key={m.title} className="flex items-start gap-2.5">
                  <m.icon className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" strokeWidth={1.5} />
                  <div>
                    <p className="text-cn-sm text-ink">{m.title}</p>
                    <p className="text-cn-xs text-ink-3">{m.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      </div>
    </PageShell>
  );
}
