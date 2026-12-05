/**
 * The association's books in Integrata Ledger: where they are kept, the last migration and the comparison per year,
 * and after switching over the entries still on their way to Ledger. One card for the platform operator (with the
 * actions) and, later, for the treasurer's Administration screen.
 */
import { Alert, Badge, Button, Card, Stat, StatGrid, fmtDateTime } from '@integrata/ui';
import '@integrata/ui/stats.css';
import OpenInLedger from './OpenInLedger';
import { useGetLedgerStatusQuery, useLedgerActionMutation, type LedgerAction, type LedgerStatus } from '../../store/api/ledgerApi';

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
  const run = (action: LedgerAction) => associationId && act({ associationId, action });
  const switchOver = () => {
    if (window.confirm('Switch over to Integrata Ledger? From now on Ledger keeps this association\'s books: every entry Gold makes, changes or cancels is sent to it. This is not undone from here.')) run('connect');
  };
  const connected = s.status === 'CONNECTED';
  const m = s.migration;
  const failed = (error as { data?: { detail?: string; error?: string } } | undefined)?.data;

  return (
    <Card
      title={<>Integrata Ledger <Badge tone={tone}>{label}</Badge> <Badge tone={s.books === 'LEDGER' ? 'accent' : 'neutral'}>Books: {s.books === 'LEDGER' ? 'Integrata Ledger' : 'Gold'}</Badge></>}
      actions={operator && associationId ? (
        <>
          {s.status === 'NOT_CONNECTED' && <Button small busy={busy} disabled={s.ledgerConfigured === false} onClick={() => run('prepare')}>Prepare books in Ledger</Button>}
          {['PREPARED', 'MIGRATED', 'DIFFERS', 'FAILED'].includes(s.status) && <Button small busy={busy} onClick={() => run('migrate')}>{s.status === 'PREPARED' ? 'Migrate' : 'Migrate again'}</Button>}
          {['MIGRATED', 'DIFFERS', 'CONNECTED'].includes(s.status) && <Button small variant="secondary" busy={busy} onClick={() => run('compare')}>Compare again</Button>}
          {s.status === 'MIGRATED' && <Button small busy={busy} onClick={switchOver}>Switch over to Ledger</Button>}
          {connected && <Button small variant="secondary" busy={busy} onClick={() => run('resend')}>Send everything again</Button>}
        </>
      ) : connected ? <OpenInLedger className="btn btn-primary btn-sm" /> : undefined}
    >
      {failed && <Alert kind="error">{failed.detail ?? failed.error}</Alert>}
      {s.ledgerConfigured === false && <Alert kind="warning">Integrata Ledger is not set up on this server (LEDGER_URL, LEDGER_PLATFORM_TOKEN, SECRETS_KEY).</Alert>}
      {s.status === 'NOT_CONNECTED' && <p>This association's books are kept in Gold.{operator ? ' Preparing creates its company in Integrata Ledger; nothing in Gold changes.' : ''}</p>}
      {!operator && !connected && s.status !== 'NOT_CONNECTED' && <p>The books are being moved to Integrata Ledger. Gold keeps them until the switch-over; nothing changes in how entries are made.</p>}
      {m?.error && <Alert kind="error">{m.error}</Alert>}
      {connected && (
        <>
          <p>Integrata Ledger keeps this association's books{s.connectedAt ? ` since ${fmtDateTime(s.connectedAt)}` : ''}. Every entry Gold makes, changes, cancels or deletes is sent to it within a minute; each night the books are compared year by year.</p>
          <StatGrid>
            <Stat label="Entries on their way to Ledger" value={s.waiting ?? 0} tone={s.failing ? 'warning' : 'success'} />
            <Stat label="Not accepted yet" value={s.failing ?? 0} tone={s.failing ? 'error' : 'success'} />
            <Stat label="Last sent" value={s.syncedAt ? fmtDateTime(s.syncedAt) : '—'} />
          </StatGrid>
          {s.syncError && <Alert kind="warning">Waiting to go to Ledger, tried again every minute: {s.syncError}</Alert>}
        </>
      )}
      {!connected && m?.vouchers && (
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
          Entries that could not come in (fix them in Gold; the platform team migrates again):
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
