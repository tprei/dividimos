"use client";

import { useEffect, useLayoutEffect, useState, type ReactElement, type ReactNode } from "react";
import { applyTheme } from "@/shared/device/theme";
import { BrandMark } from "@/shared/ui/brand-mark";
import { isolateFrame } from "./isolate-frame";
import { FLOWS } from "./flows";
import { findScreen, PAGES } from "./pages";
import { screenEntries, screenHref, type Screen, type ScreenEntry } from "./screen";

interface ScreenFrameProps {
  screenRef?: string;
  theme?: string;
  children: ReactNode;
}

export function ScreenFrame({ screenRef, theme, children }: ScreenFrameProps) {
  useEffect(() => {
    if (theme === "light" || theme === "dark") applyTheme(theme);
  }, [theme]);

  if (screenRef === undefined) return <ScreenIndex />;
  const entry = findScreen(screenRef);
  if (entry === null) return <Problem>Unknown screen</Problem>;
  return (
    <LoadedScreen key={entry.ref} entry={entry}>
      {children}
    </LoadedScreen>
  );
}

function Problem({ children }: { children: ReactNode }) {
  return (
    <main lang="en" className="min-h-0 flex-1 overflow-y-auto bg-background p-4">
      <p role="alert">{children}</p>
    </main>
  );
}

async function loadScreen({ id, page }: ScreenEntry, serverPage: ReactNode): Promise<Screen> {
  if (page.kind === "server") return { path: page.path, shell: "none", signedOut: true, render: () => serverPage };
  const { screens } = await page.load();
  return screens[id];
}

function LoadedScreen({ entry, children }: { entry: ScreenEntry; children: ReactNode }) {
  const [preview, setPreview] = useState<ReactElement | null>(null);

  useLayoutEffect(() => {
    isolateFrame();
  }, []);

  useEffect(() => {
    let current = true;
    const open = async () => {
      const [{ ScreenPreview }, screen] = await Promise.all([import("./screen-preview"), loadScreen(entry, children)]);
      if (!current) return;
      if (screen.search) {
        const address = new URL(window.location.href);
        for (const [name, value] of new URLSearchParams(screen.search)) address.searchParams.set(name, value);
        window.history.replaceState(null, "", address);
      }
      setPreview(<ScreenPreview screenRef={entry.ref} screen={screen} />);
    };
    open().catch((error: unknown) => {
      console.error(`[design] ${entry.ref} did not load:`, error);
      if (current) setPreview(<Problem>This screen did not load. Reload to try again.</Problem>);
    });
    return () => {
      current = false;
    };
  }, [entry, children]);

  return (
    preview ?? (
      <main
        lang="en"
        role="status"
        aria-label="Loading the screen"
        className="grid flex-1 place-items-center bg-background"
      >
        <BrandMark state="working" className="size-10" />
      </main>
    )
  );
}

function ScreenIndex() {
  return (
    <main lang="en" className="min-h-0 flex-1 overflow-y-auto bg-background p-4 text-foreground">
      <h1 className="text-lg font-bold">Dividimos screens</h1>
      {PAGES.map((page) => (
        <section key={page.slug} className="mt-6">
          <h2 className="font-bold">{page.title}</h2>
          <p className="text-sm text-muted-foreground">{page.page}</p>
          <ul className="mt-2">
            {screenEntries(page).map((entry) => (
              <li key={entry.ref}>
                <a href={screenHref(entry)} className="inline-flex min-h-11 items-center text-primary-text underline">
                  {entry.ref}: {entry.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <h2 className="mt-6 font-bold">Flows</h2>
      <ul className="mt-2">
        {FLOWS.map((flow) => (
          <li key={flow.slug} className="text-sm">
            {flow.slug}: {flow.screens.join(", ")}
          </li>
        ))}
      </ul>
    </main>
  );
}
