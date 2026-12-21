import type { Metadata } from "next";
import { Suspense } from "react";
import { CatalogPage } from "@/components/design/catalog-page";

export const metadata: Metadata = { title: "Design" };

export default function DesignPage() {
  return (
    <Suspense fallback={null}>
      <CatalogPage />
    </Suspense>
  );
}
