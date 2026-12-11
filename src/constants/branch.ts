export const branchTypes = ["Head Office", "Branch", "Warehouse", "Remote"] as const;

/** Built-in values; admins may add their own, so any short label is accepted. */
export type BranchType = string;
