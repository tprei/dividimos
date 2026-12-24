"use client";

import { motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { MiniatureKind } from "@/shared/ui/miniature";
import { Button } from "@/shared/ui/button";
import { springs } from "@/shared/ui/animations";
import { MessageIcon, MessageMiniature, StateMessage } from "@/shared/ui/state-message";

type EmptyStateArt =
  | { icon: LucideIcon; miniature?: undefined }
  | { icon?: undefined; miniature: MiniatureKind };

type EmptyStateProps = EmptyStateArt & {
  title: string;
  description?: string;
  actionLabel?: string;
  /** For an action that creates something. Going back needs none. */
  actionIcon?: LucideIcon;
  onAction?: () => void;
  /** A control that opens its own surface, in place of `actionLabel`. */
  children?: ReactNode;
};

export function EmptyState({
  icon,
  miniature,
  title,
  description,
  actionLabel,
  actionIcon: ActionIcon,
  onAction,
  children,
}: EmptyStateProps) {
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={springs.snappy}>
      <StateMessage
        art={miniature ? <MessageMiniature kind={miniature} /> : <MessageIcon icon={icon} />}
        title={title}
        message={description}
      >
        {children ?? (actionLabel && onAction && (
          <Button onClick={onAction}>
            {ActionIcon && <ActionIcon aria-hidden="true" />}
            {actionLabel}
          </Button>
        ))}
      </StateMessage>
    </motion.div>
  );
}
