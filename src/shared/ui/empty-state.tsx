"use client";

import { motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import { Miniature, type MiniatureKind } from "@/shared/ui/miniature";
import { Button } from "@/shared/ui/button";
import { springs } from "@/shared/ui/animations";

type EmptyStateArt =
  | { icon: LucideIcon; miniature?: undefined }
  | { icon?: undefined; miniature: MiniatureKind };

type EmptyStateProps = EmptyStateArt & {
  title: string;
  description: string;
  actionLabel?: string;
  /** For an action that creates something. Going back needs none. */
  actionIcon?: LucideIcon;
  onAction?: () => void;
};

export function EmptyState({
  icon: Icon,
  miniature,
  title,
  description,
  actionLabel,
  actionIcon: ActionIcon,
  onAction,
}: EmptyStateProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springs.snappy}
      className="flex flex-col items-center px-4 py-8 text-center"
    >
      {miniature ? (
        <Miniature kind={miniature} className="[--size:9rem] compact:[--size:6rem]" />
      ) : (
        <div className="rounded-xl bg-muted/50 p-3">
          <Icon aria-hidden="true" className="size-6 text-muted-foreground" />
        </div>
      )}
      <h3 className="mt-3 text-base font-semibold">{title}</h3>
      <p className="mt-1 max-w-[260px] text-sm text-muted-foreground">
        {description}
      </p>
      {actionLabel && onAction && (
        <Button onClick={onAction} className="mt-4 gap-2" size="sm">
          {ActionIcon && <ActionIcon aria-hidden="true" className="size-4" />}
          {actionLabel}
        </Button>
      )}
    </motion.div>
  );
}
