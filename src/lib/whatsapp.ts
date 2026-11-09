/** Builds a wa.me link. Returns null for anything that is not a plausible international number. */
export function whatsappUrl(number: string, message: string): string | null {
  const digits = number.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
