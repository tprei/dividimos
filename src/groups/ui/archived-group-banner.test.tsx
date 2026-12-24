import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { unarchiveGroup } from "@/groups/application/archive-group";
import { ArchivedGroupBanner } from "@/groups/ui/archived-group-banner";

vi.mock("@/groups/application/archive-group", () => ({
  unarchiveGroup: vi.fn(),
}));

vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), error: vi.fn() },
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

describe("ArchivedGroupBanner", () => {
  it("shows Desarquivando… on the unarchive button while the group is restored", async () => {
    vi.mocked(unarchiveGroup).mockReturnValueOnce(new Promise<never>(() => {}));
    render(<ArchivedGroupBanner groupId="g1" kind="group" />);

    await userEvent.click(screen.getByRole("button", { name: "Desarquivar" }));

    const unarchive = await screen.findByRole("button", { name: "Desarquivando…" });
    expect(unarchive).toBeDisabled();
    expect(unarchiveGroup).toHaveBeenCalledWith("g1");
  });
});
