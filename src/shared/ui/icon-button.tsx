"use client";

import type { ComponentProps } from "react";
import { Button } from "./button";

export type IconButtonProps = Omit<ComponentProps<typeof Button>, "size" | "aria-label"> & {
  "aria-label": string;
};

export function IconButton({ variant = "ghost", ...props }: IconButtonProps) {
  return <Button size="icon" variant={variant} {...props} />;
}
