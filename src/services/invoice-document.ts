import type { Invoice } from "../models/finance-invoice.model.js";
import { formatMinor, isIntraState } from "../utils/gst.js";

const esc = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const lines = (value?: string) => esc(value).replace(/\n/g, "<br>");

/** Printable A4 HTML for an invoice (the app prints it to PDF; email uses it as the body). */
export function renderInvoiceHtml(invoice: Invoice): string {
  const currency = invoice.currency || "INR";
  const money = (paise?: number) => formatMinor(paise ?? 0, currency);
  const t = invoice.totals;
  const seller = invoice.seller ?? {};
  const buyer = invoice.buyer ?? {};
  const intra = isIntraState(seller.state, invoice.placeOfSupply || buyer.state, currency);
  const heading = invoice.invoiceType === "Bill of Supply" ? "Bill of Supply" : invoice.invoiceType === "Proforma" ? "Proforma Invoice" : "Tax Invoice";
  const taxHead = intra ? "<th>CGST</th><th>SGST</th>" : "<th>IGST</th>";
  const rows = invoice.items
    .map((item, index) => {
      const tax = intra ? `<td>${money(item.cgstPaise)}</td><td>${money(item.sgstPaise)}</td>` : `<td>${money(item.igstPaise)}</td>`;
      return `<tr><td>${index + 1}</td><td>${esc(item.name ?? item.description)}</td><td>${esc(item.hsn)}</td><td class="r">${esc(item.quantity)} ${esc(item.unit)}</td><td class="r">${money(item.ratePaise ?? Math.round((item.rate ?? 0) * 100))}</td><td class="r">${money(item.discountPaise)}</td><td class="r">${money(item.taxablePaise)}</td><td class="r">${esc(item.gstRate ?? 0)}%</td>${tax.replace(/<td>/g, '<td class="r">')}<td class="r">${money(item.amountPaise)}</td></tr>`;
    })
    .join("");
  const totalRow = (label: string, paise?: number, strong = false) =>
    paise || strong ? `<tr${strong ? ' class="grand"' : ""}><td>${label}</td><td class="r">${money(paise)}</td></tr>` : "";
  const number = invoice.invoiceNo?.startsWith("DRAFT-") ? "DRAFT" : invoice.invoiceNo;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(heading)} ${esc(number)}</title><style>
@page{size:A4;margin:12mm}*{box-sizing:border-box}body{font:11px/1.45 Arial,Helvetica,sans-serif;color:#111;margin:0}
h1{font-size:20px;margin:0 0 4px;letter-spacing:.5px}.muted{color:#555}.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.box{border:1px solid #bbb;padding:8px;border-radius:4px}table{width:100%;border-collapse:collapse;margin-top:10px}
th,td{border:1px solid #bbb;padding:4px 5px;vertical-align:top}th{background:#f1f3f6;text-align:left;font-size:10px}
.r{text-align:right;white-space:nowrap}.totals{width:46%;margin-left:auto}.grand td{font-weight:700;font-size:13px;background:#f1f3f6}
.head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:10px}
.logo{max-height:56px;max-width:160px}.sign{text-align:right;margin-top:28px}.stamp{color:#b00;font-weight:700;font-size:14px}
</style></head><body>
<div class="head"><div>${seller.logo ? `<img class="logo" src="${esc(seller.logo)}" alt=""><br>` : ""}<strong style="font-size:14px">${esc(seller.name)}</strong><br>${lines(seller.address)}<br>${seller.gstin ? `GSTIN: <strong>${esc(seller.gstin)}</strong><br>` : ""}State: ${esc(seller.state)} ${seller.stateCode ? `(${esc(seller.stateCode)})` : ""}</div>
<div style="text-align:right"><h1>${esc(heading)}</h1>${invoice.status === "Cancelled" ? '<div class="stamp">CANCELLED</div>' : ""}<div>Invoice No: <strong>${esc(number)}</strong></div><div>Date: ${esc(invoice.issueDate)}</div><div>Due: ${esc(invoice.dueDate)}${invoice.paymentTerms ? ` (${esc(invoice.paymentTerms)})` : ""}</div><div>Place of supply: ${esc(invoice.placeOfSupply || buyer.state)}</div><div>Reverse charge: <strong>${invoice.reverseCharge ? "Yes" : "No"}</strong></div>${invoice.irn ? `<div>IRN: ${esc(invoice.irn)}</div>` : ""}</div></div>
<div class="grid"><div class="box"><div class="muted">Bill to</div><strong>${esc(buyer.name)}</strong><br>${lines(buyer.billingAddress)}<br>${buyer.gstin ? `GSTIN: <strong>${esc(buyer.gstin)}</strong><br>` : "Unregistered<br>"}State: ${esc(buyer.state)} ${buyer.stateCode ? `(${esc(buyer.stateCode)})` : ""}<br>${esc(buyer.email)} ${esc(buyer.phone)}</div>
<div class="box"><div class="muted">Ship to</div>${lines(buyer.shippingAddress || buyer.billingAddress)}</div></div>
<table><thead><tr><th>#</th><th>Item</th><th>HSN/SAC</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Discount</th><th class="r">Taxable</th><th class="r">GST</th>${taxHead}<th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table>
<table class="totals"><tbody>${totalRow("Subtotal", t?.subtotalPaise, true)}${totalRow("Discount", t?.discountPaise)}${totalRow("Taxable value", t?.taxablePaise, true)}${intra ? totalRow("CGST", t?.cgstPaise) + totalRow("SGST", t?.sgstPaise) : totalRow("IGST", t?.igstPaise)}${totalRow("Shipping", t?.shippingPaise)}${totalRow("Round off", t?.roundOffPaise)}${totalRow("Grand total", t?.grandTotalPaise ?? Math.round(invoice.total * 100), true)}${(invoice.paidPaise ?? 0) > 0 ? totalRow("Paid", invoice.paidPaise) + totalRow("Balance due", Math.max(0, (t?.grandTotalPaise ?? 0) - (invoice.paidPaise ?? 0)), true) : ""}</tbody></table>
<p><strong>Amount in words:</strong> ${esc(invoice.amountInWords)}</p>
<div class="grid">${invoice.bankDetails || invoice.upiId ? `<div class="box"><div class="muted">Bank / UPI</div>${lines(invoice.bankDetails)}${invoice.upiId ? `<br>UPI: ${esc(invoice.upiId)}` : ""}</div>` : "<div></div>"}${invoice.notes || invoice.terms ? `<div class="box">${invoice.notes ? `<div class="muted">Notes</div>${lines(invoice.notes)}<br>` : ""}${invoice.terms ? `<div class="muted">Terms</div>${lines(invoice.terms)}` : ""}</div>` : "<div></div>"}</div>
<div class="sign">For <strong>${esc(seller.name)}</strong><br><br><br>${esc(invoice.signatory || "Authorised Signatory")}<br><span class="muted">Authorised Signatory</span></div>
</body></html>`;
}
