/** Customer details, notes and an attachment shared by income, expense, payment, tax and budget records. */
export type FinanceExtras = {
  customerId?: string;
  customerName?: string;
  company?: string;
  email?: string;
  phone?: string;
  notes?: string;
  attachmentName?: string;
  attachmentUrl?: string;
};

const text = (maxlength: number) => ({ type: String, trim: true, maxlength });

export const financeExtraFields = {
  customerId: text(40),
  customerName: text(160),
  company: text(160),
  email: text(180),
  phone: text(32),
  notes: text(1000),
  attachmentName: text(200),
  attachmentUrl: text(1000),
};
