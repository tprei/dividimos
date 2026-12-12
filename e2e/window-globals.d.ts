// Window globals the e2e specs read or set: state carried across navigations
// (clipboard stubs, the pull-to-refresh marker) and the browser bundles that
// `browserBundle` injects.
import type * as AppCrypto from "./webkit-crypto/browser-crypto";

export {};

declare global {
  interface Window {
    __copiedText?: string;
    __sharedUrl?: string;
    __pullMarker?: string;
    dividimosSeedKeystore?: {
      seedAccount(userId: string, generation: number, bundle: string): Promise<void>;
    };
    dividimosAccountBundle?: () => Promise<string>;
    dividimosAppCrypto: typeof AppCrypto;
  }
}
