import { Search } from "lucide-react";
import { Input } from "@/shared/ui/input";
import { BrandMark } from "@/shared/ui/brand-mark";

interface HandleSearchFieldProps {
  value: string;
  onValueChange: (value: string) => void;
  searching: boolean;
}

export function HandleSearchField({ value, onValueChange, searching }: HandleSearchFieldProps) {
  return (
    <div className="mt-2 shrink-0">
      <div className="relative">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-base text-muted-foreground fine-only:text-sm"
        >
          @
        </span>
        <Input
          autoFocus
          placeholder="buscar por handle"
          value={value}
          onChange={(e) => onValueChange(e.target.value.replace(/ /g, "."))}
          className="pr-9 pl-7"
        />
        {searching ? (
          <BrandMark state="working" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2" />
        ) : (
          <Search className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
        )}
      </div>
    </div>
  );
}
