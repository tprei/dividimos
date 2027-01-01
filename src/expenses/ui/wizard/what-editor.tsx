"use client";

import { ItemsSection, type ItemsSectionProps } from "@/expenses/ui/wizard/items-section";
import { WhatFields, type WhatFieldsProps } from "@/expenses/ui/wizard/what-fields";

export interface WhatEditorProps extends WhatFieldsProps {
  /** Null for a bill with one total. */
  items: Omit<ItemsSectionProps, "autoFocus"> | null;
}

/** What and how much, open to be changed: a total, or the items that add up to it. */
export function WhatEditor({ items, ...fields }: WhatEditorProps) {
  return (
    <>
      <WhatFields {...fields} />
      {items && <ItemsSection {...items} autoFocus={fields.autoFocus && fields.title.trim() !== ""} />}
    </>
  );
}
