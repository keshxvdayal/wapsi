/**
 * Normalise a phone number to E.164. Bare 10-digit Indian mobiles get +91.
 * Returns null when the input can't be a valid number, so callers must handle it.
 */
export function toE164(input: string, defaultCountryCode = "+91"): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  const hasPlus = trimmed.startsWith("+");
  let digits = trimmed.replace(/[^\d]/g, "");
  if (!digits) return null;
  if (hasPlus) return validE164(`+${digits}`);
  if (digits.startsWith("00")) return validE164(`+${digits.slice(2)}`);
  const cc = defaultCountryCode.replace("+", "");
  if (cc === "91") {
    if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
    if (digits.length === 12 && digits.startsWith("91")) return validIndian(`+${digits}`);
    if (digits.length === 10) return validIndian(`+91${digits}`);
    return null;
  }
  return validE164(`+${cc}${digits}`);
}

function validE164(s: string): string | null {
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
}

function validIndian(s: string): string | null {
  // Indian mobiles start with 6–9 after +91
  return /^\+91[6-9]\d{9}$/.test(s) ? s : null;
}

/** +91 98765 43210 → +91 ●●●●● ●3210 for display in staff screens and logs */
export function maskPhone(e164: string): string {
  const last4 = e164.slice(-4);
  const cc = e164.startsWith("+91") ? "+91" : e164.slice(0, 3);
  return `${cc} ●●●●● ●${last4}`;
}
