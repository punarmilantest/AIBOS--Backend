export const businessTypes = [
  "Private Limited",
  "Public Limited",
  "LLP",
  "Partnership",
  "Sole Proprietorship",
  "Non-Profit",
  "Government",
  "Other",
] as const;

/** Built-in values; admins may add their own, so any short label is accepted. */
export type BusinessType = string;

export const organizationScope = "default";
