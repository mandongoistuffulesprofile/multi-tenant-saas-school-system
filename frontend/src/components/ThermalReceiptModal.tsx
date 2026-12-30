import React, { useState } from "react";
import { formatKES } from "../utils/currency";

export interface ReceiptAllocation {
  category: string;
  description: string;
  amount: string | number;
}

export interface PaymentReceiptData {
  payment_id: string;
  receipt_number: string;
  receipt_hash?: string;
  issued_at?: string;
  status: string;
  payment_reference: string;
  mpesa_trans_id?: string;
  source: string;
  amount: string | number;
  currency: string;
  received_at: string;
  recorded_by?: string;
  learner_name: string;
  admission_number?: string;
  grade_label?: string;
  school_name?: string;
  allocations: ReceiptAllocation[];
  allocated_amount?: string | number;
  credit_amount?: string | number;
  balance_after?: string | number;
}

interface ThermalReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  receipt: PaymentReceiptData | null;
}

type PrintFormat = "A4" | "THERMAL_80MM";

const METHOD_LABELS: Record<string, string> = {
  CASH: "Cash",
  BANK: "Bank transfer",
  CHEQUE: "Cheque",
  MPESA: "M-Pesa",
  CREDIT: "Credit / bursary",
};

function formatDate(value?: string) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" });
}

/**
 * Printable fee receipt with two formats: A4 for a normal office printer and
 * 80 mm thermal for a bursar's roll printer. Printing hides the rest of the app
 * and sets the page size to match the selected format.
 */
export const ThermalReceiptModal: React.FC<ThermalReceiptModalProps> = ({ isOpen, onClose, receipt }) => {
  const [format, setFormat] = useState<PrintFormat>("A4");
  if (!isOpen || !receipt) return null;

  const thermal = format === "THERMAL_80MM";
  const rows = Array.isArray(receipt.allocations) ? receipt.allocations : [];
  const total = receipt.amount;
  const reversed = String(receipt.status || "").toUpperCase() === "REVERSED";
  const pageStyle = thermal
    ? "@page { size: 80mm auto; margin: 2mm; }"
    : "@page { size: A4 portrait; margin: 14mm; }";

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-start justify-center overflow-y-auto p-4 print:static print:block print:overflow-visible print:bg-white dark:bg-slate-800 print:p-0">
      <style>{`
        ${pageStyle}
        @media print {
          body * { visibility: hidden; }
          .fee-receipt-print, .fee-receipt-print * { visibility: visible; }
          .fee-receipt-print { position: absolute; left: 0; top: 0; box-shadow: none !important; border: none !important; }
          .fee-receipt-no-print { display: none !important; }
        }
      `}</style>
      <div className={`bg-white dark:bg-slate-800 rounded-lg shadow-2xl my-4 print:my-0 print:rounded-none print:shadow-none ${thermal ? "w-full max-w-[340px]" : "w-full max-w-3xl"}`}>
        <div className="fee-receipt-no-print flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Fee receipt</h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-700 dark:border-slate-600 overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setFormat("A4")}
                className={`px-3 py-1.5 ${!thermal ? "bg-slate-900 dark:bg-slate-950 text-white" : "bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50"}`}
              >
                A4
              </button>
              <button
                type="button"
                onClick={() => setFormat("THERMAL_80MM")}
                className={`px-3 py-1.5 ${thermal ? "bg-slate-900 dark:bg-slate-950 text-white" : "bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50"}`}
              >
                80 mm thermal
              </button>
            </div>
            <button type="button" onClick={() => window.print()} className="btn-primary px-3 py-1.5 text-xs">
              Print
            </button>
            <button type="button" onClick={onClose} className="btn-secondary px-3 py-1.5 text-xs">
              Close
            </button>
          </div>
        </div>

        <div
          className={`fee-receipt-print text-slate-900 dark:text-slate-100 dark:text-slate-50 ${thermal ? "p-3 font-mono text-[11px] leading-relaxed" : "p-8 text-sm"}`}
          style={{ width: thermal ? "80mm" : undefined, maxWidth: "100%", margin: "0 auto" }}
        >
          <div className={thermal ? "text-center" : "flex items-start justify-between gap-6 border-b-2 border-slate-800 dark:border-slate-600 pb-4"}>
            <div>
              <div className={`font-bold uppercase ${thermal ? "text-[13px]" : "text-xl"}`}>
                {receipt.school_name || "School fee receipt"}
              </div>
              <div className={thermal ? "text-[10px]" : "text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50"}>Official fee payment receipt</div>
            </div>
            <div className={thermal ? "mt-1" : "text-right"}>
              <div className={`font-mono font-bold ${thermal ? "" : "text-sm"}`}>{receipt.receipt_number || "UNNUMBERED"}</div>
              <div className={thermal ? "text-[10px]" : "text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50"}>Issued: {formatDate(receipt.received_at)}</div>
            </div>
          </div>

          {reversed && (
            <div className="mt-2 border-2 border-red-600 px-2 py-1 text-center font-bold text-red-700 dark:text-red-300 uppercase tracking-wider">
              Reversed / voided receipt
            </div>
          )}

          <div className={thermal ? "mt-2 pt-2 border-t border-dashed border-slate-500 dark:border-slate-600 space-y-0.5" : "mt-4 grid grid-cols-2 gap-4"}>
            <div className="space-y-1">
              <div><span className="text-slate-500 dark:text-slate-400">Learner: </span><span className="font-medium">{receipt.learner_name || "—"}</span></div>
              <div><span className="text-slate-500 dark:text-slate-400">Admission: </span>{receipt.admission_number || "—"}</div>
              {receipt.grade_label && <div><span className="text-slate-500 dark:text-slate-400">Grade: </span>{receipt.grade_label}</div>}
            </div>
            <div className={thermal ? "space-y-0.5" : "space-y-1"}>
              <div><span className="text-slate-500 dark:text-slate-400">Method: </span>{METHOD_LABELS[receipt.source] || receipt.source}</div>
              <div><span className="text-slate-500 dark:text-slate-400">Reference: </span><span className="font-mono break-all">{receipt.payment_reference || "—"}</span></div>
              {receipt.mpesa_trans_id && <div><span className="text-slate-500 dark:text-slate-400">M-Pesa code: </span><span className="font-mono">{receipt.mpesa_trans_id}</span></div>}
              {receipt.recorded_by && <div><span className="text-slate-500 dark:text-slate-400">Cashier: </span><span className="font-mono text-xs">{receipt.recorded_by}</span></div>}
            </div>
          </div>

          <div className={thermal ? "mt-2 pt-2 border-t border-dashed border-slate-500 dark:border-slate-600" : "mt-5"}>
            {rows.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No fee lines were settled by this receipt.</p>
            ) : (
              <table className="w-full border-collapse">
                <thead>
                  <tr className={thermal ? "border-b border-dashed border-slate-500 dark:border-slate-600 text-left" : "border-b border-slate-300 dark:border-slate-700 dark:border-slate-600 text-left text-xs uppercase text-slate-500 dark:text-slate-400"}>
                    <th className="py-1 pr-2">Fee</th>
                    <th className="py-1 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((line, idx) => (
                    <tr key={`${line.category}-${line.description}-${idx}`} className={thermal ? "" : "border-b border-slate-100 dark:border-slate-700 dark:border-slate-600"}>
                      <td className="py-1 pr-2 align-top">
                        <div className="font-medium">{line.category}</div>
                        {line.description && line.description !== line.category && (
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">{line.description}</div>
                        )}
                      </td>
                      <td className="py-1 text-right align-top tabular-nums">{formatKES(line.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className={thermal ? "mt-2 pt-2 border-t border-dashed border-slate-500 dark:border-slate-600 space-y-0.5" : "mt-4 ml-auto w-full max-w-xs space-y-1"}>
            <div className="flex justify-between font-bold text-base">
              <span>Total paid</span>
              <span className="tabular-nums">{formatKES(total)}</span>
            </div>
            {receipt.allocated_amount != null && (
              <div className="flex justify-between"><span>Allocated to fees</span><span className="tabular-nums">{formatKES(receipt.allocated_amount)}</span></div>
            )}
            {Number(receipt.credit_amount || 0) > 0 && (
              <div className="flex justify-between"><span>Held as credit / prepayment</span><span className="tabular-nums">{formatKES(receipt.credit_amount || 0)}</span></div>
            )}
            {receipt.balance_after != null && (
              <div className="flex justify-between"><span>Fee balance after payment</span><span className="tabular-nums">{formatKES(receipt.balance_after)}</span></div>
            )}
          </div>

          <div className={thermal ? "mt-2 pt-2 border-t border-dashed border-slate-500 dark:border-slate-600 text-center text-[10px]" : "mt-8 border-t border-slate-200 dark:border-slate-700 dark:border-slate-600 pt-3 text-xs text-slate-500 dark:text-slate-400"}>
            <p>Keep this receipt as proof of payment. Fees are receipted against the learner's account only.</p>
            {receipt.receipt_hash && (
              <p className="mt-1 font-mono break-all">Verification: {receipt.receipt_hash.slice(0, 32)}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ThermalReceiptModal;
