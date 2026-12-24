"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Logo } from "@/shared/ui/logo";
import { buttonVariants } from "@/shared/ui/button";
import type { ThemePreference } from "@/shared/device/theme";
import { cn } from "@/shared/ui/cn";
import { CATALOG } from "./catalog";
import { CatalogControls, type PreviewWidth } from "./catalog-controls";
import { CatalogExample } from "./catalog-example";
import { exampleRef, type ExampleGroup } from "@/shared/ui/example";

const GROUPS: ReadonlyArray<{ id: ExampleGroup; label: string }> = [
  { id: "primitives", label: "Primitives" },
  { id: "shared", label: "Shared" },
];

const navigation = GROUPS.map((group) => ({
  ...group,
  sets: CATALOG.filter((set) => set.group === group.id),
})).filter((group) => group.sets.length > 0);

function CatalogNavigation({ currentSlug }: { currentSlug: string | undefined }) {
  return (
    <nav
      aria-label="Components"
      className="max-h-52 shrink-0 overflow-y-auto border-b border-border bg-card px-4 py-4 sm:px-6 lg:max-h-none lg:w-56 lg:border-r lg:border-b-0 lg:px-4 lg:py-7"
    >
      <div className="space-y-4 lg:space-y-6">
        {navigation.map((group) => (
          <section key={group.id} aria-labelledby={`group-${group.id}`}>
            <h2 id={`group-${group.id}`} className="mb-1 px-3 text-sm font-bold text-muted-foreground lg:px-2">
              {group.label}
            </h2>
            <ul className="flex flex-wrap gap-1 lg:flex-col">
              {group.sets.map((set) => {
                const current = set.slug === currentSlug;
                return (
                  <li key={set.slug} className="max-w-full min-w-0">
                    <Link
                      href={`/design?c=${encodeURIComponent(set.slug)}`}
                      scroll={false}
                      prefetch={false}
                      aria-current={current ? "page" : undefined}
                      className={cn(
                        "flex min-h-11 items-center rounded-md px-3 py-1 text-sm font-semibold wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground lg:px-2",
                        current ? "bg-primary font-bold text-primary-foreground" : "hover:bg-muted",
                      )}
                    >
                      {set.name}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </nav>
  );
}

export function CatalogPage() {
  const slug = useSearchParams().get("c");
  const firstSet = CATALOG[0];
  const selected = slug === null ? firstSet : CATALOG.find((set) => set.slug === slug);
  const [width, setWidth] = useState<PreviewWidth>(390);
  const [theme, setTheme] = useState<ThemePreference>("system");
  const workspace = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    const hash = window.location.hash.slice(1);
    const example = selected?.examples.find(({ id }) => hash === encodeURIComponent(id));
    const target = example ? document.getElementById(example.id) : null;
    if (!selected || !target) {
      workspace.current?.scrollTo(0, 0);
      main.current?.scrollTo(0, 0);
      return;
    }
    const settling = new ResizeObserver(() => target.scrollIntoView({ block: "start" }));
    for (const { id } of selected.examples) {
      const section = document.getElementById(id);
      if (section) settling.observe(section);
    }
    const release = () => settling.disconnect();
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const input of inputs) window.addEventListener(input, release, { once: true, passive: true });
    return () => {
      release();
      for (const input of inputs) window.removeEventListener(input, release);
    };
  }, [selected, slug]);

  return (
    <div lang="en" className="flex min-h-0 flex-1 flex-col bg-background text-foreground">
      <header className="shrink-0 border-b border-border bg-card">
        <div className="mx-auto flex min-h-14 max-w-7xl items-center gap-3 px-4 sm:px-6">
          <Logo size="sm" />
          <span className="border-l border-border pl-3 text-sm font-bold">Design</span>
        </div>
      </header>
      <div
        ref={workspace}
        className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col overflow-x-hidden overflow-y-auto lg:flex-row lg:overflow-hidden"
      >
        <CatalogNavigation currentSlug={selected?.slug} />
        <main ref={main} className="min-w-0 shrink-0 px-4 pt-6 pb-10 sm:px-6 lg:min-h-0 lg:flex-1 lg:shrink lg:overflow-y-auto lg:px-8 lg:pt-8">
          {selected ? (
            <>
              <div className="max-w-prose">
                <h1 className="text-3xl leading-tight font-bold tracking-tight wrap-anywhere">{selected.name}</h1>
                <code className="mt-1 block font-mono text-sm wrap-anywhere text-muted-foreground select-text">
                  {selected.source}
                </code>
                <p className="mt-3 text-base text-pretty">{selected.useWhen}</p>
              </div>
              <div className="mt-5 mb-6">
                <CatalogControls width={width} onWidthChange={setWidth} theme={theme} onThemeChange={setTheme} />
              </div>
              {selected.examples.map((example) => {
                const ref = exampleRef(selected, example);
                return (
                  <CatalogExample
                    key={ref}
                    id={example.id}
                    name={selected.name}
                    title={example.title}
                    exampleRef={ref}
                    permalink={`/design?c=${encodeURIComponent(selected.slug)}#${encodeURIComponent(example.id)}`}
                    width={width}
                    theme={theme === "system" ? undefined : theme}
                    screen={example.frame === "screen"}
                  />
                );
              })}
            </>
          ) : (
            <div className="space-y-4">
              <h1 className="text-3xl font-bold tracking-tight">Component not found</h1>
              <Link
                href={`/design?c=${encodeURIComponent(firstSet.slug)}`}
                scroll={false}
                className={buttonVariants({ variant: "outline", className: "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground" })}
              >
                Go to {firstSet.name}
              </Link>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
