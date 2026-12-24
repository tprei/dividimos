import { formatRelativeDate } from "@/shared/kernel/dates";

const COMPACT_AGO = /^\d+(min|h|d)$/;

export function timeAgo(iso: string): string {
  const relative = formatRelativeDate(iso);
  if (relative === "agora") return relative;
  return COMPACT_AGO.test(relative) ? `há ${relative}` : `em ${relative}`;
}
