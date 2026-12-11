import { z } from "zod";

const phonePattern = /^[0-9+\-()\s]*$/;

export const optionalPhoneSchema = z.string().max(20).refine(
  (value) => phonePattern.test(value) && (!value || ((value.match(/\d/g) ?? []).length >= 10 && (value.match(/\d/g) ?? []).length <= 15)),
  "Phone must contain 10 to 15 digits and no letters",
).optional();

export const requiredPhoneSchema = optionalPhoneSchema.unwrap().refine((value) => Boolean(value), "Phone is required");

/** Mirrors shared/src/lib/validators.ts dateRange: start must not be after end. */
export function isDateRangeValid(start?: string | null, end?: string | null): boolean {
  return !start || !end || start <= end;
}

export const optionalCalendarDateSchema = z.string().refine(
  (value) => !value || (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value),
  "Use a valid date in YYYY-MM-DD format",
).optional();

export const requiredCalendarDateSchema = optionalCalendarDateSchema.unwrap().refine((value) => Boolean(value), "Date is required");
