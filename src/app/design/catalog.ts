import type { Example, ExampleSet } from "@/shared/ui/example";
import { buttonExamples } from "@/shared/ui/button.examples";
import { chipExamples } from "@/shared/ui/chip.examples";
import { choiceChipExamples } from "@/shared/ui/choice-chip.examples";
import { confirmationDialogExamples } from "@/shared/ui/confirmation-dialog.examples";
import { currencyInputExamples } from "@/shared/ui/currency-input.examples";
import { dateFieldExamples } from "@/shared/ui/date-field.examples";
import { dialogExamples } from "@/shared/ui/dialog.examples";
import { iconButtonExamples } from "@/shared/ui/icon-button.examples";
import { inputExamples } from "@/shared/ui/input.examples";
import { labelExamples } from "@/shared/ui/label.examples";
import { listRowExamples } from "@/shared/ui/list-row.examples";
import { pillButtonExamples } from "@/shared/ui/pill-button.examples";
import { optionGroupExamples } from "@/shared/ui/option-group.examples";
import { popoverExamples } from "@/shared/ui/popover.examples";
import { sectionCardExamples } from "@/shared/ui/section-card.examples";
import { segmentedControlExamples } from "@/shared/ui/segmented-control.examples";
import { selectFieldExamples } from "@/shared/ui/select-field.examples";
import { selectionMarkExamples } from "@/shared/ui/selection-mark.examples";
import { separatorExamples } from "@/shared/ui/separator.examples";
import { switchExamples } from "@/shared/ui/switch.examples";
import { amountChoiceExamples } from "@/shared/ui/amount-choice.examples";
import { amountHeroCardExamples } from "@/shared/ui/amount-hero-card.examples";
import { amountRulerExamples } from "@/shared/ui/amount-ruler.examples";
import { animatedCheckmarkExamples } from "@/shared/ui/animated-checkmark.examples";
import { archivedGroupBannerExamples } from "@/groups/ui/archived-group-banner.examples";
import { amountLineExamples } from "@/expenses/ui/amount-line.examples";
import { avatarStackExamples } from "@/people/ui/avatar-stack.examples";
import { billTotalsExamples } from "@/expenses/ui/bill-totals.examples";
import { celebrationExamples } from "@/shared/ui/celebration.examples";
import { dateTileExamples } from "@/shared/ui/date-tile.examples";
import { deleteBillDialogExamples } from "@/settlements/ui/pay/delete-bill-dialog.examples";
import { emptyStateExamples } from "@/shared/ui/empty-state.examples";
import { groupAvatarExamples } from "@/groups/ui/profile/group-avatar.examples";
import { groupPickListExamples } from "@/groups/ui/list/group-pick-list.examples";
import { guestAvatarExamples } from "@/people/ui/guest-avatar.examples";
import { guestCorrectionDialogExamples } from "@/settlements/ui/pay/guest-correction-dialog.examples";
import { heroChromeButtonExamples } from "@/shared/ui/hero-chrome-button.examples";
import { identityWatermarkExamples } from "@/shared/ui/identity-watermark.examples";
import { inviteAnswerExamples } from "@/shared/ui/invite-answer.examples";
import { inviteButtonExamples } from "@/shared/ui/invite-button.examples";
import { inviteScreenExamples } from "@/shared/ui/invite-screen.examples";
import { inviteUnavailableExamples } from "@/shared/ui/invite-unavailable.examples";
import { itemIconExamples } from "@/expenses/ui/item-icon.examples";
import { logoExamples } from "@/shared/ui/logo.examples";
import { miniatureExamples } from "@/shared/ui/miniature.examples";
import { moneyExamples } from "@/shared/ui/money.examples";
import { myPartExamples } from "@/shared/ui/my-part.examples";
import { computedAmountExamples } from "@/expenses/ui/division/computed-amount.examples";
import { groupPeopleExamples } from "@/expenses/ui/wizard/group-people.examples";
import { voiceReviewExamples } from "@/expenses/ui/voice/voice-review.examples";
import { personToggleExamples } from "@/expenses/ui/wizard/person-toggle.examples";
import { whoIsInExamples } from "@/expenses/ui/wizard/who-is-in.examples";
import { quantityPriceExamples } from "@/expenses/ui/quantity-price.examples";
import { quantityStepperExamples } from "@/expenses/ui/quantity-stepper.examples";
import { peopleRailExamples } from "@/rooms/ui/board/people-rail.examples";
import { pickListExamples } from "@/rooms/ui/board/pick-list.examples";
import { splitPanelExamples } from "@/rooms/ui/board/split-panel.examples";
import { roomGuideExamples } from "@/rooms/ui/guide/room-guide.examples";
import { roomNumberCardExamples } from "@/rooms/ui/share/room-number-card.examples";
import { numberKeysExamples } from "@/rooms/ui/number/number-keys.examples";
import { numberTilesExamples } from "@/rooms/ui/number/number-tiles.examples";
import { moneyReadStateExamples } from "@/groups/ui/money-read-state.examples";
import { nativeUpdateScreenExamples } from "@/shell/ui/frame/native-update-screen.examples";
import { nudgeRowExamples } from "@/shell/ui/home/nudge-row.examples";
import { notifyPanelExamples } from "@/notifications/ui/notify-panel.examples";
import { autosaveFieldExamples } from "@/shared/ui/autosave-field.examples";
import { installGuideExamples } from "@/shared/ui/install-guide.examples";
import { settingRowExamples } from "@/shared/ui/setting-row.examples";
import { billPaymentBlockExamples } from "@/settlements/ui/pay/bill-payment-block.examples";
import { pixPayFooterExamples } from "@/settlements/ui/pay/pix-pay-footer.examples";
import { pixKeyFormExamples } from "@/settlements/ui/pix-key/pix-key-form.examples";
import { openAppSettingsButtonExamples } from "@/shared/ui/open-app-settings-button.examples";
import { personLabelExamples } from "@/people/ui/person-label.examples";
import { personTileExamples } from "@/people/ui/person-tile.examples";
import { pullToRefreshIndicatorExamples } from "@/shared/ui/pull-to-refresh-indicator.examples";
import { qrCardExamples } from "@/shared/ui/qr-card.examples";
import { refreshButtonExamples } from "@/shared/ui/refresh-button.examples";
import { screenHeaderExamples } from "@/shared/ui/screen-header.examples";
import { sectionHeadingExamples } from "@/shared/ui/section-heading.examples";
import { sharePanelExamples } from "@/shared/ui/share-panel.examples";
import { skeletonExamples } from "@/shared/ui/skeleton.examples";
import { swipeTabsExamples } from "@/shared/ui/swipe-tabs.examples";
import { swipeableArchiveRowExamples } from "@/shared/ui/swipeable-archive-row.examples";
import { syncErrorStateExamples } from "@/shared/ui/sync-error-state.examples";
import { timelineCardExamples } from "@/conversations/ui/thread/timeline-card.examples";
import { unreadBadgeExamples } from "@/shared/ui/unread-badge.examples";
import { userAvatarExamples } from "@/people/ui/user-avatar.examples";
import { viewLayerExamples } from "@/shared/ui/view-layer.examples";
import { brandAboutExamples } from "@/shared/ui/brand-about.examples";
import { brandMarkExamples } from "@/shared/ui/brand-mark.examples";
import { qrCodeExamples } from "@/shared/ui/qr-code.examples";
import { screenHeaderSkeletonExamples } from "@/shared/ui/screen-header-skeleton.examples";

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
  amountLineExamples,
  amountRulerExamples,
  animatedCheckmarkExamples,
  archivedGroupBannerExamples,
  avatarStackExamples,
  billPaymentBlockExamples,
  billTotalsExamples,
  brandAboutExamples,
  brandMarkExamples,
  celebrationExamples,
  computedAmountExamples,
  dateTileExamples,
  deleteBillDialogExamples,
  emptyStateExamples,
  groupAvatarExamples,
  groupPeopleExamples,
  groupPickListExamples,
  guestAvatarExamples,
  guestCorrectionDialogExamples,
  heroChromeButtonExamples,
  identityWatermarkExamples,
  inviteAnswerExamples,
  inviteButtonExamples,
  inviteScreenExamples,
  inviteUnavailableExamples,
  itemIconExamples,
  logoExamples,
  miniatureExamples,
  moneyExamples,
  moneyReadStateExamples,
  myPartExamples,
  nativeUpdateScreenExamples,
  nudgeRowExamples,
  notifyPanelExamples,
  numberKeysExamples,
  numberTilesExamples,
  installGuideExamples,
  autosaveFieldExamples,
  settingRowExamples,
  pixKeyFormExamples,
  pixPayFooterExamples,
  openAppSettingsButtonExamples,
  peopleRailExamples,
  personLabelExamples,
  personTileExamples,
  personToggleExamples,
  pickListExamples,
  pullToRefreshIndicatorExamples,
  qrCardExamples,
  qrCodeExamples,
  quantityPriceExamples,
  quantityStepperExamples,
  refreshButtonExamples,
  roomGuideExamples,
  roomNumberCardExamples,
  screenHeaderExamples,
  screenHeaderSkeletonExamples,
  sectionHeadingExamples,
  sharePanelExamples,
  skeletonExamples,
  splitPanelExamples,
  swipeTabsExamples,
  swipeableArchiveRowExamples,
  syncErrorStateExamples,
  timelineCardExamples,
  unreadBadgeExamples,
  userAvatarExamples,
  viewLayerExamples,
  voiceReviewExamples,
  whoIsInExamples,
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
