export const holidayTypes = ["Public", "Optional", "Restricted", "Company"] as const;

/** Built-in values; admins may add their own, so any short label is accepted. */
export type HolidayType = string;
