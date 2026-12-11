import type { RequestHandler } from "express";
import { financeInvoiceService } from "../services/finance-invoice.service.js";
import { jsonController } from "../utils/controller.js";
import type { InvoiceInput, ListInvoicesQuery, RecordPaymentInput } from "../validation/finance-invoice.validation.js";

const actorOf = (req: { user?: { id?: string; role?: string } }) => ({ id: req.user?.id, role: req.user?.role });

export class FinanceInvoiceController {
  list = jsonController(200, "Invoices fetched successfully", ({ req }) =>
    financeInvoiceService.list(req.query as unknown as ListInvoicesQuery),
  );

  seller = jsonController(200, "Seller details fetched", () => financeInvoiceService.seller());
  lookups = jsonController(200, "Invoice lookups fetched", () => financeInvoiceService.lookups());

  get = jsonController(200, "Invoice fetched successfully", ({ req }) => financeInvoiceService.getById(req.params.id));

  create = jsonController(201, "Invoice saved successfully", ({ req }) =>
    financeInvoiceService.create(req.body as InvoiceInput, actorOf(req)),
  );

  update = jsonController(200, "Invoice saved successfully", ({ req }) =>
    financeInvoiceService.update(req.params.id, req.body as InvoiceInput, actorOf(req)),
  );

  cancel = jsonController(200, "Invoice cancelled", ({ req }) =>
    financeInvoiceService.cancel(req.params.id, (req.body as { reason?: string })?.reason ?? "", actorOf(req)),
  );

  recordPayment = jsonController(200, "Payment recorded", ({ req }) =>
    financeInvoiceService.recordPayment(req.params.id, req.body as RecordPaymentInput, actorOf(req)),
  );

  send = jsonController(200, "Invoice emailed successfully", ({ req }) =>
    financeInvoiceService.send(req.params.id),
  );

  delete = jsonController(200, "Invoice deleted successfully", ({ req }) =>
    financeInvoiceService.delete(req.params.id),
  );

  /** Printable A4 HTML; the app prints it to PDF. */
  html: RequestHandler = async (req, res, next) => {
    try {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.send(await financeInvoiceService.html(req.params.id));
    } catch (error) {
      next(error);
    }
  };
}

export const financeInvoiceController = new FinanceInvoiceController();
