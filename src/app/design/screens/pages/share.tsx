import SharePage from "@/app/app/share/page";
import { exampleComprovante, exampleOrder, shareSample } from "../sample/shared-images";
import type { RenderedScreen, Screens } from "../screen";

const path = "/app/share";

const CAIO_CENTS = 4_200;

const page = (search: string, prepare: () => void): RenderedScreen => ({
  path, search, shell: "app", prepare, render: () => <SharePage />,
});

export const screens: Screens = {
  filled: page("", () => shareSample(exampleComprovante(CAIO_CENTS))),
  empty: page("lost=1", () => undefined),
  loading: { path, shell: "opening" },
  order: page("", () => shareSample(exampleOrder())),
  several: page("images=3", () => shareSample(exampleOrder())),
  broken: page("", () => shareSample(new Blob(["not a picture"], { type: "image/heic" }))),
};
