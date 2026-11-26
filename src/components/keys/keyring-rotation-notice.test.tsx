import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { KeyringRotationNotice } from "./keyring-rotation-notice";

type NoticeCase = Omit<ComponentProps<typeof KeyringRotationNotice>, "onRetry"> & { message: string };

const cases: NoticeCase[] = [
  {
    blocker: { code: "identity_changed", memberId: "marina" },
    memberName: "Marina",
    message: "Marina: o código de segurança mudou. Não deu pra atualizar as chaves do grupo.",
  },
  {
    blocker: { code: "identity_changed", memberId: null },
    memberName: null,
    message: "Um membro: o código de segurança mudou. Não deu pra atualizar as chaves do grupo.",
  },
  {
    blocker: { code: "recipient_has_no_keys", memberId: "marina" },
    memberName: "Marina",
    message: "Não deu pra atualizar as chaves: Marina ainda precisa abrir o Dividimos.",
  },
  {
    blocker: { code: "recipient_has_no_keys", memberId: null },
    memberName: null,
    message: "Não deu pra atualizar as chaves: um membro ainda precisa abrir o Dividimos.",
  },
  {
    blocker: { code: "rotate_rate_limited" },
    memberName: null,
    message: "O grupo atingiu o limite de atualização das chaves hoje. Tente mais tarde.",
  },
];

describe("KeyringRotationNotice", () => {
  it.each(cases)("shows $message with a single retry action", ({ message, ...props }) => {
    const onRetry = vi.fn();
    render(<KeyringRotationNotice {...props} onRetry={onRetry} />);
    expect(screen.getByRole("status")).toHaveTextContent(message);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
