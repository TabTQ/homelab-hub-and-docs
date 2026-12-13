import { useEffect, useState } from "react";
import { api } from "../../shared/api";
import { useToast } from "../../shared/components/Toast";
import { addMonths, dateLabel, entryDay, monthLabel, parseMonth, thisMonth } from "../budget/dates";
import { ExpenseSheet } from "../budget/ExpenseSheet";
import { formatRupees } from "../budget/money";
import "../budget/ledger.css";
import { FilterBar } from "../budget/FilterBar";
import {
  cleanFilter,
  filterExpenses,
  filterLabel,
  isFiltered,
  loadFilter,
  saveFilter,
  viewMonthRow,
  viewRows,
  viewTransfers,
  type LedgerFilter,
  type ViewRow,
} from "../budget/filter";
import { ExportDialog, RecurringPanel, SettleDialog } from "../budget/Panels";
import { PeoplePanel } from "../budget/PeoplePanel";
import { BUDGET, type Expense, type MemberInfo, type MonthView, type PersonRef, type Transfer } from "../budget/types";
import { describeError } from "../budget/ui";
import { useBudgetMonth } from "../budget/useMonth";

// The Budget page (plan 5.7): shared monthly expenses. Loaded lazily; it makes requests only when the owner acts:
// no polling, no timers, no live connection.

type Dialog =
  | { kind: "expense"; expense?: Expense }
  | { kind: "people" }
  | { kind: "recurring" }
  | { kind: "export" }
  | { kind: "settle"; transfer: Transfer };

/** `#/budget/2026-09` -> "2026-09"; anything else -> the current month. */
function monthFromHash(): string {
  const m = /^#\/budget\/(\d{4}-\d{2})/.exec(location.hash);
  return (m && parseMonth(m[1])) || thisMonth();
}

const num = (paise: number, sign = false) => formatRupees(paise, { sign, symbol: false });
const tone = (paise: number) => (paise > 0 ? "bud-pos" : paise < 0 ? "bud-neg" : "bud-muted");

/**
 * `member` is set for a member session: read-only unless `canAdd`, and no people, recurring, settle or month opening.
 * A member reads the month with GET (opening a month writes recurring entries, which only the admin may do).
 */
export default function BudgetPage({ onUnauthorized, member }: { onUnauthorized: () => void; member?: MemberInfo }) {
  const toast = useToast();
  const [month, setMonth] = useState(monthFromHash);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [pickText, setPickText] = useState(month);
  const [filter, setFilterState] = useState<LedgerFilter>(loadFilter);
  const setFilter = (f: LedgerFilter) => {
    setFilterState(f);
    saveFilter(f);
  };

  useEffect(() => {
    const h = () => setMonth(monthFromHash());
    window.addEventListener("hashchange", h);
    return () => window.removeEventListener("hashchange", h);
  }, []);
  useEffect(() => setPickText(month), [month]);

  const month$ = useBudgetMonth(month, !!member);
  const view: MonthView | null = month$.view;
  const load = month$.reload;
  const failure = month$.error ? describeError(month$.error) : null;
  useEffect(() => {
    if (failure?.unauthorized) onUnauthorized();
  }, [failure?.unauthorized, onUnauthorized]);
  const error = failure && !failure.unauthorized ? (failure.fields.month ?? failure.message) : null;

  const go = (m: string) => {
    if (parseMonth(m)) location.hash = `#/budget/${m}`;
  };
  const close = () => setDialog(null);
  /** After a change: close the dialog, say what happened, reload. `undo` puts the deleted entry back (as a new entry). */
  const saved = (msg: string, undo?: () => Promise<unknown>) => {
    setDialog(null);
    const action = undo && {
      label: "Undo",
      run: () =>
        undo()
          .then(() => {
            toast.success("Put back.");
            load();
          })
          .catch((e) => toast.error(describeError(e).message ?? "That could not be undone.")),
    };
    toast.success(msg, action ? { action } : undefined);
    load();
  };

  const canAdd = !member || member.canAdd;
  // A member may change only what they added themselves; the admin may change everything.
  const canEdit = (e: Expense) => !member || (member.canAdd && e.createdBy === member.personId);
  const title = monthLabel(month);
  const monthBar = (
    <>
      <div className="screen-title">
        <div>
          <div className="eyebrow">{title}</div>
          <h1 className="display">Ledger</h1>
        </div>
        <div className="bud-actions">
          {!member && (
            <button className="btn" onClick={() => setDialog({ kind: "people" })}>
              People
            </button>
          )}
          {!member && (
            <button className="btn" onClick={() => setDialog({ kind: "recurring" })}>
              Recurring
            </button>
          )}
          <button className="btn" onClick={() => setDialog({ kind: "export" })} disabled={!view}>
            {isFiltered(filter) ? "Export this view" : "Export PDF"}
          </button>
          {canAdd && (
            <button
              className="btn pri"
              onClick={() => setDialog({ kind: "expense" })}
              disabled={!view || view.people.every((p) => p.archived)}
            >
              + Add expense
            </button>
          )}
        </div>
      </div>
      <div className="bud-monthbar">
        <button className="iconbtn bud-arrow" aria-label="Previous month" onClick={() => go(addMonths(month, -1))}>
          ‹
        </button>
        <h2 className="bud-title">
          <span className="bud-long">{title}</span>
          <span className="bud-short">{monthLabel(month, true)}</span>
        </h2>
        <button className="iconbtn bud-arrow" aria-label="Next month" onClick={() => go(addMonths(month, 1))}>
          ›
        </button>
        <input
          className="bud-pick"
          type="month"
          aria-label="Pick a month"
          value={pickText}
          pattern="\d{4}-\d{2}"
          placeholder="YYYY-MM"
          onChange={(e) => {
            setPickText(e.target.value);
            if (parseMonth(e.target.value)) go(e.target.value);
          }}
        />
      </div>
    </>
  );

  if (error && !view) {
    return (
      <>
        {monthBar}
        <div className="banner bad" role="alert">
          {error}{" "}
          <button className="btn" onClick={load}>
            Try again
          </button>
        </div>
      </>
    );
  }
  if (!view || view.month !== month)
    return (
      <>
        {monthBar}
        <p className="sub">Loading {title}…</p>
      </>
    );

  const people = view.people;
  const active = cleanFilter(filter, people);
  const shown = filterExpenses(view.expenses, active);
  const on = isFiltered(active);
  const name = (id: number) => people.find((p) => p.id === id)?.name ?? `#${id}`;
  // With a filter on, these panels are worked out from the filtered entries only.
  const rows = on
    ? viewRows(
        shown,
        view.statement.rows.map((r) => r.personId),
      )
    : undefined;

  return (
    <div className="bud">
      {monthBar}
      {error && (
        <div className="banner bad" role="alert">
          {error}
        </div>
      )}
      {people.length > 0 && (
        <FilterBar
          filter={active}
          onChange={setFilter}
          people={people}
          summary={
            on
              ? `${shown.length} of ${view.expenses.length} entries · ${num(shown.reduce((a, e) => a + e.amountPaise, 0))}`
              : undefined
          }
        />
      )}
      {people.length > 0 && <Summary view={view} shown={on ? shown : undefined} />}
      {on && people.length > 0 && (
        <p className="bud-hint bud-fnote" role="note">
          Filter on: {filterLabel(active, people)}. Everything below is worked out from these entries only. Still to
          pay, Settled and the payments marked as paid are for the whole ledger.
        </p>
      )}
      {people.length === 0 ? (
        <div className="panel hp bud-card">
          <h2>{member ? "Nothing here yet" : "Start with the people"}</h2>
          <p className="sub">
            {member
              ? "The admin has not added anyone to the Ledger yet."
              : "Add everyone who shares expenses. They appear in every form, and you can add more at any time."}
          </p>
          {!member && (
            <button className="btn pri" onClick={() => setDialog({ kind: "people" })}>
              Add people
            </button>
          )}
        </div>
      ) : (
        <div className="bud-cols">
          <div className="bud-stack">
            <TransfersCard
              view={view}
              rows={rows}
              name={name}
              onMarkPaid={member ? undefined : (t) => setDialog({ kind: "settle", transfer: t })}
            />
            <PeopleCard view={view} rows={rows} name={name} />
            {view.settlements.length > 0 && (
              <SettlementsCard
                view={view}
                name={name}
                readOnly={!!member}
                onUnauthorized={onUnauthorized}
                onChanged={saved}
              />
            )}
            <HistoryCard view={view} shown={on ? shown : undefined} />
          </div>
          <ExpensesCard
            view={view}
            name={name}
            month={month}
            shown={shown}
            filtered={on}
            canEdit={canEdit}
            onEdit={(e) => setDialog({ kind: "expense", expense: e })}
            onAdd={canAdd ? () => setDialog({ kind: "expense" }) : undefined}
          />
        </div>
      )}
      {dialog?.kind === "expense" && (
        <ExpenseSheet
          key={dialog.expense?.id ?? "new"}
          month={month}
          people={people}
          expense={dialog.expense}
          member={!!member}
          onClose={(peopleAdded) => {
            close();
            if (peopleAdded) load();
          }}
          onSaved={saved}
          onUnauthorized={onUnauthorized}
        />
      )}
      {dialog?.kind === "people" && (
        <PeoplePanel
          onClose={(changed) => {
            close();
            if (changed) load();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
      {dialog?.kind === "recurring" && (
        <RecurringPanel
          people={people}
          month={month}
          onClose={(changed) => {
            close();
            if (changed) load();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
      {dialog?.kind === "export" && (
        <ExportDialog
          month={month}
          today={view.today}
          filter={active}
          people={people}
          onClose={close}
          onUnauthorized={onUnauthorized}
        />
      )}
      {dialog?.kind === "settle" && (
        <SettleDialog
          transfer={dialog.transfer}
          people={people}
          today={view.today}
          month={month}
          onClose={close}
          onSaved={saved}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- cards

/** Four tiles at the top: what was spent, how many expenses, who still has to pay, and how much of the spending is already settled. */
function Summary({ view, shown }: { view: MonthView; shown?: Expense[] }) {
  const s = view.statement;
  const owed = s.transfers.reduce((a, t) => a + t.paise, 0);
  const settledPct =
    s.expenseTotalPaise > 0
      ? Math.min(100, Math.round((Math.max(0, s.totals.settledPaise) / s.expenseTotalPaise) * 100))
      : 0;
  const filled = Math.round(settledPct / 10);
  return (
    <div className="bud-sum" aria-label="Month summary">
      <div className="panel hp">
        <div className="eyebrow">Spent{shown && " · filtered"}</div>
        <div className="num">{num(shown ? shown.reduce((a, e) => a + e.amountPaise, 0) : s.expenseTotalPaise)}</div>
      </div>
      <div className="panel hp">
        <div className="eyebrow">Expenses{shown && " · filtered"}</div>
        <div className="num">{shown ? shown.length : s.expenseCount}</div>
      </div>
      <div className="panel hp" style={owed > 0 ? { borderColor: "var(--accent)" } : undefined}>
        <div className="eyebrow">Still to pay{shown && " · whole ledger"}</div>
        <div className="num" style={owed > 0 ? { color: "var(--accent)" } : undefined}>
          {num(owed)}
        </div>
      </div>
      <div className="panel hp">
        <div className="eyebrow">Settled{shown && " · whole ledger"}</div>
        <div className="num">
          {settledPct}
          <small>%</small>
        </div>
        <div className="seg accent" aria-hidden="true">
          {Array.from({ length: 10 }, (_, i) => (
            <i key={i} className={i < filled ? "f" : ""} />
          ))}
        </div>
      </div>
    </div>
  );
}

function TransfersCard({
  view,
  rows,
  name,
  onMarkPaid,
}: {
  view: MonthView;
  rows?: ViewRow[];
  name: (id: number) => string;
  onMarkPaid?: (t: Transfer) => void;
}) {
  const s = view.statement;
  const transfers = rows ? viewTransfers(rows) : s.transfers;
  const n = transfers.length;
  return (
    <section className="panel hp bud-card" aria-labelledby="bud-h-who">
      <header>
        <h3 id="bud-h-who">Who pays whom{rows && " · filtered"}</h3>
        {n > 0 && (
          <span className="bud-hint">
            {n} payment{n === 1 ? "" : "s"} settle{n === 1 ? "s" : ""} {rows ? "these entries" : "everything"}
          </span>
        )}
      </header>
      {n === 0 && <p className="none">{rows ? "Nobody owes anything for these entries." : "Nobody owes anything."}</p>}
      {transfers.map((t) => (
        <div className="bud-xfer" key={`${t.fromId}-${t.toId}`}>
          <div className="bud-grow">
            <b>{name(t.fromId)}</b> pays <b>{name(t.toId)}</b>
          </div>
          <div className="bud-num bud-amt">{formatRupees(t.paise)}</div>
          {onMarkPaid && !rows && (
            <button
              className="btn sm pri"
              aria-label={`Mark paid: ${name(t.fromId)} pays ${name(t.toId)}`}
              onClick={() => onMarkPaid(t)}
            >
              Mark paid
            </button>
          )}
        </div>
      ))}
      {!rows && s.openingTransfers.length > 0 && (
        <p className="bud-hint bud-carried">
          Carried in from before:{" "}
          {s.openingTransfers.map((t) => `${name(t.fromId)} owes ${name(t.toId)} ${formatRupees(t.paise)}`).join("; ")}.
          Already included above.
        </p>
      )}
    </section>
  );
}

function PeopleCard({ view, rows, name }: { view: MonthView; rows?: ViewRow[]; name: (id: number) => string }) {
  const s = view.statement;
  const settled = s.hasSettlements;
  const sum = (k: "paidPaise" | "sharePaise" | "netPaise") => (rows ?? []).reduce((a, r) => a + r[k], 0);
  return (
    <section className="panel hp bud-card" aria-labelledby="bud-h-people">
      <header>
        <h3 id="bud-h-people">People</h3>
        <span className="bud-hint">{rows ? "From the filtered entries · " : ""}+ is owed money · − owes</span>
      </header>
      <div className="bud-scrollx bud-wide">
        <table className="bud-table bud-compact">
          <thead>
            <tr>
              <th>Person</th>
              <th className="bud-num">Paid</th>
              <th className="bud-num">Share</th>
              <th className="bud-num">This month</th>
              {!rows && (
                <>
                  <th className="bud-num">Carried in</th>
                  {settled && <th className="bud-num">Settled</th>}
                  <th className="bud-num">To settle</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows
              ? rows.map((r) => (
                  <tr key={r.personId}>
                    <td>{name(r.personId)}</td>
                    <td className="bud-num">{num(r.paidPaise)}</td>
                    <td className="bud-num">{num(r.sharePaise)}</td>
                    <td className={`bud-num ${tone(r.netPaise)}`}>{num(r.netPaise, true)}</td>
                  </tr>
                ))
              : s.rows.map((r) => (
                  <tr key={r.personId}>
                    <td>{name(r.personId)}</td>
                    <td className="bud-num">{num(r.paidPaise)}</td>
                    <td className="bud-num">{num(r.sharePaise)}</td>
                    <td className={`bud-num ${tone(r.periodNetPaise)}`}>{num(r.periodNetPaise, true)}</td>
                    <td className={`bud-num ${tone(r.carriedInPaise)}`}>{num(r.carriedInPaise, true)}</td>
                    {settled && <td className={`bud-num ${tone(r.settledPaise)}`}>{num(r.settledPaise, true)}</td>}
                    <td className={`bud-num ${tone(r.toSettlePaise)}`}>
                      <b>{num(r.toSettlePaise, true)}</b>
                    </td>
                  </tr>
                ))}
          </tbody>
          <tfoot>
            {rows ? (
              <tr>
                <td>Total</td>
                <td className="bud-num">{formatRupees(sum("paidPaise"))}</td>
                <td className="bud-num">{formatRupees(sum("sharePaise"))}</td>
                <td className="bud-num">{num(sum("netPaise"))}</td>
              </tr>
            ) : (
              <tr>
                <td>Total</td>
                <td className="bud-num">{formatRupees(s.totals.paidPaise)}</td>
                <td className="bud-num">{formatRupees(s.totals.sharePaise)}</td>
                <td className="bud-num">{num(s.totals.periodNetPaise)}</td>
                <td className="bud-num">{num(s.totals.carriedInPaise)}</td>
                {settled && <td className="bud-num">{num(s.totals.settledPaise)}</td>}
                <td className="bud-num">{num(s.totals.toSettlePaise)}</td>
              </tr>
            )}
          </tfoot>
        </table>
      </div>
      {/* phones: one compact row per person */}
      <ul className="bud-narrow bud-plist">
        {rows
          ? rows.map((r) => (
              <li key={r.personId}>
                <span className="bud-grow">
                  <b>{name(r.personId)}</b>
                  <span className="bud-hint bud-mono">
                    {num(r.paidPaise)} paid · {num(r.sharePaise)} share
                  </span>
                </span>
                <b className={`bud-num ${tone(r.netPaise)}`}>{num(r.netPaise, true)}</b>
              </li>
            ))
          : s.rows.map((r) => (
              <li key={r.personId}>
                <span className="bud-grow">
                  <b>{name(r.personId)}</b>
                  <span className="bud-hint bud-mono">
                    {num(r.paidPaise)} paid · {num(r.sharePaise)} share
                    {r.carriedInPaise ? ` · ${num(r.carriedInPaise, true)} carried in` : ""}
                    {r.settledPaise ? ` · ${num(r.settledPaise, true)} settled` : ""}
                  </span>
                </span>
                <b className={`bud-num ${tone(r.toSettlePaise)}`}>{num(r.toSettlePaise, true)}</b>
              </li>
            ))}
      </ul>
    </section>
  );
}

function SettlementsCard({
  view,
  name,
  readOnly,
  onChanged,
  onUnauthorized,
}: {
  view: MonthView;
  name: (id: number) => string;
  readOnly?: boolean;
  onChanged: (m: string, undo?: () => Promise<unknown>) => void;
  onUnauthorized: () => void;
}) {
  const [confirm, setConfirm] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const remove = (id: number) => {
    const x = view.settlements.find((s) => s.id === id);
    return api(`${BUDGET}/settlements/${id}`, { method: "DELETE" })
      .then(() =>
        onChanged(
          "Payment removed.",
          x &&
            (() =>
              api(`${BUDGET}/settlements`, {
                method: "POST",
                body: {
                  fromId: x.fromId,
                  toId: x.toId,
                  amountPaise: x.paise,
                  date: x.date,
                  month: view.month,
                  note: x.note,
                },
              })),
        ),
      )
      .catch((e) => {
        const d = describeError(e);
        if (d.unauthorized) onUnauthorized();
        else setError(d.message);
      });
  };
  return (
    <section className="panel hp bud-card" aria-labelledby="bud-h-settled">
      <header>
        <h3 id="bud-h-settled">Settlements</h3>
        <span className="bud-hint">payments marked as paid in {monthLabel(view.month, true)} · whole ledger</span>
      </header>
      {error && (
        <div className="err" role="alert">
          {error}
        </div>
      )}
      <ul className="bud-list">
        {view.settlements.map((x) => (
          <li key={x.id} className="bud-person">
            <span className="bud-grow">
              <span className="bud-mono">{dateLabel(x.date)}</span> · <b>{name(x.fromId)}</b> paid <b>{name(x.toId)}</b>
              {x.note && <span className="bud-hint"> · {x.note}</span>}
            </span>
            <span className="bud-num">{formatRupees(x.paise)}</span>
            {readOnly ? null : confirm === x.id ? (
              <>
                <button className="btn sm danger" onClick={() => remove(x.id)}>
                  Remove
                </button>
                <button className="btn sm" onClick={() => setConfirm(null)}>
                  Keep
                </button>
              </>
            ) : (
              <button
                className="btn sm"
                aria-label={`Delete the payment of ${formatRupees(x.paise)} from ${name(x.fromId)}`}
                onClick={() => setConfirm(x.id)}
              >
                Delete
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function HistoryCard({ view, shown }: { view: MonthView; shown?: Expense[] }) {
  const cur = shown && viewMonthRow(shown);
  const months = cur ? view.history.map((m) => (m.month === view.month ? { ...m, ...cur } : m)) : view.history;
  if (months.every((m) => m.totalPaise === 0)) return null; // also true for no months
  const ids = new Set<number>();
  months.forEach((m) => Object.keys(m.paidPaise).forEach((k) => ids.add(Number(k))));
  const cols: PersonRef[] = view.people.filter((p) => ids.has(p.id) || !p.archived);
  return (
    <section className="panel hp bud-card" aria-labelledby="bud-h-history">
      <header>
        <h3 id="bud-h-history">What everyone paid each month</h3>
        {cur && <span className="bud-hint">{monthLabel(view.month, true)} is filtered, other months are not</span>}
      </header>
      <div className="bud-scrollx">
        <table className="bud-table">
          <thead>
            <tr>
              <th>Month</th>
              {cols.map((p) => (
                <th key={p.id} className="bud-num">
                  {p.name}
                </th>
              ))}
              <th className="bud-num">Total</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <td>{m.month === view.month ? <b>{monthLabel(m.month, true)}</b> : monthLabel(m.month, true)}</td>
                {cols.map((p) => (
                  <td key={p.id} className="bud-num">
                    {num(m.paidPaise[String(p.id)] ?? 0)}
                  </td>
                ))}
                <td className="bud-num">{m.month === view.month ? <b>{num(m.totalPaise)}</b> : num(m.totalPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ExpensesCard({
  view,
  name,
  month,
  shown,
  filtered,
  canEdit,
  onEdit,
  onAdd,
}: {
  view: MonthView;
  name: (id: number) => string;
  month: string;
  shown: Expense[];
  filtered: boolean;
  canEdit: (e: Expense) => boolean;
  onEdit: (e: Expense) => void;
  onAdd?: () => void;
}) {
  const active = view.people.filter((p) => !p.archived);
  const split = (e: Expense) => {
    const ids = e.shares.map((s) => s.personId);
    return ids.length === active.length && ids.length > 1 && active.every((p) => ids.includes(p.id))
      ? `All ${ids.length}`
      : ids.map(name).join(", ");
  };
  const total = shown.reduce((a, e) => a + e.amountPaise, 0);
  return (
    <section className="panel hp bud-card" aria-labelledby="bud-h-expenses">
      <header>
        <h3 id="bud-h-expenses">Expenses · {monthLabel(month).split(" ")[0]}</h3>
        <span className="bud-hint">
          {shown.length} entr{shown.length === 1 ? "y" : "ies"} · {formatRupees(total)}
          {filtered ? ` (of ${view.expenses.length})` : ""}
        </span>
      </header>
      {shown.length === 0 ? (
        filtered ? (
          <p className="none">No entries match this filter in {monthLabel(month)}.</p>
        ) : (
          <p className="none">
            No expenses in {monthLabel(month)} yet.
            {onAdd && (
              <>
                {" "}
                <button className="linkbtn" onClick={onAdd}>
                  Add one
                </button>
                .
              </>
            )}
          </p>
        )
      ) : (
        <>
          <div className="bud-scrollx bud-wide">
            <table className="bud-table bud-compact">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Payment</th>
                  <th>Paid by</th>
                  <th>Split among</th>
                  <th className="bud-num">Amount</th>
                  <th>
                    <span className="sr">Edit</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => (
                  <tr key={e.id}>
                    <td className="bud-mono bud-nowrap">
                      {e.daySet ? (
                        entryDay(e.date, true)
                      ) : (
                        <>
                          {entryDay(e.date, true).slice(3)}
                          <span className="bud-pill grey">no day</span>
                        </>
                      )}
                    </td>
                    <td>
                      {e.name}
                      {e.recurringId !== null && <span className="bud-pill">recurring</span>}
                    </td>
                    <td>{name(e.paidBy)}</td>
                    <td>{split(e)}</td>
                    <td className="bud-num">{formatRupees(e.amountPaise)}</td>
                    <td>
                      {canEdit(e) && (
                        <button className="btn sm" aria-label={`Edit ${e.name}`} onClick={() => onEdit(e)}>
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* phones: two-line rows, tap to edit */}
          <ul className="bud-narrow bud-entries">
            {shown.map((e) => (
              <li key={e.id}>
                {(() => {
                  const inner = (
                    <>
                      <span className="bud-t">
                        {e.name}
                        {e.recurringId !== null && <span className="bud-pill">recurring</span>}
                      </span>
                      <span className="bud-num">{formatRupees(e.amountPaise)}</span>
                      <span className="bud-m">
                        {entryDay(e.date, e.daySet)} · {name(e.paidBy)} paid · {split(e)}
                      </span>
                    </>
                  );
                  return canEdit(e) ? (
                    <button type="button" onClick={() => onEdit(e)} aria-label={`Edit ${e.name}`}>
                      {inner}
                    </button>
                  ) : (
                    <div className="bud-ro">{inner}</div>
                  );
                })()}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
