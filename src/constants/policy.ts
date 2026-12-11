export const policyCategories = [
  "HR",
  "IT",
  "Finance",
  "Compliance",
  "Conduct",
  "Leave",
  "Security",
  "General",
] as const;

export const policyStatuses = ["Draft", "Published", "Archived"] as const;

/** Built-in values; admins may add their own, so any short label is accepted. */
export type PolicyCategory = string;
export type PolicyStatus = (typeof policyStatuses)[number];
