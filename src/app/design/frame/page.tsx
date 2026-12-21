import type { Metadata } from "next";
import { Suspense } from "react";
import { ExampleFrame } from "@/components/design/example-frame";

export const metadata: Metadata = { title: "UI examples" };

export default function DesignFramePage() {
  return (
    <Suspense fallback={null}>
      <ExampleFrame />
    </Suspense>
  );
}
