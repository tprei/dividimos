"use client";

import type { ReactNode } from "react";
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { type VariantProps } from "class-variance-authority";

import { BrandMark } from "@/shared/ui/brand-mark";
import { cn } from "@/shared/ui/cn";
import { buttonVariants } from "./button-variants";

interface ButtonWaitProps {
  pending?: boolean;
  pendingLabel?: ReactNode;
  done?: boolean;
  doneLabel?: ReactNode;
}

function Button({
  className,
  variant = "default",
  size = "default",
  pending = false,
  pendingLabel,
  done = false,
  doneLabel,
  disabled,
  children,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants> & ButtonWaitProps) {
  const waiting = pending || done;
  const waitingLabel = (done ? doneLabel : pendingLabel) ?? children;
  return (
    <ButtonPrimitive
      data-slot="button"
      data-waiting={waiting ? "" : undefined}
      aria-busy={pending && !done ? true : undefined}
      disabled={disabled || waiting}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    >
      {waiting ? (
        <>
          <BrandMark state={done ? "done" : "working"} />
          {size !== "icon" && waitingLabel}
        </>
      ) : (
        children
      )}
    </ButtonPrimitive>
  );
}

export { Button, buttonVariants };
