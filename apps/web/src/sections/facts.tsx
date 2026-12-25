export interface FactsRow {
  id: string;
  name: string;
  /** Said more quietly after the name. */
  note?: string;
  value: string;
  /** A value that matters now: in the colour of the text, not of a note. */
  strong?: boolean;
}

export interface FactsTable {
  /** Anchor, so a link on the page can lead here. */
  id?: string;
  title: string;
  rows: FactsRow[];
}

/** One or two short tables next to each other: a name on the left, a value on the right. */
export function Facts({ tables }: { tables: FactsTable[] }) {
  const shown = tables.filter((table) => table.rows.length);
  if (!shown.length) return null;
  return (
    <section
      className={`grid gap-10 lg:gap-12 ${shown.length > 1 ? 'lg:grid-cols-2' : ''}`}
    >
      {shown.map((table, index) => (
        <div
          key={index}
          id={table.id}
          className={`scroll-mt-20 ${
            shown.length > 1
              ? ''
              : 'lg:grid lg:grid-cols-[360px_minmax(0,1fr)] lg:gap-14'
          }`}
        >
          <h2 className="mb-3.5 font-serif text-[26px] leading-[1.18] tracking-[-0.015em]">
            {table.title}
          </h2>
          <div>
            <table className="w-full border-t border-line">
              <tbody>
                {table.rows.map((row) => (
                  <tr key={row.id} className="border-b border-line">
                    <th
                      scope="row"
                      className="w-[55%] py-3 pr-3 text-left align-top font-normal break-words"
                    >
                      {row.name}
                      {row.note && (
                        <span className="text-stone">, {row.note}</span>
                      )}
                    </th>
                    <td
                      className={`py-3 text-right align-top ${row.strong ? '' : 'text-stone'}`}
                    >
                      {row.value}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </section>
  );
}
