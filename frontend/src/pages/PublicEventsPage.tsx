import { useEffect, useState } from "react";
import { api } from "../lib/api";
import Card from "../components/atoms/Card";

type SchoolEvent = {
  event_id: string;
  title: string;
  description?: string;
  event_date: string;
  image_url?: string;
};

export default function PublicEventsPage() {
  const [events, setEvents] = useState<SchoolEvent[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    api
      .get<SchoolEvent[]>("/events/public")
      .then((res) => {
        if (!alive) return;
        setEvents(Array.isArray(res.data) ? res.data : []);
      })
      .catch(() => {
        if (alive) setEvents([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="max-w-4xl mx-auto p-4 space-y-4">
      <h1 className="text-2xl font-bold">School events</h1>
      {loading ? <p>Loading events...</p> : null}
      {!loading && events.length === 0 ? <p>No upcoming events.</p> : null}
      <div className="space-y-4">
        {events.map((ev) => (
          <Card key={ev.event_id}>
            <h2 className="text-lg font-semibold">{ev.title}</h2>
            {ev.description ? <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-1">{ev.description}</p> : null}
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">{new Date(ev.event_date).toLocaleString()}</p>
            {ev.image_url ? <img src={ev.image_url} alt={ev.title} className="mt-3 max-h-64 rounded" /> : null}
          </Card>
        ))}
      </div>
    </div>
  );
}