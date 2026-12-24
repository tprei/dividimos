import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { routeSkeletonFor } from "@/shell/ui/frame/route-skeleton";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));

const APP = join(process.cwd(), "src/app");

const routes = readdirSync(join(APP, "app"), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.name === "page.tsx")
  .map((entry) => `/${relative(APP, entry.parentPath)}`.replace(/\[[^\]]+\]/g, "0b7c"));

describe("routeSkeletonFor", () => {
  afterEach(cleanup);

  it("finds every screen of the app", () => {
    expect(routes.length).toBeGreaterThan(10);
  });

  it.each(routes)("announces that %s is loading", (route) => {
    const Skeleton = routeSkeletonFor(route);
    if (Skeleton === null) throw new Error(`${route} has no skeleton in route-skeleton.tsx`);
    render(<Skeleton />);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
  });

  it("has nothing to show for a screen outside the app", () => {
    expect(routeSkeletonFor("/auth")).toBeNull();
  });
});
