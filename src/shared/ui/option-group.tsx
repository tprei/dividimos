"use client";

import * as React from "react";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { Radio as RadioPrimitive } from "@base-ui/react/radio";

interface OptionRegistry {
  register(value: string): () => void;
}

const OptionRegistryContext = React.createContext<OptionRegistry | null>(null);

export interface OptionProps<T extends string> {
  value: T;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
  id?: string;
  children: React.ReactNode;
}

export function Option<T extends string>({
  value,
  disabled,
  className,
  "aria-label": ariaLabel,
  id,
  children,
}: OptionProps<T>) {
  const registry = React.useContext(OptionRegistryContext);
  React.useEffect(() => {
    if (registry === null) return undefined;
    return registry.register(value);
  }, [registry, value]);
  return (
    <RadioPrimitive.Root
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      id={id}
      className={className}
    >
      {children}
    </RadioPrimitive.Root>
  );
}

export type OptionGroupProps<T extends string> = {
  value: T;
  onValueChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
} & (
  | { label: string; labelledBy?: undefined }
  | { label?: undefined; labelledBy: string }
);

export function OptionGroup<T extends string>({
  value,
  onValueChange,
  disabled,
  className,
  children,
  label,
  labelledBy,
}: OptionGroupProps<T>) {
  const knownValues = React.useRef<Set<string>>(new Set());
  const registry = React.useMemo<OptionRegistry>(
    () => ({
      register: (value: string) => {
        knownValues.current.add(value);
        return () => {
          knownValues.current.delete(value);
        };
      },
    }),
    [],
  );
  const handleValueChange = (next: T) => {
    if (!knownValues.current.has(next)) return;
    onValueChange(next);
  };
  return (
    <RadioGroupPrimitive
      value={value}
      onValueChange={handleValueChange}
      disabled={disabled}
      aria-label={label}
      aria-labelledby={labelledBy}
      className={className}
    >
      <OptionRegistryContext.Provider value={registry}>{children}</OptionRegistryContext.Provider>
    </RadioGroupPrimitive>
  );
}
