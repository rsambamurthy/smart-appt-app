import { NAV_GROUPS } from '../components/organisms/Layout';
import { usePermissions } from './usePermissions';

/**
 * Whether the current person may use a page or a feature named by its sidebar item id: the item's permission when it
 * has one (Administration → Roles), else the roles the item lists. The server enforces the same permission on the API.
 *
 * @param itemId a NAV_GROUPS item id (e.g. 'recurring_expenses', 'journal_entries_create')
 */
export function useMenuItemEnabled(itemId: string): { enabled: boolean; isLoading: boolean } {
  const { showsItem, isLoading } = usePermissions();
  const item = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === itemId);
  if (!item) return { enabled: true, isLoading }; // unknown id — fail open, the server decides
  return { enabled: showsItem(item), isLoading };
}
