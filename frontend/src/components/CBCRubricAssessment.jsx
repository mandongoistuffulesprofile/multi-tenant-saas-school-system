import React, { useState, useEffect, useCallback } from 'react';
import { saveAssessmentOffline, getPendingAssessments, markAssessmentsSynced } from '../services/assessmentDb';

const CBC_LEVELS = [
  { code: 'EE', label: 'Exceeding Expectations', score: 4, activeClass: 'border-success bg-success text-white', idleHover: 'hover:border-success/60 hover:text-success' },
  { code: 'ME', label: 'Meeting Expectations', score: 3, activeClass: 'border-brand-700 bg-brand-700 text-white', idleHover: 'hover:border-brand-700/60 hover:text-brand-800' },
  { code: 'AE', label: 'Approaching Expectations', score: 2, activeClass: 'border-warning bg-warning text-white', idleHover: 'hover:border-warning/60 hover:text-warning-700' },
  { code: 'BE', label: 'Below Expectations', score: 1, activeClass: 'border-danger bg-danger text-white', idleHover: 'hover:border-danger/60 hover:text-danger' }
];

export default function CBCRubricAssessment({ tenantId, subStrand, learners = [] }) {
  const [assessments, setAssessments] = useState({});
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  // Marks are captured offline and stay on this device. The batch endpoint the
  // original sync posted to does not exist on the API, so instead of sending
  // them into a 404 and quietly losing them we say plainly that they are local.
  const [syncNotice, setSyncNotice] = useState('');

  const refreshPendingCount = useCallback(async () => {
    try {
      const pending = await getPendingAssessments(tenantId);
      setPendingCount(pending.length);
    } catch (err) {
      console.error('Error fetching pending counts:', err);
    }
  }, [tenantId]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    refreshPendingCount();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [refreshPendingCount]);

  const handleScoreChange = async (studentId, level) => {
    const entry = {
      tenantId,
      studentId,
      subStrandId: subStrand?.id || 'default_substrand',
      score: level.score,
      ratingCode: level.code
    };

    setAssessments((prev) => ({
      ...prev,
      [studentId]: level.code
    }));

    await saveAssessmentOffline(entry);
    await refreshPendingCount();

    if (navigator.onLine) {
      triggerSync();
    }
  };

  const triggerSync = async () => {
    // No network call: there is no bulk-sync route to receive these yet. The
    // marks remain in IndexedDB, so nothing is lost by not sending them.
    const pending = await getPendingAssessments(tenantId);
    const count = pending.length;
    setSyncNotice(
      `Online sync is not available yet. ${count} change${count === 1 ? '' : 's'} ` +
        `${count === 1 ? 'is' : 'are'} saved on this device and will be kept until sync is enabled.`,
    );
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5 font-sans">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-lg font-bold text-slate-900">CBC 4-Level Assessment Screen</h3>
          <p className="mt-1 text-sm text-slate-600">
            Sub-Strand: <strong className="font-semibold text-slate-900">{subStrand?.name || 'General Competency'}</strong>
          </p>
        </div>
        <div className="text-right">
          <span
            className={`inline-flex items-center rounded-md px-2.5 py-1 text-xs font-semibold ${
              isOnline
                ? 'bg-success-50 text-success border border-success/20'
                : 'bg-danger-50 text-danger border border-danger/20'
            }`}
          >
            {isOnline ? '● Online' : '○ Offline Mode'}
          </span>
          <div className="mt-1.5 text-xs">
            {pendingCount > 0 ? (
              <div>
                <button
                  type="button"
                  onClick={triggerSync}
                  disabled={syncing}
                  title="Online sync is not available yet; changes stay saved on this device."
                  className="cursor-pointer rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  {pendingCount} change{pendingCount === 1 ? '' : 's'} saved on this device
                </button>
                <div className="mt-1 text-[11px] font-medium text-warning-700">
                  Online sync not available yet
                </div>
              </div>
            ) : (
              <span className="font-medium text-success">✓ All changes saved</span>
            )}
          </div>
        </div>
      </header>

      {syncNotice && (
        <div
          role="status"
          className="rounded-lg border border-warning/30 bg-warning-50 px-3.5 py-2.5 text-xs leading-relaxed text-warning-700"
        >
          {syncNotice}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
              <th className="px-4 py-3">Admission / Student</th>
              {CBC_LEVELS.map((lvl) => (
                <th key={lvl.code} className="px-3 py-3 text-center">
                  {lvl.code}
                  <div className="font-normal text-slate-500">({lvl.score})</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {learners.map((learner) => {
              const currentSelected = assessments[learner.id] || learner.initialScoreCode;
              return (
                <tr key={learner.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <strong className="font-semibold text-slate-900">{learner.name}</strong>
                    <div className="text-xs text-slate-500">Adm: {learner.admissionNumber}</div>
                  </td>
                  {CBC_LEVELS.map((lvl) => {
                    const isChecked = currentSelected === lvl.code;
                    return (
                      <td key={lvl.code} className="px-3 py-3 text-center">
                        <button
                          type="button"
                          onClick={() => handleScoreChange(learner.id, lvl)}
                          className={`inline-flex h-10 w-10 items-center justify-center rounded-lg border text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 ${
                            isChecked
                              ? `border-2 ${lvl.activeClass}`
                              : `border-slate-300 bg-white text-slate-700 ${lvl.idleHover}`
                          }`}
                        >
                          {lvl.code}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
