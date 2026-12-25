import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { INTRO_DEFAULT_SHARERS } from "@/account/domain/intro-demo-expense";
import type { StoryStep } from "./story-step";
import { TableStory } from "./table-story";

const seat = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });

function setup(step: StoryStep) {
  const onSettle = vi.fn();
  const onTakeOver = vi.fn();
  function Story({ at }: { at: StoryStep }) {
    const [sharers, setSharers] = useState(INTRO_DEFAULT_SHARERS);
    return (
      <TableStory
        step={at}
        active
        held={false}
        sharers={sharers}
        onShare={setSharers}
        onSettle={onSettle}
        onTakeOver={onTakeOver}
        onReplay={vi.fn()}
      />
    );
  }
  const { rerender } = render(<Story at={step} />);
  return { onSettle, onTakeOver, goTo: (next: StoryStep) => rerender(<Story at={next} />) };
}

describe("TableStory", () => {
  it("recounts the bill when a dish changes hands and holds the story", () => {
    const { onSettle, onTakeOver } = setup("pick");
    expect(seat("Você")).toHaveTextContent("33,99");
    expect(screen.getByRole("status")).toHaveTextContent("Somou R$ 122,98, igual à notinha");

    fireEvent.click(screen.getByRole("button", { name: "Guaraná, 7,00, Você" }));
    expect(screen.getByRole("button", { name: "Guaraná, de quem é?" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Falta dividir R$ 7,70 com o serviço");

    fireEvent.click(seat("Bia"));
    fireEvent.click(screen.getByRole("button", { name: "Guaraná, de quem é?" }));
    expect(seat("Você")).toHaveTextContent("26,29");
    expect(seat("Bia")).toHaveTextContent("55,00");
    expect(screen.getByRole("status")).toHaveTextContent("Somou R$ 122,98, igual à notinha");

    expect(onTakeOver).toHaveBeenCalled();
    expect(onSettle).not.toHaveBeenCalled();
  });

  it("charges in the Pix step what was picked in the step before", () => {
    const { goTo } = setup("pick");
    fireEvent.click(seat("Bia"));
    fireEvent.click(screen.getByRole("button", { name: "Guaraná, 7,00, Você" }));
    expect(seat("Você")).toHaveTextContent("30,14");

    goTo("settle");
    expect(screen.getByText("Você deve")).toBeInTheDocument();
    expect(screen.getAllByText("R$ 30,14").length).toBeGreaterThan(1);
  });

  it("never charges someone nothing", () => {
    const { goTo } = setup("pick");
    fireEvent.click(screen.getByRole("button", { name: /^Chopp/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Batata/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Guaraná/ }));
    fireEvent.click(seat("Bia"));
    fireEvent.click(screen.getByRole("button", { name: /^Guaraná/ }));
    expect(seat("Você")).toHaveTextContent("R$ 0,00");

    goTo("settle");
    expect(screen.queryByText("R$ 0,00")).not.toBeInTheDocument();
    expect(screen.getAllByText("R$ 33,99").length).toBeGreaterThan(1);
  });

  it("moves on only when the last thing in the step has landed", () => {
    const { onSettle } = setup("pick");
    const finish = (element: HTMLElement) => fireEvent(element, createEvent.animationEnd(element));

    finish(seat("Bia"));
    expect(onSettle).not.toHaveBeenCalled();
    finish(screen.getByRole("status"));
    expect(onSettle).toHaveBeenCalledTimes(1);
  });
});
