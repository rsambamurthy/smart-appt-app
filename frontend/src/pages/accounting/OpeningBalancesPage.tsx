/**
 * Accounting → Opening balances: the opening balances typed on account and business-partner records, which are not in
 * the books (statements and Integrata Ledger leave them out). The treasurer reviews them and posts them: one journal
 * entry per opening date, the difference to Opening Balance Equity, and the typed figures cleared.
 */
import { useState, CSSProperties } from 'react';
import Layout from '../../components/organisms/Layout';
import PageSubHeader from '../../components/molecules/PageSubHeader';
import { usePermissions } from '../../hooks/usePermissions';
import { useGetTypedOpeningsQuery, usePostTypedOpeningsMutation } from '../../store/api/accountingApi';

const fmtAmt = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
const fyStart = () => { const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-04-01`; };
const th: CSSProperties = { textAlign: 'left', fontSize: 11, fontWeight: 600, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 10px', borderBottom: '1px solid #e2e8f0' };
const td: CSSProperties = { padding: '8px 10px', borderBottom: '1px solid #f1f5f9', fontSize: 13 };

export default function OpeningBalancesPage() {
  const { has } = usePermissions();
  const { data, isLoading, error } = useGetTypedOpeningsQuery();
  const [post, { isLoading: posting, data: result, error: postError }] = usePostTypedOpeningsMutation();
  const [asOn, setAsOn] = useState(fyStart());
  const o = data?.data;
  const rows = o?.rows ?? [];
  const dr = rows.filter((r) => !r.problem && r.side === 'DEBIT').reduce((s, r) => s + r.amount, 0);
  const cr = rows.filter((r) => !r.problem && r.side === 'CREDIT').reduce((s, r) => s + r.amount, 0);
  const undated = rows.some((r) => !r.problem && !r.date);
  const message = (e: unknown) => (e as { data?: { message?: string; error?: string } })?.data?.message ?? (e as { data?: { error?: string } })?.data?.error ?? 'Something went wrong.';

  const confirmPost = () => {
    if (window.confirm(`Post ${o?.ready} opening balance(s) as journal entries? The typed figures are cleared once posted; correct them later with a journal entry.`)) post({ asOn });
  };

  return (
    <Layout>
      <PageSubHeader crumbs={[{ label: 'Accounting' }, { label: 'Opening balances' }]} />
      <div style={{ padding: '1.25rem 1.5rem 3rem', maxWidth: 1040 }}>
        <p style={{ fontSize: 13.5, color: '#334155', marginTop: 0 }}>
          Opening balances typed on accounts and business partners are not in the books yet: the trial balance, the statements
          and Integrata Ledger leave them out. Check them here, then post them. Each opening date becomes one journal entry,
          and any difference goes to {o?.equity ? `${o.equity.code} ${o.equity.name}` : 'Opening Balance Equity'}.
        </p>

        {result && (
          <div className="badge badge-green" style={{ display: 'block', whiteSpace: 'normal', padding: '10px 12px', marginBottom: 14 }}>
            Posted {result.data.posted.map((p) => `${p.reference_code} (${p.lines} as on ${p.date})`).join(', ')}.
            {result.data.left ? ` ${result.data.left} could not be posted yet; see the reasons below.` : ''}
          </div>
        )}
        {postError && <div className="badge badge-red" style={{ display: 'block', whiteSpace: 'normal', padding: '10px 12px', marginBottom: 14 }}>{message(postError)}</div>}
        {error && <div className="badge badge-red" style={{ display: 'block', padding: '10px 12px' }}>{message(error)}</div>}
        {isLoading && <p>Loading…</p>}

        {o && rows.length === 0 && <p style={{ fontSize: 14 }}>Every opening balance is in the books. Nothing is waiting.</p>}

        {rows.length > 0 && (
          <>
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, overflow: 'hidden', marginBottom: 16 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr>
                  <th style={th}>Typed on</th><th style={th}>Goes to</th><th style={th}>As on</th>
                  <th style={{ ...th, textAlign: 'right' }}>Debit</th><th style={{ ...th, textAlign: 'right' }}>Credit</th>
                </tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.kind}-${r.id}`} style={r.problem ? { background: '#fffbeb' } : undefined}>
                      <td style={td}>
                        <div style={{ fontWeight: 600 }}>{r.name}</div>
                        <div style={{ fontSize: 11.5, color: '#64748b' }}>{r.kind === 'PARTNER' ? `Business partner ${r.partner?.code}` : `Account ${r.account?.code}`}</div>
                        {r.problem && <div style={{ fontSize: 12, color: '#92400e', marginTop: 2 }}>{r.problem}</div>}
                      </td>
                      <td style={td}>{r.account && !r.problem ? `${r.account.code} ${r.account.name}` : '—'}</td>
                      <td style={td}>{r.date ?? <span style={{ color: '#64748b' }}>{asOn} (date below)</span>}</td>
                      <td style={{ ...td, textAlign: 'right' }}>{r.side === 'DEBIT' ? fmtAmt(r.amount) : ''}</td>
                      <td style={{ ...td, textAlign: 'right' }}>{r.side === 'CREDIT' ? fmtAmt(r.amount) : ''}</td>
                    </tr>
                  ))}
                  <tr>
                    <td style={{ ...td, fontWeight: 600 }} colSpan={3}>Ready to post ({o?.ready})</td>
                    <td style={{ ...td, textAlign: 'right', fontWeight: 600 }}>{fmtAmt(dr)}</td>
                    <td style={{ ...td, textAlign: 'right', fontWeight: 600 }}>{fmtAmt(cr)}</td>
                  </tr>
                  {Math.abs(dr - cr) >= 0.005 && (
                    <tr>
                      <td style={{ ...td, color: '#64748b' }} colSpan={3}>Difference to {o?.equity ? `${o.equity.code} ${o.equity.name}` : 'Opening Balance Equity'}</td>
                      <td style={{ ...td, textAlign: 'right', color: '#64748b' }}>{cr > dr ? fmtAmt(cr - dr) : ''}</td>
                      <td style={{ ...td, textAlign: 'right', color: '#64748b' }}>{dr > cr ? fmtAmt(dr - cr) : ''}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {has('accounting.post') && (o?.ready ?? 0) > 0 && (
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                {undated && (
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 600, color: '#64748b', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>As on, for those typed without a date</label>
                    <input type="date" value={asOn} onChange={(e) => setAsOn(e.target.value)} style={{ padding: '6px 8px', border: '1px solid #cbd5e1', borderRadius: 6 }} />
                  </div>
                )}
                <button onClick={confirmPost} disabled={posting} style={{ background: '#2563eb', color: '#fff', border: 'none', borderRadius: 7, padding: '8px 16px', fontWeight: 600, cursor: 'pointer' }}>
                  {posting ? 'Posting…' : `Post ${o?.ready} opening balance${o?.ready === 1 ? '' : 's'}`}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </Layout>
  );
}
