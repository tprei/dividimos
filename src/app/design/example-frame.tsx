"use client";

import { useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { useMounted } from "@/shared/device/use-client-only";
import { applyTheme } from "@/shared/device/theme";
import { CATALOG, findExample } from "./catalog";
import { exampleRef, frameHref } from "@/shared/ui/example";

export function ExampleFrame() {
  const params = useSearchParams();
  const ref = params.get("e");
  const theme = params.get("theme");
  const mounted = useMounted();

  useEffect(() => {
    if (theme === "light" || theme === "dark") applyTheme(theme);
  }, [theme]);

  if (ref === null) return <CatalogIndex />;

  const found = findExample(ref);
  if (found === null) {
    return (
      <main lang="en" className="min-h-0 flex-1 overflow-y-auto bg-background p-4">
        <p role="alert">Unknown example</p>
      </main>
    );
  }

  return (
    <main data-example-ready={mounted ? ref : undefined} className="min-h-0 flex-1 overflow-y-auto bg-background p-4">
      {mounted ? found.example.render() : null}
    </main>
  );
}

function CatalogIndex() {
  return (
    <main lang="en" className="min-h-0 flex-1 overflow-y-auto bg-background p-4 text-foreground">
      <h1 className="text-lg font-bold">Dividimos UI examples</h1>
      {CATALOG.map((set) => (
        <section key={set.slug} className="mt-6">
          <h2 className="font-bold">{set.name}</h2>
          <p className="text-sm text-muted-foreground">{set.source}</p>
          <p className="text-sm">{set.useWhen}</p>
          <ul className="mt-2">
            {set.examples.map((example) => {
              const itemRef = exampleRef(set, example);
              return (
                <li key={itemRef}>
                  <a
                    data-example={itemRef}
                    href={frameHref(itemRef)}
                    className="inline-flex min-h-11 items-center text-primary-text underline"
                  >
                    {itemRef}: {example.title}
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </main>
  );
}
