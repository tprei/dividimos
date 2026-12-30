import { useState } from "react";
import type { ThemePreference } from "@/shared/device/theme";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { CatalogControls, ControlField, type PreviewWidth } from "../catalog-controls";
import { screenHref, type ScreenEntry } from "./screen";

const PHONE_HEIGHT = 844;
const ZOOMS = [50, 75, 100] as const;
type Zoom = (typeof ZOOMS)[number];
const zoomOptions = ZOOMS.map((zoom) => ({ value: String(zoom), label: `${zoom}%` }));

interface ScreenGalleryProps {
  title: string;
  source?: string;
  entries: readonly ScreenEntry[];
  numbered: boolean;
  width: PreviewWidth;
  onWidthChange: (width: PreviewWidth) => void;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
}

export function ScreenGallery({
  title,
  source,
  entries,
  numbered,
  width,
  onWidthChange,
  theme,
  onThemeChange,
}: ScreenGalleryProps) {
  const [zoom, setZoom] = useState<Zoom>(75);
  return (
    <>
      <h1 className="text-3xl leading-tight font-bold tracking-tight wrap-anywhere">{title}</h1>
      {source && (
        <code className="mt-1 block font-mono text-sm wrap-anywhere text-muted-foreground select-text">{source}</code>
      )}
      <div className="mt-5 mb-6">
        <CatalogControls width={width} onWidthChange={onWidthChange} theme={theme} onThemeChange={onThemeChange}>
          <ControlField label="Zoom">
            <SegmentedControl
              aria-label="Zoom"
              options={zoomOptions}
              value={String(zoom)}
              onChange={(value) => {
                const next = ZOOMS.find((option) => String(option) === value);
                if (next !== undefined) setZoom(next);
              }}
            />
          </ControlField>
        </CatalogControls>
      </div>
      <ol className="flex gap-6 overflow-x-auto overscroll-x-contain rounded-lg bg-muted p-6">
        {entries.map((entry, index) => (
          <li key={entry.ref} className="shrink-0">
            <PhonePreview
              entry={entry}
              title={numbered ? `${index + 1}. ${entry.page.title}` : entry.page.title}
              width={width}
              scale={zoom / 100}
              theme={theme === "system" ? undefined : theme}
            />
          </li>
        ))}
      </ol>
    </>
  );
}

interface PhonePreviewProps {
  entry: ScreenEntry;
  title: string;
  width: PreviewWidth;
  scale: number;
  theme: "light" | "dark" | undefined;
}

function PhonePreview({ entry, title, width, scale, theme }: PhonePreviewProps) {
  const source = screenHref(entry, theme);
  return (
    <figure style={{ width: width * scale }}>
      <figcaption>
        <h2 className="truncate text-sm font-bold">{title}</h2>
        <p className="truncate text-sm text-muted-foreground">{entry.title}</p>
        <a
          href={source}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open ${entry.ref} in a new tab`}
          className="inline-flex min-h-11 max-w-full items-center font-mono text-sm wrap-anywhere text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
        >
          {entry.ref}
        </a>
      </figcaption>
      <div
        className="overflow-hidden rounded-2xl border border-border bg-background"
        style={{ height: PHONE_HEIGHT * scale }}
      >
        <iframe
          src={source}
          title={`${title}: ${entry.title}`}
          loading="lazy"
          width={width}
          height={PHONE_HEIGHT}
          className="block max-w-none origin-top-left"
          style={{ transform: `scale(${scale})` }}
        />
      </div>
    </figure>
  );
}
