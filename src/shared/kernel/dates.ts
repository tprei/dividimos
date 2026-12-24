/** Brazil's primary commercial timezone (UTC-3, no DST since 2019). */
const BR_TIME_ZONE = "America/Sao_Paulo";

/**
 * Format an ISO timestamp as a pt-BR date in Brazil's timezone, independent of
 * the server's process TZ (Fly defaults to UTC). Without an explicit `timeZone`,
 * an evening Brazilian bill would render on the wrong calendar day when formatted
 * server-side.
 */
export function formatBrazilianDate(
  iso: string,
  options: Intl.DateTimeFormatOptions = {
    day: "2-digit",
    month: "short",
    year: "numeric",
  },
): string {
  return new Date(iso).toLocaleDateString("pt-BR", {
    timeZone: BR_TIME_ZONE,
    ...options,
  });
}

/**
 * Short relative label for activity timestamps: "agora", "12min", "3h", "5d",
 * then an absolute day/month once a week has passed.
 */
export function formatRelativeDate(timestamp: string): string {
  const date = new Date(timestamp);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  const diffHours = Math.floor(diffMs / 3_600_000);
  const diffDays = Math.floor(diffMs / 86_400_000);

  if (diffMin < 1) return "agora";
  if (diffMin < 60) return `${diffMin}min`;
  if (diffHours < 24) return `${diffHours}h`;
  if (diffDays < 7) return `${diffDays}d`;

  return date.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
  });
}

/** The heading over what happened on one day: "Hoje", "Ontem", "3 de março", with the year when it is not this one. */
export function dayLabel(date: Date, today: Date): string {
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Hoje";
  if (date.toDateString() === yesterday.toDateString()) return "Ontem";
  const sameYear = date.getFullYear() === today.getFullYear();
  return date.toLocaleDateString("pt-BR", {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** "09:41" on the device's clock. */
export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/** Today on the device's calendar, as yyyy-mm-dd. */
export function todayIsoDate(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * Display date for a bill row: yyyy-mm-dd as dd/mm/yyyy, returned as-is when
 * the string is not a calendar date.
 */
export function formatOccurredOn(occurredOn: string): string {
  const [year, month, day] = occurredOn.split("-");
  if (!year || !month || !day) return occurredOn;
  return `${day}/${month}/${year}`;
}
