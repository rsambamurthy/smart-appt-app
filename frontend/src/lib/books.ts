/**
 * Where an association's books are kept, in the words the accounting screens show (BooksBanner). Pure, so it is
 * tested without a browser.
 */
export interface BooksStatus {
  status: string; connectedAt?: string | null; waiting?: number; failing?: number;
}

export function booksSummary(s: BooksStatus | undefined, fmt: (iso: string) => string) {
  if (!s || s.status === 'NOT_CONNECTED') return null;
  if (s.status !== 'CONNECTED') {
    return { label: 'Books: Gold', tone: 'gray' as const, text: 'Being moved to Integrata Ledger; Gold keeps the books until the switch-over.', waiting: null };
  }
  const n = s.waiting ?? 0;
  return {
    label: 'Books: Integrata Ledger', tone: 'green' as const,
    text: `Kept in Integrata Ledger${s.connectedAt ? ` since ${fmt(s.connectedAt)}` : ''}.${n ? '' : ' Every entry is in Ledger.'}`,
    waiting: n ? { text: `${n} ${n === 1 ? 'entry' : 'entries'} on the way to Ledger`, stuck: !!s.failing } : null,
  };
}
