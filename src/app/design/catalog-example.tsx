import { ExternalLink, Link2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "@/shared/ui/button";
import type { ResolvedTheme } from "@/shared/device/theme";
import type { PreviewWidth } from "./catalog-controls";
import { CatalogPreview } from "./catalog-preview";
import { frameHref } from "@/shared/ui/example";

interface CatalogExampleProps {
  id: string;
  name: string;
  title: string;
  exampleRef: string;
  permalink: string;
  width: PreviewWidth;
  theme?: ResolvedTheme;
  screen: boolean;
}

const actionFocus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";

export function CatalogExample({ id, name, title, exampleRef, permalink, width, theme, screen }: CatalogExampleProps) {
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed" | null>(null);
  const clearTimer = useRef<number | undefined>(undefined);
  const source = frameHref(exampleRef, theme);

  useEffect(() => () => window.clearTimeout(clearTimer.current), []);

  async function copyPermalink() {
    window.clearTimeout(clearTimer.current);
    setCopyStatus(null);
    try {
      await navigator.clipboard.writeText(new URL(permalink, window.location.origin).href);
      setCopyStatus("copied");
      clearTimer.current = window.setTimeout(() => setCopyStatus(null), 2000);
    } catch {
      setCopyStatus("failed");
    }
  }

  return (
    <section
      id={id}
      className="group scroll-mt-4 border-t border-border py-5 lg:grid lg:grid-cols-3 lg:items-start lg:gap-6 lg:py-6"
    >
      <div className="min-w-0">
        <h2 className="text-xl font-bold wrap-anywhere group-target:text-primary-text">{title}</h2>
        <a
          href={permalink}
          className="inline-flex min-h-11 items-center font-mono text-sm wrap-anywhere text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
        >
          {exampleRef}
        </a>
        <div className="-ml-2 flex flex-wrap items-center gap-x-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={actionFocus}
            onClick={copyPermalink}
            aria-label={`Copy link to ${title}`}
          >
            <Link2 aria-hidden="true" />
            Copy link
          </Button>
          <a
            href={source}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open frame for ${title} in a new tab`}
            className={buttonVariants({ variant: "ghost", size: "sm", className: actionFocus })}
          >
            <ExternalLink aria-hidden="true" />
            Open frame
          </a>
        </div>
        <p role="status" className="text-sm text-muted-foreground">
          {copyStatus === "copied" && "Link copied"}
          {copyStatus === "failed" && "Couldn’t copy link"}
        </p>
      </div>
      <div className="mt-3 min-w-0 lg:col-span-2 lg:mt-0">
        <CatalogPreview source={source} title={`${name}: ${title}`} width={width} screen={screen} />
      </div>
    </section>
  );
}
