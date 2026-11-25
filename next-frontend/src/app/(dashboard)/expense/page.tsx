'use client';

import { CrudPage, type CrudConfig } from '@/components/crud-page';

const config: CrudConfig = {
  entity: 'expense',
  title: '费用',
  columns: [
    { key: 'date', title: '日期', render: (r) => (r.date ? new Date(r.date).toLocaleDateString() : '-') },
    { key: 'category', title: '类别' },
    { key: 'amount', title: '金额', render: (r) => `¥ ${Number(r.amount || 0).toFixed(2)}` },
    { key: 'method', title: '支付方式' },
    { key: 'description', title: '说明' },
  ],
  fields: [
    { name: 'date', label: '日期', type: 'date', required: true },
    { name: 'category', label: '类别' },
    { name: 'amount', label: '金额', type: 'number', required: true },
    { name: 'method', label: '支付方式' },
    { name: 'description', label: '说明', type: 'textarea', span: 2 },
  ],
};

export default function ExpensePage() {
  return <CrudPage config={config} />;
}
