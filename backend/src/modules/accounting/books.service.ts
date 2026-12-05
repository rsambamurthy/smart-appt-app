/**
 * Where the reports that need line detail get their posted entries: the account ledgers, sub-ledgers, day book, cash
 * and bank book, receipts and payments, and the balance-sheet schedules.
 *
 * One function, `postedEntries`, so those reports never read the books two ways. For an association that has switched
 * over to Integrata Ledger the entries come from Ledger (`GET /reports/vouchers`): which entries count, their dates,
 * numbers, narrations and amounts are Ledger's; accounts and business partners are put back on Gold's own records
 * by code and reference, and Gold's entry (the one each voucher mirrors) supplies only what the screens link to
 * (reference type, source). If Ledger can't be reached the report uses Gold's copy and says so.
 */
import { JournalStatus } from '@prisma/client';
import prisma from '../../config/database';
import { ledgerVouchers } from '../ledger/ledger.service';

export interface BookLine {
  id: string; account_id: string; business_partner_id: string | null;
  debit: number; credit: number; narration: string | null;
}
export interface BookEntry {
  id: string; entry_date: Date; narration: string; reference_code: string; voucher_type: string;
  reference_type: string | null; source: string; created_at: Date; lines: BookLine[];
}
export interface Books { entries: BookEntry[]; books: 'GOLD' | 'LEDGER'; booksNotice: string | null }

export interface EntryQuery { from?: Date | null; to?: Date | null; accountIds?: string[] }

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Gold's own journal: posted entries in the period, with every line. */
async function fromGold(associationId: string, q: EntryQuery): Promise<BookEntry[]> {
  const rows = await prisma.journalEntry.findMany({
    where: {
      association_id: associationId,
      status: JournalStatus.POSTED,
      ...(q.from || q.to ? { entry_date: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
      ...(q.accountIds ? { lines: { some: { account_id: { in: q.accountIds } } } } : {}),
    },
    select: {
      id: true, entry_date: true, narration: true, reference_code: true, voucher_type: true, reference_type: true,
      source: true, created_at: true,
      lines: { select: { id: true, account_id: true, business_partner_id: true, debit: true, credit: true, narration: true } },
    },
    orderBy: [{ entry_date: 'asc' }, { created_at: 'asc' }],
  });
  return rows.map((e) => ({
    ...e, voucher_type: e.voucher_type as string, source: e.source as string,
    lines: e.lines.map((l) => ({ ...l, debit: Number(l.debit), credit: Number(l.credit) })),
  }));
}

/** Posted entries with all their lines; `accountIds` keeps only entries touching one of those accounts. */
export async function postedEntries(associationId: string, q: EntryQuery = {}): Promise<Books> {
  if (q.accountIds && q.accountIds.length === 0) return { entries: [], books: 'GOLD', booksNotice: null };
  const accounts = await prisma.account.findMany({ where: { association_id: associationId }, select: { id: true, code: true } });
  const codes = q.accountIds ? accounts.filter((a) => q.accountIds!.includes(a.id)).map((a) => a.code) : undefined;
  const r = await ledgerVouchers(associationId, { from: q.from ? day(q.from) : undefined, to: q.to ? day(q.to) : undefined, accounts: codes });
  if (!r.connected) return { entries: await fromGold(associationId, q), books: 'GOLD', booksNotice: null };
  if (!r.data) return { entries: await fromGold(associationId, q), books: 'GOLD', booksNotice: r.notice };

  const idOf = new Map(accounts.map((a) => [a.code, a.id]));
  const refs = r.data.vouchers.map((v) => v.externalRef).filter((x): x is string => !!x);
  const gold = new Map((await prisma.journalEntry.findMany({
    where: { association_id: associationId, id: { in: refs } },
    select: { id: true, reference_type: true, source: true },
  })).map((e) => [e.id, e]));
  const entries = r.data.vouchers.map((v): BookEntry => {
    const g = v.externalRef ? gold.get(v.externalRef) : undefined;
    return {
      id: v.externalRef ?? v.id, entry_date: new Date(v.date), narration: v.narration, reference_code: v.number ?? '',
      voucher_type: v.type, reference_type: g?.reference_type ?? null, source: (g?.source as string | undefined) ?? 'LEDGER',
      created_at: new Date(v.createdAt),
      lines: v.lines.map((l) => ({
        id: l.id, account_id: idOf.get(l.accountCode) ?? '', business_partner_id: l.partyRef,
        debit: Number(l.debit.amount), credit: Number(l.credit.amount), narration: l.narration,
      })),
    };
  });
  const notice = r.data.truncated
    ? 'Only the first 20,000 entries came back from Integrata Ledger; choose a shorter period to see them all.'
    : r.notice;
  return { entries, books: 'LEDGER', booksNotice: notice };
}

/** Lines of one account, each with its entry, oldest first. */
export const linesOf = (entries: BookEntry[], accountId: string) =>
  entries.flatMap((e) => e.lines.filter((l) => l.account_id === accountId).map((l) => ({ ...l, entry: e })));
