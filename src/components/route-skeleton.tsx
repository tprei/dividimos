"use client";

import { ArrowLeft } from "lucide-react";
import type { ComponentType } from "react";
import { NewBillSkeleton } from "@/components/bill/wizard/new-bill-skeleton";
import { ChatScreenSkeleton } from "@/components/chat/chat-thread-skeleton";
import { ConversationsSkeleton } from "@/components/conversations/conversations-skeleton";
import { ExpenseDetailSkeleton } from "@/components/expense/expense-detail-skeleton";
import { GroupDetailSkeleton } from "@/components/group/group-detail-skeleton";
import { GroupsSkeleton } from "@/components/groups/groups-skeleton";
import { ProfileSkeleton } from "@/components/profile/profile-skeleton";
import { ScreenHeader } from "@/components/shared/screen-header";
import { useScreenBack } from "@/components/shared/screen-header-actions";
import { ActivityCardSkeleton, BillCardSkeleton, DashboardSkeleton, Skeleton } from "@/components/shared/skeleton";
import { IconButton } from "@/components/ui/icon-button";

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

function CardListSkeleton({ title }: { title: string }) {
  return (
    <div className="mx-auto max-w-lg md:max-w-2xl">
      <ScreenHeader back title={title} />
      <div role="status" aria-label="Carregando" className="space-y-3 px-4 py-6">
        {[1, 2, 3, 4, 5].map((row) => <ActivityCardSkeleton key={row} />)}
      </div>
    </div>
  );
}

const ActivitySkeleton = () => <CardListSkeleton title="Atividade" />;
const ChargesSkeleton = () => <CardListSkeleton title="Cobranças" />;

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

function PersonSkeleton() {
  const goBack = useScreenBack();
  return (
    <div className="mx-auto max-w-lg px-4 pt-2 pb-6 md:max-w-2xl">
      <IconButton aria-label="Voltar" className="rounded-full" onClick={goBack}>
        <ArrowLeft className="size-5" />
      </IconButton>
      <div role="status" aria-label="Carregando" className="space-y-4 pt-20">
        <div className="flex items-center gap-3">
          <Skeleton className="size-20 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-6 w-40 max-w-full" />
            <Skeleton className="h-4 w-24" />
          </div>
        </div>
        <Skeleton className="h-11 rounded-panel" />
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-36 rounded-2xl" />
      </div>
    </div>
  );
}

const ROUTE_SKELETONS: ReadonlyArray<readonly [RegExp, ComponentType]> = [
  [/^\/app$/, DashboardSkeleton],
  [/^\/app\/conversations$/, ConversationsSkeleton],
  [/^\/app\/conversations\/[^/]+$/, ChatScreenSkeleton],
  [/^\/app\/bill\/new$/, NewBillSkeleton],
  [/^\/app\/bill\/[^/]+$/, ExpenseDetailSkeleton],
  [/^\/app\/bills$/, BillsSkeleton],
  [/^\/app\/charges$/, ChargesSkeleton],
  [/^\/app\/activity$/, ActivitySkeleton],
  [/^\/app\/groups$/, GroupsSkeleton],
  [/^\/app\/groups\/[^/]+$/, GroupDetailSkeleton],
  [/^\/app\/groups\/[^/]+\/chat$/, ChatScreenSkeleton],
  [/^\/app\/people\/[^/]+$/, PersonSkeleton],
  [/^\/app\/profile$/, ProfileSkeleton],
  [/^\/app\/scan-invite$/, ScanSkeleton],
  [/^\/app\/search$/, SearchSkeleton],
  [/^\/app\/settings$/, SettingsScreenSkeleton],
];

export function routeSkeletonFor(pathname: string): ComponentType | null {
  return ROUTE_SKELETONS.find(([route]) => route.test(pathname))?.[1] ?? null;
}
