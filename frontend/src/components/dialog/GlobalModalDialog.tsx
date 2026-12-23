import React from 'react';
import { 
  AlertTriangle, CheckCircle2, Info, XCircle, 
  HelpCircle, RefreshCw, ShieldAlert, Lock 
} from 'lucide-react';

export type DialogSeverity = 'DANGER' | 'WARNING' | 'INFO' | 'SUCCESS' | 'LOCKED';

export interface DialogAction {
  label: string;
  onClick: () => void;
  variant?: 'PRIMARY' | 'SECONDARY' | 'DANGER' | 'GHOST';
  loading?: boolean;
}

export interface GlobalModalProps {
  isOpen: boolean;
  severity: DialogSeverity;
  title: string;
  subtitle?: string;
  children?: React.ReactNode;
  primaryAction: DialogAction;
  secondaryAction?: DialogAction;
  tertiaryAction?: DialogAction;
  onClose?: () => void;
  referenceCode?: string;
}

export const GlobalModalDialog: React.FC<GlobalModalProps> = ({
  isOpen,
  severity,
  title,
  subtitle,
  children,
  primaryAction,
  secondaryAction,
  tertiaryAction,
  onClose,
  referenceCode,
}) => {
  if (!isOpen) return null;

  const getSeverityTheme = () => {
    switch (severity) {
      case 'DANGER':
        return {
          icon: XCircle,
          iconBg: 'bg-rose-50 border-rose-200 text-rose-600',
          btnPrimary: 'bg-rose-600 hover:bg-rose-700 text-white',
        };
      case 'WARNING':
        return {
          icon: AlertTriangle,
          iconBg: 'bg-amber-50 border-amber-200 text-amber-600',
          btnPrimary: 'bg-amber-600 hover:bg-amber-700 text-white',
        };
      case 'LOCKED':
        return {
          icon: Lock,
          iconBg: 'bg-slate-100 border-slate-300 text-slate-700',
          btnPrimary: 'bg-slate-900 hover:bg-slate-800 text-white',
        };
      case 'SUCCESS':
        return {
          icon: CheckCircle2,
          iconBg: 'bg-emerald-50 border-emerald-200 text-emerald-600',
          btnPrimary: 'bg-emerald-600 hover:bg-emerald-700 text-white',
        };
      case 'INFO':
      default:
        return {
          icon: Info,
          iconBg: 'bg-blue-50 border-blue-200 text-blue-600',
          btnPrimary: 'bg-indigo-600 hover:bg-indigo-700 text-white',
        };
    }
  };

  const theme = getSeverityTheme();
  const IconComponent = theme.icon;

  const handleClose = () => {
    onClose?.();
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden transform transition-all">
        
        {/* Header Block */}
        <div className="p-6 pb-4">
          <div className="flex items-start gap-4">
            <div className={`w-10 h-10 rounded-xl border flex items-center justify-center flex-shrink-0 ${theme.iconBg}`}>
              <IconComponent className="w-5 h-5" />
            </div>

            <div className="flex-1">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900 tracking-tight">{title}</h3>
                {referenceCode && (
                  <span className="font-mono text-[10px] bg-slate-100 text-slate-500 py-0.5 px-2 rounded">
                    {referenceCode}
                  </span>
                )}
              </div>
              {subtitle && <p className="text-xs text-slate-500 mt-1">{subtitle}</p>}
            </div>
          </div>
        </div>

        {/* Dynamic Body Slot (For custom diffs, student names, or error context) */}
        {children && (
          <div className="px-6 py-2 text-xs text-slate-700 leading-relaxed border-t border-b border-slate-100 bg-slate-50/50">
            {children}
          </div>
        )}

        {/* Action Controls */}
        <div className="p-4 bg-slate-50/80 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            {tertiaryAction && (
              <button
                type="button"
                onClick={tertiaryAction.onClick}
                className="text-xs text-slate-500 hover:text-slate-800 font-semibold px-2 py-1"
              >
                {tertiaryAction.label}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {secondaryAction && (
              <button
                type="button"
                onClick={secondaryAction.onClick}
                disabled={secondaryAction.loading}
                className="px-4 py-2 border border-slate-300 hover:bg-white text-slate-700 font-semibold rounded-xl text-xs transition"
              >
                {secondaryAction.label}
              </button>
            )}

            <button
              type="button"
              onClick={primaryAction.onClick}
              disabled={primaryAction.loading}
              className={`px-5 py-2 font-bold rounded-xl text-xs transition shadow-sm flex items-center gap-1.5 ${theme.btnPrimary}`}
            >
              {primaryAction.loading && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              {primaryAction.label}
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};