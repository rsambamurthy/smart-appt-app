/**
 * The association's books in Integrata Ledger: where they are kept, the last migration and the comparison per year.
 * One card for the platform operator (with the actions) and, later, for the treasurer's Administration screen.
 */
import { Alert, Badge, Button, Card, Stat, StatGrid, fmtDateTime } from '@integrata/ui';
import { useGetLedgerStatusQuery, useLedgerActionMutation, type LedgerStatus } from '../../store/api/ledgerApi';

const LABEL: Record<LedgerStatus['status'], [string, 'neutral' | 'info' | 'success' | 'warning' | 'error' | 'accent']> = {
  NOT_CONNECTED: ['Not connected', 'neutral'], PREPARED: ['Prepared', 'info'], MIGRATING: ['Migrating…', 'info'],
  MIGRATED: ['Migrated — every year matches', 'success'], DIFFERS: ['Migrated — differences found', 'warning'],
  FAILED: ['Migration failed', 'error'], CONNECTED: ['Connected', 'success'],
};

export default function LedgerCard({ associationId, operator = false }: { associationId?: string; operator?: boolean }) {
  const { data, isLoading } = useGetLedgerStatusQuery(associationId, { pollingInterval: 10_000 });
  const [act, { isLoading: busy, error }] = useLedgerActionMutation();
  const s = data?.data;
  if (isLoading || !s) return <Card title="Integrata Ledger">Loading…</Card>;
  const [label, tone] = LABEL[s.status];
  const run = (action: 'prepare' | 'migrate' | 'compare') => associationId && act({ associationId, action });
  const m = s.migration;
  const failed = (error as { data?: { detail?: string; error?: string } } | undefined)?.data;

  return (
    <Card
      title={<>Integrata Ledger <Badge tone={tone}>{label}</Badge> <Badge tone={s.books === 'LEDGER' ? 'accent' : 'neutral'}>Books: {s.books === 'LEDGER' ? 'Integrata Ledger' : 'Gold'}</Badge></>}
      actions={operator && associationId ? (
        <>
          {s.status === 'NOT_CONNECTED' && <Button small busy={busy} disabled={s.ledgerConfigured === false} onClick={() => run('prepare')}>Prepare books in Ledger</Button>}
          {['PREPARED', 'MIGRATED', 'DIFFERS', 'FAILED'].includes(s.status) && <Button small busy={busy} onClick={() => run('migrate')}>{s.status === 'PREPARED' ? 'Migrate' : 'Migrate again'}</Button>}
          {['MIGRATED', 'DIFFERS'].includes(s.status) && <Button small variant="secondary" busy={busy} onClick={() => run('compare')}>Compare again</Button>}
        </>
      ) : undefined}
    >
      {failed && <Alert kind="error">{failed.detail ?? failed.error}</Alert>}
      {s.ledgerConfigured === false && <Alert kind="warning">Integrata Ledger is not set up on this server (LEDGER_URL, LEDGER_PLATFORM_TOKEN, SECRETS_KEY).</Alert>}
      {s.status === 'NOT_CONNECTED' && <p>This association's books are kept in Gold. Preparing creates its company in Integrata Ledger; nothing in Gold changes.</p>}
      {m?.error && <Alert kind="error">{m.error}</Alert>}
      {m?.vouchers && (
        <StatGrid>
          <Stat label="Journal entries brought in" value={m.vouchers.imported + m.vouchers.skipped} />
          <Stat label="Could not come in" value={m.vouchers.problems.length} tone={m.vouchers.problems.length ? 'warning' : 'success'} />
          <Stat label="Business partners" value={(m.parties?.created ?? 0) + (m.parties?.updated ?? 0)} />
          <Stat label="Years matching" value={s.comparison ? `${s.comparison.years.filter((y) => y.matches).length} of ${s.comparison.years.length}` : '—'} tone={s.comparison?.matches ? 'success' : 'warning'} />
        </StatGrid>
      )}
      {s.comparison?.years.map((y) => (
        <p key={y.financialYear}>
          <strong>{y.financialYear}</strong>{' '}
          {y.matches ? <Badge tone="success">Matches to the paisa</Badge> : <Badge tone="warning">{y.accountDiffs.length} account(s), {y.partyDiffCount} partner balance(s) differ</Badge>}
          {!y.matches && y.accountDiffs.slice(0, 5).map((d) => <span key={d.code}> · {d.code}: {d.difference.amount}</span>)}
        </p>
      ))}
      {!!m?.vouchers?.problems.length && (
        <Alert kind="warning">
          Entries that could not come in (fix them in Gold, then migrate again):
          <ul>{m.vouchers.problems.slice(0, 20).map((p) => <li key={p.ref}>{p.number ?? 'Draft'}: {p.message}</li>)}</ul>
        </Alert>
      )}
      {!!m?.parties?.withoutGstin.length && (
        <Alert kind="info">Brought in without their GSTIN (it was not valid): {m.parties.withoutGstin.map((p) => `${p.name} (${p.gstin})`).join(', ')}.</Alert>
      )}
      {!!m?.openingsNotImported?.length && (
        <Alert kind="info">
          Opening balances typed on records, not in Gold's trial balance, so not brought in. The treasurer confirms each one, then it is entered as a journal:
          <ul>{m.openingsNotImported.map((o, i) => <li key={i}>{o.code ?? o.name}: {o.opening.amount} {o.opening.side === 'DEBIT' ? 'Dr' : 'Cr'}</li>)}</ul>
        </Alert>
      )}
      {s.comparedAt && <p style={{ color: 'var(--ig-muted)' }}>Last compared {fmtDateTime(s.comparedAt)}</p>}
    </Card>
  );
}
