import { describe, expect, it } from 'vitest';
import { booksSummary } from './books';

const fmt = (iso: string) => iso.slice(0, 10);

describe('where the books are kept (accounting screens)', () => {
  it('says nothing for an association with no Ledger link', () => {
    expect(booksSummary(undefined, fmt)).toBeNull();
    expect(booksSummary({ status: 'NOT_CONNECTED' }, fmt)).toBeNull();
  });

  it('still Gold while the books are being moved', () => {
    for (const status of ['PREPARED', 'MIGRATING', 'MIGRATED', 'DIFFERS', 'FAILED']) {
      expect(booksSummary({ status }, fmt)).toMatchObject({ label: 'Books: Gold', tone: 'gray', waiting: null });
    }
  });

  it('Integrata Ledger once switched over, with what is still on its way', () => {
    expect(booksSummary({ status: 'CONNECTED', connectedAt: '2026-12-04T17:01:43Z', waiting: 0 }, fmt))
      .toEqual({ label: 'Books: Integrata Ledger', tone: 'green', text: 'Kept in Integrata Ledger since 2026-12-04. Every entry is in Ledger.', waiting: null });
    expect(booksSummary({ status: 'CONNECTED', waiting: 1 }, fmt)?.waiting).toEqual({ text: '1 entry on the way to Ledger', stuck: false });
    expect(booksSummary({ status: 'CONNECTED', waiting: 3, failing: 2 }, fmt)?.waiting).toEqual({ text: '3 entries on the way to Ledger', stuck: true });
  });
});
