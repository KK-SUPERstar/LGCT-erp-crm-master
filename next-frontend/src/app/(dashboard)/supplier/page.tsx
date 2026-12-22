'use client';

import { CrudPage, type CrudConfig } from '@/components/crud-page';

const config: CrudConfig = {
  entity: 'supplier',
  title: '供应商管理',
  columns: [
    { key: 'code', title: '编号', className: 'num' },
    { key: 'name', title: '名称' },
    { key: 'contact', title: '联系人' },
    { key: 'phone', title: '电话' },
    { key: 'email', title: '邮箱' },
    { key: 'address', title: '地址' },
  ],
  fields: [
    { name: 'name', label: '名称', required: true },
    { name: 'contact', label: '联系人' },
    { name: 'phone', label: '电话' },
    { name: 'email', label: '邮箱', type: 'email' },
    { name: 'address', label: '地址', span: 2 },
    { name: 'description', label: '备注', type: 'textarea', span: 2 },
  ],
  deleteLabelField: 'name',
};

export default function SupplierPage() {
  return <CrudPage config={config} />;
}
