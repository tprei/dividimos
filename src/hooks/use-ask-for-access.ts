import { useCallback } from "react";
import toast from "react-hot-toast";
import { copyText } from "@/lib/platform/clipboard";
import { shareLink } from "@/lib/platform/share";

const ASK_TEXT = "Abre o Dividimos pra mim? Assim eu volto a ver as nossas contas.";

export function useAskForAccess(): () => void {
  return useCallback(() => {
    const url = window.location.origin;
    void shareLink({ text: ASK_TEXT, url }).then(async (outcome) => {
      if (outcome !== "unsupported") return;
      if (await copyText(`${ASK_TEXT}\n${url}`)) toast.success("Mensagem copiada");
      else toast.error("Não deu para copiar a mensagem.");
    });
  }, []);
}
