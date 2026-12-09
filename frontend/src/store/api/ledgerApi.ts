import { baseApi } from './baseApi';

/** What Gold knows about an association's books in Integrata Ledger (backend: modules/ledger). */
export interface LedgerYear {
  financialYear: string; from: string; to: string; matches: boolean;
  accountDiffs: { code: string; difference: { amount: string } }[];
  partyDiffs: { ref: string; accountCode: string; difference: { amount: string } }[];
  partyDiffCount: number;
}
export interface LedgerStatus {
  status: 'NOT_CONNECTED' | 'PREPARED' | 'MIGRATING' | 'MIGRATED' | 'DIFFERS' | 'FAILED' | 'CONNECTED';
  books: 'GOLD' | 'LEDGER';
  ledgerConfigured?: boolean;
  preparedAt?: string; migratedAt?: string | null; comparedAt?: string | null; connectedAt?: string | null;
  migration?: {
    error?: string;
    accounts?: { created: number; updated: number };
    parties?: { created: number; updated: number; withoutGstin: { ref: string; name: string; gstin: string; reason: string }[]; problems: { ref: string; message: string }[] };
    vouchers?: { imported: number; skipped: number; problems: { ref: string; number?: string | null; message: string }[] };
    openingsNotImported?: { code?: string; ref?: string; name: string; opening: { amount: string; side: string; date?: string | null } }[];
  } | null;
  comparison?: { matches: boolean; years: LedgerYear[] } | null;
  /** After switching over: entries waiting to go to Ledger, those that failed at least once, the last run and why. */
  waiting?: number; failing?: number; syncedAt?: string | null; syncError?: string | null;
}
export type LedgerAction = 'prepare' | 'migrate' | 'compare' | 'connect' | 'resend';

export const ledgerApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getLedgerStatus: builder.query<{ data: LedgerStatus }, string | void>({
      query: (associationId) => (associationId ? `/ledger/associations/${associationId}` : '/ledger'),
      providesTags: ['Ledger'],
    }),
    /** A one-time link to Integrata Ledger's screens for the signed-in person (two minutes). */
    openInLedger: builder.mutation<{ data: { url: string; expiresAt: string } }, { returnPath?: string }>({
      query: (body) => ({ url: '/ledger/open', method: 'POST', body }),
    }),
    ledgerAction: builder.mutation<{ data: LedgerStatus }, { associationId: string; action: LedgerAction }>({
      query: ({ associationId, action }) => ({ url: `/ledger/associations/${associationId}/${action}`, method: 'POST', body: {} }),
      invalidatesTags: ['Ledger'],
    }),
  }),
});

export const { useGetLedgerStatusQuery, useLedgerActionMutation, useOpenInLedgerMutation } = ledgerApi;
