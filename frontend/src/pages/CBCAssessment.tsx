import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CBCRubricSelector } from '../components/CBCRubricSelector';
import { CBCLevel, CBC_RUBRIC_CONFIG } from '../utils/kenyaFormatters';
// @ts-ignore
import CBCRubricAssessment from '../components/CBCRubricAssessment';
import { useAuthStore } from '../lib/authStore';

interface LearnerAssessment {
  id: string;
  upi: string;
  student_name: string;
  grade: string;
  strand: string;
  substrand: string;
  rubric: CBCLevel | null;
}

const INITIAL_LEARNERS: LearnerAssessment[] = [
  { id: '1', upi: 'K89J21', student_name: 'Wanjiku Kamau', grade: 'Grade 7', strand: 'Integrated Science', substrand: 'Living Things', rubric: 'ME' },
  { id: '2', upi: 'P10B45', student_name: 'Brian Kiprop', grade: 'Grade 7', strand: 'Integrated Science', substrand: 'Living Things', rubric: 'EE' },
  { id: '3', upi: 'Z33L90', student_name: 'Faith Achieng', grade: 'Grade 7', strand: 'Integrated Science', substrand: 'Living Things', rubric: 'AE' },
  { id: '4', upi: 'M55T12', student_name: 'Emmanuel Mutua', grade: 'Grade 7', strand: 'Integrated Science', substrand: 'Living Things', rubric: 'BE' },
];

export const CBCAssessment: React.FC = () => {
  const { t } = useTranslation();
  const [assessments, setAssessments] = useState<LearnerAssessment[]>(INITIAL_LEARNERS);
  const tenantId = useAuthStore((s) => s.tenantId) || 'demo-school';

  const handleUpdateRubric = (id: string, newLevel: CBCLevel) => {
    setAssessments((prev) =>
      prev.map((item) => (item.id === id ? { ...item, rubric: newLevel } : item))
    );
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-800 p-4 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 shadow-sm flex justify-between items-center">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 dark:text-slate-50">{t('cbc.title')}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('cbc.guidance')}</p>
        </div>
        <div className="flex gap-2 text-xs">
          {Object.entries(CBC_RUBRIC_CONFIG).map(([key, cfg]) => (
            <span key={key} className={`px-2 py-0.5 rounded font-bold border ${cfg.badgeClass}`}>
              {key}: {cfg.score}/4
            </span>
          ))}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[760px]">
            <thead className="bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 dark:text-slate-50 uppercase font-semibold border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
              <tr>
                <th className="px-4 py-3 sticky left-0 bg-slate-100 dark:bg-slate-800 z-10 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.05)]">
                  {t('cbc.col_upi')}
                </th>
                <th className="px-4 py-3 sticky left-4 bg-slate-100 dark:bg-slate-800 z-10 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.05)]">
                  {t('cbc.col_learner')}
                </th>
                <th className="px-4 py-3">{t('cbc.col_grade')}</th>
                <th className="px-4 py-3">{t('cbc.col_strand')}</th>
                <th className="px-4 py-3">{t('cbc.col_substrand')}</th>
                <th className="px-4 py-3">{t('cbc.col_rubric')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {assessments.map((learner) => (
                <tr key={learner.id} className="hover:bg-slate-50 dark:bg-slate-900 transition-colors">
                  <td className="px-4 py-3 font-mono font-semibold text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 sticky left-0 bg-white dark:bg-slate-800 z-10 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.05)]">
                    {learner.upi}
                  </td>
                  <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50 sticky left-[88px] bg-white dark:bg-slate-800 z-10 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.05)]">
                    {learner.student_name}
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{learner.grade}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{learner.strand}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{learner.substrand}</td>
                  <td className="px-4 py-3">
                    <CBCRubricSelector
                      value={learner.rubric}
                      onChange={(level) => handleUpdateRubric(learner.id, level)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Offline-first CBC rubric engine (IndexedDB -> /assessments/cbc/bulk-sync).
          Mounted here so the feature lives inside the existing routed view. */}
      <CBCRubricAssessment
        tenantId={tenantId}
        subStrand={{ id: `${assessments[0]?.strand ?? 'General'}_${assessments[0]?.substrand ?? 'Competency'}`, name: `${assessments[0]?.strand ?? 'General'} — ${assessments[0]?.substrand ?? 'Living Things'}` }}
        learners={assessments.map((s) => ({
          id: s.id,
          name: s.student_name,
          admissionNumber: s.upi,
          initialScoreCode: s.rubric || undefined
        }))}
      />
    </div>
  );
};
