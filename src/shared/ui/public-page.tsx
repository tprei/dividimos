import Link from "next/link";
import type { ReactNode } from "react";
import { BrandAbout } from "@/shared/ui/brand-about";

export interface PublicPageProps {
  title: string;
  note?: string;
  children: ReactNode;
}

/** A page of text anyone can open without an account. */
export function PublicPage({ title, note, children }: PublicPageProps) {
  return (
    <main className="min-h-0 w-full flex-1 overflow-y-auto overscroll-y-contain">
      <div className="mx-auto max-w-2xl px-4 py-8">
        <BrandAbout />
        <h1 className="mt-10 text-2xl font-bold text-balance wrap-anywhere">{title}</h1>
        {note && <p className="mt-2 text-sm text-muted-foreground">{note}</p>}
        {children}
      </div>
    </main>
  );
}

/** A link inside a sentence, tall enough for a thumb without moving the lines around it. */
export function PublicLink({ href, children }: { href: string; children: ReactNode }) {
  const className = "py-3.5 font-medium text-primary-text underline wrap-anywhere";
  if (href.startsWith("mailto:")) return <a href={href} className={className}>{children}</a>;
  return <Link href={href} className={className}>{children}</Link>;
}
