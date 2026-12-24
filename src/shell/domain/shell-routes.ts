export const WIZARD_PREFIX = "/app/bill/new";

export function isWizardRoute(pathname: string): boolean {
  return pathname.startsWith(WIZARD_PREFIX);
}

export function isNavBarHidden(pathname: string, keyboardOpen: boolean): boolean {
  return keyboardOpen || isWizardRoute(pathname);
}

/** Routes where a top-edge pull means "reload this list". */
const PULL_TO_REFRESH_PATHS: Record<string, true> = {
  "/app": true,
  "/app/groups": true,
  "/app/conversations": true,
  "/app/bills": true,
  "/app/charges": true,
  "/app/activity": true,
};

export function allowsPullToRefresh(pathname: string): boolean {
  return PULL_TO_REFRESH_PATHS[pathname] === true;
}
