import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DeviceApprovalDialog, type DeviceApprovalDialogProps } from "./device-approval-dialog";

vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));

function props(overrides: Partial<DeviceApprovalDialogProps> = {}): DeviceApprovalDialogProps {
  return {
    open: true,
    deviceLabel: "iPhone 16",
    requestedAt: new Date().toISOString(),
    code: "482 913",
    busy: false,
    onApprove: vi.fn(),
    onDecline: vi.fn(),
    onOpenChange: vi.fn(),
    ...overrides,
  };
}

describe("DeviceApprovalDialog", () => {
  it("names the device with a relative time and sends the choice", () => {
    const p = props();
    render(<DeviceApprovalDialog {...p} />);
    expect(screen.getByText("iPhone 16")).toBeInTheDocument();
    expect(screen.getByText("agora")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Aprovar" }));
    expect(p.onApprove).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Recusar" }));
    expect(p.onDecline).toHaveBeenCalledOnce();
  });

  it("keeps the panel and answers in place until the code appears", () => {
    const p = props({ code: null });
    const { rerender } = render(<DeviceApprovalDialog {...p} />);
    const panel = screen.getByText("Tem que ser igual ao do novo aparelho").parentElement;
    const approve = screen.getByRole("button", { name: "Aprovar" });
    const decline = screen.getByRole("button", { name: "Recusar" });
    expect(screen.getByRole("status")).toHaveTextContent("Esperando o código do novo aparelho…");
    expect(panel).toContainElement(screen.getByRole("status"));
    expect(panel).not.toHaveTextContent(/\d/);
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-busy", "true");
    expect(approve).toBeDisabled();
    expect(decline).toBeEnabled();
    expect(screen.getAllByRole("button")).toHaveLength(2);
    fireEvent.click(approve);
    expect(p.onApprove).not.toHaveBeenCalled();
    decline.focus();

    rerender(<DeviceApprovalDialog {...p} code="482 913" />);
    expect(screen.getByText("Tem que ser igual ao do novo aparelho").parentElement).toBe(panel);
    expect(panel).toContainElement(screen.getByText("482"));
    expect(panel).toContainElement(screen.getByText("913"));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(approve).toBeEnabled();
    expect(decline).toHaveFocus();
  });

  it("allows closing with Escape while waiting without sending an answer", () => {
    const p = props({ code: null });
    render(<DeviceApprovalDialog {...p} />);
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    expect(p.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(p.onApprove).not.toHaveBeenCalled();
    expect(p.onDecline).not.toHaveBeenCalled();
  });

  it("can decline without a code and only shows progress while the answer is busy", () => {
    const p = props({ code: null });
    const { rerender } = render(<DeviceApprovalDialog {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "Recusar" }));
    expect(p.onDecline).toHaveBeenCalledOnce();
    rerender(<DeviceApprovalDialog {...p} busy />);

    const decline = screen.getByRole("button", { name: "Recusando…" });
    expect(decline).toBeDisabled();
    expect(decline).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Aprovar" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Aprovar" }));
    expect(p.onApprove).not.toHaveBeenCalled();
  });
});
