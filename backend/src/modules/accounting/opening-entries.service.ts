/**
 * Opening balances typed onto account and business-partner records (Chart of Accounts, unit / vendor / bank uploads)
 * are not entries: the statements, the migration to Integrata Ledger and Ledger itself leave them out, and only the
 * ledger screens show them "brought forward". Here the treasurer reviews them and confirms: each opening date becomes
 * one journal entry (JV, reference type `TYPED_OPENINGS`) — partners on their type's control account, any difference
 * to 5003 Opening Balance Equity — and the typed figures are cleared in the same transaction, so nothing is counted
 * twice. From then on they are ordinary entries: in every report and, for a connected association, sent to Ledger by
 * the journal trigger like any other.
 */
import { AuditAction, BalanceType, JournalEntrySource, Prisma, VoucherType } from '@prisma/client';
import prisma from '../../config/database';
import { UnprocessableError } from '../../utils/errors';
import { auditService } from '../../services/audit.service';
import { fyClosureService, getFinancialYear } from './fy-closure.service';
import { journalService } from './journal.service';

const round2 = (n: number) => Math.round(n * 100) / 100;
const iso = (d: Date) => d.toISOString().slice(0, 10);

export interface TypedOpening {
  kind: 'ACCOUNT' | 'PARTNER';
  id: string;                     // the account or business partner typed on
  name: string;                   // what the treasurer recognises: account or partner name
  account: { id: string; code: string; name: string } | null;  // the account the entry goes to
  partner: { id: string; code: string } | null;
  amount: number;
  side: BalanceType;              // DEBIT or CREDIT, as typed
  date: string | null;            // the date typed with it (null → the date the treasurer gives)
  /** Why it can't be posted as it stands; it stays typed until fixed. */
  problem: string | null;
}

/** The equity account that takes the difference: 5003, else 5001 (as the opening cash entry does). */
async function equityAccount(associationId: string) {
  return (await prisma.account.findUnique({ where: { association_id_code: { association_id: associationId, code: '5003' } } }))
    ?? (await prisma.account.findUnique({ where: { association_id_code: { association_id: associationId, code: '5001' } } }));
}

/** Every typed opening balance not yet in the books, with where it would go. */
export async function typedOpenings(associationId: string) {
  const [accounts, partners, equity] = await Promise.all([
    prisma.account.findMany({
      where: { association_id: associationId, opening_balance: { not: null } },
      select: { id: true, code: true, name: true, is_control_account: true, is_group: true, is_active: true, opening_balance: true, opening_balance_type: true, opening_balance_date: true },
      orderBy: { code: 'asc' },
    }),
    prisma.businessPartner.findMany({
      where: { association_id: associationId, opening_balance: { not: null } },
      select: { id: true, code: true, name: true, bp_type_id: true, opening_balance: true, opening_balance_type: true, opening_balance_date: true },
      orderBy: { code: 'asc' },
    }),
    equityAccount(associationId),
  ]);
  const controls = await prisma.account.findMany({
    where: { association_id: associationId, is_control_account: true, is_active: true, bp_type_id: { in: [...new Set(partners.map((p) => p.bp_type_id).filter(Boolean) as string[])] } },
    select: { id: true, code: true, name: true, bp_type_id: true },
    orderBy: { code: 'asc' },
  });

  const rows: TypedOpening[] = [];
  for (const a of accounts) {
    const amount = round2(Number(a.opening_balance));
    if (!amount) continue;
    rows.push({
      kind: 'ACCOUNT', id: a.id, name: a.name, account: { id: a.id, code: a.code, name: a.name }, partner: null,
      amount, side: a.opening_balance_type ?? BalanceType.DEBIT, date: a.opening_balance_date ? iso(a.opening_balance_date) : null,
      problem: a.is_group ? 'A group heading takes no entries: move the balance to an account under it.'
        : !a.is_active ? 'The account is inactive.'
        : a.is_control_account ? 'This account is kept by business partner: enter the opening on each partner instead.'
        : null,
    });
  }
  for (const p of partners) {
    const amount = round2(Number(p.opening_balance));
    if (!amount) continue;
    const ctl = controls.find((c) => c.bp_type_id === p.bp_type_id);
    rows.push({
      kind: 'PARTNER', id: p.id, name: p.name, account: ctl ? { id: ctl.id, code: ctl.code, name: ctl.name } : null, partner: { id: p.id, code: p.code },
      amount, side: p.opening_balance_type ?? BalanceType.DEBIT, date: p.opening_balance_date ? iso(p.opening_balance_date) : null,
      problem: ctl ? null : 'No control account is kept for this kind of business partner.',
    });
  }
  return {
    rows,
    equity: equity ? { id: equity.id, code: equity.code, name: equity.name } : null,
    ready: rows.filter((r) => !r.problem).length,
  };
}

/**
 * Post every typed opening that can be posted: one JV per opening date (`asOn` for those typed without one), the
 * difference to opening balance equity, and clear what was posted. A date in a closed year is refused before
 * anything is written.
 */
export async function postTypedOpenings(associationId: string, userId: string, asOn: string) {
  const { rows, equity } = await typedOpenings(associationId);
  const ready = rows.filter((r) => !r.problem);
  if (!ready.length) throw new UnprocessableError('There are no typed opening balances to post.');
  if (!equity) throw new UnprocessableError('Opening Balance Equity (5003) is missing from the chart of accounts.');

  const cfg = await fyClosureService.getConfig(associationId);
  const byDate = new Map<string, TypedOpening[]>();
  for (const r of ready) byDate.set(r.date ?? asOn, [...(byDate.get(r.date ?? asOn) ?? []), r]);
  for (const date of byDate.keys()) {
    const fy = getFinancialYear(new Date(date), cfg.financial_year_start_month);
    if (await fyClosureService.isYearClosed(associationId, fy)) {
      throw new UnprocessableError(`Financial year ${fy} is closed. Reopen it, or give the openings typed for ${date} another date, before posting.`);
    }
  }

  const posted = await prisma.$transaction(async (tx) => {
    const out: { date: string; reference_code: string; lines: number; toEquity: number }[] = [];
    for (const [date, group] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
      const lines = group.map((r) => ({
        account_id: r.account!.id, business_partner_id: r.partner?.id ?? null,
        debit: r.side === BalanceType.DEBIT ? r.amount : 0, credit: r.side === BalanceType.CREDIT ? r.amount : 0,
        narration: `Opening balance${r.kind === 'PARTNER' ? ` — ${r.name}` : ''}`,
      }));
      const diff = round2(lines.reduce((s, l) => s + l.debit - l.credit, 0));
      if (diff) lines.push({ account_id: equity.id, business_partner_id: null, debit: diff < 0 ? -diff : 0, credit: diff > 0 ? diff : 0, narration: 'Difference of the opening balances' });
      const entry = await journalService.postEntry(associationId, {
        entry_date: new Date(date), narration: `Opening balances as on ${date}`, reference_type: 'TYPED_OPENINGS', reference_id: associationId,
        voucher_type: VoucherType.JV, source: JournalEntrySource.AUTO, created_by_id: userId, lines, client: tx,
      });
      const accountIds = group.filter((r) => r.kind === 'ACCOUNT').map((r) => r.id);
      const partnerIds = group.filter((r) => r.kind === 'PARTNER').map((r) => r.id);
      const clear = { opening_balance: null, opening_balance_type: null, opening_balance_date: null } satisfies Prisma.AccountUpdateManyMutationInput;
      if (accountIds.length) await tx.account.updateMany({ where: { association_id: associationId, id: { in: accountIds } }, data: clear });
      if (partnerIds.length) await tx.businessPartner.updateMany({ where: { association_id: associationId, id: { in: partnerIds } }, data: clear });
      out.push({ date, reference_code: entry.reference_code, lines: group.length, toEquity: diff });
    }
    return out;
  });

  await auditService.record({
    association_id: associationId, performed_by: userId, action: AuditAction.CREATE, entity_type: 'journal_entry', entity_id: associationId,
    new_value: { posted, records: ready.map((r) => ({ kind: r.kind, id: r.id, amount: r.amount, side: r.side, date: r.date ?? asOn })) },
    summary: `Posted typed opening balances: ${posted.map((p) => p.reference_code).join(', ')}`,
  });
  return { posted, left: rows.length - ready.length };
}

