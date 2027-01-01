"use client";

import { useEffect, type ReactNode } from "react";

interface TypedProps {
  selector: string;
  text: string;
  submit?: boolean;
  children: ReactNode;
}

export function typeInto(field: HTMLInputElement, text: string): void {
  const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  value?.set?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

export function Typed({ selector, text, submit = false, children }: TypedProps) {
  useEffect(() => {
    const field = document.querySelector(selector);
    if (!(field instanceof HTMLInputElement)) return;
    typeInto(field, text);
    if (!submit) return;
    const timer = window.setTimeout(() => field.form?.requestSubmit(), 50);
    return () => window.clearTimeout(timer);
  }, [selector, text, submit]);
  return children;
}
