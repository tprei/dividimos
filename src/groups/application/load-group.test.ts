import { expect, it, vi } from "vitest";
import "@/account/application/connect-contexts";
import type * as ReadGroupModule from "@/groups/application/read-group";
import { readGroup } from "@/groups/application/read-group";
import type * as RpcModule from "@/shared/backend/rpc";
import { rpc } from "@/shared/backend/rpc";
import { loadGroup } from "./load-group";

vi.mock("@/shared/backend/rpc", async (importOriginal) => ({
  ...(await importOriginal<typeof RpcModule>()),
  rpc: vi.fn(async () => []),
}));

vi.mock("@/groups/application/read-group", async (importOriginal) => ({
  ...(await importOriginal<typeof ReadGroupModule>()),
  readGroup: vi.fn(async () => {}),
}));

it("loadGroup refreshes the projection and the group's open assignment rooms", async () => {
  await loadGroup("g1");

  expect(readGroup).toHaveBeenCalledWith("g1");
  await vi.waitFor(() =>
    expect(rpc).toHaveBeenCalledWith("list_open_assignment_rooms", { p_group_id: "g1" }, expect.any(Function)),
  );
});
