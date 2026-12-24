"use client";

import type { ReactElement } from "react";
import { NewExpenseSkeleton } from "@/expenses/ui/wizard/new-expense-skeleton";
import { ChatScreenSkeleton } from "@/conversations/ui/thread/chat-thread-skeleton";
import { ConversationsSkeleton } from "@/conversations/ui/list/conversations-skeleton";
import { ExpenseDetailSkeleton } from "@/expenses/ui/detail/expense-detail-skeleton";
import { GroupDetailSkeleton } from "@/shell/ui/group-page/group-detail-skeleton";
import { PersonSkeleton } from "@/shell/ui/person-page/person-skeleton";
import { GroupsSkeleton } from "@/groups/ui/list/groups-skeleton";
import { ProfileSkeleton } from "@/account/ui/profile/profile-skeleton";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { useScreenBack } from "@/shared/ui/screen-header-actions";
import { ActivityCardSkeleton, BillCardSkeleton, DashboardSkeleton, Skeleton } from "@/shared/ui/skeleton";
import { ActivityListSkeleton } from "@/shell/ui/activity/activity-list-skeleton";

function BillsSkeleton() {
  return (
    <div className="mx-auto max-w-lg md:max-w-2xl">
      <ScreenHeader back title="Contas" />
      <div className="space-y-6 px-4 pb-6">
        <Skeleton className="h-12.5 rounded-panel" />
        {[1, 2, 3].map((row) => <BillCardSkeleton key={row} />)}
      </div>
    </div>
  );
}

function ChargesSkeleton() {
  return (
    <div className="mx-auto max-w-lg md:max-w-2xl">
      <ScreenHeader back title="Cobranças" />
      <div role="status" aria-label="Carregando" className="space-y-3 px-4 py-6">
        {[1, 2, 3, 4, 5].map((row) => <ActivityCardSkeleton key={row} />)}
      </div>
    </div>
  );
}

const ActivitySkeleton = () => <><ScreenHeader back title="Atividade" /><ActivityListSkeleton /></>;

function SearchSkeleton() {
  return (
    <div className="mx-auto max-w-lg md:max-w-2xl">
      <ScreenHeader back title="Buscar" />
      <div role="status" aria-label="Carregando" className="space-y-6 px-4 py-4">
        <Skeleton className="h-11 rounded-xl" />
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-16 rounded-2xl" />
      </div>
    </div>
  );
}

function SettingsScreenSkeleton() {
  return (
    <div className="mx-auto max-w-lg md:max-w-2xl">
      <ScreenHeader back title="Configurações" />
      <div role="status" aria-label="Carregando" className="space-y-6 px-4 pb-6">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-24 rounded-2xl" />
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    </div>
  );
}

function ScanSkeleton() {
  return (
    <div role="status" aria-label="Carregando" className="mx-auto max-w-lg px-4 py-6">
      <div className="flex min-h-11 items-center gap-3">
        <Skeleton className="size-11 rounded-xl" />
        <h1 className="text-2xl font-bold">Escanear</h1>
      </div>
      <Skeleton className="mt-6 aspect-square w-full rounded-2xl" />
    </div>
  );
}

function PersonRouteSkeleton() {
  return <PersonSkeleton onBack={useScreenBack()} />;
}

const ROUTE_SKELETONS: ReadonlyArray<{ route: RegExp; skeleton: ReactElement }> = [
  { route: /^\/app$/, skeleton: <DashboardSkeleton /> },
  { route: /^\/app\/conversations$/, skeleton: <ConversationsSkeleton /> },
  { route: /^\/app\/conversations\/[^/]+$/, skeleton: <ChatScreenSkeleton /> },
  { route: /^\/app\/bill\/new$/, skeleton: <NewExpenseSkeleton /> },
  { route: /^\/app\/bill\/[^/]+$/, skeleton: <ExpenseDetailSkeleton /> },
  { route: /^\/app\/bills$/, skeleton: <BillsSkeleton /> },
  { route: /^\/app\/charges$/, skeleton: <ChargesSkeleton /> },
  { route: /^\/app\/activity$/, skeleton: <ActivitySkeleton /> },
  { route: /^\/app\/groups$/, skeleton: <GroupsSkeleton /> },
  { route: /^\/app\/groups\/[^/]+$/, skeleton: <GroupDetailSkeleton /> },
  { route: /^\/app\/groups\/[^/]+\/chat$/, skeleton: <ChatScreenSkeleton /> },
  { route: /^\/app\/people\/[^/]+$/, skeleton: <PersonRouteSkeleton /> },
  { route: /^\/app\/profile$/, skeleton: <ProfileSkeleton /> },
  { route: /^\/app\/scan-invite$/, skeleton: <ScanSkeleton /> },
  { route: /^\/app\/search$/, skeleton: <SearchSkeleton /> },
  { route: /^\/app\/settings$/, skeleton: <SettingsScreenSkeleton /> },
];

export function routeSkeletonFor(pathname: string): ReactElement | null {
  return ROUTE_SKELETONS.find(({ route }) => route.test(pathname))?.skeleton ?? null;
}
