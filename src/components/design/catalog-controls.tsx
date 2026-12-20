import { useEffect, useState } from "react";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useMounted } from "@/hooks/use-client-only";
import { readThemePreference, setThemePreference, THEME_STORAGE_KEY, type ThemePreference } from "@/lib/theme";

const WIDTHS = [320, 390, 430] as const;
export type PreviewWidth = (typeof WIDTHS)[number];

const widthOptions = WIDTHS.map((width) => ({ value: String(width), label: String(width) }));
const themeOptions: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

const segmentClass = "[&>label]:min-h-11 [&>label]:min-w-11 [&>label]:has-focus-visible:outline-2 [&>label]:has-focus-visible:outline-foreground motion-reduce:[&>label]:transition-none";

interface CatalogControlsProps {
  width: PreviewWidth;
  onWidthChange: (width: PreviewWidth) => void;
}

export function CatalogControls({ width, onWidthChange }: CatalogControlsProps) {
  const mounted = useMounted();
  const [theme, setTheme] = useState<ThemePreference | null>(null);

  useEffect(() => {
    function syncTheme(event: StorageEvent) {
      if (event.key === THEME_STORAGE_KEY || event.key === null) setTheme(readThemePreference());
    }
    window.addEventListener("storage", syncTheme);
    return () => window.removeEventListener("storage", syncTheme);
  }, []);

  return (
    <div className="flex flex-wrap gap-x-4 gap-y-3 sm:gap-x-6">
      <div className="space-y-1">
        <p aria-hidden="true" className="text-sm font-bold">Width (px)</p>
        <SegmentedControl
          aria-label="Width (px)"
          className={segmentClass}
          options={widthOptions}
          value={String(width)}
          onChange={(value) => {
            const next = WIDTHS.find((option) => String(option) === value);
            if (next !== undefined) onWidthChange(next);
          }}
        />
      </div>
      <div className="space-y-1">
        <p aria-hidden="true" className="text-sm font-bold">Theme</p>
        <SegmentedControl
          aria-label="Theme"
          className={segmentClass}
          options={themeOptions}
          value={theme ?? (mounted ? readThemePreference() : "system")}
          onChange={(value) => {
            const next = themeOptions.find((option) => option.value === value);
            if (next) {
              setThemePreference(next.value);
              setTheme(next.value);
            }
          }}
        />
      </div>
    </div>
  );
}
