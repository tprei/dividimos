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
import { optionGroupExamples } from "@/components/ui/option-group.examples";
import { popoverExamples } from "@/components/ui/popover.examples";
import { sectionCardExamples } from "@/components/ui/section-card.examples";
import { segmentedControlExamples } from "@/components/ui/segmented-control.examples";
import { selectFieldExamples } from "@/components/ui/select-field.examples";
import { selectionMarkExamples } from "@/components/ui/selection-mark.examples";
import { separatorExamples } from "@/components/ui/separator.examples";
import { switchExamples } from "@/components/ui/switch.examples";
import { amountChoiceExamples } from "@/components/shared/amount-choice.examples";
import { amountHeroCardExamples } from "@/components/shared/amount-hero-card.examples";
import { amountRulerExamples } from "@/components/shared/amount-ruler.examples";
import { animatedCheckmarkExamples } from "@/components/shared/animated-checkmark.examples";
import { archivedGroupBannerExamples } from "@/components/shared/archived-group-banner.examples";
import { avatarStackExamples } from "@/components/shared/avatar-stack.examples";
import { celebrationExamples } from "@/components/shared/celebration.examples";
import { dateTileExamples } from "@/components/shared/date-tile.examples";
import { emptyStateExamples } from "@/components/shared/empty-state.examples";
import { groupAvatarExamples } from "@/components/shared/group-avatar.examples";
import { guestAvatarExamples } from "@/components/shared/guest-avatar.examples";
import { heroChromeButtonExamples } from "@/components/shared/hero-chrome-button.examples";
import { identityWatermarkExamples } from "@/components/shared/identity-watermark.examples";
import { itemIconExamples } from "@/components/shared/item-icon.examples";
import { logoExamples } from "@/components/shared/logo.examples";
import { miniatureExamples } from "@/components/shared/miniature.examples";
import { moneyExamples } from "@/components/shared/money.examples";
import { myPartExamples } from "@/components/shared/my-part.examples";
import { computedAmountExamples } from "@/components/shared/computed-amount.examples";
import { splitModeTagExamples } from "@/components/shared/split-mode-tag.examples";
import { moneyReadStateExamples } from "@/components/shared/money-read-state.examples";
import { nativeUpdateScreenExamples } from "@/components/shared/native-update-screen.examples";
import { nudgeRowExamples } from "@/components/shared/nudge-row.examples";
import { openAppSettingsButtonExamples } from "@/components/shared/open-app-settings-button.examples";
import { personLabelExamples } from "@/components/shared/person-label.examples";
import { pullToRefreshIndicatorExamples } from "@/components/shared/pull-to-refresh-indicator.examples";
import { qrCanvasExamples } from "@/components/shared/qr-canvas.examples";
import { qrCardExamples } from "@/components/shared/qr-card.examples";
import { refreshButtonExamples } from "@/components/shared/refresh-button.examples";
import { screenHeaderExamples } from "@/components/shared/screen-header.examples";
import { scrollHintExamples } from "@/components/shared/scroll-hint.examples";
import { sectionHeadingExamples } from "@/components/shared/section-heading.examples";
import { skeletonExamples } from "@/components/shared/skeleton.examples";
import { swipeableArchiveRowExamples } from "@/components/shared/swipeable-archive-row.examples";
import { syncErrorStateExamples } from "@/components/shared/sync-error-state.examples";
import { unreadBadgeExamples } from "@/components/shared/unread-badge.examples";
import { userAvatarExamples } from "@/components/shared/user-avatar.examples";
import { viewLayerExamples } from "@/components/shared/view-layer.examples";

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
  optionGroupExamples,
  pillButtonExamples,
  popoverExamples,
  sectionCardExamples,
  segmentedControlExamples,
  selectFieldExamples,
  selectionMarkExamples,
  separatorExamples,
  switchExamples,
  amountChoiceExamples,
  amountHeroCardExamples,
  amountRulerExamples,
  animatedCheckmarkExamples,
  archivedGroupBannerExamples,
  avatarStackExamples,
  celebrationExamples,
  computedAmountExamples,
  dateTileExamples,
  emptyStateExamples,
  groupAvatarExamples,
  guestAvatarExamples,
  heroChromeButtonExamples,
  identityWatermarkExamples,
  itemIconExamples,
  logoExamples,
  miniatureExamples,
  moneyExamples,
  moneyReadStateExamples,
  myPartExamples,
  nativeUpdateScreenExamples,
  nudgeRowExamples,
  openAppSettingsButtonExamples,
  personLabelExamples,
  pullToRefreshIndicatorExamples,
  qrCanvasExamples,
  qrCardExamples,
  refreshButtonExamples,
  screenHeaderExamples,
  scrollHintExamples,
  sectionHeadingExamples,
  skeletonExamples,
  splitModeTagExamples,
  swipeableArchiveRowExamples,
  syncErrorStateExamples,
  unreadBadgeExamples,
  userAvatarExamples,
  viewLayerExamples,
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
