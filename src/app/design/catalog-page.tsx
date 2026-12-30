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
import { exampleRef, type ExampleSet } from "@/shared/ui/example";
import { FLOWS } from "./screens/flows";
import { findScreen, PAGES } from "./screens/pages";
import { screenEntries, type ScreenEntry } from "./screens/screen";
import { ScreenGallery } from "./screens/screen-gallery";

const componentHref = (slug: string) => `/design?c=${encodeURIComponent(slug)}`;
const componentLinks = (group: "primitives" | "shared") =>
  CATALOG.filter((set) => set.group === group).map((set) => ({ href: componentHref(set.slug), label: set.name }));

const flowHref = (slug: string) => `/design?flow=${encodeURIComponent(slug)}`;
const pageHref = (slug: string) => `/design?page=${encodeURIComponent(slug)}`;

const navigation = [
  { id: "flows", label: "Flows", links: FLOWS.map((flow) => ({ href: flowHref(flow.slug), label: flow.title })) },
  { id: "pages", label: "Pages", links: PAGES.map((page) => ({ href: pageHref(page.slug), label: page.title })) },
  { id: "primitives", label: "Primitives", links: componentLinks("primitives") },
  { id: "shared", label: "Shared", links: componentLinks("shared") },
];

interface Gallery {
  href: string;
  title: string;
  source?: string;
  entries: readonly ScreenEntry[];
  numbered: boolean;
}

function findGallery(params: URLSearchParams): Gallery | null {
  const flow = FLOWS.find(({ slug }) => slug === params.get("flow"));
  if (flow) {
    const entries = flow.screens.flatMap((ref) => findScreen(ref) ?? []);
    return { href: flowHref(flow.slug), title: flow.title, entries, numbered: true };
  }
  const page = PAGES.find(({ slug }) => slug === params.get("page"));
  if (!page) return null;
  return {
    href: pageHref(page.slug),
    title: page.title,
    source: page.page,
    entries: screenEntries(page),
    numbered: false,
  };
}

function CatalogNavigation({ currentHref }: { currentHref: string | null }) {
  return (
    <nav
      aria-label="Catalog"
      className="max-h-52 shrink-0 overflow-y-auto border-b border-border bg-card px-4 py-4 sm:px-6 lg:max-h-none lg:w-56 lg:border-r lg:border-b-0 lg:px-4 lg:py-7"
    >
      <div className="space-y-4 lg:space-y-6">
        {navigation.map((group) => (
          <section key={group.id} aria-labelledby={`group-${group.id}`}>
            <h2 id={`group-${group.id}`} className="mb-1 px-3 text-sm font-bold text-muted-foreground lg:px-2">
              {group.label}
            </h2>
            <ul className="flex flex-wrap gap-1 lg:flex-col">
              {group.links.map(({ href, label }) => {
                const current = href === currentHref;
                return (
                  <li key={href} className="max-w-full min-w-0">
                    <Link
                      href={href}
                      scroll={false}
                      prefetch={false}
                      aria-current={current ? "page" : undefined}
                      className={cn(
                        "flex min-h-11 items-center rounded-md px-3 py-1 text-sm font-semibold wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground lg:px-2",
                        current ? "bg-primary font-bold text-primary-foreground" : "hover:bg-muted",
                      )}
                    >
                      {label}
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

interface PreviewSettings {
  width: PreviewWidth;
  onWidthChange: (width: PreviewWidth) => void;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
}

function ComponentExamples({ set, settings }: { set: ExampleSet; settings: PreviewSettings }) {
  const { width, theme } = settings;
  return (
    <>
      <div className="max-w-prose">
        <h1 className="text-3xl leading-tight font-bold tracking-tight wrap-anywhere">{set.name}</h1>
        <code className="mt-1 block font-mono text-sm wrap-anywhere text-muted-foreground select-text">
          {set.source}
        </code>
        <p className="mt-3 text-base text-pretty">{set.useWhen}</p>
      </div>
      <div className="mt-5 mb-6">
        <CatalogControls {...settings} />
      </div>
      {set.examples.map((example) => {
        const ref = exampleRef(set, example);
        return (
          <CatalogExample
            key={ref}
            id={example.id}
            name={set.name}
            title={example.title}
            exampleRef={ref}
            permalink={`${componentHref(set.slug)}#${encodeURIComponent(example.id)}`}
            width={width}
            theme={theme === "system" ? undefined : theme}
            screen={example.frame === "screen"}
          />
        );
      })}
    </>
  );
}

function ComponentNotFound() {
  const [firstSet] = CATALOG;
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-bold tracking-tight">Component not found</h1>
      <Link
        href={componentHref(firstSet.slug)}
        scroll={false}
        className={buttonVariants({
          variant: "outline",
          className: "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground",
        })}
      >
        Go to {firstSet.name}
      </Link>
    </div>
  );
}

interface CatalogContentProps {
  gallery: Gallery | null;
  selected: ExampleSet | undefined;
  settings: PreviewSettings;
}

function CatalogContent({ gallery, selected, settings }: CatalogContentProps) {
  if (gallery) return <ScreenGallery key={gallery.href} {...gallery} {...settings} />;
  if (selected) return <ComponentExamples set={selected} settings={settings} />;
  return <ComponentNotFound />;
}

export function CatalogPage() {
  const params = useSearchParams();
  const slug = params.get("c");
  const gallery = findGallery(params);
  const selected = slug === null ? CATALOG[0] : CATALOG.find((set) => set.slug === slug);
  const componentAddress = selected ? componentHref(selected.slug) : null;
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
  }, [selected, params]);

  return (
    <div lang="en" className="flex min-h-0 flex-1 flex-col bg-background text-foreground">
      <header className="shrink-0 border-b border-border bg-card">
        <div className={cn("mx-auto flex min-h-14 items-center gap-3 px-4 sm:px-6", gallery === null && "max-w-7xl")}>
          <Logo size="sm" />
          <span className="border-l border-border pl-3 text-sm font-bold">Design</span>
        </div>
      </header>
      <div
        ref={workspace}
        className={cn(
          "mx-auto flex min-h-0 w-full flex-1 flex-col overflow-x-hidden overflow-y-auto lg:flex-row lg:overflow-hidden",
          gallery === null && "max-w-7xl",
        )}
      >
        <CatalogNavigation currentHref={gallery?.href ?? componentAddress} />
        <main
          ref={main}
          className="min-w-0 shrink-0 px-4 pt-6 pb-10 sm:px-6 lg:min-h-0 lg:flex-1 lg:shrink lg:overflow-y-auto lg:px-8 lg:pt-8"
        >
          <CatalogContent
            gallery={gallery}
            selected={selected}
            settings={{ width, onWidthChange: setWidth, theme, onThemeChange: setTheme }}
          />
        </main>
      </div>
    </div>
  );
}
