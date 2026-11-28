import { updatePixKey } from "@/app/app/profile/actions";
import type { PixVaultV1 } from "@/lib/e2ee/pix-vault";
import { LedgerError, type LedgerErrorCode } from "@/lib/sync/errors";
import { useAppStore, type AppState } from "@/stores/app-store";
import type { Me, OwnPixStatus } from "@/types/ledger";

const LOADING: OwnPixStatus = { kind: "loading" };

let derived: { me: Me; status: OwnPixStatus } | null = null;

/** The profile row holds this binding in plaintext; the status is memoized per `me` so selectors stay referentially stable. */
export function selectPlaintextOwnPix(state: AppState): OwnPixStatus {
  const { me } = state;
  if (me === null) return LOADING;
  if (derived?.me === me) return derived.status;
  const status: OwnPixStatus = me.pixKeyHint
    ? { kind: "ready", type: me.pixKeyType ?? "email", hint: me.pixKeyHint }
    : { kind: "missing" };
  derived = { me, status };
  return status;
}

export async function savePlaintextProfilePix(expectedUserId: string, pix: PixVaultV1): Promise<void> {
  const formData = new FormData();
  formData.set("pixKey", pix.key);
  formData.set("pixKeyType", pix.type);
  const result = await updatePixKey(expectedUserId, formData);
  if ("error" in result) throw new LedgerError(refusalCode(result.error));
  useAppStore.getState().patch((state) => ({
    me: state.me?.id === expectedUserId
      ? { ...state.me, pixKeyType: result.pixKeyType, pixKeyHint: result.pixKeyHint }
      : state.me,
  }));
}

function refusalCode(error: string): LedgerErrorCode {
  if (error === "Sessao expirada") return "unauthenticated";
  if (error === "Dados incompletos" || error.startsWith("Chave Pix invalida")) return "invalid_argument";
  return "unknown";
}
