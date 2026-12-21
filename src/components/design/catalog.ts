import type { Example, ExampleSet } from "./example";
import { buttonExamples } from "@/components/ui/button.examples";
import { chipExamples } from "@/components/ui/chip.examples";
import { choiceChipExamples } from "@/components/ui/choice-chip.examples";
import { confirmationDialogExamples } from "@/components/ui/confirmation-dialog.examples";
import { currencyInputExamples } from "@/components/ui/currency-input.examples";
import { dateFieldExamples } from "@/components/ui/date-field.examples";
import { dialogExamples } from "@/components/ui/dialog.examples";
import { iconButtonExamples } from "@/components/ui/icon-button.examples";
import { inputExamples } from "@/components/ui/input.examples";
import { labelExamples } from "@/components/ui/label.examples";
import { listRowExamples } from "@/components/ui/list-row.examples";
import { pillButtonExamples } from "@/components/ui/pill-button.examples";
import { popoverExamples } from "@/components/ui/popover.examples";
import { sectionCardExamples } from "@/components/ui/section-card.examples";
import { segmentedControlExamples } from "@/components/ui/segmented-control.examples";
import { selectFieldExamples } from "@/components/ui/select-field.examples";
import { selectionMarkExamples } from "@/components/ui/selection-mark.examples";
import { separatorExamples } from "@/components/ui/separator.examples";
import { switchExamples } from "@/components/ui/switch.examples";
import { animatedCheckmarkExamples } from "@/components/shared/animated-checkmark.examples";
import { avatarStackExamples } from "@/components/shared/avatar-stack.examples";
import { groupAvatarExamples } from "@/components/shared/group-avatar.examples";
import { guestAvatarExamples } from "@/components/shared/guest-avatar.examples";
import { itemIconExamples } from "@/components/shared/item-icon.examples";
import { logoExamples } from "@/components/shared/logo.examples";
import { moneyExamples } from "@/components/shared/money.examples";
import { personLabelExamples } from "@/components/shared/person-label.examples";
import { qrCanvasExamples } from "@/components/shared/qr-canvas.examples";
import { unreadBadgeExamples } from "@/components/shared/unread-badge.examples";
import { userAvatarExamples } from "@/components/shared/user-avatar.examples";

export const CATALOG: readonly ExampleSet[] = [
  buttonExamples,
  chipExamples,
  choiceChipExamples,
  confirmationDialogExamples,
  currencyInputExamples,
  dateFieldExamples,
  dialogExamples,
  iconButtonExamples,
  inputExamples,
  labelExamples,
  listRowExamples,
  pillButtonExamples,
  popoverExamples,
  sectionCardExamples,
  segmentedControlExamples,
  selectFieldExamples,
  selectionMarkExamples,
  separatorExamples,
  switchExamples,
  animatedCheckmarkExamples,
  avatarStackExamples,
  groupAvatarExamples,
  guestAvatarExamples,
  itemIconExamples,
  logoExamples,
  moneyExamples,
  personLabelExamples,
  qrCanvasExamples,
  unreadBadgeExamples,
  userAvatarExamples,
];

export interface FoundExample {
  set: ExampleSet;
  example: Example;
}

export function findExample(ref: string): FoundExample | null {
  for (const set of CATALOG) {
    for (const example of set.examples) {
      if (`${set.slug}/${example.id}` === ref) return { set, example };
    }
  }
  return null;
}
