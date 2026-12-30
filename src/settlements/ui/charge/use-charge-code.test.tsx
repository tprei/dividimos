import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { formatBRL } from "@/shared/kernel/cents";
import { useChargeCode } from "./use-charge-code";

const CODE =
  "00020126360014br.gov.bcb.pix0114+55119999988885204000053039865406084.345802BR5903Ana6009SAO PAULO62070503***6304ABCD";

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["Jantar", `Jantar: ${formatBRL(8434)} no Pix copia e cola:`],
  ["", `${formatBRL(8434)} no Pix copia e cola:`],
])(
  "shares the Pix code last and alone, so copying it brings nothing else along (description %j)",
  async (description, intro) => {
    const share = vi.fn<(data: ShareData) => Promise<void>>(async () => {});
    vi.stubGlobal("navigator", { ...navigator, share });
    const { result } = renderHook(() => useChargeCode({ amountCents: 8434, description }));
    act(() => result.current.setCode(CODE));

    await act(() => result.current.share());

    expect(share).toHaveBeenCalledExactlyOnceWith({ title: "Cobrança Pix", text: `${intro}\n\n${CODE}` });
  },
);
