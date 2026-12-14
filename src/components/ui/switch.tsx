"use client"

import { Switch as SwitchPrimitive } from "@base-ui/react/switch"

import { cn } from "@/lib/utils"
import { haptics } from "@/hooks/use-haptics"

function Switch({
  className,
  size = "default",
  onCheckedChange,
  ...props
}: SwitchPrimitive.Root.Props & {
  size?: "sm" | "default"
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      onCheckedChange={(checked, details) => {
        haptics.selectionChanged();
        onCheckedChange?.(checked, details);
      }}
      className={cn(
        "peer group/switch inline-flex size-11 shrink-0 items-center justify-center outline-none data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className
      )}
      {...props}
    >
      <span
        data-slot="switch-track"
        className="inline-flex shrink-0 items-center rounded-full border border-input transition-colors group-focus-visible/switch:border-ring group-focus-visible/switch:ring-3 group-focus-visible/switch:ring-ring/50 group-aria-invalid/switch:border-destructive group-data-[size=default]/switch:h-6 group-data-[size=default]/switch:w-11 group-data-[size=sm]/switch:h-5 group-data-[size=sm]/switch:w-9 group-data-checked/switch:bg-primary group-data-unchecked/switch:bg-muted"
      >
        <SwitchPrimitive.Thumb
          data-slot="switch-thumb"
          className="pointer-events-none block rounded-full bg-foreground ring-0 motion-safe:transition-transform group-data-[size=default]/switch:size-5 group-data-[size=sm]/switch:size-4 data-checked:translate-x-full data-unchecked:translate-x-0 data-checked:bg-primary-foreground"
        />
      </span>
    </SwitchPrimitive.Root>
  )
}

export { Switch }
