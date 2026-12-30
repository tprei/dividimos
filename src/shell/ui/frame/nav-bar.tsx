"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Home, MessageSquare, Plus, User, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentProps } from "react";
import { selectUnreadTotal } from "@/conversations/application/conversation-rows";
import { haptics } from "@/shared/device/haptics";
import { springs } from "@/shared/ui/animations";
import { cn } from "@/shared/ui/cn";
import { UnreadBadge } from "@/shared/ui/unread-badge";
import { WIZARD_PREFIX } from "@/shell/domain/shell-routes";
import { NewBillItem } from "@/shell/ui/frame/new-bill-item";
import { useAppStore } from "@/store/app-store";
import type { HoldHint } from "./use-hold-hint";

const navItems = [
  { href: "/app", icon: Home, label: "Início" },
  {
    href: "/app/conversations",
    icon: MessageSquare,
    label: "Conversas",
    badge: true as const,
  },
  { href: WIZARD_PREFIX, icon: Plus, label: "Nova", primary: true, tour: "new-bill" },
  { href: "/app/groups", icon: Users, label: "Grupos", tour: "groups" },
  { href: "/app/profile", icon: User, label: "Perfil" },
];

interface NavBarProps {
  counted: boolean;
  pendingHref: string | null;
  onReselect: () => void;
  holdHint: HoldHint;
}

export function NavBar({ counted, pendingHref, onReselect, holdHint }: NavBarProps) {
  const pathname = usePathname();
  const unreadTotal = useAppStore((state) => (counted ? selectUnreadTotal(state) : 0));
  const reducedMotion = useReducedMotion();

  const location = pendingHref ?? pathname;

  return (
    <nav
      aria-label="Navegação principal"
      className="z-30 shrink-0 border-t border-border glass md:order-first md:w-28 md:border-t-0 md:border-r compact:md:order-last compact:md:w-full compact:md:border-r-0 compact:md:border-t"
    >
      <div className="mx-auto flex h-16 max-w-lg items-center justify-around px-2 large-text:px-0 md:h-full md:flex-col md:justify-start md:gap-3 md:px-3 md:py-6 compact:h-12 compact:md:flex-row compact:md:justify-around compact:md:gap-0 compact:md:px-2 compact:md:py-0">
        {navItems.map((item) => {
          const isActive = item.href === "/app" ? location === "/app" : location.startsWith(item.href);
          const primary = "primary" in item;
          const link: ComponentProps<typeof Link> & { "data-tour"?: string } = {
            href: item.href,
            "aria-label": primary
              ? "Nova conta"
              : `${item.label}${"badge" in item && unreadTotal > 0 ? `, ${unreadTotal} não lidas` : ""}`,
            "aria-current": isActive ? "page" : undefined,
            "data-tour": "tour" in item ? item.tour : undefined,
            onClick: (event) => {
              haptics.tap();
              if (location !== item.href) return;
              event.preventDefault();
              onReselect();
            },
            className: cn(
              "group/item relative flex min-h-11 min-w-[min(2.75rem,17vw)] flex-col items-center justify-center gap-1 rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:w-full md:py-3 compact:md:w-auto compact:md:py-0",
              primary &&
                "-mt-5 md:order-first md:mt-0 md:mb-3 compact:mt-0 compact:md:order-none compact:md:mb-0 max-md:group-has-[[data-slot=chat-composer]]/shell:mt-0",
              isActive ? "text-primary-text" : "text-muted-foreground",
            ),
          };
          const content = (
            <>
              {isActive && (
                <motion.span
                  layoutId={reducedMotion ? undefined : "shell-nav-active"}
                  transition={springs.snappy}
                  className="absolute inset-0 rounded-2xl bg-primary/10"
                />
              )}
              <span
                className={cn(
                  "relative flex items-center justify-center motion-safe:transition-transform motion-safe:not-in-aria-expanded:group-active/item:scale-[0.92]",
                  primary &&
                    "gradient-primary size-14 rounded-full text-gradient-foreground shadow-lg shadow-primary/20 compact:size-11 max-md:group-has-[[data-slot=chat-composer]]/shell:size-11",
                )}
              >
                <item.icon
                  aria-hidden="true"
                  className={primary ? "size-6 in-aria-expanded:rotate-45 motion-safe:transition-transform" : "size-5"}
                  strokeWidth={isActive ? 2.5 : 2}
                />
                {"badge" in item && <UnreadBadge count={unreadTotal} />}
              </span>
              <span className="relative text-xs font-semibold large-text:text-2xs compact:hidden">{item.label}</span>
            </>
          );
          return primary ? (
            <NewBillItem key={item.href} {...link} holdHint={holdHint}>
              {content}
            </NewBillItem>
          ) : (
            <Link key={item.href} {...link}>
              {content}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
