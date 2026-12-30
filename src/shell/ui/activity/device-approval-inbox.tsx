"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { NotificationsSheet, type NotificationsSheetProps } from "@/shell/ui/activity/notifications-sheet";
import {
  approveDevice,
  challengeDeviceApproval,
  declineDeviceApproval,
  dismissDeviceApproval,
  verifiedDeviceApprovalCode,
} from "@/keys/application/approve-device";
import { type DeviceApprovalRow } from "@/keys/infrastructure/device-approval-rpc";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useKeyStore } from "@/keys/application/keys-store";
import { DeviceApprovalDialog } from "@/keys/ui/approval/device-approval-dialog";
import { currentSession, type Session } from "@/shared/backend/session";

type Selection = { row: DeviceApprovalRow; session: Session };

export function DeviceApprovalInbox(props: Omit<NotificationsSheetProps, "onOpenApproval">) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Selection | null>(null);
  const [verified, setVerified] = useState<{ owner: Selection; row: DeviceApprovalRow; code: string } | null>(null);
  const active = useRef<Selection | null>(null);
  const approving = useRef<Selection | null>(null);
  const row = useKeyStore((state) => state.deviceApprovalRequests.find((item) => item.id === selection?.row.id));
  const live = open && row !== undefined && selection !== null && selection.session.isCurrent();

  useEffect(
    () => () => {
      active.current = null;
      approving.current = null;
    },
    [],
  );
  const close = useCallback((owner: Selection) => {
    if (active.current !== owner || !owner.session.isCurrent()) return;
    active.current = null;
    setOpen(false);
  }, []);
  const report = useCallback(
    (error: unknown, owner: Selection) => {
      if (active.current !== owner || !owner.session.isCurrent()) return;
      close(owner);
      if (error instanceof RequestError && error.code === "invalid_wire") {
        dismissDeviceApproval(owner.row.id);
        toast.error("Não deu pra conferir o código. Peça uma nova aprovação.");
      } else {
        toast.error(requestErrorMessage(error));
      }
    },
    [close],
  );

  useEffect(() => {
    if (!live || !selection || !row) return;
    let disposed = false;
    void verifiedDeviceApprovalCode(row)
      .then((code) => {
        if (code && !disposed && active.current === selection && selection.session.isCurrent()) {
          setVerified({ owner: selection, row, code });
        }
      })
      .catch((error: unknown) => {
        if (!disposed) report(error, selection);
      });
    return () => {
      disposed = true;
    };
  }, [live, row, report, selection]);

  const openApproval = (candidate: DeviceApprovalRow) => {
    const owner = { row: candidate, session: currentSession() };
    active.current = owner;
    props.onOpenChange(false);
    setSelection(owner);
    setOpen(true);
    void challengeDeviceApproval(candidate).catch((error: unknown) => report(error, owner));
  };
  const code = live && verified && verified.owner === selection && verified.row === row ? verified.code : null;
  return (
    <>
      <NotificationsSheet {...props} onOpenApproval={openApproval} />
      {selection && (
        <DeviceApprovalDialog
          key={selection.row.id}
          open={live}
          code={code}
          busy={busy === selection}
          deviceLabel={selection.row.deviceLabel}
          requestedAt={selection.row.createdAt}
          returnFocus={props.anchor}
          onOpenChange={(next) => {
            if (!next) close(selection);
          }}
          onDecline={() => {
            if (!live || active.current !== selection || approving.current === selection) return;
            approving.current = selection;
            setBusy(selection);
            void declineDeviceApproval(selection.row)
              .then(() => close(selection))
              .catch((error: unknown) => report(error, selection))
              .finally(() => {
                if (approving.current !== selection) return;
                approving.current = null;
                if (selection.session.isCurrent()) setBusy(null);
              });
          }}
          onApprove={() => {
            if (!row || code === null || active.current !== selection || approving.current === selection) return;
            approving.current = selection;
            setBusy(selection);
            void approveDevice(row)
              .then(() => close(selection))
              .catch((error: unknown) => report(error, selection))
              .finally(() => {
                if (approving.current !== selection) return;
                approving.current = null;
                if (selection.session.isCurrent()) setBusy(null);
              });
          }}
        />
      )}
    </>
  );
}
