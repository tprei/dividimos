const dayFormat = new Intl.DateTimeFormat("pt-BR", { day: "numeric" });
const monthFormat = new Intl.DateTimeFormat("pt-BR", { month: "short" });
const fullFormat = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", year: "numeric" });

/** The day a bill happened, as a small calendar leaf at the start of a row. */
export function DateTile({ date }: { date: string }) {
  const day = new Date(`${date.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(day.getTime())) return null;
  return (
    <time
      dateTime={date.slice(0, 10)}
      aria-label={fullFormat.format(day)}
      className="flex size-10 flex-col items-center justify-center rounded-xl bg-muted text-foreground large-text:size-[46px]"
    >
      <span className="text-base leading-4 font-bold tabular-nums">{dayFormat.format(day)}</span>
      <span className="text-2xs leading-3 text-muted-foreground">{monthFormat.format(day).replace(".", "")}</span>
    </time>
  );
}
