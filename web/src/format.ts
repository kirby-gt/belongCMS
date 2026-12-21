// Shared formatting and contact-link helpers.
// Date-only strings ("YYYY-MM-DD") are parsed as local calendar dates so they
// never shift to the previous day in negative UTC offsets (e.g. Guyana UTC-4).

export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function currentMonthISO(): string {
  return todayISO().slice(0, 7);
}

export function parseDateOnly(value: string): Date {
  const iso = value.slice(0, 10);
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function formatDateOnly(
  value: string | null | undefined,
  options: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" }
): string {
  if (!value) return "—";
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
    const d = parseDateOnly(value);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleDateString(undefined, options);
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, options);
}

export function formatCurrency(amount: number | string, currency = "GYD"): string {
  const n = typeof amount === "string" ? parseFloat(amount) : amount;
  if (!Number.isFinite(n)) return `${currency} 0`;
  const formatted = n.toLocaleString(undefined, {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return currency === "GYD" ? `G$ ${formatted}` : `${currency} ${formatted}`;
}

export function cleanPhoneDigits(phone: string): string {
  return phone.replace(/[^\d+]/g, "");
}

export function whatsappUrl(phone: string, message?: string): string | null {
  let digits = phone.replace(/\D/g, "");
  if (digits.length < 7) return null;
  // Local Guyana 7-digit number (e.g. 6001234) -> prepend 592
  if (digits.length === 7) digits = `592${digits}`;
  const query = message ? `?text=${encodeURIComponent(message)}` : "";
  return `https://wa.me/${digits}${query}`;
}
