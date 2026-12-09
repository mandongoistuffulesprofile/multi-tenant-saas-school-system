import { api } from "../../lib/api";
import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import Card from "../../components/atoms/Card";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import { formatStatus } from "../../lib/status";

interface Mark {
  date: string;
  status: string;
  learner: string;
  class_name: string;
}

export default function ParentAttendancePage() {
  const { t } = useTranslation();
  const [state, setState] = useState<"loading" | "content" | "empty" | "error">("loading");
  const [marks, setMarks] = useState<Mark[]>([]);

  useEffect(() => {
    let alive = true;
    api
      .get("/parent/attendance")
      .then((r) => {
        if (!alive) return;
        setMarks(Array.isArray(r.data) ? r.data : []);
        setState("content");
      })
      .catch(() => alive && setState("error"));
    return () => {
      alive = false;
    };
  }, []);

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" message={'Failed to load attendance'} />;
  if (marks.length === 0) return <ViewState state="empty" message={'No attendance records'} />;

  return (
    <div className="p-4 space-y-4">
      <h1 className="text-display font-display">{t("parent.attendance")}</h1>
      <Card className="p-4">
        <DataTable
          data={marks}
          columns={[
            { key: "date", header: t("date") },
            { key: "learner", header: t("learner") },
            { key: "class_name", header: t("class") },
            { key: "status", header: t("status"), render: (row: any) => <BadgeVariant row={row} /> },
          ]}
          emptyMessage={'No attendance records'}
          keyField="date"
        />
      </Card>
    </div>
  );
}

function BadgeVariant({ row }: { row: any }) {
  const colors: Record<string, string> = {
    PRESENT: "bg-emerald-50 text-emerald-800 border-emerald-200",
    ABSENT: "bg-red-50 text-red-800 border-red-200",
    LATE: "bg-amber-50 text-amber-800 border-amber-200",
    EXCUSED: "bg-sky-50 text-sky-800 border-sky-200",
  };
  return <span className={`inline-flex px-2.5 py-0.5 rounded-md text-xs font-semibold border ${colors[row.status] || "bg-slate-100 text-slate-700 border-slate-200"}`}>{formatStatus(row.status)}</span>;
}
