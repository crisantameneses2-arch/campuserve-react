import { Timestamp } from "firebase/firestore";

/*
 * Time period for the admin lists. Loading only recent records keeps the
 * pages fast as records pile up; "All time" is still one click away.
 */
export type ListPeriod = "30" | "90" | "365" | "all";

export const DEFAULT_LIST_PERIOD: ListPeriod = "90";

export const LIST_PERIOD_OPTIONS: { value: ListPeriod; label: string }[] = [
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 12 months" },
  { value: "all", label: "All time" },
];

/** Start of the period, or null for all time. */
export function periodStart(period: ListPeriod): Timestamp | null {
  if (period === "all") return null;
  return Timestamp.fromMillis(Date.now() - Number(period) * 24 * 60 * 60 * 1000);
}

export function periodLabel(period: ListPeriod): string {
  return LIST_PERIOD_OPTIONS.find((option) => option.value === period)?.label ?? "";
}
