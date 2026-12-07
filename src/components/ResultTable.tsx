/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useMemo, useState } from "react";
import type { SNode } from "../protocol";
import { download } from "../ui/files";
import { cellText, sortRows, toCsv, toTableJson, type Table } from "../ui/table";
import { Leaf } from "./JsonTree";

const MAX_ROWS = 500;

/** A result as a table: click a heading to sort, save it as CSV or JSON. */
export function ResultTable({ table, name }: { table: Table; name: string }) {
  // -1: the index column. null: as it came.
  const [sort, setSort] = useState<{ column: number; descending: boolean } | null>(null);
  const rows = useMemo(() => (sort ? sortRows(table, sort.column, sort.descending) : table.rows), [table, sort]);
  const by = (column: number) =>
    setSort((s) => (s && s.column === column ? (s.descending ? null : { column, descending: true }) : { column, descending: false }));
  const mark = (column: number) => (sort?.column === column ? (sort.descending ? " ↓" : " ↑") : "");
  const aria = (column: number): "ascending" | "descending" | "none" =>
    sort?.column === column ? (sort.descending ? "descending" : "ascending") : "none";
  const shown = rows.slice(0, MAX_ROWS);
  const left = rows.length - shown.length + table.more;

  return (
    <div className="result-table">
      <div className="result-table-scroll">
        <table>
          <thead>
            <tr>
              <th aria-sort={aria(-1)}>
                <button type="button" onClick={() => by(-1)}>
                  {table.index}
                  {mark(-1)}
                </button>
              </th>
              {table.columns.map((c, i) => (
                <th key={c} aria-sort={aria(i)}>
                  <button type="button" onClick={() => by(i)}>
                    {c}
                    {mark(i)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.key}>
                <td className="result-table-key">{row.key}</td>
                {row.cells.map((cell, i) => (
                  <td key={i} className={cell && cell.t === "prim" && typeof cell.v === "number" ? "num" : undefined}>
                    <Cell node={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="result-table-bar">
        <span>
          {rows.length} {rows.length === 1 ? "row" : "rows"}
          {left > 0 ? ` · ${left} more not shown` : ""}
        </span>
        <button type="button" className="link-button" onClick={() => download(`${name}.csv`, toCsv(table, rows), "text/csv")}>
          CSV
        </button>
        <button
          type="button"
          className="link-button"
          onClick={() => download(`${name}.json`, toTableJson(table, rows), "application/json")}
        >
          JSON
        </button>
      </div>
    </div>
  );
}

/** Text as it is; a layer as a link that selects it; anything else in one line. */
function Cell({ node }: { node: SNode | null }) {
  if (!node) return null;
  if (node.t === "ref") return <Leaf node={node} />;
  return <>{cellText(node)}</>;
}
