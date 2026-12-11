import { model, Schema, type HydratedDocument, type Types } from "mongoose";
import { INVOICE_STATUSES } from "../utils/gst.js";

export const invoiceStatuses = INVOICE_STATUSES;
export type InvoiceStatus = (typeof invoiceStatuses)[number];

/** GST line. Money is integer paise; legacy invoices only have description/quantity/rate (rupees). */
export type InvoiceLineItem = {
  productId?: string;
  name?: string;
  description?: string;
  hsn?: string;
  quantity: number;
  unit?: string;
  rate?: number;
  ratePaise?: number;
  discountPaise?: number;
  gstRate?: number;
  taxablePaise?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  igstPaise?: number;
  amountPaise?: number;
};

export type InvoiceParty = {
  customerId?: string;
  name?: string;
  email?: string;
  phone?: string;
  gstin?: string;
  billingAddress?: string;
  shippingAddress?: string;
  address?: string;
  state?: string;
  stateCode?: string;
  logo?: string;
};

export type InvoicePayment = {
  amountPaise: number;
  date: string;
  method?: string;
  reference?: string;
  recordedBy?: Types.ObjectId;
  recordedAt: Date;
};

export type InvoiceTotals = {
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  shippingPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
};

export type Invoice = {
  organizationId: Types.ObjectId;
  /** "DRAFT-<id>" until generated; then INV/2026-27/0001, which never changes. */
  invoiceNo: string;
  invoiceType?: string;
  currency?: string;
  customer: string;
  email: string;
  issueDate: string;
  dueDate: string;
  paymentTerms?: string;
  seller?: InvoiceParty;
  buyer?: InvoiceParty;
  placeOfSupply?: string;
  reverseCharge?: boolean;
  items: InvoiceLineItem[];
  totals?: InvoiceTotals;
  amountInWords?: string;
  notes?: string;
  terms?: string;
  bankDetails?: string;
  upiId?: string;
  signatory?: string;
  payments?: InvoicePayment[];
  paidPaise?: number;
  /** Reserved for e-invoicing. */
  irn?: string;
  qrCode?: string;
  generatedAt?: Date;
  cancelledAt?: Date;
  cancelReason?: string;
  /** Rupee totals kept for the finance dashboard and older invoices. */
  subtotal: number;
  tax: number;
  total: number;
  status: InvoiceStatus;
  lastAction: string;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export type InvoiceDocument = HydratedDocument<Invoice>;

const text = (max: number) => ({ type: String, trim: true, maxlength: max });
const paise = { type: Number, default: 0 };

const invoiceLineItemSchema = new Schema<InvoiceLineItem>(
  {
    productId: text(40),
    name: text(200),
    description: text(200),
    hsn: text(8),
    quantity: { type: Number, required: true, min: 0 },
    unit: text(20),
    rate: { type: Number, min: 0 },
    ratePaise: { type: Number, min: 0 },
    discountPaise: paise,
    gstRate: { type: Number, min: 0, max: 28 },
    taxablePaise: paise,
    cgstPaise: paise,
    sgstPaise: paise,
    igstPaise: paise,
    amountPaise: paise,
  },
  { _id: false },
);

const partySchema = new Schema<InvoiceParty>(
  {
    customerId: text(40),
    name: text(200),
    email: text(180),
    phone: text(32),
    gstin: text(15),
    billingAddress: text(500),
    shippingAddress: text(500),
    address: text(500),
    state: text(60),
    stateCode: text(2),
    logo: { type: String, maxlength: 300_000 },
  },
  { _id: false },
);

const paymentSchema = new Schema<InvoicePayment>(
  {
    amountPaise: { type: Number, required: true, min: 1 },
    date: { type: String, required: true },
    method: text(40),
    reference: text(120),
    recordedBy: { type: Schema.Types.ObjectId, ref: "User" },
    recordedAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const totalsSchema = new Schema<InvoiceTotals>(
  {
    subtotalPaise: paise, discountPaise: paise, taxablePaise: paise, cgstPaise: paise, sgstPaise: paise,
    igstPaise: paise, shippingPaise: paise, roundOffPaise: paise, grandTotalPaise: paise,
  },
  { _id: false },
);

const invoiceSchema = new Schema<Invoice>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
    invoiceNo: { type: String, required: true, trim: true, maxlength: 40 },
    invoiceType: { type: String, maxlength: 40, default: "Tax Invoice" },
    currency: { type: String, trim: true, uppercase: true, maxlength: 3, default: "INR" },
    customer: { type: String, required: true, trim: true, maxlength: 200 },
    email: { type: String, trim: true, lowercase: true, maxlength: 180, default: "" },
    issueDate: { type: String, required: true },
    dueDate: { type: String, required: true },
    paymentTerms: text(40),
    seller: partySchema,
    buyer: partySchema,
    placeOfSupply: text(60),
    reverseCharge: { type: Boolean, default: false },
    items: { type: [invoiceLineItemSchema], default: [] },
    totals: totalsSchema,
    amountInWords: text(300),
    notes: text(2000),
    terms: text(2000),
    bankDetails: text(1000),
    upiId: text(120),
    signatory: text(120),
    payments: { type: [paymentSchema], default: [] },
    paidPaise: paise,
    irn: text(100),
    qrCode: { type: String, maxlength: 20_000 },
    generatedAt: Date,
    cancelledAt: Date,
    cancelReason: text(300),
    subtotal: { type: Number, required: true, min: 0 },
    tax: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },
    status: { type: String, enum: invoiceStatuses, default: "Draft", index: true },
    lastAction: { type: String, trim: true, maxlength: 200 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, versionKey: false },
);

invoiceSchema.index({ organizationId: 1, invoiceNo: 1 }, { unique: true });
invoiceSchema.index({ organizationId: 1, status: 1, createdAt: -1 });

export const InvoiceModel = model("Invoice", invoiceSchema);

/** One counter per organization and financial year; $inc keeps numbers unique under concurrency. */
const invoiceCounterSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true },
    financialYear: { type: String, required: true },
    sequence: { type: Number, default: 0 },
  },
  { versionKey: false },
);
invoiceCounterSchema.index({ organizationId: 1, financialYear: 1 }, { unique: true });

export const InvoiceCounterModel = model("InvoiceCounter", invoiceCounterSchema);
