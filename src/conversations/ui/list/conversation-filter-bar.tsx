"use client";

import { motion } from "framer-motion";
import { Search } from "lucide-react";
import { Input } from "@/shared/ui/input";
import { OptionGroup, Option } from "@/shared/ui/option-group";
import type { BalanceFilter } from "@/conversations/domain/conversation-row";
import { cn } from "@/shared/ui/cn";

interface ConversationFilterBarProps {
  query: string;
  onQueryChange: (query: string) => void;
  filter: BalanceFilter;
  onFilterChange: (filter: BalanceFilter) => void;
  filters: Array<{ key: BalanceFilter; label: string }>;
  reduceMotion: boolean | null;
}

export function ConversationFilterBar({
  query,
  onQueryChange,
  filter,
  onFilterChange,
  filters,
  reduceMotion,
}: ConversationFilterBarProps) {
  return (
    <div className="px-4">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="Buscar por nome"
          aria-label="Buscar por nome"
          className="pl-9"
        />
      </div>
      <OptionGroup
        value={filter}
        onValueChange={onFilterChange}
        label="Filtrar conversas por saldo"
        className="mt-2 flex border-b border-border"
      >
        {filters.map(({ key, label }) => {
          const active = key === filter;
          return (
            <Option
              key={key}
              value={key}
              className={cn(
                "relative flex min-h-11 min-w-0 flex-1 items-center justify-center px-1 text-sm font-semibold whitespace-nowrap outline-none transition-colors focus-visible:bg-muted",
                active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
              {active && (
                <motion.span
                  layoutId={reduceMotion ? undefined : "conversation-filter-indicator"}
                  transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 40 }}
                  className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary"
                />
              )}
            </Option>
          );
        })}
      </OptionGroup>
    </div>
  );
}
