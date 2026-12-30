import { render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { expect, it, vi } from "vitest";
import { formatBRL } from "@/shared/kernel/cents";
import { logSyncFailure } from "@/shared/kernel/request-error";

vi.mock("@/shared/kernel/cents", () => ({}));

function Bill({ read }: { read: Promise<void> }) {
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    void read.then(() => setOpened(true));
  }, [read]);
  if (opened) throw new Error("this bill has no total");
  return <p>Carregando</p>;
}

// Every assertion in these two tests holds, so only the check can make them fail.
it.fails("fails a test whose screen crashes", async () => {
  render(<Bill read={Promise.resolve()} />);
  await waitFor(() => expect(screen.queryByText("Carregando")).not.toBeInTheDocument());
});

it.fails("fails a test whose mock lacks something the app calls", () => {
  try {
    formatBRL(100);
  } catch (error) {
    logSyncFailure("[bill] the total could not be shown:", error);
  }
});

it("lets the next test pass", () => {
  render(<Bill read={new Promise(() => {})} />);
  expect(screen.getByText("Carregando")).toBeInTheDocument();
});
