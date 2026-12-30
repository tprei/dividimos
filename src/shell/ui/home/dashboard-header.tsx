"use client";

import type { ReactNode } from "react";
import { Search } from "lucide-react";
import Link from "next/link";
import { IconButton } from "@/shared/ui/icon-button";
import { RefreshButton } from "@/shared/ui/refresh-button";
import { HomeHeader } from "@/shared/ui/screen-header";
import type { ScreenRefresh } from "@/shared/ui/screen-header-actions";

type Props = {
  screenRefresh: ScreenRefresh | null;
  headerActions: ReactNode;
  hint: boolean;
};

export function DashboardHeader({ screenRefresh, headerActions, hint }: Props) {
  return (
    <HomeHeader installHint={hint}>
      {screenRefresh && (
        <RefreshButton refreshing={screenRefresh.refreshing} onRefresh={screenRefresh.refresh} />
      )}
      <IconButton
        nativeButton={false}
        role="link"
        render={<Link href="/app/search" />}
        aria-label="Buscar"
      >
        <Search className="size-5" aria-hidden="true" />
      </IconButton>
      {headerActions}
    </HomeHeader>
  );
}
