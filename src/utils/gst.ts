/**
 * Indian GST invoice rules shared by the invoice form (live totals) and the backend
 * (authoritative totals). Keep this file dependency-free: backend/src/utils/gst.ts is a copy.
 * All money is integer minor units (paise for INR).
 */

export const GST_RATES = [0, 5, 12, 18, 28] as const;
export const INVOICE_TYPES = ["Tax Invoice", "Proforma", "Bill of Supply"] as const;
export const INVOICE_STATUSES = ["Draft", "Sent", "Partially Paid", "Paid", "Overdue", "Cancelled"] as const;
export const PAYMENT_TERMS: Record<string, number> = { "Due on receipt": 0, "Net 7": 7, "Net 15": 15, "Net 30": 30, "Net 45": 45, "Net 60": 60 };
export const INVOICE_CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "AUD", "CAD", "JPY"] as const;
export const HIGH_VALUE_UNREGISTERED_PAISE = 50_000_00;

export const INDIAN_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
  "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
  "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
  "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
  "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa",
  "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands",
  "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory",
};

export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const HSN_PATTERN = /^\d{4,8}$/;

/** Accepts a state code ("27") or name ("maharashtra"); returns the 2-digit code. */
export function stateCodeOf(state?: string): string | undefined {
  const value = (state ?? "").trim();
  if (!value) return undefined;
  if (/^\d{1,2}$/.test(value)) {
    const code = value.padStart(2, "0");
    return INDIAN_STATES[code] ? code : undefined;
  }
  const lower = value.toLowerCase();
  return Object.keys(INDIAN_STATES).find((code) => INDIAN_STATES[code].toLowerCase() === lower);
}

export type GstLineInput = { quantity: number; ratePaise: number; discountPaise: number; gstRate: number };
export type GstLineTotals = { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; amountPaise: number };
export type GstTotals = {
  subtotalPaise: number; discountPaise: number; taxablePaise: number; cgstPaise: number; sgstPaise: number;
  igstPaise: number; shippingPaise: number; roundOffPaise: number; grandTotalPaise: number;
};

/** Intra-state (CGST+SGST) only when both states are known and equal, and the invoice is in INR. */
export function isIntraState(sellerState?: string, placeOfSupply?: string, currency = "INR") {
  const seller = stateCodeOf(sellerState);
  return currency === "INR" && Boolean(seller) && seller === stateCodeOf(placeOfSupply);
}

export function computeGst(input: {
  items: GstLineInput[];
  sellerState?: string;
  placeOfSupply?: string;
  shippingPaise?: number;
  currency?: string;
  /** Bill of Supply carries no GST. */
  invoiceType?: string;
}): { lines: GstLineTotals[]; totals: GstTotals; intraState: boolean } {
  const intraState = isIntraState(input.sellerState, input.placeOfSupply, input.currency);
  const noTax = input.invoiceType === "Bill of Supply";
  const totals: GstTotals = { subtotalPaise: 0, discountPaise: 0, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, shippingPaise: Math.max(0, Math.round(input.shippingPaise ?? 0)), roundOffPaise: 0, grandTotalPaise: 0 };
  const lines = input.items.map((item) => {
    const gross = Math.round((Number(item.quantity) || 0) * (Number(item.ratePaise) || 0));
    const discount = Math.min(gross, Math.max(0, Math.round(Number(item.discountPaise) || 0)));
    const taxable = gross - discount;
    const rate = noTax ? 0 : Number(item.gstRate) || 0;
    const half = intraState ? Math.round((taxable * rate) / 200) : 0;
    const igst = intraState ? 0 : Math.round((taxable * rate) / 100);
    totals.subtotalPaise += gross;
    totals.discountPaise += discount;
    totals.taxablePaise += taxable;
    totals.cgstPaise += half;
    totals.sgstPaise += half;
    totals.igstPaise += igst;
    return { taxablePaise: taxable, cgstPaise: half, sgstPaise: half, igstPaise: igst, amountPaise: taxable + half * 2 + igst };
  });
  const exact = totals.taxablePaise + totals.cgstPaise + totals.sgstPaise + totals.igstPaise + totals.shippingPaise;
  totals.grandTotalPaise = Math.round(exact / 100) * 100;
  totals.roundOffPaise = totals.grandTotalPaise - exact;
  return { lines, totals, intraState };
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number) {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function belowThousand(n: number) {
  const hundred = Math.floor(n / 100);
  const rest = n % 100;
  return [hundred ? `${ONES[hundred]} Hundred` : "", rest ? belowHundred(rest) : ""].filter(Boolean).join(" ");
}

/** Indian numbering: Crore, Lakh, Thousand, Hundred. */
export function numberToIndianWords(value: number): string {
  let n = Math.floor(Math.abs(value));
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  n %= 10_000_000;
  if (crore) parts.push(`${numberToIndianWords(crore)} Crore`);
  const lakh = Math.floor(n / 100_000);
  n %= 100_000;
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (n) parts.push(belowThousand(n));
  return parts.join(" ");
}

export function amountInWords(paise: number, currency = "INR"): string {
  const major = Math.floor(Math.abs(paise) / 100);
  const minor = Math.abs(paise) % 100;
  const [majorName, minorName] = currency === "INR" ? ["Rupees", "Paise"] : [currency, "Cents"];
  return `${majorName} ${numberToIndianWords(major)}${minor ? ` and ${numberToIndianWords(minor)} ${minorName}` : ""} Only`;
}

/** "2026-27" for any date from 1 Apr 2026 to 31 Mar 2027. */
export function financialYearOf(dateKey: string): string {
  const [year, month] = dateKey.split("-").map(Number);
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** INV/2026-27/0001 (16 chars); past 9999 it becomes INV/26-27/10000 so it never exceeds 16. */
export function formatInvoiceNumber(financialYear: string, sequence: number): string {
  return sequence <= 9999
    ? `INV/${financialYear}/${String(sequence).padStart(4, "0")}`
    : `INV/${financialYear.slice(2)}/${String(sequence).padStart(5, "0")}`;
}

export function addDays(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export type InvoiceValidationInput = {
  issueDate?: string;
  dueDate?: string;
  currency?: string;
  sellerState?: string;
  buyer: { customerId?: string; gstin?: string; billingAddress?: string; state?: string };
  placeOfSupply?: string;
  items: (GstLineInput & { name?: string; hsn?: string })[];
  shippingPaise?: number;
  invoiceType?: string;
};

/** Field errors keyed like "buyer.gstin" or "items.0.hsn". Empty object means valid. */
export function validateInvoice(input: InvoiceValidationInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!input.buyer.customerId) errors["buyer.customerId"] = "Select a customer.";
  if (!input.issueDate) errors.issueDate = "Issue date is required.";
  if (!input.dueDate) errors.dueDate = "Due date is required.";
  if (input.issueDate && input.dueDate && input.dueDate < input.issueDate) errors.dueDate = "Due date cannot be before the issue date.";
  if (input.items.length === 0) errors.items = "Add at least one item.";
  input.items.forEach((item, index) => {
    if (!item.name?.trim()) errors[`items.${index}.name`] = "Item name is required.";
    if (!(Number(item.quantity) > 0)) errors[`items.${index}.quantity`] = "Quantity must be more than 0.";
    if (!(Number(item.ratePaise) >= 0)) errors[`items.${index}.rate`] = "Rate cannot be negative.";
    if (Number(item.discountPaise) < 0) errors[`items.${index}.discount`] = "Discount cannot be negative.";
    else if (Number(item.discountPaise) > Math.round(Number(item.quantity) * Number(item.ratePaise))) errors[`items.${index}.discount`] = "Discount cannot exceed the line value.";
    if (!(GST_RATES as readonly number[]).includes(Number(item.gstRate))) errors[`items.${index}.gstRate`] = "GST must be 0, 5, 12, 18 or 28%.";
    if (!HSN_PATTERN.test(item.hsn ?? "")) errors[`items.${index}.hsn`] = "HSN/SAC must be 4 to 8 digits.";
  });
  const gstin = (input.buyer.gstin ?? "").trim().toUpperCase();
  if (gstin) {
    if (!GSTIN_PATTERN.test(gstin)) errors["buyer.gstin"] = "GSTIN must be 15 characters, e.g. 27ABCDE1234F1Z5.";
    else if (stateCodeOf(input.buyer.state) && gstin.slice(0, 2) !== stateCodeOf(input.buyer.state)) errors["buyer.gstin"] = `GSTIN starts with ${gstin.slice(0, 2)} but the customer's state code is ${stateCodeOf(input.buyer.state)}.`;
  } else {
    const { totals } = computeGst({ items: input.items, sellerState: input.sellerState, placeOfSupply: input.placeOfSupply, shippingPaise: input.shippingPaise, currency: input.currency, invoiceType: input.invoiceType });
    if (totals.taxablePaise >= HIGH_VALUE_UNREGISTERED_PAISE) {
      if (!input.buyer.billingAddress?.trim()) errors["buyer.billingAddress"] = "Address is required for unregistered customers at ₹50,000 or more.";
      if (!input.buyer.state?.trim()) errors["buyer.state"] = "State is required for unregistered customers at ₹50,000 or more.";
    }
  }
  if ((input.currency ?? "INR") === "INR" && input.buyer.state && !stateCodeOf(input.buyer.state)) errors["buyer.state"] = "Pick an Indian state.";
  return errors;
}

/** ₹1,00,000.00 style (Indian grouping for every currency). */
export function formatMinor(paise: number, currency = "INR"): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format((paise || 0) / 100);
}
