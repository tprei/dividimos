import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { RequestError } from "@/shared/kernel/request-error";
import type { BoundReportInput, ReportMessageEvidence, ReportResult } from "@/conversations/domain/report";
import { ReportContentAction } from "./report-content-action";

const reportContent = vi.hoisted(() => vi.fn());
vi.mock("@/conversations/application/report-content", () => ({ reportContent }));

const subject = { id: "target-1", name: "Bruno", handle: "bruno", avatarUrl: null };
const success: ReportResult = {
  reportId: "6f1a2b3c-4d5e-4f60-8a71-9b0c1d2e3f40",
  delivered: true,
};
const messageEvidence: ReportMessageEvidence = {
  text: "  texto da mensagem: e\u0301 😀\nsegunda linha  ",
  salt: "A".repeat(43),
};

async function openProfileDialog(user: UserEvent): Promise<void> {
  await user.click(screen.getByRole("button", { name: "Denunciar pessoa" }));
  expect(await screen.findByRole("radio", { name: "Assédio ou perseguição" })).toBeInTheDocument();
}

async function openMessageDialog(user: UserEvent): Promise<void> {
  await user.click(screen.getByRole("button", { name: "Opções da mensagem" }));
  await user.click(await screen.findByRole("button", { name: "Denunciar mensagem" }));
  expect(await screen.findByRole("radio", { name: "Assédio ou perseguição" })).toBeInTheDocument();
}

async function fillAndSubmit(user: UserEvent, details: string): Promise<void> {
  if (details.length > 0) {
    await user.type(screen.getByLabelText("Detalhes (opcional)"), details);
  }
  await user.click(screen.getByRole("radio", { name: "Outro motivo" }));
  await user.click(screen.getByRole("button", { name: "Enviar denúncia" }));
}

describe("ReportContentAction", () => {
  beforeEach(() => {
    reportContent.mockReset();
    reportContent.mockResolvedValue(success);
  });

  it("requires a reason before submission and allows optional details", async () => {
    const user = userEvent.setup();
    render(
      <ReportContentAction
        subject={subject}
        messageId={null}
        evidence={null}
        presentation="profile"
      />,
    );
    await openProfileDialog(user);

    const submit = screen.getByRole("button", { name: "Enviar denúncia" });
    expect(submit).toBeDisabled();

    await user.type(screen.getByLabelText("Detalhes (opcional)"), "explico aqui");
    expect(submit).toBeDisabled();

    await user.click(screen.getByRole("radio", { name: "Assédio ou perseguição" }));
    expect(submit).toBeEnabled();

    await user.click(submit);
    await waitFor(() => {
      expect(screen.getByText("Denúncia enviada")).toBeInTheDocument();
    });
    expect(reportContent).toHaveBeenCalledWith({
      targetUserId: "target-1",
      messageId: null,
      evidence: null,
      reason: "assedio",
      details: "explico aqui",
    });
  });

  it("does not show success while delivery is pending or failed", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<ReportResult>();
    reportContent.mockReturnValue(pending.promise);
    render(
      <ReportContentAction
        subject={subject}
        messageId="m-1"
        evidence={messageEvidence}
        presentation="message-menu"
      />,
    );
    await openMessageDialog(user);
    await fillAndSubmit(user, "");

    expect(screen.getByRole("button", { name: "Enviando…" })).toBeInTheDocument();
    expect(screen.queryByText("Denúncia enviada")).not.toBeInTheDocument();
    expect(screen.queryByText(/Protocolo:/)).not.toBeInTheDocument();

    pending.reject(new RequestError("report_delivery_failed"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "A denúncia foi salva, mas ainda não chegou à equipe. Tente enviar de novo.",
    );
    expect(screen.queryByText("Denúncia enviada")).not.toBeInTheDocument();
    expect(screen.queryByText(/Protocolo:/)).not.toBeInTheDocument();
  });

  it.each(["report_delivery_failed", "unknown"] as const)("retries the frozen report after %s and shows success only after acceptance", async (code) => {
    const user = userEvent.setup();
    const first = Promise.withResolvers<ReportResult>();
    reportContent.mockReturnValueOnce(first.promise);
    render(
      <ReportContentAction
        subject={subject}
        messageId="m-1"
        evidence={messageEvidence}
        presentation="message-menu"
      />,
    );
    await openMessageDialog(user);
    await fillAndSubmit(user, "primeira tentativa");

    first.reject(new RequestError(code));
    await screen.findByRole("alert");

    const expected: BoundReportInput = {
      targetUserId: "target-1",
      messageId: "m-1",
      evidence: messageEvidence,
      reason: "outro",
      details: "primeira tentativa",
    };
    expect(reportContent).toHaveBeenCalledWith(expected);
    expect(screen.getByRole("radio", { name: "Outro motivo" })).toBeDisabled();
    expect(screen.getByLabelText("Detalhes (opcional)")).toBeDisabled();
    expect(screen.getByText("Ao tentar de novo, vamos reenviar a mesma denúncia.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Tentar enviar de novo" }));
    await waitFor(() => {
      expect(reportContent).toHaveBeenCalledTimes(2);
    });
    expect(reportContent).toHaveBeenLastCalledWith(expected);

    await screen.findByText("Denúncia enviada");
    expect(screen.getByText(/Protocolo:/)).toHaveTextContent(success.reportId);
  });

  it("prevents duplicate submissions and dismissal during an in-flight request", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<ReportResult>();
    reportContent.mockReturnValue(pending.promise);
    render(
      <ReportContentAction
        subject={subject}
        messageId={null}
        evidence={null}
        presentation="profile"
      />,
    );
    await openProfileDialog(user);
    await user.click(screen.getByRole("radio", { name: "Assédio ou perseguição" }));

    const submit = screen.getByRole("button", { name: "Enviar denúncia" });
    submit.click();
    submit.click();
    expect(reportContent).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.getByRole("button", { name: "Enviando…" })).toBeInTheDocument();
    expect(screen.getByLabelText("Detalhes (opcional)")).toBeDisabled();

    pending.resolve(success);
    await screen.findByText("Denúncia enviada");
  });

  it("opens reporting from the message menu and restores focus on close", async () => {
    const user = userEvent.setup();
    render(
      <ReportContentAction
        subject={subject}
        messageId="m-1"
        evidence={messageEvidence}
        presentation="message-menu"
      />,
    );

    await openMessageDialog(user);
    expect(screen.getByText("Mensagem selecionada")).toBeInTheDocument();
    expect(screen.getByText(/texto da mensagem:/).textContent).toBe(messageEvidence.text);
    expect(screen.getByRole("button", { name: "Enviar denúncia" })).toHaveAccessibleDescription(
      "O texto desta mensagem e os detalhes serão enviados à moderação, que poderá lê-los.",
    );
    await user.click(screen.getByRole("radio", { name: "Outro motivo" }));

    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => {
      expect(screen.queryByText("Denunciar mensagem")).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Opções da mensagem" }),
    );
    expect(reportContent).not.toHaveBeenCalled();
  });

  it("keeps an open dialog mounted when the message is erased mid-flow", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<ReportResult>();
    reportContent.mockReturnValue(pending.promise);
    const { rerender } = render(
      <ReportContentAction
        subject={subject}
        messageId="m-1"
        evidence={messageEvidence}
        presentation="message-menu"
      />,
    );
    await openMessageDialog(user);
    await user.click(screen.getByRole("radio", { name: "Golpe ou spam" }));
    await user.click(screen.getByRole("button", { name: "Enviar denúncia" }));

    rerender(
      <ReportContentAction
        subject={subject}
        messageId="m-1"
        evidence={null}
        presentation="message-menu"
      />,
    );
    expect(screen.getByText(/texto da mensagem:/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enviando…" })).toBeInTheDocument();

    pending.resolve(success);
    await screen.findByText("Denúncia enviada");
  });

  it("hides the message menu when the message is not reportable", () => {
    render(
      <ReportContentAction
        subject={subject}
        messageId="m-1"
        evidence={null}
        presentation="message-menu"
      />,
    );
    expect(screen.queryByRole("button", { name: "Opções da mensagem" })).not.toBeInTheDocument();
  });

  it("discards unsubmitted consent when a message locks and does not reopen it when the message opens", async () => {
    const user = userEvent.setup();
    const message = (evidence: ReportMessageEvidence | null) => (
      <ReportContentAction subject={subject} messageId="m-1" evidence={evidence} presentation="message-menu" />
    );
    const { rerender } = render(message(messageEvidence));
    await openMessageDialog(user);
    await user.type(screen.getByLabelText("Detalhes (opcional)"), "rascunho");
    await user.click(screen.getByRole("radio", { name: "Outro motivo" }));

    rerender(message(null));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Opções da mensagem" })).not.toBeInTheDocument();

    rerender(message(messageEvidence));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Denunciar mensagem" })).not.toBeInTheDocument();
    expect(reportContent).not.toHaveBeenCalled();
    await openMessageDialog(user);
    expect(screen.getByLabelText("Detalhes (opcional)")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Enviar denúncia" })).toBeDisabled();
  });

  it("keeps the terminal erasure refusal visible even after losing the original message", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<ReportResult>();
    reportContent.mockReturnValueOnce(pending.promise);
    const message = (evidence: ReportMessageEvidence | null) => (
      <ReportContentAction subject={subject} messageId="m-1" evidence={evidence} presentation="message-menu" />
    );
    const { rerender } = render(message(messageEvidence));
    await openMessageDialog(user);
    await fillAndSubmit(user, "detalhes da denúncia");
    rerender(message(null));

    pending.reject(new RequestError("message_not_found"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Essa mensagem não está mais disponível.");
    expect(screen.queryByRole("button", { name: "Tentar enviar de novo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Enviar denúncia" })).not.toBeInTheDocument();
    expect(screen.queryByText(/texto da mensagem:/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Opções da mensagem" })).not.toBeInTheDocument();
    expect(reportContent).toHaveBeenCalledOnce();
  });

  it.each(["retained", "erased"])("keeps the frozen input across cancel and reopen with the original %s", async (original) => {
    const user = userEvent.setup();
    reportContent.mockRejectedValueOnce(new RequestError("report_delivery_failed"));
    const message = (evidence: ReportMessageEvidence | null) => (
      <ReportContentAction subject={subject} messageId="m-1" evidence={evidence} presentation="message-menu" />
    );
    const { rerender } = render(message(messageEvidence));
    await openMessageDialog(user);
    await fillAndSubmit(user, "primeira tentativa salva");
    await screen.findByRole("alert");

    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    if (original === "erased") rerender(message(null));

    await openMessageDialog(user);
    expect(screen.getByLabelText("Detalhes (opcional)")).toBeDisabled();
    expect(screen.getByLabelText("Detalhes (opcional)")).toHaveValue("primeira tentativa salva");
    expect(screen.getByRole("radio", { name: "Outro motivo" })).toBeChecked();
    expect(screen.getByText(/texto da mensagem:/).textContent).toBe(messageEvidence.text);
    expect(reportContent).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Tentar enviar de novo" }));
    await screen.findByText("Denúncia enviada");
    expect(reportContent).toHaveBeenCalledTimes(2);
    expect(reportContent).toHaveBeenLastCalledWith(reportContent.mock.calls[0]?.[0]);
  });
});
