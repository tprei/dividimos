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
