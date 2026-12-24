import { SegmentedControl } from "@/shared/ui/segmented-control";
import type { ThemePreference } from "@/shared/device/theme";

const WIDTHS = [320, 390, 430] as const;
export type PreviewWidth = (typeof WIDTHS)[number];

const widthOptions = WIDTHS.map((width) => ({ value: String(width), label: String(width) }));
const themeOptions: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

interface CatalogControlsProps {
  width: PreviewWidth;
  onWidthChange: (width: PreviewWidth) => void;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
}

export function CatalogControls({ width, onWidthChange, theme, onThemeChange }: CatalogControlsProps) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-3 sm:gap-x-6">
      <div className="space-y-1">
        <p aria-hidden="true" className="text-sm font-bold">Width (px)</p>
        <SegmentedControl
          aria-label="Width (px)"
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
          options={themeOptions}
          value={theme}
          onChange={(value) => {
            const next = themeOptions.find((option) => option.value === value);
            if (next) onThemeChange(next.value);
          }}
        />
      </div>
    </div>
  );
}
