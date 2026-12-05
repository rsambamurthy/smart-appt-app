/**
 * "Open in Integrata Ledger": asks Gold for a one-time link (it lasts two minutes) and goes there at once; Ledger's
 * screens open read-only, with a way back to this page. Shown once the association has switched over.
 */
import { usePermissions } from '../../hooks/usePermissions';
import { useOpenInLedgerMutation } from '../../store/api/ledgerApi';

export default function OpenInLedger({ className = 'badge badge-blue' }: { className?: string }) {
  const { has } = usePermissions();
  const [open, { isLoading, error }] = useOpenInLedgerMutation();
  if (!has('accounting.view')) return null;
  const go = async () => {
    const r = await open({ returnPath: window.location.pathname + window.location.search }).unwrap().catch(() => null);
    if (r) window.location.assign(r.data.url);
  };
  return (
    <>
      <button type="button" onClick={go} disabled={isLoading} className={className} style={{ cursor: 'pointer', border: 'none' }}>
        {isLoading ? 'Opening…' : 'Open in Integrata Ledger ↗'}
      </button>
      {error && <span style={{ color: '#b91c1c', fontSize: 12 }}>Integrata Ledger could not be opened. Try again.</span>}
    </>
  );
}
