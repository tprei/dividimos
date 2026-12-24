"use client";

import type { ReactNode } from "react";
import { Search } from "lucide-react";
import Link from "next/link";
import { InstallPrompt } from "@/shell/ui/frame/install-prompt";
import { IconButton } from "@/shared/ui/icon-button";
import { Logo } from "@/shared/ui/logo";
import { RefreshButton } from "@/shared/ui/refresh-button";
import type { ScreenRefresh } from "@/shared/ui/screen-header-actions";

type Props = {
  screenRefresh: ScreenRefresh | null;
  headerActions: ReactNode;
};

export function DashboardHeader({ screenRefresh, headerActions }: Props) {
  return (
    <header className="flex items-center justify-between pt-4 compact:pt-2">
      <div className="large-text:[&_span]:hidden">
        <Logo size="sm" />
      </div>
      <div className="flex items-center gap-1">
        {screenRefresh && (
          <RefreshButton refreshing={screenRefresh.refreshing} onRefresh={screenRefresh.refresh} />
        )}
        <InstallPrompt badge />
        <IconButton
          nativeButton={false}
          role="link"
          render={<Link href="/app/search" />}
          aria-label="Buscar"
        >
          <Search className="size-5" aria-hidden="true" />
        </IconButton>
        {headerActions}
      </div>
    </header>
  );
}
