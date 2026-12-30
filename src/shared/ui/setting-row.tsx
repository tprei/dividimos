"use client";

import { ChevronRight, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useId, type ReactNode } from "react";
import { cn } from "@/shared/ui/cn";
import { Switch } from "@/shared/ui/switch";

interface SettingRowText {
  icon?: LucideIcon;
  title: string;
  detail?: ReactNode;
}

export type SettingRowProps = SettingRowText & { note?: string; tone?: "default" | "danger" } & (
    { href: string; onClick?: never; disabled?: never } | { href?: never; onClick: () => void; disabled?: boolean }
  );

const ROW = "flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left";
const TITLE = "block text-base leading-5 font-semibold wrap-anywhere";
const DETAIL = "block text-sm leading-5 text-muted-foreground wrap-anywhere";
const PRESSABLE =
  "outline-none transition-colors hover:bg-muted/60 active:bg-muted/60 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none";

export function SettingRow({
  icon: Icon,
  title,
  detail,
  note,
  tone = "default",
  href,
  onClick,
  disabled,
}: SettingRowProps) {
  const id = useId();
  const described = detail != null || note !== undefined;
  const names = { "aria-labelledby": `${id}-title`, "aria-describedby": described ? `${id}-detail` : undefined };
  const content = (
    <>
      {Icon && (
        <Icon
          aria-hidden="true"
          className={cn(
            "size-5 shrink-0 large-text:max-[360px]:hidden",
            tone === "danger" ? "text-destructive-text" : "text-muted-foreground",
          )}
        />
      )}
      <span className="min-w-0 flex-1">
        <span id={`${id}-title`} className={cn(TITLE, tone === "danger" && "text-destructive-text")}>
          {title}
        </span>
        {described && (
          <span id={`${id}-detail`} className="mt-0.5 flex flex-wrap gap-x-2">
            {note !== undefined && <span className={cn(DETAIL, "font-medium")}>{note}</span>}
            {detail != null && <span className={cn(DETAIL, "min-w-0")}>{detail}</span>}
          </span>
        )}
      </span>
      {!disabled && <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
    </>
  );
  if (href !== undefined) {
    return (
      <Link href={href} data-slot="list-row" className={cn(ROW, PRESSABLE)} {...names}>
        {content}
      </Link>
    );
  }
  return (
    <button
      type="button"
      data-slot="list-row"
      disabled={disabled}
      onClick={onClick}
      className={cn(ROW, PRESSABLE)}
      {...names}
    >
      {content}
    </button>
  );
}

export interface SettingSwitchProps extends SettingRowText {
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  status?: string;
  problem?: ReactNode;
}

export function SettingSwitch({
  icon: Icon,
  title,
  detail,
  checked,
  disabled,
  onCheckedChange,
  status,
  problem,
}: SettingSwitchProps) {
  const id = useId();
  const hasProblem = problem != null && problem !== false;
  const described = [detail != null ? `${id}-detail` : null, hasProblem ? `${id}-problem` : null]
    .filter((part) => part !== null)
    .join(" ");
  return (
    <div data-slot="list-row" className={cn(ROW, "py-1.5")}>
      {Icon && (
        <Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground large-text:max-[360px]:hidden" />
      )}
      <span className="min-w-0 flex-1">
        <label htmlFor={id} className="flex min-h-10 flex-col justify-center gap-0.5">
          <span id={`${id}-title`} className={TITLE}>
            {title}
          </span>
          {detail != null && (
            <span id={`${id}-detail`} className={DETAIL}>
              {detail}
            </span>
          )}
        </label>
        {status !== undefined && (
          <span role="status" className={DETAIL}>
            {status}
          </span>
        )}
        {hasProblem && (
          <span id={`${id}-problem`} role="alert" className="block text-sm leading-5 text-destructive-text">
            {problem}
          </span>
        )}
      </span>
      <Switch
        id={id}
        aria-labelledby={`${id}-title`}
        aria-describedby={described === "" ? undefined : described}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}
