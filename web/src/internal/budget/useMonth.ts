import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { api } from "../../shared/api";
import { qk } from "../../shared/query";
import { BUDGET, type MonthView } from "./types";

/**
 * One month of the ledger. Each month has its own cache entry, so a slow answer for the month you just left can never
 * replace the month on screen (it lands in its own entry). The admin opens the month with POST (that writes the month's
 * recurring entries); a member reads it with GET.
 */
export function useBudgetMonth(month: string, member: boolean) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: qk.budgetMonth(month, member),
    queryFn: ({ signal }) =>
      api<MonthView>(member ? `${BUDGET}/months/${month}` : `${BUDGET}/months/${month}/open`, {
        method: member ? "GET" : "POST",
        signal,
      }),
    staleTime: 30_000,
  });
  const reload = useCallback(() => qc.invalidateQueries({ queryKey: ["budget"] }), [qc]);
  // Only ever the month asked for: never another month's answer under this month's title.
  const view = q.data && q.data.month === month ? q.data : null;
  return { view, error: q.error, loading: q.isPending, reload };
}
