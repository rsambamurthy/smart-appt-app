import { useSelector } from 'react-redux';
import type { RootState } from '../store';
import { useGetMyPermissionsQuery } from '../store/api/rolesApi';

/**
 * What the signed-in person may do: every permission of every role they hold (Administration → Roles). The sidebar
 * and page gates read this; the server checks the same permissions on every call.
 */
export function usePermissions() {
  const role = useSelector((s: RootState) => s.auth.user?.role ?? '');
  const { data, isLoading } = useGetMyPermissionsQuery(undefined, { skip: !role });
  const perms = new Set(data?.data.permissions ?? []);
  const menuItems = data?.data.menuItems ?? {};
  const approvals = new Set(data?.data.approvals ?? []);
  const approvalItems = data?.data.approvalItems ?? {};
  const superUser = role === 'SUPER_USER';
  return {
    isLoading,
    has: (p: string) => superUser || perms.has(p),
    /** A sidebar item: its permission (or approval level) when it has one, else the roles it lists (own pages). */
    showsItem: (item: { id: string; roles: string[] }) => {
      if (superUser) return true;
      const p = menuItems[item.id];
      if (p) return perms.has(p);
      const a = approvalItems[item.id];
      return a ? approvals.has(a) : item.roles.includes(role);
    },
  };
}
