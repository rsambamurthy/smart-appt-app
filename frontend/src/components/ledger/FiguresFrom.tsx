/**
 * Under a statement's title: where its figures came from. "From Integrata Ledger" once the association has switched
 * over; a notice when Ledger could not be reached (Gold's copy shown) or entries are still on their way. Nothing for
 * an association whose books are in Gold. The server decides (`books`, `booksNotice` on the statement).
 */
export default function FiguresFrom({ books, booksNotice }: { books?: 'GOLD' | 'LEDGER'; booksNotice?: string | null }) {
  if (books !== 'LEDGER' && !booksNotice) return null;
  return (
    <div role="note" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14, fontSize: 12.5 }}>
      {books === 'LEDGER' && <span className="badge badge-green">Figures from Integrata Ledger</span>}
      {booksNotice && <span className={books === 'LEDGER' ? 'badge badge-blue' : 'badge badge-yellow'} style={{ whiteSpace: 'normal' }}>{booksNotice}</span>}
    </div>
  );
}
