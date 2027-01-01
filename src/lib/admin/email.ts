const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const isEmail = (value: string): boolean => EMAIL_RE.test(value) && value.length <= 254;

export const isEmailTaken = (error: { message?: string; code?: string }): boolean =>
  error.code === "email_exists" || /already (been )?registered|already exists/i.test(error.message ?? "");

/** A mobile number as people write it, or null when it is none. Same rule as accounts.contact_phone (migration 204). */
export function readPhone(raw: unknown): string | null {
  const phone = typeof raw === "string" ? raw.replace(/[-().]/g, " ").replace(/\s+/g, " ").trim() : "";
  return /^\+?[0-9][0-9 ]{5,19}$/.test(phone) ? phone : null;
}
