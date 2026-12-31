import { useEffect, useState } from "react";

interface SkeletonProps {
  rows?: number;
  columns?: number;
  className?: string;
  /**
   * How long to wait before showing the placeholder. A fast request would
   * otherwise flash grey bars for one frame, which reads as a glitch. Set 0 to
   * show at once, e.g. behind a button that is already known to be slow.
   */
  delayMs?: number;
}

export default function Skeleton({ rows = 3, columns = 4, className = "", delayMs = 200 }: SkeletonProps) {
  const [visible, setVisible] = useState(delayMs <= 0);

  useEffect(() => {
    if (delayMs <= 0) {
      setVisible(true);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);

  if (!visible) return null;

  return (
    <div role="status" className={`animate-pulse ${className}`}>
      <span className="sr-only">Loading</span>
      <div className="space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex gap-4">
            {Array.from({ length: columns }).map((_, j) => (
              <div key={j} className="h-4 bg-slate-200 dark:bg-slate-700 rounded flex-1 max-w-[200px]" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
