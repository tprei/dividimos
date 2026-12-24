const MAX_LABEL_LENGTH = 60;

// Short PT-BR label for the device list; pass the user agent explicitly so
// tests never depend on a global browser object.
export function deviceLabel(userAgent: string): string {
  let label = "Navegador";
  if (/iPhone|iPad|iPod/.test(userAgent)) label = "iPhone";
  else if (userAgent.includes("Android")) label = "Android";
  else if (userAgent.includes("Macintosh") && userAgent.includes("Chrome")) label = "Chrome no Mac";
  return label.slice(0, MAX_LABEL_LENGTH);
}
