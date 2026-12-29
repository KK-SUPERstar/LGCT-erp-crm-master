'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { post } from '@/lib/api';
import type { TenantRuntimeSummary } from '@/lib/navigation';

export interface AuthUser {
  _id: string;
  name: string;
  surname?: string | null;
  role: string;
  email: string;
  photo?: string | null;
  permissions?: string[];
  modules: string[];
  allModules: string[];
  tenantRuntime?: TenantRuntimeSummary;
  token: string;
  maxAge?: number | null;
}

interface AuthState {
  current: AuthUser | null;
  isLoggedIn: boolean;
  isLoading: boolean;
  login: (loginData: { email: string; password: string; remember?: boolean }) => Promise<void>;
  logout: () => Promise<void>;
  setCurrent: (user: AuthUser) => void;
  refreshMe: () => Promise<void>;
}

const MODULES = ['dashboard', 'customer', 'invoice', 'sale', 'finance', 'product', 'inventory', 'purchase', 'settings', 'staff'];

/** 动作级权限：与模块正交。审核动作需显式授予或由财务角色默认拥有。 */
export const ACTIONS = ['approve'];
const ROLE_ACTION_DEFAULT: Record<string, string[]> = {
  finance: ['approve'],
};

const ROLE_DEFAULT: Record<string, string[]> = {
  finance: ['dashboard', 'finance', 'sale'],
  warehouse: ['dashboard', 'product', 'inventory', 'purchase'],
  business: ['dashboard', 'customer', 'invoice', 'sale'],
};

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      current: null,
      isLoggedIn: false,
      isLoading: false,

      login: async (loginData) => {
        set({ isLoading: true });
        try {
          const result = await post<AuthUser>('login', loginData);
          // 会话由 HttpOnly Cookie 承载：前端不再持有 token，也不写入 localStorage
          set({ current: { ...result, token: '' }, isLoggedIn: true, isLoading: false });
          window.localStorage.removeItem('isLogout');
        } catch (err) {
          set({ isLoading: false });
          throw err;
        }
      },

      logout: async () => {
        try {
          await post('logout');
        } catch {
          /* ignore */
        }
        set({ current: null, isLoggedIn: false });
        window.localStorage.setItem('isLogout', 'true');
      },

      setCurrent: (user) => set({ current: user, isLoggedIn: true }),

      // 静默刷新当前用户权限快照：改权限后刷新页面即生效，无需重新登录
      refreshMe: async () => {
        const cur = useAuthStore.getState().current;
        if (!cur) return;
        try {
          const { get } = await import('@/lib/api');
          const fresh = await get<AuthUser>('admin/me');
          set({ current: { ...cur, ...fresh, token: cur.token } });
        } catch {
          /* 刷新失败保留旧快照 */
        }
      },
    }),
    {
      name: 'auth',
      // 不持久化 token：会话在 HttpOnly Cookie 中，localStorage 只保留展示用身份
      partialize: (state) => ({
        current: state.current ? { ...state.current, token: '' } : null,
        isLoggedIn: state.isLoggedIn,
      }),
    }
  )
);

/** 判断当前账号是否拥有某模块权限 */
export function useCan() {
  const current = useAuthStore((s) => s.current);
  return (mod: string): boolean => {
    if (!current) return false;
    // 控制平面已下发租户 runtime 时，以「账号权限 ∩ 租户已开通模块」为准，owner 也不能越界
    if (current.tenantRuntime?.enforced) {
      return Boolean(current.modules?.includes(mod));
    }
    if (current.role === 'owner') return true;
    if (mod === 'settings' || mod === 'staff') return false;
    const list = current.modules?.length
      ? current.modules
      : current.permissions?.length
        ? current.permissions
        : ROLE_DEFAULT[current.role] || [];
    return list.includes(mod);
  };
}

/** 判断当前账号是否拥有某动作权限（如审核）。owner 放行，finance 默认有，custom 需显式授予。 */
export function useCanAction() {
  const current = useAuthStore((s) => s.current);
  return (action: string): boolean => {
    if (!current) return false;
    if (current.role === 'owner') return true;
    const base = ROLE_ACTION_DEFAULT[current.role] || [];
    const granted = current.permissions || [];
    return Array.from(new Set([...base, ...granted])).includes(action);
  };
}

/** 判断当前账号能否审核某条记录（既要有动作权限，也不能是创建人） */
export function useCanAudit() {
  const canAction = useCanAction();
  const current = useAuthStore((s) => s.current);
  return (record?: { createdBy?: string } | null): boolean => {
    if (!canAction('approve')) return false;
    if (current?.role === 'owner') return true; // 管理员身兼数职，允许自审
    if (record?.createdBy && current && String(record.createdBy) === String(current._id)) return false;
    return true;
  };
}

export { MODULES, ROLE_DEFAULT };
