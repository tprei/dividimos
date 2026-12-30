export const WIZARD_PREFIX = "/app/bill/new";

export function isWizardRoute(pathname: string): boolean {
  return pathname.startsWith(WIZARD_PREFIX);
}

/** The screen asks for one thing and has its own way out, so the tabs and the bell stay away. */
export function takesWholeScreen(pathname: string): boolean {
  return isWizardRoute(pathname) || pathname === "/app/share";
}

export function isNavBarHidden(pathname: string, keyboardOpen: boolean): boolean {
  return keyboardOpen || takesWholeScreen(pathname);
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

const INSTALL_PATHS: Record<string, true> = {
  "/app": true,
  "/app/conversations": true,
  "/app/groups": true,
  "/app/profile": true,
  "/app/settings": true,
};

export function offersInstall(pathname: string): boolean {
  return INSTALL_PATHS[pathname] === true;
}

export function allowsPullToRefresh(pathname: string): boolean {
  return PULL_TO_REFRESH_PATHS[pathname] === true;
}
