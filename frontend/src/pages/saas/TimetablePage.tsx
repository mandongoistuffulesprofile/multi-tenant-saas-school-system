import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import Card from "../../components/atoms/Card";
import Button from "../../components/atoms/Button";
import { useToast } from "../../components/toast/ToastProvider";
import ViewState from "../../components/organisms/ViewState";

type Period = {
  period_id: string;
  period_num: number;
  start_time: string;
  end_time: string;
  is_break: boolean;
};

type LessonCard = {
  lesson_card_id: string;
  subject_name: string;
  weekly_freq: number;
  double_period: boolean;
  preferred_room: string;
  staff_membership_id?: string | null;
};

export default function TimetablePage() {
  const { toast } = useToast();
  const [periods, setPeriods] = useState<Period[]>([]);
  const [cards, setCards] = useState<LessonCard[]>([]);
  const [schedule, setSchedule] = useState<any[]>([]);
  const [unplaced, setUnplaced] = useState(0);
  const [unplacedDetails, setUnplacedDetails] = useState<any[]>([]);
  const [days, setDays] = useState(5);
  const [history, setHistory] = useState<any[][]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [savedTimetables, setSavedTimetables] = useState<any[]>([]);
  const [saveName, setSaveName] = useState("");
  const [selectedSavedId, setSelectedSavedId] = useState<string>("");
  const [selectedStaff, setSelectedStaff] = useState<string>("");
  const [availability, setAvailability] = useState<Record<string, boolean>>({});
  const [viewMode, setViewMode] = useState<"class" | "teacher">("class");
  const [selectedKey, setSelectedKey] = useState<string>("");
  const [state, setState] = useState<"loading" | "content" | "error">("loading");

  const [periodForm, setPeriodForm] = useState({
    period_num: 1,
    start_time: "08:00",
    end_time: "08:40",
    is_break: false,
  });

  const [cardForm, setCardForm] = useState({
    subject_name: "",
    weekly_freq: 1,
    double_period: false,
    preferred_room: "",
  });

  const load = useCallback(async () => {
    setState("loading");
    try {
      const [pRes, cRes] = await Promise.all([
        api.get<Period[]>("/timetable/periods"),
        api.get<LessonCard[]>("/timetable/lesson-cards"),
      ]);
      setPeriods(Array.isArray(pRes.data) ? pRes.data : []);
      setCards(Array.isArray(cRes.data) ? cRes.data : []);
      setState("content");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selectedStaff) {
      setAvailability({});
      return;
    }
    api
      .get<any[]>("/timetable/availability", { params: { staff_membership_id: selectedStaff } })
      .then((res) => {
        const next: Record<string, boolean> = {};
        (Array.isArray(res.data) ? res.data : []).forEach((row: any) => {
          const p = periods.find((x) => x.period_id === row.period_id);
          if (!p) return;
          next[`${row.day_of_week}-${p.period_num}`] = !!row.available;
        });
        setAvailability(next);
      })
      .catch(() => setAvailability({}));
  }, [selectedStaff, periods]);

  const savePeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post("/timetable/periods", periodForm);
      toast("Period saved", { type: "success" });
      await load();
    } catch (err) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not save period", { type: "error" });
    }
  };

  const saveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post("/timetable/lesson-cards", cardForm);
      toast("Lesson card saved", { type: "success" });
      setCardForm({ subject_name: "", weekly_freq: 1, double_period: false, preferred_room: "" });
      await load();
    } catch (err) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not save lesson card", { type: "error" });
    }
  };

  const generate = async () => {
    try {
      const res = await api.post<{ schedule: any[]; unplaced: number; unplaced_details?: any[] }>("/timetable/generate", {}, { params: { days } });
      const next = Array.isArray(res.data.schedule) ? res.data.schedule : [];
      setSchedule(next);
      setUnplaced(res.data.unplaced ?? 0);
      setUnplacedDetails(Array.isArray(res.data.unplaced_details) ? res.data.unplaced_details : []);
      const trimmed = history.slice(0, historyIndex + 1);
      setHistory([...trimmed, next]);
      setHistoryIndex(trimmed.length);
      toast("Timetable generated", { type: "success" });
    } catch (err) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not generate", { type: "error" });
    }
  };

  const toggleAvailability = async (day: number, period: Period) => {
    if (!selectedStaff) return;
    const key = `${day}-${period.period_num}`;
    const nextValue = !(availability[key] ?? true);
    setAvailability((prev) => ({ ...prev, [key]: nextValue }));
    try {
      await api.post("/timetable/availability", {
        staff_membership_id: selectedStaff,
        day_of_week: day,
        period_id: period.period_id,
        available: nextValue,
      });
    } catch (err) {
      setAvailability((prev) => ({ ...prev, [key]: !nextValue }));
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not save availability", { type: "error" });
    }
  };

  const undo = () => {
    if (historyIndex > 0) {
      const idx = historyIndex - 1;
      setHistoryIndex(idx);
      setSchedule(history[idx]);
    }
  };
  const redo = () => {
    if (historyIndex < history.length - 1) {
      const idx = historyIndex + 1;
      setHistoryIndex(idx);
      setSchedule(history[idx]);
    }
  };
  const removeSlot = (i: number) => {
    const next = schedule.filter((_, idx) => idx !== i);
    setSchedule(next);
    const trimmed = history.slice(0, historyIndex + 1);
    setHistory([...trimmed, next]);
    setHistoryIndex(trimmed.length);
  };

  const loadSaved = async () => {
    try {
      const res = await api.get<any[]>("/timetable/timetables");
      setSavedTimetables(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not load saved timetables", { type: "error" });
    }
  };

  const saveCurrent = async () => {
    try {
      await api.post("/timetable/timetables", { name: saveName || "Timetable", schedule });
      toast("Timetable saved", { type: "success" });
      setSaveName("");
      await loadSaved();
    } catch (err) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not save timetable", { type: "error" });
    }
  };

  const loadSavedTimetable = async (id: string) => {
    if (schedule.length > 0 && !window.confirm("Replace the current schedule?")) {
      return;
    }
    try {
      const res = await api.get<any>(`/timetable/timetables/${id}`);
      if (Array.isArray(res.data.schedule)) {
        setSchedule(res.data.schedule);
      }
      setSelectedSavedId(res.data.timetable_id || id);
      toast("Timetable loaded", { type: "success" });
    } catch (err) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not load timetable", { type: "error" });
    }
  };

  const saveChanges = async () => {
    if (!selectedSavedId) {
      toast("Load a saved timetable first", { type: "error" });
      return;
    }
    try {
      await api.put(`/timetable/timetables/${selectedSavedId}`, { schedule });
      toast("Changes saved", { type: "success" });
      await loadSaved();
    } catch (err) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not save changes", { type: "error" });
    }
  };

  const deleteSavedTimetable = async (id: string) => {
    try {
      await api.delete(`/timetable/timetables/${id}`);
      toast("Timetable deleted", { type: "success" });
      await loadSaved();
    } catch (err) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not delete timetable", { type: "error" });
    }
  };

  useEffect(() => {
    void loadSaved();
  }, []);

  const exportPdf = async () => {
    try {
      const res = await api.get("/timetable/export", { responseType: "blob", params: { days } });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "timetable.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not export", { type: "error" });
    }
  };

  const exportXlsx = async () => {
    try {
      const res = await api.get("/timetable/export.xlsx", { responseType: "blob", params: { days } });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "timetable.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not export", { type: "error" });
    }
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" onRetry={() => void load()} />;

  return (
    <div className="space-y-6">
      <h1 className="text-display">Timetable</h1>

      <Card>
        <h2 className="text-lg font-semibold mb-4">Periods</h2>
        <form onSubmit={savePeriod} className="grid gap-3 sm:grid-cols-4 mb-4">
          <input
            type="number"
            min={1}
            max={8}
            value={periodForm.period_num}
            onChange={(e) => setPeriodForm({ ...periodForm, period_num: Number(e.target.value) })}
            className="border rounded p-2"
            placeholder="Period"
          />
          <input
            type="time"
            value={periodForm.start_time}
            onChange={(e) => setPeriodForm({ ...periodForm, start_time: e.target.value })}
            className="border rounded p-2"
          />
          <input
            type="time"
            value={periodForm.end_time}
            onChange={(e) => setPeriodForm({ ...periodForm, end_time: e.target.value })}
            className="border rounded p-2"
          />
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={periodForm.is_break}
              onChange={(e) => setPeriodForm({ ...periodForm, is_break: e.target.checked })}
            />
            Break
          </label>
          <div className="sm:col-span-4">
            <Button type="submit">Save period</Button>
          </div>
        </form>
        <ul className="space-y-2">
          {periods.map((p) => (
            <li key={p.period_id} className="flex justify-between border rounded p-2">
              <span>Period {p.period_num}</span>
              <span>{p.start_time} - {p.end_time}</span>
              <span>{p.is_break ? "Break" : "Lesson"}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold mb-4">Lesson cards</h2>
        <form onSubmit={saveCard} className="grid gap-3 sm:grid-cols-2 mb-4">
          <input
            value={cardForm.subject_name}
            onChange={(e) => setCardForm({ ...cardForm, subject_name: e.target.value })}
            className="border rounded p-2"
            placeholder="Subject"
            required
          />
          <input
            type="number"
            min={1}
            value={cardForm.weekly_freq}
            onChange={(e) => setCardForm({ ...cardForm, weekly_freq: Number(e.target.value) })}
            className="border rounded p-2"
            placeholder="Weekly frequency"
          />
          <input
            value={cardForm.preferred_room}
            onChange={(e) => setCardForm({ ...cardForm, preferred_room: e.target.value })}
            className="border rounded p-2"
            placeholder="Preferred room"
          />
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={cardForm.double_period}
              onChange={(e) => setCardForm({ ...cardForm, double_period: e.target.checked })}
            />
            Double period
          </label>
          <div className="sm:col-span-2">
            <Button type="submit">Save lesson card</Button>
          </div>
        </form>
        <ul className="space-y-2">
          {cards.map((c) => (
            <li key={c.lesson_card_id} className="flex justify-between border rounded p-2">
              <span>{c.subject_name}</span>
              <span>{c.weekly_freq}x/week</span>
              <span>{c.preferred_room}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold mb-4">Generated timetable</h2>
        <div className="flex gap-2 mb-4 items-center flex-wrap">
          <label className="text-sm">Days</label>
          <input type="number" min={1} max={7} value={days} onChange={(e) => setDays(Number(e.target.value))} className="border rounded p-2 w-20" />
          <Button onClick={() => void generate()}>Generate</Button>
          <Button variant="secondary" onClick={() => void exportPdf()}>Export PDF</Button>
          <Button variant="secondary" onClick={() => void exportXlsx()}>Export Excel</Button>
          <Button variant="secondary" onClick={undo} disabled={historyIndex <= 0}>Undo</Button>
          <Button variant="secondary" onClick={redo} disabled={historyIndex >= history.length - 1}>Redo</Button>
          <Button variant="secondary" onClick={() => window.print()}>Print</Button>
        </div>
        {unplaced > 0 && <p className="text-sm text-amber-600 dark:text-amber-300 mb-2">{unplaced} lesson(s) could not be placed.</p>}
        {unplacedDetails.length > 0 && (
          <ul className="text-xs text-amber-700 dark:text-amber-300 mb-2 list-disc pl-5">
            {unplacedDetails.map((u, i) => (
              <li key={i}>
                {u.subject_name}: {u.reason}
                {u.staff_membership_id ? ` (teacher ${u.staff_membership_id})` : ""}
                {u.class_group_id ? ` (class ${u.class_group_id})` : ""}
              </li>
            ))}
          </ul>
        )}
        <ul className="space-y-1 text-sm">
          {schedule.map((s, i) => (
            <li key={i} className="flex justify-between">
              <span>{s.day_label} P{s.period_num} {s.start_time}-{s.end_time}: {s.subject_name} {s.room ? `(${s.room})` : ""}</span>
              <button className="text-red-600 dark:text-red-300 text-xs" onClick={() => removeSlot(i)}>Remove</button>
            </li>
          ))}
        </ul>

        {schedule.length > 0 && (
          <div className="mt-6">
            <h3 className="font-semibold mb-2">Weekly grid</h3>
            <div className="flex gap-2 mb-3">
              <select value={viewMode} onChange={(e) => setViewMode(e.target.value as "class" | "teacher")} className="border rounded p-2">
                <option value="class">By class</option>
                <option value="teacher">By teacher</option>
              </select>
              <select value={selectedKey} onChange={(e) => setSelectedKey(e.target.value)} className="border rounded p-2">
                <option value="">All</option>
                {Array.from(new Set(schedule.map((s) => (viewMode === "class" ? s.class_group_id : s.staff_membership_id) || "unassigned"))).map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs border">
                <thead>
                  <tr>
                    <th className="border p-1">Period</th>
                    {Array.from({ length: days }, (_, i) => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i]).map((d, i) => (
                      <th key={i} className="border p-1">{d}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {periods.filter((p) => !p.is_break).sort((a, b) => a.period_num - b.period_num).map((p) => (
                    <tr key={p.period_id}>
                      <td className="border p-1">P{p.period_num}</td>
                      {Array.from({ length: days }, (_, i) => i).map((d) => {
                        const slot = schedule.find((s) => {
                          if (s.day !== d || s.period_num !== p.period_num) return false;
                          if (selectedKey && selectedKey !== "All") {
                            const key = viewMode === "class" ? s.class_group_id : s.staff_membership_id;
                            return (key || "unassigned") === selectedKey;
                          }
                          return true;
                        });
                        const slotIndex = slot ? schedule.indexOf(slot) : -1;
                        return (
                          <td
                            key={d}
                            className="border p-1 min-h-[2rem]"
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={() => {
                              if (dragIndex === null) return;
                              const dragged = schedule[dragIndex];
                              const conflict = schedule.some((s, idx) => {
                                if (idx === dragIndex) return false;
                                if (s.day !== d || s.period_num !== p.period_num) return false;
                                if (dragged?.staff_membership_id && s.staff_membership_id === dragged.staff_membership_id) return true;
                                if (dragged?.class_group_id && s.class_group_id === dragged.class_group_id) return true;
                                return false;
                              });
                              if (conflict) {
                                toast("That slot conflicts with an existing booking", { type: "error" });
                                setDragIndex(null);
                                return;
                              }
                              const period = periods.find((pp) => pp.period_num === p.period_num);
                              const next = schedule.map((s, idx) =>
                                idx === dragIndex
                                  ? { ...s, day: d, day_label: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][d], period_num: p.period_num, start_time: period?.start_time ?? s.start_time, end_time: period?.end_time ?? s.end_time }
                                  : s
                              );
                              setSchedule(next);
                              const trimmed = history.slice(0, historyIndex + 1);
                              setHistory([...trimmed, next]);
                              setHistoryIndex(trimmed.length);
                              setDragIndex(null);
                            }}
                          >
                            {slot ? (
                              <span draggable onDragStart={() => setDragIndex(slotIndex)} className="cursor-move">
                                {slot.subject_name}{slot.room ? ` (${slot.room})` : ""}
                              </span>
                            ) : ""}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>

      <Card>
        <h2 className="text-lg font-semibold mb-4">Saved timetables</h2>
        <div className="flex gap-2 mb-4 items-center">
          <input
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            className="border rounded p-2 flex-1"
            placeholder="Timetable name"
          />
          <Button onClick={() => void saveCurrent()}>Save current</Button>
          <Button variant="secondary" onClick={() => void saveChanges()}>Save changes</Button>
        </div>
        <ul className="space-y-2">
          {savedTimetables.map((t) => (
            <li key={t.timetable_id} className="flex justify-between items-center border rounded p-2">
              <span>{t.name}</span>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => void loadSavedTimetable(t.timetable_id)}>Load</Button>
                <Button variant="secondary" onClick={() => void deleteSavedTimetable(t.timetable_id)}>Delete</Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold mb-4">Teacher availability</h2>
        <div className="flex gap-2 mb-4 items-center">
          <select
            value={selectedStaff}
            onChange={(e) => setSelectedStaff(e.target.value)}
            className="border rounded p-2 flex-1"
          >
            <option value="">Select teacher</option>
            {Array.from(new Set(cards.map((c) => c.staff_membership_id).filter(Boolean))).map((id) => (
              <option key={id as string} value={id as string}>
                {id}
              </option>
            ))}
          </select>
        </div>
        {selectedStaff ? (
          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse border">
              <thead>
                <tr>
                  <th className="border p-2">Day</th>
                  {periods
                    .filter((p) => !p.is_break)
                    .map((p) => (
                      <th key={p.period_id} className="border p-2">
                        P{p.period_num}
                      </th>
                    ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: days }, (_, day) => (
                  <tr key={day}>
                    <td className="border p-2">Day {day + 1}</td>
                    {periods
                      .filter((p) => !p.is_break)
                      .map((p) => {
                        const key = `${day}-${p.period_num}`;
                        const available = availability[key] ?? true;
                        return (
                          <td key={p.period_id} className="border p-2 text-center">
                            <button
                              type="button"
                              onClick={() => void toggleAvailability(day, p)}
                              className={`rounded px-2 py-1 text-xs font-semibold ${
                                available ? "bg-success-50 text-success-700" : "bg-danger-50 text-danger-700"
                              }`}
                            >
                              {available ? "Free" : "Busy"}
                            </button>
                          </td>
                        );
                      })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>
    </div>
  );
}