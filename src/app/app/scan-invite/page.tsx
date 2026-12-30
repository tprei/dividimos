"use client";

import { Clipboard } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import toast from "react-hot-toast";
import { QrScannerView } from "@/expenses/ui/receipt/qr-scanner-view";
import { useStartExpenseWithPerson } from "@/expenses/ui/wizard/use-start-expense-with-person";
import { readClipboardText } from "@/shared/device/clipboard";
import { useHasCamera } from "@/shared/device/use-has-camera";
import { useQrScannerPreload } from "@/shared/device/use-qr-preload";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Input } from "@/shared/ui/input";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { parseClaimQrCode } from "@/groups/domain/claim-link";
import { parseRoomQrCode } from "@/rooms/domain/room-link";
import { parseGroupInviteQrCode, parseProfileQrCode } from "@/groups/domain/invite-link";
import { INVITE_TOKEN_RE } from "@/groups/domain/invite-link-key";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { findPersonByHandle } from "@/groups/application/find-person";
import { joinByLink } from "@/groups/application/join-by-link";
import type { Person } from "@/people/domain/person";
import { BrandMark } from "@/shared/ui/brand-mark";
import { ScannedPersonCard } from "./scanned-person-card";

export default function ScanInvitePage() {
  const router = useRouter();
  const start = useStartExpenseWithPerson();
  useQrScannerPreload();
  const hasCamera = useHasCamera();
  const [hint, setHint] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [scannedProfile, setScannedProfile] = useState<Person | null>(null);
  const [manualCode, setManualCode] = useState("");
  const [typing, setTyping] = useState(false);
  const codeInputRef = useRef<HTMLInputElement>(null);

  const handleDecode = useCallback(
    (data: string) => {
      const room = parseRoomQrCode(data);
      if (room) {
        setPaused(true);
        router.push(room.url);
        return;
      }

      const claim = parseClaimQrCode(data);
      if (claim) {
        setPaused(true);
        router.push(claim.url);
        return;
      }

      const invite = parseGroupInviteQrCode(data);
      if (invite) {
        const linkKey = invite.linkKey;
        if (linkKey === null) {
          setHint("Falta um pedaço do link. Peça o link completo a quem te convidou.");
          return;
        }
        setPaused(true);
        void (async () => {
          try {
            const ack = await joinByLink(invite.token, { linkKey });
            router.push(`/app/groups/${ack.groupId}`);
          } catch (error) {
            setHint(requestErrorMessage(error));
            setPaused(false);
          }
        })();
        return;
      }

      const profile = parseProfileQrCode(data);
      if (profile) {
        setPaused(true);
        void (async () => {
          try {
            const user = await findPersonByHandle(profile.handle);
            if (!user) {
              toast.error("Não achamos esse perfil.");
              setPaused(false);
              return;
            }
            // The sheet unmounts the focused input, so no blur fires to reset typing.
            setTyping(false);
            setScannedProfile(user);
          } catch (error) {
            toast.error(requestErrorMessage(error));
            setPaused(false);
          }
        })();
      }
      if (!profile) setHint("Esse código não é um convite do Dividimos.");
    },
    [router],
  );

  const dismissProfile = useCallback(() => {
    setScannedProfile(null);
    setPaused(false);
    setTyping(false);
  }, []);

  const showCamera = useCallback(() => {
    codeInputRef.current?.blur();
    setTyping(false);
  }, []);

  const openCode = (text: string) => {
    const code = text.trim();
    handleDecode(INVITE_TOKEN_RE.test(code) ? `/join/${code}` : code);
  };

  const pasteLink = async () => {
    const text = await readClipboardText();
    if (text === null) {
      setHint("Não deu pra ler o que você copiou. Cole direto no campo.");
      codeInputRef.current?.focus();
      return;
    }
    if (text.trim() === "") {
      setHint("Você ainda não copiou nenhum link.");
      return;
    }
    setManualCode(text.trim());
    openCode(text);
  };

  const typed = manualCode.trim() !== "";

  return (
    <div className="mx-auto max-w-lg pb-6">
      <ScreenHeader back title="Abrir convite" />

      <div className="px-4 pt-2">
        {scannedProfile ? (
          <ScannedPersonCard person={scannedProfile} start={start} onCancel={dismissProfile} />
        ) : (
          <>
            {hasCamera && (
              <QrScannerView onDecode={handleDecode} paused={paused} collapsed={typing} onExpand={showCamera} />
            )}
            {hint && (
              <p role="status" className="mt-3 text-center text-sm text-pretty text-muted-foreground">
                {hint}
              </p>
            )}
            {paused && !typing && (
              <p role="status" className="mt-3 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <BrandMark state="working" className="size-5" />
                Abrindo…
              </p>
            )}
            <form
              className={cn("space-y-3", (hasCamera || hint) && "mt-6 keyboard:mt-3")}
              onFocus={() => setTyping(true)}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setTyping(false);
              }}
              onSubmit={(event) => {
                event.preventDefault();
                openCode(manualCode);
              }}
            >
              <label htmlFor="invite-code" className="block text-sm font-semibold">
                Link ou código
              </label>
              <Input
                ref={codeInputRef}
                id="invite-code"
                value={manualCode}
                onChange={(event) => setManualCode(event.target.value)}
                placeholder="Convite do Dividimos"
                autoCapitalize="none"
                autoCorrect="off"
                enterKeyHint="go"
              />
              {/* Keeping focus in the field on press stops the camera from re-expanding under the finger before the click lands. */}
              <Button
                type={typed ? "submit" : "button"}
                variant={typed || !hasCamera ? "default" : "outline"}
                size="lg"
                className="w-full"
                disabled={paused}
                pending={paused && typed}
                pendingLabel="Abrindo…"
                onMouseDown={(event) => event.preventDefault()}
                onClick={typed ? undefined : () => void pasteLink()}
              >
                {!typed && <Clipboard aria-hidden="true" />}
                {typed ? "Abrir convite" : "Colar link"}
              </Button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
