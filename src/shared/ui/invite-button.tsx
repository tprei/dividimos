import { UserPlus } from "lucide-react";
import type { ComponentProps } from "react";
import { Button } from "@/shared/ui/button";

export type InviteButtonProps = Omit<ComponentProps<typeof Button>, "variant" | "size"> & {
  primary?: boolean;
};

export function InviteButton({ primary = false, children = "Convidar", ...props }: InviteButtonProps) {
  return (
    <Button size="sm" variant={primary ? "default" : "outline"} pendingLabel="Convidando…" {...props}>
      <UserPlus aria-hidden="true" />
      {children}
    </Button>
  );
}
