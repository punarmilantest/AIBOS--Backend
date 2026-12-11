import { financePaymentService } from "./finance-payment.service.js";
import { financeTransactionService } from "./finance-transaction.service.js";
import { Types } from "mongoose";
import { InvoiceCounterModel, InvoiceModel, type Invoice, type InvoiceStatus } from "../models/finance-invoice.model.js";
import { CustomerModel } from "../models/crm.model.js";
import { ProductModel } from "../models/product.model.js";
import { financeInvoiceRepository } from "../repositories/finance-invoice.repository.js";
import { organizationRepository } from "../repositories/organization.repository.js";
import { resolveOrganizationId } from "./finance-transaction.service.js";
import { auditLogService } from "./audit-log.service.js";
import { emailService } from "./email.service.js";
import { renderInvoiceHtml } from "./invoice-document.js";
import { AppError } from "../utils/app-error.js";
import { amountInWords, computeGst, financialYearOf, formatInvoiceNumber, formatMinor, stateCodeOf, INDIAN_STATES } from "../utils/gst.js";
import {
  invoiceRuleErrors,
  type InvoiceInput,
  type ListInvoicesQuery,
  type RecordPaymentInput,
} from "../validation/finance-invoice.validation.js";

type Actor = { id?: string; role?: string };

const todayKey = () => new Date().toISOString().slice(0, 10);
const grandOf = (invoice: Pick<Invoice, "totals" | "total">) => invoice.totals?.grandTotalPaise ?? Math.round((invoice.total ?? 0) * 100);

/** Paid / Partially Paid / Overdue follow from payments and the due date; Draft and Cancelled never change on their own. */
function derivedStatus(invoice: Pick<Invoice, "status" | "totals" | "total" | "paidPaise" | "dueDate">): InvoiceStatus {
  if (invoice.status === "Draft" || invoice.status === "Cancelled") return invoice.status;
  const paid = invoice.paidPaise ?? 0;
  if (paid >= grandOf(invoice) && grandOf(invoice) > 0) return "Paid";
  if (invoice.dueDate && invoice.dueDate < todayKey()) return "Overdue";
  return paid > 0 ? "Partially Paid" : "Sent";
}

async function audit(actor: Actor, action: string, invoice: { _id: unknown; invoiceNo: string }, metadata: Record<string, unknown> = {}) {
  await auditLogService
    .record({
      actorUserId: actor.id,
      actorRole: actor.role,
      category: "crud",
      method: "POST",
      path: `/finance/invoices/${String(invoice._id)}/${action}`,
      resourceType: "invoice",
      resourceId: String(invoice._id),
      statusCode: 200,
      success: true,
      metadata: { action, invoiceNo: invoice.invoiceNo, ...metadata },
    })
    .catch(() => undefined);
}

export async function sellerDetails() {
  const org = await organizationRepository.getOrCreateDefault();
  const address = [org.addressLine1, org.addressLine2, [org.city, org.state, org.pincode].filter(Boolean).join(", ")].filter(Boolean).join("\n");
  const stateCode = stateCodeOf(org.state);
  return {
    organizationId: org._id as Types.ObjectId,
    seller: { name: org.legalName || org.name, address, gstin: org.gstin ?? "", state: stateCode ? INDIAN_STATES[stateCode] : (org.state ?? ""), stateCode: stateCode ?? "", logo: org.logo ?? "", email: org.email ?? "", phone: org.phone ?? "" },
  };
}

/** Recomputes every amount on the server; the form's live totals are only a preview. */
async function buildInvoice(input: InvoiceInput, generating: boolean) {
  const { organizationId, seller: orgSeller } = await sellerDetails();
  const custom = Object.fromEntries(Object.entries(input.seller ?? {}).filter(([, value]) => value)) as Partial<typeof orgSeller>;
  const sellerCode = stateCodeOf(custom.state);
  const seller = { ...orgSeller, ...custom, ...(custom.state ? { state: sellerCode ? INDIAN_STATES[sellerCode] : custom.state, stateCode: sellerCode ?? "" } : {}) };
  if (input.buyer.customerId) {
    if (!Types.ObjectId.isValid(input.buyer.customerId) || !(await CustomerModel.exists({ _id: input.buyer.customerId }))) {
      throw new AppError("The selected customer no longer exists.", 422);
    }
  }
  const placeOfSupply = input.placeOfSupply || input.buyer.state;
  if (generating) {
    const errors = invoiceRuleErrors({ ...input, placeOfSupply }, seller.state);
    if (Object.keys(errors).length) throw new AppError(`Invoice is not valid: ${Object.values(errors).join(" ")}`, 422);
  }
  const { lines, totals } = computeGst({ items: input.items, sellerState: seller.state, placeOfSupply, shippingPaise: input.shippingPaise, currency: input.currency, invoiceType: input.invoiceType });
  const buyerCode = stateCodeOf(input.buyer.state);
  return {
    organizationId,
    data: {
      invoiceType: input.invoiceType,
      currency: input.currency,
      customer: input.buyer.name || "Customer",
      email: input.buyer.email,
      issueDate: input.issueDate,
      dueDate: input.dueDate,
      paymentTerms: input.paymentTerms,
      seller,
      buyer: { ...input.buyer, state: buyerCode ? INDIAN_STATES[buyerCode] : input.buyer.state, stateCode: buyerCode ?? "" },
      placeOfSupply: stateCodeOf(placeOfSupply) ? INDIAN_STATES[stateCodeOf(placeOfSupply) as string] : placeOfSupply,
      reverseCharge: input.reverseCharge,
      items: input.items.map((item, index) => ({ ...item, description: item.name, ...lines[index] })),
      totals,
      amountInWords: amountInWords(totals.grandTotalPaise, input.currency),
      notes: input.notes,
      terms: input.terms,
      bankDetails: input.bankDetails,
      upiId: input.upiId,
      signatory: input.signatory,
      subtotal: totals.subtotalPaise / 100,
      tax: (totals.cgstPaise + totals.sgstPaise + totals.igstPaise) / 100,
      total: totals.grandTotalPaise / 100,
    },
  };
}

async function nextInvoiceNumber(organizationId: Types.ObjectId, issueDate: string) {
  const financialYear = financialYearOf(issueDate);
  const counter = await InvoiceCounterModel.findOneAndUpdate(
    { organizationId, financialYear },
    { $inc: { sequence: 1 } },
    { new: true, upsert: true },
  ).lean();
  return formatInvoiceNumber(financialYear, counter?.sequence ?? 1);
}

export class FinanceInvoiceService {
  /** Customers and products for the invoice form, so finance users need no CRM or product permission. */
  async lookups() {
    const [customers, products] = await Promise.all([
      CustomerModel.find({}, { name: 1, company: 1, email: 1, phone: 1, gstin: 1, billingAddress: 1, shippingAddress: 1, state: 1, currency: 1 }).sort({ name: 1 }).limit(1000).lean(),
      ProductModel.find({}, { productName: 1, price: 1, hsnCode: 1, gstRate: 1, unit: 1 }).sort({ productName: 1 }).limit(1000).lean(),
    ]);
    const withId = <T extends { _id: unknown }>({ _id, ...rest }: T) => ({ ...rest, id: String(_id) });
    return { customers: customers.map(withId), products: products.map(withId) };
  }

  async seller() {
    return (await sellerDetails()).seller;
  }

  async create(input: InvoiceInput, actor: Actor) {
    const generating = input.action === "generate";
    const { organizationId, data } = await buildInvoice(input, generating);
    const _id = new Types.ObjectId();
    const invoice = await InvoiceModel.create({
      _id,
      organizationId,
      ...data,
      invoiceNo: generating ? await nextInvoiceNumber(organizationId, input.issueDate) : `DRAFT-${_id.toString()}`,
      status: generating ? "Sent" : "Draft",
      generatedAt: generating ? new Date() : undefined,
      lastAction: generating ? "Invoice generated" : "Draft saved",
      createdBy: actor.id as unknown as Types.ObjectId,
    });
    if (generating) await audit(actor, "generate", invoice, { total: data.total, currency: data.currency });
    return invoice.toObject();
  }

  async update(id: string, input: InvoiceInput, actor: Actor) {
    const existing = await this.getById(id);
    if (existing.status !== "Draft") throw new AppError("A generated invoice cannot be edited. Cancel it instead.", 409);
    const generating = input.action === "generate";
    const { organizationId, data } = await buildInvoice(input, generating);
    const updated = await InvoiceModel.findByIdAndUpdate(
      id,
      {
        $set: {
          ...data,
          ...(generating
            ? { invoiceNo: await nextInvoiceNumber(organizationId, input.issueDate), status: "Sent", generatedAt: new Date(), lastAction: "Invoice generated" }
            : { lastAction: "Draft saved" }),
        },
      },
      { new: true, runValidators: true },
    ).lean();
    if (!updated) throw new AppError("Invoice not found", 404);
    if (generating) await audit(actor, "generate", updated, { total: data.total, currency: data.currency });
    return updated;
  }

  async getById(id: string) {
    const invoice = await InvoiceModel.findById(id).lean();
    if (!invoice) throw new AppError("Invoice not found", 404);
    return this.refreshStatus(invoice);
  }

  async list(query: ListInvoicesQuery) {
    const organizationId = await resolveOrganizationId();
    const invoices = await financeInvoiceRepository.list(organizationId, query);
    return Promise.all(invoices.map((invoice) => this.refreshStatus(invoice as Invoice & { _id: Types.ObjectId })));
  }

  private async refreshStatus<T extends Invoice & { _id: unknown }>(invoice: T): Promise<T> {
    const next = derivedStatus(invoice);
    if (next === invoice.status) return invoice;
    await InvoiceModel.updateOne({ _id: invoice._id }, { $set: { status: next } });
    return { ...invoice, status: next };
  }

  async cancel(id: string, reason: string, actor: Actor) {
    const invoice = await this.getById(id);
    if (invoice.status === "Draft") throw new AppError("Drafts can simply be deleted.", 409);
    if (invoice.status === "Cancelled") return invoice;
    const updated = await InvoiceModel.findByIdAndUpdate(id, { $set: { status: "Cancelled", cancelledAt: new Date(), cancelReason: reason, lastAction: "Invoice cancelled" } }, { new: true }).lean();
    if (!updated) throw new AppError("Invoice not found", 404);
    await audit(actor, "cancel", updated, { reason });
    return updated;
  }

  async recordPayment(id: string, input: RecordPaymentInput, actor: Actor) {
    const invoice = await this.getById(id);
    if (invoice.status === "Draft" || invoice.status === "Cancelled") throw new AppError(`Payments cannot be recorded on a ${invoice.status.toLowerCase()} invoice.`, 409);
    const balance = grandOf(invoice) - (invoice.paidPaise ?? 0);
    if (input.amountPaise > balance) throw new AppError(`Payment is more than the balance due (${formatMinor(balance, invoice.currency || "INR")}).`, 422);
    const paidPaise = (invoice.paidPaise ?? 0) + input.amountPaise;
    const status = derivedStatus({ ...invoice, paidPaise });
    const updated = await InvoiceModel.findByIdAndUpdate(
      id,
      { $push: { payments: { ...input, recordedBy: actor.id, recordedAt: new Date() } }, $set: { paidPaise, status, lastAction: `Payment of ${formatMinor(input.amountPaise, invoice.currency || "INR")} recorded` } },
      { new: true },
    ).lean();
    if (!updated) throw new AppError("Invoice not found", 404);
    await audit(actor, status === "Paid" ? "paid" : "payment", updated, { amountPaise: input.amountPaise, paidPaise, status });
    // Feed the Payments tab and the revenue stats/charts.
    const amount = input.amountPaise / 100;
    const customer = updated.buyer?.name || updated.customer || "Customer";
    await Promise.all([
      financePaymentService.create({ customer, invoiceNo: updated.invoiceNo, amount, method: input.method || "Bank transfer", date: input.date, status: "Completed" }, actor.id),
      financeTransactionService.create({ type: "Income", title: `Payment for ${updated.invoiceNo}`, category: "Invoice payment", amount, date: input.date, owner: customer, status: "Received" }, actor.id),
    ]).catch(() => undefined);
    return updated;
  }

  async html(id: string) {
    return renderInvoiceHtml(await this.getById(id));
  }

  async send(id: string) {
    const invoice = await this.getById(id);
    if (invoice.status === "Draft") throw new AppError("Generate the invoice before emailing it.", 409);
    if (invoice.status === "Cancelled") throw new AppError("A cancelled invoice cannot be emailed.", 409);
    const to = invoice.buyer?.email || invoice.email;
    if (!to) throw new AppError("The customer has no email address.", 422);
    const result = await emailService.sendResult({
      to,
      subject: `${invoice.invoiceType || "Tax Invoice"} ${invoice.invoiceNo} from ${invoice.seller?.name ?? ""}`.trim(),
      text: `Invoice ${invoice.invoiceNo} for ${formatMinor(grandOf(invoice), invoice.currency || "INR")} is due on ${invoice.dueDate}.`,
      html: renderInvoiceHtml(invoice),
    });
    if (!result.sent) throw new AppError(`Email was not sent: ${result.error ?? "unknown error"}`, 502);
    const updated = await InvoiceModel.findByIdAndUpdate(id, { $set: { lastAction: `Invoice emailed on ${todayKey()}` } }, { new: true }).lean();
    return updated;
  }

  async delete(id: string) {
    const invoice = await this.getById(id);
    if (invoice.status !== "Draft") throw new AppError("Only drafts can be deleted. Cancel a generated invoice instead.", 409);
    await financeInvoiceRepository.delete(id);
    return { deleted: true };
  }
}

export const financeInvoiceService = new FinanceInvoiceService();
