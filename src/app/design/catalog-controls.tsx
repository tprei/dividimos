import type { ReactNode } from "react";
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

export function ControlField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <p aria-hidden="true" className="text-sm font-bold">
        {label}
      </p>
      {children}
    </div>
  );
}

interface CatalogControlsProps {
  width: PreviewWidth;
  onWidthChange: (width: PreviewWidth) => void;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  children?: ReactNode;
}

export function CatalogControls({ width, onWidthChange, theme, onThemeChange, children }: CatalogControlsProps) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-3 sm:gap-x-6">
      <ControlField label="Width (px)">
        <SegmentedControl
          aria-label="Width (px)"
          options={widthOptions}
          value={String(width)}
          onChange={(value) => {
            const next = WIDTHS.find((option) => String(option) === value);
            if (next !== undefined) onWidthChange(next);
          }}
        />
      </ControlField>
      <ControlField label="Theme">
        <SegmentedControl
          aria-label="Theme"
          options={themeOptions}
          value={theme}
          onChange={(value) => {
            const next = themeOptions.find((option) => option.value === value);
            if (next) onThemeChange(next.value);
          }}
        />
      </ControlField>
      {children}
    </div>
  );
}
