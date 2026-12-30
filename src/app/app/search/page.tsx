"use client";

import { SearchContent } from "@/shell/ui/search/search-content";
import { ScreenHeader } from "@/shared/ui/screen-header";

export default function SearchPage() {
  return (
    <>
      <ScreenHeader back title="Buscar" />
      <SearchContent />
    </>
  );
}
