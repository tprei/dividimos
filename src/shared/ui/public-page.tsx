"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { BrandAbout } from "@/shared/ui/brand-about";
import { Button } from "@/shared/ui/button";
import { useLeaveScreen } from "@/shared/ui/screen-header-actions";

export interface PublicPageProps {
  title: string;
  note?: string;
  backTo?: "/auth";
  children: ReactNode;
}

/** A page of text anyone can open without an account. */
export function PublicPage({ title, note, backTo, children }: PublicPageProps) {
  const router = useRouter();
  const leave = useLeaveScreen("/");
  return (
    <main className="min-h-0 w-full flex-1 overflow-y-auto overscroll-y-contain">
      <div className="mx-auto max-w-2xl px-4 pt-1.5 pb-8">
        <div className="flex items-start gap-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Voltar"
            className="-ml-2"
            onClick={backTo === undefined ? leave : () => router.push(backTo)}
          >
            <ArrowLeft className="size-5" />
          </Button>
          <BrandAbout />
        </div>
        <h1 className="mt-8 text-2xl font-bold text-balance wrap-anywhere">{title}</h1>
        {note && <p className="mt-2 text-sm text-muted-foreground">{note}</p>}
        {children}
      </div>
    </main>
  );
}

export function PublicSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** A link inside a sentence, tall enough for a thumb without moving the lines around it. */
export function PublicLink({ href, children }: { href: string; children: ReactNode }) {
  const className = "py-3.5 font-medium text-primary-text underline wrap-anywhere";
  if (href.startsWith("mailto:"))
    return (
      <a href={href} className={className}>
        {children}
      </a>
    );
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}
