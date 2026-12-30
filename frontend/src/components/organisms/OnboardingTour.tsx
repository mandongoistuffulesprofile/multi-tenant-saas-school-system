import { useState, useEffect } from "react";
import Button from "../atoms/Button";
import { useAuthStore } from "../../lib/authStore";

export default function OnboardingTour() {
  const { roles } = useAuthStore();
  const [step, setStep] = useState<number | null>(null);

  useEffect(() => {
    const isOwnerOrAdmin = roles.some((r) => ["SCHOOL_ADMIN", "HEAD", "SAAS_ADMIN"].includes(r));
    if (!isOwnerOrAdmin) return;
    try {
      const done = localStorage.getItem("shule_tour_completed");
      if (!done) setStep(1);
    } catch {
      setStep(1);
    }
  }, [roles]);

  if (step === null) return null;

  const steps = [
    {
      title: "Welcome to Termly",
      desc: "Let's get your Kenyan CBC school set up in 3 simple steps: verify your school profile, pin your CBC curriculum, and configure fee structures.",
      action: "Start Tour",
    },
    {
      title: "Step 1: School Profile & Ministry Codes",
      desc: "Ensure your KNEC and KEMIS codes match Ministry of Education records under School Settings.",
      action: "Next",
    },
    {
      title: "Step 2: M-Pesa & Fee Invoicing",
      desc: "Connect your school Paybill or Till number and set up termly fee structures for parents.",
      action: "Next",
    },
    {
      title: "Step 3: You're Ready to Launch!",
      desc: "Your workspace is fully configured for Kenyan millennial teachers, bursars, and parents.",
      action: "Complete Setup",
    },
  ];

  const current = steps[step - 1];

  const handleNext = () => {
    if (step < steps.length) {
      setStep(step + 1);
    } else {
      setStep(null);
      try {
        localStorage.setItem("shule_tour_completed", "1");
      } catch {}
    }
  };

  const handleSkip = () => {
    setStep(null);
    try {
      localStorage.setItem("shule_tour_completed", "1");
    } catch {}
  };

  return (
    <aside aria-label="Guided setup tour" className="fixed bottom-6 right-6 z-50 max-w-sm rounded-2xl border border-brand-200 bg-white dark:bg-slate-800 p-5 shadow-2xl">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold text-brand-800">
          Setup Guide ({step}/{steps.length})
        </span>
        <button type="button" onClick={handleSkip} className="text-xs text-slate-400 dark:text-slate-400 hover:text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
          Skip tour
        </button>
      </div>
      <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 dark:text-slate-50 mb-1">{current.title}</h3>
      <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mb-4 leading-relaxed">{current.desc}</p>
      <div className="flex justify-end gap-2">
        {step > 1 && (
          <Button size="sm" variant="secondary" onClick={() => setStep(step - 1)}>
            Back
          </Button>
        )}
        <Button size="sm" onClick={handleNext}>
          {current.action}
        </Button>
      </div>
    </aside>
  );
}
