/**
 * "Books: Integrata Ledger" above the accounting screens, for anyone who can view accounting, once the association has
 * a Ledger link (wording: lib/books.ts). Nothing shows for an association that has none. The details are under
 * Administration → Integrata Ledger (LedgerCard, read-only).
 */
import { Link } from 'react-router-dom';
import { fmtDateTime } from '@integrata/ui';
import { usePermissions } from '../../hooks/usePermissions';
import { useGetLedgerStatusQuery } from '../../store/api/ledgerApi';
import { booksSummary } from '../../lib/books';
import OpenInLedger from './OpenInLedger';

export default function BooksBanner() {
  const { has, isLoading } = usePermissions();
  const allowed = !isLoading && has('accounting.view');
  const { data } = useGetLedgerStatusQuery(undefined, { skip: !allowed, pollingInterval: 60_000 });
  const b = allowed ? booksSummary(data?.data, fmtDateTime) : null;
  if (!b) return null;
  return (
    <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12, fontSize: 13 }}>
      <span className={`badge badge-${b.tone}`}>{b.label}</span>
      <span style={{ color: 'var(--color-text-muted, #64748b)' }}>{b.text}</span>
      {b.waiting && <span className={`badge ${b.waiting.stuck ? 'badge-yellow' : 'badge-blue'}`}>{b.waiting.text}</span>}
      <Link to="/admin/ledger">Details</Link>
      {data?.data.status === 'CONNECTED' && <OpenInLedger />}
    </div>
  );
}
