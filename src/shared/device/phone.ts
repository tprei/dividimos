/** Whether this is a phone, in the browser or in the installed app. An iPad calls itself a Mac, so it is not one here. */
export function isPhone(): boolean {
  return /Android|iPhone|iPod/.test(navigator.userAgent);
}
