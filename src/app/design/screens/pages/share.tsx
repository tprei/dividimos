import SharePage from "@/app/app/share/page";
import { GroupRegisterPaymentSheet } from "@/settlements/ui/pay/group-register-payment-sheet";
import { groupsState } from "../sample/groups";
import { caio, marina } from "../sample/people";
import { exampleComprovante, exampleOrder, shareSample } from "../sample/shared-images";
import type { RenderedScreen, Screens } from "../screen";
import { Tapped } from "../tapped";

const path = "/app/share";
const nothing = () => undefined;

const CAIO_CENTS = 4_200;
const NINA_CENTS = 8_000;

const sent = () => shareSample(exampleComprovante(CAIO_CENTS));
const received = () => shareSample(exampleComprovante(NINA_CENTS));
const page = (search: string, prepare: () => void): RenderedScreen => ({
  path,
  search,
  shell: "app",
  prepare,
  render: () => <SharePage />,
});
const CAIO = [/Caio Nunes/];
const NINA = [/Nina Teles/];
const tapped = (search: string, prepare: () => void, buttons: readonly RegExp[]): RenderedScreen => ({
  ...page(search, prepare),
  render: () => (
    <Tapped buttons={buttons}>
      <SharePage />
    </Tapped>
  ),
});

export const screens: Screens = {
  filled: page("", sent),
  empty: page("lost=1", nothing),
  loading: { path, shell: "opening" },
  order: page("", () => shareSample(exampleOrder())),
  several: page("images=3", () => shareSample(exampleOrder())),
  broken: page("", () => shareSample(new Blob(["not a picture"], { type: "image/heic" }))),
  paid: page("pix=pay", sent),
  received: page("pix=collect", received),
  "someone-else": page("pix=pay&who=other", sent),
  settled: { ...page("pix=pay", sent), state: groupsState() },
  "check-paid": tapped("pix=pay", sent, CAIO),
  "check-received": tapped("pix=collect", received, NINA),
  registered: {
    ...page("pix=pay", sent),
    render: () => (
      <>
        <SharePage />
        <GroupRegisterPaymentSheet
          groupId="truco"
          currentUser={marina}
          counterparties={[{ ...caio, owedByMeCents: 0, owedToMeCents: 0 }]}
          proof={{ url: "", me: marina }}
          registeredCents={CAIO_CENTS}
          onConfirm={nothing}
          onDismiss={nothing}
          onLeavePending={nothing}
        />
      </>
    ),
  },
};
