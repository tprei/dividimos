import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { KeyringRotationNotice } from "./keyring-rotation-notice";

type NoticeCase = Omit<ComponentProps<typeof KeyringRotationNotice>, "onRetry" | "retrying"> & { message: string };

const cases: NoticeCase[] = [
  {
    blocker: { code: "identity_changed", memberId: "marina" },
    memberName: "Marina",
    message: "Não deu pra atualizar as chaves do grupo: Marina está com chaves novas na conta.",
  },
  {
    blocker: { code: "identity_changed", memberId: null },
    memberName: null,
    message: "Não deu pra atualizar as chaves do grupo: alguém do grupo está com chaves novas na conta.",
  },
  {
    blocker: { code: "recipient_has_no_keys", memberId: "marina" },
    memberName: "Marina",
    message: "Não deu pra atualizar as chaves do grupo: Marina ainda precisa abrir o Dividimos.",
  },
  {
    blocker: { code: "recipient_has_no_keys", memberId: null },
    memberName: null,
    message: "Não deu pra atualizar as chaves do grupo: alguém do grupo ainda precisa abrir o Dividimos.",
  },
];

describe("KeyringRotationNotice", () => {
  it.each(cases)("shows $message with a single retry action", ({ message, ...props }) => {
    const onRetry = vi.fn();
    render(<KeyringRotationNotice {...props} retrying={false} onRetry={onRetry} />);
    expect(screen.getByRole("status")).toHaveTextContent(message);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("shows the retry as pending while it is in flight", () => {
    render(
      <KeyringRotationNotice
        blocker={{ code: "identity_changed", memberId: "marina" }}
        memberName="Marina"
        retrying
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Tentando…" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
  });
});
