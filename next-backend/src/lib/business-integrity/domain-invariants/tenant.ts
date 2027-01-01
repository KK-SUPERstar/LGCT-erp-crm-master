/**
 * 多租户守卫（TEN-01）。
 * 业务代码读写业务表必须带 tenant_id，租户不一致统一按不存在处理，避免泄露跨租户资源存在性。
 */
import { BusinessIntegrityError } from '../types';

export function assertTenantRow<T>(row: T | null | undefined, tenantId: string, label: string): T {
  if (!row) {
    throw new BusinessIntegrityError(`${label}不存在或无权访问`, {
      status: 404,
      invariantCode: 'TEN-01',
      detail: { tenantId, label },
    });
  }
  return row;
}

export function assertSafeTenantId(tenantId: string): string {
  const value = String(tenantId ?? '').trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) {
    throw new BusinessIntegrityError('租户标识非法', { status: 400, invariantCode: 'TEN-01' });
  }
  return value;
}