import React, { useEffect, useState } from "react";
import { formatKES, maskPhoneNumber } from "../utils/kenyaFormatters";
import { api } from "../lib/api";

interface MatchCandidate {
  learner_id: string;
  admission_number: string;
  learner_name: string;
  guardian_phone?: string;
  confidence_score: number;
  match_basis: string;
}

export interface UnmatchedTransaction {
  id: string;
  trans_id: string;
  sender_name: string;
  phone: string;
  amount: number;
  timestamp: string;
  account_ref_entered: string;
}

interface UnallocatedMpesaModalProps {
  isOpen: boolean;
  onClose: () => void;
  unmatchedList: UnmatchedTransaction[];
  /** Called when a bursar links a transaction to a learner and votehead. */
  onClaim: (transId: string, admissionNumber: string, votehead: string) => void;
}

/**
 * Review queue for M-Pesa payments that could not be auto-matched to a learner
 * (wrong account reference, partial name, or an unknown sender).
 */
export const UnallocatedMpesaModal: React.FC<UnallocatedMpesaModalProps> = ({
  isOpen,
  onClose,
  unmatchedList,
  onClaim,
}) => {
  const [admission, setAdmission] = useState("");
  const [votehead, setVotehead] = useState("Tuition");
  const [selected, setSelected] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<MatchCandidate[]>([]);
  const [candidateError, setCandidateError] = useState<string | null>(null);
  const [candidateLoading, setCandidateLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setAdmission("");
      setVotehead("Tuition");
      setSelected(null);
      setCandidates([]);
      setCandidateError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !selected) {
      setCandidates([]);
      setCandidateError(null);
      return;
    }
    let cancelled = false;
    setCandidateLoading(true);
    setCandidateError(null);
    api
      .get(`/holding-tank/${encodeURIComponent(selected)}/match`)
      .then((res) => {
        if (!cancelled) setCandidates(Array.isArray(res.data) ? res.data : []);
      })
      .catch(() => {
        if (!cancelled) {
          setCandidateError("Could not load matches. Enter the admission number manually.");
          setCandidates([]);
        }
      })
      .finally(() => {
        if (!cancelled) setCandidateLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, selected]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden border border-slate-200 dark:border-slate-700 dark:border-slate-600">
        <div className="flex items-center justify-between bg-slate-900 dark:bg-slate-950 text-white px-4 py-3">
          <div>
            <h3 className="text-sm font-bold">M-Pesa Zisizolingana</h3>
            <p className="text-[11px] text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Chagua muamala kisha ulinganishe na mwanafunzi.
            </p>
          </div>
          <button onClick={onClose} className="text-xs font-bold text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:text-white">
            Funga
          </button>
        </div>

        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
          {unmatchedList.length === 0 && (
            <p className="p-4 text-xs text-slate-500 dark:text-slate-400">Hakuna malipo yasiyolingana.</p>
          )}
          {unmatchedList.map((tx) => (
            <button
              key={tx.id}
              type="button"
              onClick={() => setSelected(tx.trans_id)}
              className={`w-full text-left px-4 py-3 text-xs transition-colors ${
                selected === tx.trans_id ? "bg-emerald-50 dark:bg-emerald-950/40" : "hover:bg-slate-50 dark:bg-slate-900"
              }`}
            >
              <div className="flex justify-between font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
                <span>{tx.sender_name}</span>
                <span>{formatKES(tx.amount)}</span>
              </div>
              <div className="mt-1 flex justify-between text-slate-500 dark:text-slate-400">
                <span className="font-mono">{tx.trans_id}</span>
                <span>{maskPhoneNumber(tx.phone)}</span>
              </div>
              <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                Ref: <span className="font-mono">{tx.account_ref_entered}</span>
              </div>
            </button>
          ))}
        </div>

        <div className="border-t border-slate-200 dark:border-slate-700 dark:border-slate-600 p-4 flex flex-wrap items-end gap-2 bg-slate-50 dark:bg-slate-900">
          {candidateLoading && (
            <div className="w-full text-[11px] text-slate-500 dark:text-slate-400">Loading suggested learners…</div>
          )}
          {candidateError && <div className="w-full text-[11px] text-rose-700 dark:text-rose-300">{candidateError}</div>}
          {!candidateLoading && candidates.length > 0 && (
            <div className="w-full flex flex-wrap gap-1.5">
              {candidates.map((cand) => (
                <button
                  key={cand.learner_id}
                  type="button"
                  className={`text-left text-[11px] rounded p-2 border transition-colors ${
                    admission === cand.admission_number ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-400" : "bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 dark:border-slate-600 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"
                  }`}
                  onClick={() => setAdmission(cand.admission_number)}
                >
                  <div className="font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">{cand.learner_name}</div>
                  <div className="text-slate-500 dark:text-slate-400">{cand.admission_number}</div>
                  <div className="text-[10px] text-slate-400 dark:text-slate-400 mt-0.5">
                    {cand.match_basis} &bull; {Math.round(cand.confidence_score * 100)}%
                  </div>
                </button>
              ))}
            </div>
          )}
          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
            Namba ya Usajili
            <input
              value={admission}
              onChange={(e) => setAdmission(e.target.value)}
              placeholder="ADM-MND-0582"
              className="mt-1 block w-40 rounded border border-slate-300 dark:border-slate-700 dark:border-slate-600 px-2 py-1 text-xs"
            />
          </label>
          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
            Kichwa cha Ada
            <select
              value={votehead}
              onChange={(e) => setVotehead(e.target.value)}
              className="mt-1 block w-32 rounded border border-slate-300 dark:border-slate-700 dark:border-slate-600 px-2 py-1 text-xs bg-white dark:bg-slate-800"
            >
              <option>Tuition</option>
              <option>Lunch</option>
              <option>Boarding</option>
              <option>Activity</option>
            </select>
          </label>
          <button
            type="button"
            disabled={!selected || !admission.trim()}
            onClick={() => selected && onClaim(selected, admission.trim(), votehead)}
            className="ml-auto rounded bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
          >
            Linganisha
          </button>
        </div>
      </div>
    </div>
  );
};

export default UnallocatedMpesaModal;
