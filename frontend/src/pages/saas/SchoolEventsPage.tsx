import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import Card from "../../components/atoms/Card";
import Button from "../../components/atoms/Button";
import { useToast } from "../../components/toast/ToastProvider";
import ViewState from "../../components/organisms/ViewState";

type SchoolEvent = {
  event_id: string;
  title: string;
  description?: string;
  event_date: string;
  image_url?: string;
};

export default function SchoolEventsPage() {
  const { toast } = useToast();

  const handleExport = (format: "csv" | "xlsx") => {
    const url = `/exports/events?format=${format}`;
    api.get(url, { responseType: "blob" }).then((r) => {
      const blob = new Blob([r.data]);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `events.${format}`;
      link.click();
      URL.revokeObjectURL(link.href);
    }).catch(() => toast("Export failed", { type: "error" }));
  };
  const [events, setEvents] = useState<SchoolEvent[]>([]);
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [form, setForm] = useState({ title: "", description: "", event_date: "", image_url: "" });
  const [file, setFile] = useState<File | null>(null);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await api.get<SchoolEvent[]>("/events");
      setEvents(Array.isArray(res.data) ? res.data : []);
      setState("content");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toDataUrl = (f: File) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ""));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(f);
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (file) {
      if (!file.type.startsWith("image/")) {
        toast("Image must be an image file", { type: "error" });
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        toast("Image must be 2 MB or smaller", { type: "error" });
        return;
      }
    }
    if (Number.isNaN(new Date(form.event_date).getTime())) {
      toast("Event date is invalid", { type: "error" });
      return;
    }
    try {
      let imageUrl = form.image_url.trim() || undefined;
      if (file) {
        imageUrl = await toDataUrl(file);
      }
      await api.post("/events", {
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        event_date: new Date(form.event_date).toISOString(),
        image_url: imageUrl,
      });
      toast("Event posted", { type: "success" });
      setForm({ title: "", description: "", event_date: "", image_url: "" });
      setFile(null);
      await load();
    } catch (err) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not post event", { type: "error" });
    }
  };

  const remove = async (id: string) => {
    try {
      await api.delete(`/events/${id}`);
      toast("Event deleted", { type: "success" });
      await load();
    } catch (err) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not delete event", { type: "error" });
    }
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" onRetry={() => void load()} />;

  return (
    <div className="max-w-4xl mx-auto p-4 space-y-6">
      <Card>
        <h2 className="text-lg font-semibold mb-4">Post school event</h2>
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          <label className="block text-sm font-medium">Title
            <input
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="border rounded p-2 w-full"
              placeholder="Event title"
              required
            />
          </label>
          <label className="block text-sm font-medium">Description
            <textarea
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="border rounded p-2 w-full"
              placeholder="Description (optional)"
              rows={3}
            />
          </label>
          <label className="block text-sm font-medium">Date and time
            <input
              type="datetime-local"
              value={form.event_date}
              onChange={(e) => setForm({ ...form, event_date: e.target.value })}
              className="border rounded p-2 w-full"
              required
            />
          </label>
          <label className="block text-sm font-medium">Image URL
            <input
              value={form.image_url}
              onChange={(e) => setForm({ ...form, image_url: e.target.value })}
              className="border rounded p-2 w-full"
              placeholder="Image URL (optional)"
            />
          </label>
          <label className="block text-sm font-medium">Image file
            <input
              type="file"
              accept="image/*"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="border rounded p-2 w-full"
            />
          </label>
          <Button type="submit">Post event</Button>
        </form>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="text-lg font-semibold">School events</h2>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => handleExport("csv")}>
              Export CSV
            </button>
            <button type="button" className="btn-secondary" onClick={() => handleExport("xlsx")}>
              Export XLSX
            </button>
          </div>
        </div>
        <ul className="space-y-3">
          {events.map((ev) => (
            <li key={ev.event_id} className="border rounded p-3 flex justify-between gap-3">
              <div>
                <div className="font-semibold">{ev.title}</div>
                {ev.description ? <div className="text-sm text-slate-600 dark:text-slate-300">{ev.description}</div> : null}
                <div className="text-xs text-slate-500 dark:text-slate-400">{new Date(ev.event_date).toLocaleString()}</div>
                {ev.image_url ? <img src={ev.image_url} alt={ev.title} className="mt-2 max-h-40 rounded" /> : null}
              </div>
              <Button variant="secondary" onClick={() => void remove(ev.event_id)}>Delete</Button>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}