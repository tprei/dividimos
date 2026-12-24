/** A calendar day is read at noon, so no timezone can move it to a neighbour. */
function toDate(value: string): Date {
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value);
}

/** "20 dez" in lists, "20 dez 2025" once the year is another one. */
export function shortDate(value: string, today: Date = new Date()): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return value;
  const month = date.toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
  const year = date.getFullYear() === today.getFullYear() ? "" : ` ${date.getFullYear()}`;
  return `${date.getDate()} ${month}${year}`;
}

/** "20 de dezembro de 2026", for the screen about one thing. */
export function fullDate(value: string): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric" });
}

/** "dezembro de 2025" */
export function monthAndYear(value: string): string {
  return toDate(value).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
}

/** The heading over a month of bills, from yyyy-mm: "Dezembro", with the year when it is not this one. */
export function monthHeading(month: string, today: Date = new Date()): string {
  const date = toDate(`${month}-15`);
  const label = month.startsWith(`${today.getFullYear()}-`)
    ? date.toLocaleDateString("pt-BR", { month: "long" })
    : monthAndYear(`${month}-15`);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * Short relative label for activity timestamps: "agora", "12min", "3h", "5d",
 * then the short date once a week has passed.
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

  return shortDate(timestamp, now);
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
