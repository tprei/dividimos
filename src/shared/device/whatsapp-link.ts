/**
 * Builds a WhatsApp deep link for a specific phone number.
 * If no phone is provided, opens WhatsApp's contact chooser.
 */
export function buildWhatsAppLink(message: string, phone?: string): string {
  const encoded = encodeURIComponent(message);
  if (phone) {
    return `https://wa.me/${phone}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}

export function buildNativeWhatsAppLink(message: string, phone?: string): string {
  const text = encodeURIComponent(message);
  const digits = phone?.replace(/\D/g, "") ?? "";
  return digits ? `whatsapp://send?phone=${digits}&text=${text}` : `whatsapp://send?text=${text}`;
}

/** Opens WhatsApp, at a contact's chat when given a phone, never with a message: this URL is an HTTP request. */
export function buildWhatsAppOpenUrl(phone?: string): string {
  return `https://wa.me/${phone?.replace(/\D/g, "") ?? ""}`;
}
