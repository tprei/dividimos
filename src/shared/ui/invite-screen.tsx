"use client";

import { ArrowLeft, Unlink } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { BrandAbout } from "@/shared/ui/brand-about";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import { HeroChromeButton } from "@/shared/ui/hero-chrome-button";
import { FaceScenery } from "@/shared/ui/scenery/face-scenery";
import { Skeleton } from "@/shared/ui/skeleton";

export interface InviteScreenProps {
  /** Who or what is calling, in the middle of the sun. Left out when the invite can no longer be opened. */
  face?: ReactNode;
  /** What the invite is to. */
  title: string;
  /** Who invites, or what to do about an invite that no longer works. */
  from?: ReactNode;
  /** What the person needs to see or fill in before answering. */
  children?: ReactNode;
  status?: string;
  error?: string | null;
  /** The answer. */
  actions?: ReactNode;
  /** Adds the logo and what the app does, for someone without an account here. */
  about?: boolean;
  onBack?: () => void;
  /** The face has a circle of its own, like a guest's, so nothing else round is drawn around it. */
  ownCircle?: boolean;
}

function InviteLayout({
  face,
  about = false,
  onBack,
  ownCircle,
  children,
}: Pick<InviteScreenProps, "face" | "about" | "onBack" | "ownCircle" | "children">) {
  return (
    <div data-slot="invite-screen" className="mx-auto flex min-h-full w-full max-w-lg flex-col md:max-w-2xl">
      <div className="relative isolate h-64 shrink-0 overflow-hidden md:rounded-3xl compact:h-40">
        <FaceScenery className="h-full" ownCircle={ownCircle}>
          {face}
        </FaceScenery>
        {onBack && (
          <HeroChromeButton label="Voltar" align="left" onClick={onBack}>
            <ArrowLeft className="size-5" />
          </HeroChromeButton>
        )}
      </div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-4 pt-2 pb-6">
        {children}
        {about && <BrandAbout align="center" className="mt-auto pt-10" />}
      </div>
    </div>
  );
}

/** Lifts a face off the scenery, in the shape it has everywhere else. */
export function InviteFace({ shape = "circle", children }: { shape?: "circle" | "group"; children: ReactNode }) {
  return (
    <div
      aria-hidden="true"
      className={cn("bg-card ring-4 ring-card", shape === "group" ? "rounded-group-mark" : "rounded-full")}
    >
      {children}
    </div>
  );
}

function DeadLink() {
  return (
    <InviteFace>
      <span className="flex size-22 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Unlink className="size-9" />
      </span>
    </InviteFace>
  );
}

/** Where to go when there is no invite left to answer. */
export function InviteExit({ signedIn }: { signedIn: boolean }) {
  return (
    <Link href={signedIn ? "/app" : "/auth"} className={cn(buttonVariants({ size: "lg" }))}>
      {signedIn ? "Ir pro início" : "Entrar no Dividimos"}
    </Link>
  );
}

/** The one screen for answering an invite, whatever it is to and whether or not it still works. */
export function InviteScreen({
  face,
  title,
  from,
  children,
  status,
  error,
  actions,
  about,
  onBack,
  ownCircle,
}: InviteScreenProps) {
  return (
    <InviteLayout face={face ?? <DeadLink />} about={about} onBack={onBack} ownCircle={ownCircle}>
      <header role={face === undefined ? "alert" : undefined} className="text-center">
        <h1 dir="auto" className="text-2xl leading-8 font-bold tracking-tight text-balance wrap-anywhere">
          {title}
        </h1>
        {from && <p className="mt-1 text-base text-pretty text-muted-foreground wrap-anywhere">{from}</p>}
      </header>
      {children && <div className="mt-6">{children}</div>}
      {status && (
        <p role="status" className="mt-6 text-center text-sm font-semibold">
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-6 text-center text-sm text-destructive-text">
          {error}
        </p>
      )}
      {actions && <div className={cn("flex flex-col gap-2", status || error ? "mt-3" : "mt-6")}>{actions}</div>}
    </InviteLayout>
  );
}

export function InviteScreenSkeleton({
  about,
  onBack,
  ownCircle,
}: Pick<InviteScreenProps, "about" | "onBack" | "ownCircle">) {
  const circle = <Skeleton className="size-22 rounded-full" />;
  return (
    <InviteLayout
      face={ownCircle ? circle : <InviteFace>{circle}</InviteFace>}
      about={about}
      onBack={onBack}
      ownCircle={ownCircle}
    >
      <div role="status" aria-label="Abrindo convite…" className="flex flex-col items-center">
        <span className="flex h-8 items-center">
          <Skeleton className="h-6 w-52" />
        </span>
        <span className="mt-1 flex h-6 items-center">
          <Skeleton className="h-4 w-60" />
        </span>
        <Skeleton className="mt-6 h-11 w-full rounded-panel" />
      </div>
    </InviteLayout>
  );
}
