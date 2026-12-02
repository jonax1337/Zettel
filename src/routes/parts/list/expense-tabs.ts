export type ExpenseTab = "all" | "recurring";

const TAB_HREF: Record<ExpenseTab, string> = {
  all: "/expenses",
  recurring: "/recurring-expenses",
};

export const expenseTabHref = (tab: ExpenseTab): string => TAB_HREF[tab];

/** Without the count (still loading, or failed) the tab shows its label only. */
export function expenseTabItems(recurringCount: number | null) {
  return [
    { href: TAB_HREF.all, label: "Alle" },
    { href: TAB_HREF.recurring, label: "Wiederkehrende Ausgaben", count: recurringCount ?? undefined },
  ];
}
