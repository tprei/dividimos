"use client";

import type { ReactNode } from "react";
import { Switch as SwitchPrimitive } from "@base-ui/react/switch";

import { cn } from "@/shared/ui/cn";
import { haptics } from "@/shared/device/haptics";

type SwitchProps =
  | ({ appearance?: "track" } & SwitchPrimitive.Root.Props & { size?: "sm" | "default" })
  | ({ appearance: "row"; children: ReactNode } & SwitchPrimitive.Root.Props & {
        size?: "sm" | "default";
      });

function Switch({
  appearance = "track",
  className,
  size = "default",
  onCheckedChange,
  children,
  ...props
}: SwitchProps) {
  const handleCheckedChange: SwitchPrimitive.Root.Props["onCheckedChange"] = (checked, details) => {
    haptics.selectionChanged();
    onCheckedChange?.(checked, details);
  };
  if (appearance === "row") {
    return (
      <SwitchPrimitive.Root
        data-slot="switch"
        data-appearance="row"
        onCheckedChange={handleCheckedChange}
        className={cn(
          "flex min-h-12 w-full min-w-0 items-center gap-3 px-3 py-2 text-left transition-colors data-checked:bg-primary/10 data-unchecked:opacity-60",
          className,
        )}
        {...props}
      >
        {children}
      </SwitchPrimitive.Root>
    );
  }
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      onCheckedChange={handleCheckedChange}
      className={cn(
        "peer group/switch inline-flex size-11 shrink-0 items-center justify-center outline-none data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span
        data-slot="switch-track"
        className="inline-flex shrink-0 items-center rounded-full border-2 border-transparent transition-colors group-focus-visible/switch:border-ring group-focus-visible/switch:ring-3 group-focus-visible/switch:ring-ring/50 group-aria-invalid/switch:border-destructive group-data-[size=default]/switch:h-6 group-data-[size=default]/switch:w-11 group-data-[size=sm]/switch:h-5 group-data-[size=sm]/switch:w-9 group-data-checked/switch:bg-primary group-data-unchecked/switch:bg-switch-track"
      >
        <SwitchPrimitive.Thumb
          data-slot="switch-thumb"
          className="pointer-events-none block rounded-full bg-switch-thumb shadow-sm motion-safe:transition-transform group-data-[size=default]/switch:size-5 group-data-[size=sm]/switch:size-4 data-checked:translate-x-full data-unchecked:translate-x-0"
        />
      </span>
    </SwitchPrimitive.Root>
  );
}

export { Switch };
