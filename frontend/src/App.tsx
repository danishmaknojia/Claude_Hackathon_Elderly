import { FormEvent, useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

import { api } from "./api";
import type {
  AvailabilitySnapshot,
  AvailabilityState,
  BootstrapResponse,
  CareEvent,
  EventCategory,
  FamilyMember,
  SharedStrainCard,
  StrainIndicator,
  WellbeingInsights,
} from "./types";

type View = "dashboard" | "calendar" | "wellbeing" | "family";

const MEDICAL_TYPES = [
  "Doctor appointment",
  "Cardiology appointment",
  "Blood draw",
  "Eye exam",
  "Dentist appointment",
  "Medication pickup",
  "Physical therapy",
];
const DAILY_LIFE_TYPES = [
  "Grocery run",
  "Companionship visit",
  "Meal preparation",
  "House tidying",
  "Laundry & linens",
];
const eventTypes = [...MEDICAL_TYPES, ...DAILY_LIFE_TYPES];

const CATEGORY_ICON: Record<EventCategory, string> = {
  medical: "\u2695",   // medical symbol
  daily_life: "\u2764", // heart
};

function categoryForType(type: string): EventCategory {
  return MEDICAL_TYPES.includes(type) ? "medical" : "daily_life";
}

function memberInitials(name: string) {
  return name.split(" ").map((w) => w[0]).join("").toUpperCase().slice(0, 2);
}

function memberColor(memberId: string) {
  const palette = ["#4a7c59", "#346a9c", "#b85f42", "#7c6b9a", "#c48f3c"];
  const idx = Math.abs(memberId.split("").reduce((a, c) => a + c.charCodeAt(0), 0)) % palette.length;
  return palette[idx];
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function driveMinutes(km: number): number {
  return Math.max(1, Math.round((km / 30) * 60));
}

const availabilityTone: Record<AvailabilityState, string> = {
  available: "available",
  busy: "busy",
  maybe: "maybe",
};

const statusTone: Record<CareEvent["status"], string> = {
  unassigned: "unassigned",
  claimed: "claimed",
  completed: "completed",
};

const URGENCY_LABEL: Record<number, string> = { 1: "Low", 2: "Med", 3: "High" };
const URGENCY_CLASS: Record<number, string> = { 1: "urgency-low", 2: "urgency-med", 3: "urgency-high" };

const strainTone: Record<StrainIndicator, string> = {
  doing_well: "doing-well",
  stretched: "stretched",
  needs_support: "needs-support",
};

const strainRingColor: Record<StrainIndicator, string> = {
  doing_well: "#527d56",
  stretched: "#c48f3c",
  needs_support: "#b85f42",
};

const BREAKDOWN_META: Record<string, { label: string; color: string; description: string }> = {
  base_load: {
    label: "Care load",
    color: "#143d34",
    description: "Weighted sum of your care events based on type, recency, and urgency.",
  },
  time_commitment: {
    label: "Time spent",
    color: "#7c9a7a",
    description: "Total hours committed to care events, weighted to reflect duration impact.",
  },
  clustering: {
    label: "Back-to-back",
    color: "#d6a86c",
    description: "Penalty for care events on consecutive days, which compounds fatigue.",
  },
  travel: {
    label: "Travel",
    color: "#346a9c",
    description: "Drive-time load from your home to each care event, calculated from your address. View the Map tab for locations.",
  },
  self_report: {
    label: "Energy level",
    color: "#b85f42",
    description: "Based on your energy check-in. Lower reported energy increases this score.",
  },
};

function ScoreRing({ score, indicator, size = 160 }: { score: number; indicator: StrainIndicator; size?: number }) {
  const r = 65;
  const cx = 80;
  const cy = 80;
  const strokeWidth = 10;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - score / 100);
  const color = strainRingColor[indicator];
  return (
    <svg width={size} height={size} viewBox="0 0 160 160" className="score-ring">
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(20,61,52,0.08)" strokeWidth={strokeWidth} />
      <circle
        cx={cx} cy={cy} r={r} fill="none" stroke={color} strokeWidth={strokeWidth}
        strokeDasharray={circumference} strokeDashoffset={offset} strokeLinecap="round"
        transform={`rotate(-90 ${cx} ${cy})`}
        className="score-ring-fill"
      />
      <text x={cx} y={cy - 8} textAnchor="middle" dominantBaseline="central" className="score-ring-value">
        {score}
      </text>
      <text x={cx} y={cy + 18} textAnchor="middle" dominantBaseline="central" className="score-ring-unit">
        / 100
      </text>
    </svg>
  );
}

function toLocalInputValue(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function nextLocalSlot(offsetHours: number) {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  now.setHours(now.getHours() + offsetHours);
  return toLocalInputValue(now);
}

function toApiDateTime(value: string) {
  return new Date(value).toISOString();
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function relativeSummaryTimestamp(value: string | null) {
  if (!value) {
    return "Not generated yet";
  }
  return `Updated ${new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value))}`;
}

function getCalendarDays(year: number, month: number) {
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const startOffset = firstDay.getDay();
  const days: Array<{ date: Date; outside: boolean }> = [];

  for (let i = startOffset - 1; i >= 0; i--) {
    const d = new Date(year, month, -i);
    days.push({ date: d, outside: true });
  }
  for (let d = 1; d <= lastDay.getDate(); d++) {
    days.push({ date: new Date(year, month, d), outside: false });
  }
  const remaining = 7 - (days.length % 7);
  if (remaining < 7) {
    for (let i = 1; i <= remaining; i++) {
      days.push({ date: new Date(year, month + 1, i), outside: true });
    }
  }
  return days;
}

function isSameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function formatMonthYear(date: Date) {
  return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(date);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function advanceEnd(startValue: string, durationMinutes = 60): string {
  const d = new Date(startValue);
  if (isNaN(d.getTime())) return "";
  d.setMinutes(d.getMinutes() + durationMinutes);
  return toLocalInputValue(d);
}

function countSharedLoad(events: CareEvent[], memberId: string) {
  return events.filter((event) => event.assigned_family_member_id === memberId).length;
}

function availabilityNudge(
  event: CareEvent,
  currentAvailability: AvailabilitySnapshot | undefined,
  sharedStrain: SharedStrainCard[],
) {
  if (event.status !== "unassigned" || currentAvailability?.state !== "available") {
    return null;
  }
  const stretchedCount = sharedStrain.filter(
    (card) => card.member_id !== currentAvailability.member_id && card.indicator !== "doing_well",
  ).length;
  if (stretchedCount === 0) {
    return null;
  }
  return `${stretchedCount} family member${stretchedCount > 1 ? "s are" : " is"} currently stretched. You have availability for this event.`;
}

export default function App() {
  const [memberId, setMemberId] = useState("member-1");
  const [view, setView] = useState<View>("dashboard");
  const [data, setData] = useState<BootstrapResponse | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [availability, setAvailability] = useState<AvailabilitySnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [eventForm, setEventForm] = useState({
    type: eventTypes[0],
    title: "",
    starts_at: nextLocalSlot(24),
    ends_at: nextLocalSlot(25),
    location: "",
    notes: "",
    urgency: "2",
  });
  const [calendarForm, setCalendarForm] = useState({
    title: "",
    starts_at: nextLocalSlot(2),
    ends_at: nextLocalSlot(3),
    availability: "busy",
    notes: "",
  });
  const [completeForm, setCompleteForm] = useState({
    post_event_notes: "",
    doctor_notes: "",
    observations: "",
  });
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDay, setSelectedDay] = useState<Date>(new Date());
  const [expandedEntryId, setExpandedEntryId] = useState<string | null>(null);
  const [dashMonth, setDashMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [dashSelectedDay, setDashSelectedDay] = useState<Date>(new Date());
  const [wellbeingInsights, setWellbeingInsights] = useState<WellbeingInsights | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [wellbeingSheet, setWellbeingSheet] = useState<"trends" | "family" | "map" | null>(null);
  const [breakdownInfo, setBreakdownInfo] = useState<string | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editEventForm, setEditEventForm] = useState({ type: "", title: "", starts_at: "", ends_at: "", location: "", notes: "", urgency: "2" });
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editEntryForm, setEditEntryForm] = useState({ title: "", starts_at: "", ends_at: "", availability: "busy", notes: "" });

  const eventEndRef = useRef<HTMLInputElement>(null);
  const calendarEndRef = useRef<HTMLInputElement>(null);
  const editEventEndRef = useRef<HTMLInputElement>(null);
  const editEntryEndRef = useRef<HTMLInputElement>(null);

  async function loadBootstrap(nextMemberId: string) {
    setLoading(true);
    setError(null);
    try {
      const bootstrap = await api.getBootstrap(nextMemberId);
      setData(bootstrap);
      setSelectedEventId((current) => {
        if (current && bootstrap.care_events.some((event) => event.id === current)) {
          return current;
        }
        return bootstrap.care_events[0]?.id ?? null;
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Unable to load CareCircle");
    } finally {
      setLoading(false);
    }
  }

  async function refreshAvailability(eventId: string) {
    try {
      const snapshots = await api.getAvailability(eventId);
      setAvailability(snapshots);
    } catch (availabilityError) {
      setError(
        availabilityError instanceof Error
          ? availabilityError.message
          : "Unable to load availability snapshots",
      );
    }
  }

  useEffect(() => {
    void loadBootstrap(memberId);
  }, [memberId]);

  useEffect(() => {
    if (selectedEventId) {
      void refreshAvailability(selectedEventId);
    } else {
      setAvailability([]);
    }
  }, [selectedEventId]);

  useEffect(() => {
    if (view === "wellbeing") {
      setInsightsLoading(true);
      api.getWellbeingInsights(memberId)
        .then(setWellbeingInsights)
        .catch(() => setWellbeingInsights(null))
        .finally(() => setInsightsLoading(false));
    }
  }, [view, memberId]);

  useEffect(() => {
    if (wellbeingSheet !== "map" || !mapContainerRef.current || !data) return;
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    const patient = data.patient;
    const me = data.family_members.find((m) => m.id === memberId);
    const centerLat = patient.home_lat ?? 35.9981;
    const centerLng = patient.home_lng ?? -78.9065;

    const map = L.map(mapContainerRef.current, { scrollWheelZoom: false }).setView([centerLat, centerLng], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 18,
    }).addTo(map);
    mapRef.current = map;

    const allCoords: L.LatLngExpression[] = [];

    if (patient.home_lat != null && patient.home_lng != null) {
      L.circleMarker([patient.home_lat, patient.home_lng], {
        radius: 10,
        fillColor: "#b85f42",
        color: "#fff",
        weight: 2.5,
        fillOpacity: 0.95,
      })
        .addTo(map)
        .bindPopup(`<strong>${patient.name}'s home</strong><br/>${patient.home_address}`);
      allCoords.push([patient.home_lat, patient.home_lng]);
    }

    for (const fm of data.family_members) {
      if (fm.home_lat == null || fm.home_lng == null) continue;
      const isMe = fm.id === memberId;
      L.circleMarker([fm.home_lat, fm.home_lng], {
        radius: isMe ? 9 : 6,
        fillColor: isMe ? "#143d34" : "#8fa898",
        color: "#fff",
        weight: 2,
        fillOpacity: 0.9,
      })
        .addTo(map)
        .bindPopup(`<strong>${fm.name}</strong> (${fm.relationship})<br/>${fm.home_address}`);
      allCoords.push([fm.home_lat, fm.home_lng]);
    }

    const seen = new Set<string>();
    for (const ev of data.care_events) {
      if (ev.location_lat == null || ev.location_lng == null || !ev.location) continue;
      const key = `${ev.location_lat},${ev.location_lng}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const isMedical = ev.category === "medical";
      let popupExtra = "";
      if (me?.home_lat != null && me?.home_lng != null) {
        const km = haversineKm(me.home_lat, me.home_lng, ev.location_lat, ev.location_lng);
        popupExtra = `<br/><em>${driveMinutes(km)} min drive from your home</em>`;
      }
      L.circleMarker([ev.location_lat, ev.location_lng], {
        radius: 7,
        fillColor: isMedical ? "#c0392b" : "#2980b9",
        color: "#fff",
        weight: 2,
        fillOpacity: 0.85,
      })
        .addTo(map)
        .bindPopup(`<strong>${ev.location}</strong>${popupExtra}`);
      allCoords.push([ev.location_lat, ev.location_lng]);
    }

    if (allCoords.length > 1) {
      map.fitBounds(L.latLngBounds(allCoords), { padding: [35, 35] });
    }
    setTimeout(() => map.invalidateSize(), 300);

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [wellbeingSheet, memberId, data]);

  if (loading && !data) {
    return <main className="loading-shell">Loading CareCircle...</main>;
  }

  if (!data) {
    return <main className="loading-shell">Unable to load data.</main>;
  }

  const selectedEvent =
    data.care_events.find((event) => event.id === selectedEventId) ?? data.care_events[0] ?? null;
  const selectedAvailability = availability.find((snapshot) => snapshot.member_id === memberId);
  const nudge = selectedEvent ? availabilityNudge(selectedEvent, selectedAvailability, data.shared_strain) : null;
  const claimedOverlay = data.care_events
    .filter((event) => event.assigned_family_member_id === data.current_member.id)
    .map((event) => ({
      id: event.id,
      title: `${event.title} (care event)`,
      starts_at: event.starts_at,
      ends_at: event.ends_at,
      availability: "available" as AvailabilityState,
      notes: event.notes,
      type: "care" as const,
      category: event.category,
    }));
  const privateCalendar = data.my_calendar.map((entry) => ({ ...entry, type: "private" as const }));
  const calendarRail = [...privateCalendar, ...claimedOverlay].sort((left, right) =>
    left.starts_at.localeCompare(right.starts_at),
  );

  async function afterMutation(nextMessage: string) {
    await loadBootstrap(memberId);
    if (selectedEventId) {
      await refreshAvailability(selectedEventId);
    }
    setMessage(nextMessage);
  }

  async function handleCreateEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.createEvent({
        ...eventForm,
        category: categoryForType(eventForm.type),
        starts_at: toApiDateTime(eventForm.starts_at),
        ends_at: toApiDateTime(eventForm.ends_at),
        urgency: Number(eventForm.urgency),
        created_by: memberId,
      });
      setEventForm({
        type: eventTypes[0],
        title: "",
        starts_at: nextLocalSlot(24),
        ends_at: nextLocalSlot(25),
        location: "",
        notes: "",
        urgency: "2",
      });
      await afterMutation("Added a new care need to the patient calendar.");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Unable to create care event");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleClaimEvent() {
    if (!selectedEvent) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.claimEvent(selectedEvent.id, memberId);
      await afterMutation("You claimed this care event.");
    } catch (claimError) {
      setError(claimError instanceof Error ? claimError.message : "Unable to claim event");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCompleteEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedEvent) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.completeEvent(selectedEvent.id, {
        member_id: memberId,
        post_event_notes: completeForm.post_event_notes,
        doctor_notes: completeForm.doctor_notes,
        observations: completeForm.observations,
        documents: [],
      });
      setCompleteForm({
        post_event_notes: "",
        doctor_notes: "",
        observations: "",
      });
      await afterMutation("Marked the care event complete and refreshed the care summary.");
    } catch (completeError) {
      setError(completeError instanceof Error ? completeError.message : "Unable to complete event");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCalendarEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.createCalendarEntry({
        ...calendarForm,
        starts_at: toApiDateTime(calendarForm.starts_at),
        ends_at: toApiDateTime(calendarForm.ends_at),
        member_id: memberId,
      });
      setCalendarForm({
        title: "",
        starts_at: nextLocalSlot(2),
        ends_at: nextLocalSlot(3),
        availability: "busy",
        notes: "",
      });
      await afterMutation("Saved a private availability block.");
    } catch (calendarError) {
      setError(calendarError instanceof Error ? calendarError.message : "Unable to save calendar block");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRefreshSummary() {
    setSubmitting(true);
    setError(null);
    try {
      await api.refreshSummary();
      await afterMutation("Refreshed the patient life summary.");
    } catch (summaryError) {
      setError(summaryError instanceof Error ? summaryError.message : "Unable to refresh summary");
    } finally {
      setSubmitting(false);
    }
  }

  function startEditEvent(ev: CareEvent) {
    setEditingEventId(ev.id);
    setEditEventForm({
      type: ev.type,
      title: ev.title,
      starts_at: toLocalInputValue(new Date(ev.starts_at)),
      ends_at: toLocalInputValue(new Date(ev.ends_at)),
      location: ev.location ?? "",
      notes: ev.notes,
      urgency: String(ev.urgency),
    });
  }

  async function handleSaveEvent(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingEventId) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.updateEvent(editingEventId, {
        type: editEventForm.type,
        category: categoryForType(editEventForm.type),
        title: editEventForm.title,
        starts_at: toApiDateTime(editEventForm.starts_at),
        ends_at: toApiDateTime(editEventForm.ends_at),
        location: editEventForm.location || null,
        notes: editEventForm.notes,
        urgency: Number(editEventForm.urgency),
      });
      setEditingEventId(null);
      await afterMutation("Event updated.");
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to update event"); }
    finally { setSubmitting(false); }
  }

  function startEditEntry(entry: { id: string; title: string; starts_at: string; ends_at: string; availability: AvailabilityState; notes: string | null }) {
    setEditingEntryId(entry.id);
    setEditEntryForm({
      title: entry.title,
      starts_at: toLocalInputValue(new Date(entry.starts_at)),
      ends_at: toLocalInputValue(new Date(entry.ends_at)),
      availability: entry.availability,
      notes: entry.notes ?? "",
    });
  }

  async function handleSaveEntry(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingEntryId) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.updateCalendarEntry(editingEntryId, {
        title: editEntryForm.title,
        starts_at: toApiDateTime(editEntryForm.starts_at),
        ends_at: toApiDateTime(editEntryForm.ends_at),
        availability: editEntryForm.availability as AvailabilityState,
        notes: editEntryForm.notes || null,
      });
      setEditingEntryId(null);
      await afterMutation("Calendar entry updated.");
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to update calendar entry"); }
    finally { setSubmitting(false); }
  }

  return (
    <main className="app-shell">
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Patient-centered care coordination</p>
          <h1>CareCircle</h1>
          <p className="hero-text">
            {data.patient.name}, {data.patient.age}, with {data.patient.conditions.join(", ")}.
          </p>
          <div className="hero-meta">
            <span>{data.family.name}</span>
            <span>Invite code {data.family.invite_code}</span>
            <span>{data.patient.medications.length} active medications</span>
          </div>
        </div>
        <div className="hero-controls">
          <label className="field">
            <span>Viewing as</span>
            <select value={memberId} onChange={(event) => setMemberId(event.target.value)}>
              {data.family_members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name} · {member.relationship}
                </option>
              ))}
            </select>
          </label>
          <div className="privacy-chip">
            Shared views show availability only. Private calendar details stay hidden.
          </div>
        </div>
      </section>

      <nav className="view-switcher">
        {[
          { id: "dashboard", label: "Patient Dashboard" },
          { id: "calendar", label: "My Calendar" },
          { id: "wellbeing", label: "My Wellbeing" },
          { id: "family", label: "Family Overview" },
        ].map((item) => (
          <button
            key={item.id}
            className={view === item.id ? "active" : ""}
            onClick={() => setView(item.id as View)}
            type="button"
          >
            {item.label}
          </button>
        ))}
      </nav>

      {(message || error) && (
        <section className={`banner ${error ? "error" : "success"}`}>{error ?? message}</section>
      )}

      {view === "dashboard" && (() => {
        const today = new Date();
        const dashDays = getCalendarDays(dashMonth.getFullYear(), dashMonth.getMonth());

        const eventsForDay = (day: Date) =>
          data.care_events.filter((ev) => {
            const s = new Date(ev.starts_at);
            const e = new Date(ev.ends_at);
            const ds = new Date(day.getFullYear(), day.getMonth(), day.getDate());
            const de = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
            return s < de && e > ds;
          });

        const availableOnDay = (day: Date): FamilyMember[] => {
          const ds = new Date(day.getFullYear(), day.getMonth(), day.getDate());
          const de = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
          const freeIds = new Set<string>();
          for (const w of data.family_availability) {
            const ws = new Date(w.starts_at);
            const we = new Date(w.ends_at);
            if (w.state === "available" && ws < de && we > ds) {
              freeIds.add(w.member_id);
            }
          }
          for (const w of data.family_availability) {
            const ws = new Date(w.starts_at);
            const we = new Date(w.ends_at);
            if (w.state === "busy" && ws < de && we > ds) {
              freeIds.delete(w.member_id);
            }
          }
          return data.family_members.filter((m) => freeIds.has(m.id));
        };

        const dashDayEvents = eventsForDay(dashSelectedDay);
        const dashDayMedical = dashDayEvents.filter((e) => e.category === "medical");
        const dashDayDaily = dashDayEvents.filter((e) => e.category === "daily_life");
        const dashDayAvailable = availableOnDay(dashSelectedDay);

        return (
          <section className="dash-layout">
            <div className="summary-card card">
              <div className="section-header">
                <div>
                  <p className="section-label">Patient life summary</p>
                  <h2>Shared context for the family</h2>
                </div>
                <button type="button" className="secondary-button" onClick={handleRefreshSummary} disabled={submitting}>
                  Refresh summary
                </button>
              </div>
              <p className="summary-stamp">
                {relativeSummaryTimestamp(data.patient.summary_updated_at)} · source {data.patient.summary_source}
              </p>
              {data.patient.summary.split("\n\n").map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
              <div className="care-team">
                {data.patient.care_team_contacts.map((contact) => (
                  <div key={contact.name} className="contact-card">
                    <strong>{contact.name}</strong>
                    <span>{contact.role}</span>
                    <span>{contact.phone}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="card dash-cal-widget">
              <div className="section-header">
                <div>
                  <p className="section-label">Patient calendar</p>
                  <h2>Care needs &amp; family coverage</h2>
                </div>
              </div>

              <div className="cal-legend">
                <span className="cal-legend-item"><span className="cal-legend-swatch medical" />{CATEGORY_ICON.medical} Medical appt</span>
                <span className="cal-legend-item"><span className="cal-legend-swatch daily-life" />{CATEGORY_ICON.daily_life} Daily life help</span>
                <span className="cal-legend-item"><span className="cal-legend-swatch unassigned" />Needs volunteer</span>
                <span className="cal-legend-item"><span className="cal-legend-swatch avatar-demo" />Family available</span>
              </div>

              <div className="cal-header">
                <button
                  type="button"
                  className="cal-nav-btn"
                  onClick={() => setDashMonth((p) => new Date(p.getFullYear(), p.getMonth() - 1, 1))}
                  aria-label="Previous month"
                >&#8249;</button>
                <span className="cal-month-label">{formatMonthYear(dashMonth)}</span>
                <button
                  type="button"
                  className="cal-nav-btn"
                  onClick={() => setDashMonth((p) => new Date(p.getFullYear(), p.getMonth() + 1, 1))}
                  aria-label="Next month"
                >&#8250;</button>
                <button
                  type="button"
                  className="cal-today-btn"
                  onClick={() => { setDashMonth(new Date(today.getFullYear(), today.getMonth(), 1)); setDashSelectedDay(today); }}
                >Today</button>
              </div>

              <div className="cal-grid dash-cal-grid">
                {WEEKDAYS.map((wd) => (
                  <div key={wd} className="cal-weekday">{wd}</div>
                ))}
                {dashDays.map(({ date, outside }) => {
                  const dayEvts = eventsForDay(date);
                  const hasMedical = dayEvts.some((e) => e.category === "medical");
                  const hasDaily = dayEvts.some((e) => e.category === "daily_life");
                  const hasUnassigned = dayEvts.some((e) => e.status === "unassigned");
                  const freeMembers = availableOnDay(date);
                  const isToday = isSameDay(date, today);
                  const isSelected = isSameDay(date, dashSelectedDay);
                  const cls = [
                    "cal-day dash-cal-day",
                    outside && "outside",
                    isToday && "today",
                    isSelected && "selected",
                    hasUnassigned && "has-unassigned",
                  ].filter(Boolean).join(" ");

                  const MAX_LABELS = 3;
                  const labelEvts = dayEvts.slice(0, MAX_LABELS);
                  const overflowCount = dayEvts.length - MAX_LABELS;

                  return (
                    <button
                      key={date.toISOString()}
                      type="button"
                      className={cls}
                      onClick={() => { setDashSelectedDay(date); }}
                    >
                      <span className="cal-day-number">{date.getDate()}</span>
                      {labelEvts.length > 0 && (
                        <span className="cal-cell-labels">
                          {labelEvts.map((ev) => (
                            <span key={ev.id} className={`cal-cell-label ${ev.category === "medical" ? "medical" : "daily-life"}`}>
                              <span className="cl-icon">{CATEGORY_ICON[ev.category]}</span>
                              <span className="cl-text">{ev.title}</span>
                            </span>
                          ))}
                          {overflowCount > 0 && <span className="cal-cell-more">+{overflowCount} more</span>}
                        </span>
                      )}
                      {freeMembers.length > 0 && !outside && dayEvts.length === 0 && (
                        <span className="cal-avatars">
                          {freeMembers.slice(0, 3).map((m) => (
                            <span
                              key={m.id}
                              className="cal-avatar"
                              title={`${m.name} is available`}
                              style={{ background: memberColor(m.id) }}
                            >{memberInitials(m.name)}</span>
                          ))}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="dash-day-detail">
                <div className="dash-day-header">
                  <h3 className="cal-detail-heading">
                    {new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(dashSelectedDay)}
                  </h3>
                  {dashDayAvailable.length > 0 && (
                    <div className="dash-day-free">
                      <span className="dash-day-free-label">Available:</span>
                      {dashDayAvailable.map((m) => (
                        <span key={m.id} className="cal-avatar inline" style={{ background: memberColor(m.id) }} title={m.name}>{memberInitials(m.name)}</span>
                      ))}
                    </div>
                  )}
                </div>

                {dashDayEvents.length === 0 ? (
                  <p className="cal-empty">No care events scheduled.</p>
                ) : (
                  <>
                    {[
                      { label: "Medical", icon: CATEGORY_ICON.medical, cls: "medical", items: dashDayMedical },
                      { label: "Daily Life", icon: CATEGORY_ICON.daily_life, cls: "daily-life", items: dashDayDaily },
                    ].filter((g) => g.items.length > 0).map((group) => (
                      <div key={group.cls} className="dash-event-group">
                        <div className="dash-group-label"><span className={`cal-cat-icon ${group.cls}`}>{group.icon}</span> {group.label}</div>
                        {group.items.map((ev) => editingEventId === ev.id ? (
                          <form key={ev.id} className={`dash-event-card ${group.cls} editing`} onSubmit={handleSaveEvent}>
                            <div className="edit-form-grid">
                              <label className="field"><span>Title</span>
                                <input required value={editEventForm.title} onChange={(e) => setEditEventForm((f) => ({ ...f, title: e.target.value }))} />
                              </label>
                              <label className="field"><span>Type</span>
                                <select value={editEventForm.type} onChange={(e) => setEditEventForm((f) => ({ ...f, type: e.target.value }))}>
                                  <optgroup label="Medical">{MEDICAL_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>
                                  <optgroup label="Daily Life">{DAILY_LIFE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>
                                </select>
                              </label>
                              <label className="field"><span>Starts</span>
                                <input required type="datetime-local" value={editEventForm.starts_at} onChange={(e) => {
                                  const v = e.target.value;
                                  setEditEventForm((f) => ({ ...f, starts_at: v, ends_at: advanceEnd(v) || f.ends_at }));
                                  setTimeout(() => editEventEndRef.current?.focus(), 0);
                                }} />
                              </label>
                              <label className="field"><span>Ends</span>
                                <input ref={editEventEndRef} required type="datetime-local" value={editEventForm.ends_at} onChange={(e) => setEditEventForm((f) => ({ ...f, ends_at: e.target.value }))} />
                              </label>
                              <label className="field"><span>Location</span>
                                <input value={editEventForm.location} onChange={(e) => setEditEventForm((f) => ({ ...f, location: e.target.value }))} />
                              </label>
                              <label className="field"><span>Urgency</span>
                                <select value={editEventForm.urgency} onChange={(e) => setEditEventForm((f) => ({ ...f, urgency: e.target.value }))}>
                                  <option value="1">Low</option><option value="2">Medium</option><option value="3">High</option>
                                </select>
                              </label>
                            </div>
                            <label className="field"><span>Notes</span>
                              <textarea value={editEventForm.notes} onChange={(e) => setEditEventForm((f) => ({ ...f, notes: e.target.value }))} />
                            </label>
                            <div className="edit-actions">
                              <button type="submit" className="primary-button" disabled={submitting}>Save</button>
                              <button type="button" className="secondary-button" onClick={() => setEditingEventId(null)}>Cancel</button>
                            </div>
                          </form>
                        ) : (
                          <div key={ev.id} className={`dash-event-card ${group.cls} ${ev.status}`}>
                            <div className="dash-event-top">
                              <span className="dash-event-time">{formatDateTime(ev.starts_at)}</span>
                              <span className="dash-event-pills">
                                <span className={`urgency-pill ${URGENCY_CLASS[ev.urgency]}`}>{URGENCY_LABEL[ev.urgency]}</span>
                                <span className={`status-pill ${statusTone[ev.status]}`}>{ev.status}</span>
                              </span>
                            </div>
                            <div className="dash-event-title-row">
                              <strong>{ev.title}</strong>
                              <span className="card-actions-row">
                                <button type="button" className="edit-link" onClick={() => startEditEvent(ev)}>Edit</button>
                                <button
                                  type="button"
                                  className="delete-link"
                                  disabled={submitting}
                                  onClick={async () => {
                                    if (!confirm("Remove this care need from the calendar?")) return;
                                    setSubmitting(true);
                                    try {
                                      await api.deleteEvent(ev.id);
                                      await afterMutation("Care need removed.");
                                    } catch (err) { setError(err instanceof Error ? err.message : "Unable to remove event"); }
                                    finally { setSubmitting(false); }
                                  }}
                                >Remove</button>
                              </span>
                            </div>
                            {ev.location && <p className="dash-event-loc">{ev.location}</p>}
                            {ev.notes && <p className="dash-event-notes">{ev.notes}</p>}
                            <div className="dash-event-meta-row">
                              {ev.created_by && (() => {
                                const creator = data.family_members.find((m) => m.id === ev.created_by);
                                return creator ? (
                                  <span className="dash-event-created-by">
                                    <span className="cal-avatar tiny" style={{ background: memberColor(creator.id) }}>{memberInitials(creator.name)}</span>
                                    Added by {creator.name}
                                  </span>
                                ) : null;
                              })()}
                              {ev.assigned_family_member_id && (
                                <span className="dash-event-assignee">
                                  <span className="cal-avatar tiny" style={{ background: memberColor(ev.assigned_family_member_id) }}>
                                    {memberInitials(data.family_members.find((m) => m.id === ev.assigned_family_member_id)?.name ?? "?")}
                                  </span>
                                  {data.family_members.find((m) => m.id === ev.assigned_family_member_id)?.name}
                                </span>
                              )}
                            </div>
                            {ev.status === "unassigned" && (
                              <div className="dash-rsvp">
                                <span className="dash-rsvp-label">Who can help?</span>
                                <button
                                  type="button"
                                  className="dash-rsvp-btn"
                                  disabled={submitting}
                                  onClick={async () => {
                                    setSubmitting(true);
                                    try {
                                      await api.claimEvent(ev.id, memberId);
                                      await afterMutation("You volunteered for this event!");
                                    } catch (err) { setError(err instanceof Error ? err.message : "Unable to claim event"); }
                                    finally { setSubmitting(false); }
                                  }}
                                >I&apos;ll take this</button>
                                {dashDayAvailable.filter((m) => m.id !== memberId).map((m) => (
                                  <span key={m.id} className="cal-avatar suggest" style={{ background: memberColor(m.id) }} title={`${m.name} is free`}>{memberInitials(m.name)}</span>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>

            <form className="card composer" onSubmit={handleCreateEvent}>
              <div className="section-header">
                <div>
                  <p className="section-label">Quick add</p>
                  <h2>Create a new care need</h2>
                </div>
              </div>
              <div className="field-row">
                <label className="field">
                  <span>Type</span>
                  <select
                    value={eventForm.type}
                    onChange={(event) => setEventForm((current) => ({ ...current, type: event.target.value }))}
                  >
                    <optgroup label="Medical">
                      {MEDICAL_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                    </optgroup>
                    <optgroup label="Daily Life">
                      {DAILY_LIFE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                    </optgroup>
                  </select>
                </label>
                <label className="field">
                  <span>Title</span>
                  <input
                    required
                    value={eventForm.title}
                    onChange={(event) => setEventForm((current) => ({ ...current, title: event.target.value }))}
                  />
                </label>
              </div>
              <div className="field-row">
                <label className="field">
                  <span>Starts</span>
                  <input
                    required
                    type="datetime-local"
                    value={eventForm.starts_at}
                    onChange={(event) => {
                      const v = event.target.value;
                      setEventForm((current) => ({ ...current, starts_at: v, ends_at: advanceEnd(v) || current.ends_at }));
                      setTimeout(() => eventEndRef.current?.focus(), 0);
                    }}
                  />
                </label>
                <label className="field">
                  <span>Ends</span>
                  <input
                    ref={eventEndRef}
                    required
                    type="datetime-local"
                    value={eventForm.ends_at}
                    onChange={(event) => setEventForm((current) => ({ ...current, ends_at: event.target.value }))}
                  />
                </label>
              </div>
              <div className="field-row">
                <label className="field">
                  <span>Location</span>
                  <input
                    value={eventForm.location}
                    onChange={(event) => setEventForm((current) => ({ ...current, location: event.target.value }))}
                  />
                </label>
                <label className="field">
                  <span>Urgency</span>
                  <select
                    value={eventForm.urgency}
                    onChange={(event) => setEventForm((current) => ({ ...current, urgency: event.target.value }))}
                  >
                    <option value="1">Low</option>
                    <option value="2">Medium</option>
                    <option value="3">High</option>
                  </select>
                </label>
              </div>
              <label className="field">
                <span>Notes</span>
                <textarea
                  value={eventForm.notes}
                  onChange={(event) => setEventForm((current) => ({ ...current, notes: event.target.value }))}
                />
              </label>
              <button type="submit" className="primary-button" disabled={submitting}>
                Add care event
              </button>
            </form>
          </section>
        );
      })()}

      {view === "calendar" && (() => {
        const today = new Date();
        const calDays = getCalendarDays(calendarMonth.getFullYear(), calendarMonth.getMonth());
        const entriesForDay = (day: Date) =>
          calendarRail.filter((entry) => {
            const start = new Date(entry.starts_at);
            const end = new Date(entry.ends_at);
            const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
            const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
            return start < dayEnd && end > dayStart;
          });
        const selectedDayEntries = entriesForDay(selectedDay);

        return (
          <section className="cal-full-layout">
            <div className="card cal-widget">
              <div className="section-header">
                <div>
                  <p className="section-label">Private schedule</p>
                  <h2>My calendar</h2>
                </div>
              </div>
              <p className="privacy-note">
                Only you can see the titles and notes below. The family only sees the derived availability state.
              </p>

              <div className="cal-header">
                <button
                  type="button"
                  className="cal-nav-btn"
                  onClick={() => setCalendarMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))}
                  aria-label="Previous month"
                >
                  &#8249;
                </button>
                <span className="cal-month-label">{formatMonthYear(calendarMonth)}</span>
                <button
                  type="button"
                  className="cal-nav-btn"
                  onClick={() => setCalendarMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))}
                  aria-label="Next month"
                >
                  &#8250;
                </button>
                <button
                  type="button"
                  className="cal-today-btn"
                  onClick={() => {
                    setCalendarMonth(new Date(today.getFullYear(), today.getMonth(), 1));
                    setSelectedDay(today);
                  }}
                >
                  Today
                </button>
              </div>

              <div className="cal-grid">
                {WEEKDAYS.map((wd) => (
                  <div key={wd} className="cal-weekday">{wd}</div>
                ))}
                {calDays.map(({ date, outside }) => {
                  const dayEntries = entriesForDay(date);
                  const isToday = isSameDay(date, today);
                  const isSelected = isSameDay(date, selectedDay);
                  const cellClasses = [
                    "cal-day",
                    outside && "outside",
                    isToday && "today",
                    isSelected && "selected",
                  ].filter(Boolean).join(" ");

                  const MAX_LABELS = 3;
                  const labelEntries = dayEntries.slice(0, MAX_LABELS);
                  const overflowCount = dayEntries.length - MAX_LABELS;

                  return (
                    <button
                      key={date.toISOString()}
                      type="button"
                      className={cellClasses}
                      onClick={() => setSelectedDay(date)}
                    >
                      <span className="cal-day-number">{date.getDate()}</span>
                      {labelEntries.length > 0 && (
                        <span className="cal-cell-labels">
                          {labelEntries.map((entry) => {
                            const isCare = entry.type === "care";
                            let labelClass = "personal";
                            let icon = "";
                            if (isCare && entry.category === "medical") {
                              labelClass = "medical";
                              icon = CATEGORY_ICON.medical;
                            } else if (isCare) {
                              labelClass = "daily-life";
                              icon = CATEGORY_ICON.daily_life;
                            }
                            return (
                              <span key={entry.id} className={`cal-cell-label ${labelClass}`}>
                                {icon && <span className="cl-icon">{icon}</span>}
                                <span className="cl-text">{entry.title}</span>
                              </span>
                            );
                          })}
                          {overflowCount > 0 && <span className="cal-cell-more">+{overflowCount} more</span>}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="cal-day-detail">
                <h3 className="cal-detail-heading">
                  {new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(selectedDay)}
                </h3>
                {selectedDayEntries.length === 0 ? (
                  <p className="cal-empty">No events on this day.</p>
                ) : (
                  <div className="cal-day-entries">
                    {selectedDayEntries.map((entry) => {
                      const isCare = entry.type === "care";
                      const catClass = isCare ? (entry.category === "medical" ? "medical" : "daily-life") : "";
                      const isEditing = !isCare && editingEntryId === entry.id;
                      const isExpanded = expandedEntryId === entry.id;

                      if (isEditing) {
                        return (
                          <form key={entry.id} className={`cal-day-card ${availabilityTone[entry.availability]} editing`} onSubmit={handleSaveEntry}>
                            <div className="edit-form-grid">
                              <label className="field"><span>Title</span>
                                <input required value={editEntryForm.title} onChange={(e) => setEditEntryForm((f) => ({ ...f, title: e.target.value }))} />
                              </label>
                              <label className="field"><span>Status</span>
                                <select value={editEntryForm.availability} onChange={(e) => setEditEntryForm((f) => ({ ...f, availability: e.target.value }))}>
                                  <option value="busy">Busy</option><option value="maybe">Maybe</option><option value="available">Available</option>
                                </select>
                              </label>
                              <label className="field"><span>Starts</span>
                                <input required type="datetime-local" value={editEntryForm.starts_at} onChange={(e) => {
                                  const v = e.target.value;
                                  setEditEntryForm((f) => ({ ...f, starts_at: v, ends_at: advanceEnd(v) || f.ends_at }));
                                  setTimeout(() => editEntryEndRef.current?.focus(), 0);
                                }} />
                              </label>
                              <label className="field"><span>Ends</span>
                                <input ref={editEntryEndRef} required type="datetime-local" value={editEntryForm.ends_at} onChange={(e) => setEditEntryForm((f) => ({ ...f, ends_at: e.target.value }))} />
                              </label>
                            </div>
                            <label className="field"><span>Notes</span>
                              <textarea value={editEntryForm.notes} onChange={(e) => setEditEntryForm((f) => ({ ...f, notes: e.target.value }))} />
                            </label>
                            <div className="edit-actions">
                              <button type="submit" className="primary-button" disabled={submitting}>Save</button>
                              <button type="button" className="secondary-button" onClick={() => setEditingEntryId(null)}>Cancel</button>
                            </div>
                          </form>
                        );
                      }

                      const careEvent = isCare ? data.care_events.find((ce) => ce.id === entry.id) : null;

                      return (
                        <button
                          key={entry.id}
                          type="button"
                          className={`cal-day-card ${isCare ? "care" : availabilityTone[entry.availability]} ${catClass} ${isExpanded ? "expanded" : ""}`}
                          onClick={() => setExpandedEntryId(isExpanded ? null : entry.id)}
                        >
                          <div className="cal-day-card-top">
                            <span className="cal-day-card-time">{formatDateTime(entry.starts_at)}</span>
                            <span className="dash-event-pills">
                              {careEvent && <span className={`urgency-pill ${URGENCY_CLASS[careEvent.urgency]}`}>{URGENCY_LABEL[careEvent.urgency]}</span>}
                              {isCare ? (
                                <span className={`cal-cat-icon ${entry.category === "medical" ? "medical" : "daily-life"}`}>
                                  {CATEGORY_ICON[entry.category ?? "daily_life"]}
                                </span>
                              ) : (
                                <span className={`availability-pill small ${availabilityTone[entry.availability]}`}>{entry.availability}</span>
                              )}
                            </span>
                          </div>
                          <div className="dash-event-title-row">
                            <strong>{entry.title}</strong>
                            <span className="card-actions-row">
                              {isCare && careEvent ? (
                                <button type="button" className="edit-link" onClick={(e) => { e.stopPropagation(); startEditEvent(careEvent); }}>Edit</button>
                              ) : !isCare ? (
                                <button type="button" className="edit-link" onClick={(e) => { e.stopPropagation(); startEditEntry(entry); }}>Edit</button>
                              ) : null}
                              <button
                                type="button"
                                className="delete-link"
                                disabled={submitting}
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  const label = isCare ? "care need" : "calendar entry";
                                  if (!confirm(`Remove this ${label}?`)) return;
                                  setSubmitting(true);
                                  try {
                                    if (isCare) await api.deleteEvent(entry.id);
                                    else await api.deleteCalendarEntry(entry.id);
                                    await afterMutation(`Removed ${label}.`);
                                  } catch (err) { setError(err instanceof Error ? err.message : "Unable to remove"); }
                                  finally { setSubmitting(false); }
                                }}
                              >Remove</button>
                            </span>
                          </div>
                          {isExpanded && (
                            <div className="cal-day-card-details">
                              <p>{formatDateTime(entry.starts_at)} &mdash; {formatDateTime(entry.ends_at)}</p>
                              {entry.notes && <p className="cal-day-card-notes">{entry.notes}</p>}
                              {isCare && careEvent?.created_by && (() => {
                                const creator = data.family_members.find((m) => m.id === careEvent.created_by);
                                return creator ? (
                                  <span className="dash-event-created-by">
                                    <span className="cal-avatar tiny" style={{ background: memberColor(creator.id) }}>{memberInitials(creator.name)}</span>
                                    Added by {creator.name}
                                  </span>
                                ) : null;
                              })()}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <form className="card stacked-form" onSubmit={handleCalendarEntry}>
              <div className="section-header">
                <div>
                  <p className="section-label">Availability bridge</p>
                  <h2>Mark a private block</h2>
                </div>
              </div>
              <label className="field">
                <span>Title</span>
                <input
                  required
                  value={calendarForm.title}
                  onChange={(event) => setCalendarForm((current) => ({ ...current, title: event.target.value }))}
                />
              </label>
              <div className="field-row">
                <label className="field">
                  <span>Starts</span>
                  <input
                    required
                    type="datetime-local"
                    value={calendarForm.starts_at}
                    onChange={(event) => {
                      const v = event.target.value;
                      setCalendarForm((current) => ({ ...current, starts_at: v, ends_at: advanceEnd(v) || current.ends_at }));
                      setTimeout(() => calendarEndRef.current?.focus(), 0);
                    }}
                  />
                </label>
                <label className="field">
                  <span>Ends</span>
                  <input
                    ref={calendarEndRef}
                    required
                    type="datetime-local"
                    value={calendarForm.ends_at}
                    onChange={(event) => setCalendarForm((current) => ({ ...current, ends_at: event.target.value }))}
                  />
                </label>
              </div>
              <label className="field">
                <span>Shared state for this block</span>
                <select
                  value={calendarForm.availability}
                  onChange={(event) =>
                    setCalendarForm((current) => ({ ...current, availability: event.target.value }))
                  }
                >
                  <option value="busy">Busy</option>
                  <option value="maybe">Maybe</option>
                  <option value="available">Available</option>
                </select>
              </label>
              <label className="field">
                <span>Private note</span>
                <textarea
                  value={calendarForm.notes}
                  onChange={(event) => setCalendarForm((current) => ({ ...current, notes: event.target.value }))}
                />
              </label>
              <button type="submit" className="primary-button" disabled={submitting}>
                Save private block
              </button>
            </form>
          </section>
        );
      })()}

      {view === "wellbeing" && (
        <>
          <section className="two-column">
            <div className="card wellbeing-card">
              <div className="section-header">
                <div>
                  <p className="section-label">Private wellbeing</p>
                  <h2>My care energy</h2>
                </div>
              </div>
              <div className="wellbeing-hero">
                <ScoreRing score={data.my_strain.score} indicator={data.my_strain.indicator} />
                <span className={`wellbeing-indicator ${strainTone[data.my_strain.indicator]}`}>
                  {data.my_strain.label}
                </span>
                <p className="wellbeing-suggestion">{data.my_strain.suggestion}</p>
              </div>
              {(() => {
                const entries = Object.entries(data.my_strain.breakdown);
                const total = entries.reduce((s, [, v]) => s + v, 0) || 1;
                return (
                  <div className="breakdown-bar-section">
                    <div className="breakdown-bar">
                      {entries.map(([key, value]) => (
                        <div
                          key={key}
                          className="breakdown-segment"
                          style={{
                            width: `${(value / total) * 100}%`,
                            background: BREAKDOWN_META[key]?.color ?? "var(--muted)",
                          }}
                        />
                      ))}
                    </div>
                    <div className="breakdown-legend">
                      {entries.map(([key, value]) => (
                        <div key={key} className="breakdown-legend-item">
                          <span className="breakdown-dot" style={{ background: BREAKDOWN_META[key]?.color ?? "var(--muted)" }} />
                          <span className="breakdown-legend-label">{BREAKDOWN_META[key]?.label ?? key}</span>
                          <button
                            type="button"
                            className={`info-btn ${breakdownInfo === key ? "active" : ""}`}
                            onClick={() => setBreakdownInfo(breakdownInfo === key ? null : key)}
                            aria-label={`About ${BREAKDOWN_META[key]?.label}`}
                          >
                            i
                          </button>
                          <strong>{value}</strong>
                        </div>
                      ))}
                    </div>
                    {breakdownInfo && BREAKDOWN_META[breakdownInfo] && (
                      <div className="breakdown-info-panel">
                        <span className="breakdown-dot" style={{ background: BREAKDOWN_META[breakdownInfo].color }} />
                        <div>
                          <strong>{BREAKDOWN_META[breakdownInfo].label}</strong>
                          <p>{BREAKDOWN_META[breakdownInfo].description}</p>
                          {breakdownInfo === "travel" && (
                            <button
                              type="button"
                              className="see-details-btn map-link-btn"
                              onClick={() => setWellbeingSheet("map")}
                            >
                              View on map
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
              <button
                type="button"
                className="see-details-btn"
                onClick={() => setWellbeingSheet("trends")}
              >
                See details
              </button>
            </div>

          <div className="card wellbeing-insights-card">
            <div className="section-header">
              <div>
                <p className="section-label">AI-powered insights</p>
                <h2>Recovery &amp; Workload Guide</h2>
              </div>
              <button
                type="button"
                className="secondary-button"
                disabled={insightsLoading}
                onClick={() => {
                  setInsightsLoading(true);
                  api.getWellbeingInsights(memberId)
                    .then(setWellbeingInsights)
                    .catch(() => setWellbeingInsights(null))
                    .finally(() => setInsightsLoading(false));
                }}
              >
                {insightsLoading ? "Generating..." : "Refresh insights"}
              </button>
            </div>
            {insightsLoading && !wellbeingInsights && (
              <p className="insights-loading">Generating personalized insights...</p>
            )}
            {wellbeingInsights && (
              <>
                <p className="insights-summary">{wellbeingInsights.summary}</p>
                <div className="insights-columns">
                  <div className="insights-section">
                    <h3>Recovery Tips</h3>
                    <ul className="insights-list recovery">
                      {wellbeingInsights.recovery_tips.map((tip) => (
                        <li key={tip}>{tip}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="insights-section">
                    <h3>Workload Recommendations</h3>
                    <ul className="insights-list workload">
                      {wellbeingInsights.workload_recommendations.map((rec) => (
                        <li key={rec}>{rec}</li>
                      ))}
                    </ul>
                  </div>
                </div>
                <p className="insights-source">Powered by Claude Haiku · source: {wellbeingInsights.source}</p>
              </>
            )}
            {!insightsLoading && !wellbeingInsights && (
              <p className="insights-empty">Unable to load insights. Click refresh to try again.</p>
            )}
          </div>

          <div className="card">
            <div className="section-header">
              <div>
                <p className="section-label">Private reflections</p>
                <h2>Support without guilt</h2>
              </div>
            </div>
            <p>{data.current_member.private_notes || "No private reflection added yet."}</p>
            <div className="helper-box">
              <strong>Gentle nudge</strong>
              <p>
                If you need relief, the app can nudge the family toward the next unassigned task without sharing your score.
              </p>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setMessage("Prepared a gentle request for help. In this MVP it stays local to your view.")}
              >
                Request help
              </button>
            </div>
          </div>
          </section>

          {wellbeingSheet !== null && (
            <div className="sheet-backdrop" onClick={() => setWellbeingSheet(null)}>
              <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
                <div className="sheet-header">
                  <h2>Wellbeing details</h2>
                  <button type="button" className="sheet-close" onClick={() => setWellbeingSheet(null)}>
                    &times;
                  </button>
                </div>
                <div className="sheet-tabs">
                  <button
                    type="button"
                    className={`sheet-tab ${wellbeingSheet === "trends" ? "active" : ""}`}
                    onClick={() => setWellbeingSheet("trends")}
                  >
                    Trends
                  </button>
                  <button
                    type="button"
                    className={`sheet-tab ${wellbeingSheet === "family" ? "active" : ""}`}
                    onClick={() => setWellbeingSheet("family")}
                  >
                    Family
                  </button>
                  <button
                    type="button"
                    className={`sheet-tab ${wellbeingSheet === "map" ? "active" : ""}`}
                    onClick={() => setWellbeingSheet("map")}
                  >
                    Map
                  </button>
                </div>
                <div className="sheet-content">
                  {wellbeingSheet === "trends" && (
                    <>
                      <h3 className="sheet-section-title">Weekly trend</h3>
                      <div className="trend-detail-grid">
                        {data.my_strain.trend.map((point) => {
                          const barColor = point.score >= 70 ? "#b85f42" : point.score >= 35 ? "#c48f3c" : "#527d56";
                          return (
                            <div key={point.week} className="trend-detail-bar">
                              <span className="trend-detail-label">{point.week}</span>
                              <div className="bar-shell">
                                <div className="bar-fill" style={{ width: `${point.score}%`, background: barColor }} />
                              </div>
                              <strong className="trend-detail-value">{point.score}</strong>
                            </div>
                          );
                        })}
                      </div>
                      <h3 className="sheet-section-title">Score breakdown</h3>
                      <div className="breakdown-detail-grid">
                        {(() => {
                          const entries = Object.entries(data.my_strain.breakdown);
                          const maxVal = Math.max(...entries.map(([, v]) => v), 1);
                          return entries.map(([key, value]) => (
                            <div key={key} className="breakdown-detail-row">
                              <div className="breakdown-detail-header">
                                <span className="breakdown-dot" style={{ background: BREAKDOWN_META[key]?.color ?? "var(--muted)" }} />
                                <span>{BREAKDOWN_META[key]?.label ?? key}</span>
                                <button
                                  type="button"
                                  className={`info-btn ${breakdownInfo === key ? "active" : ""}`}
                                  onClick={() => setBreakdownInfo(breakdownInfo === key ? null : key)}
                                  aria-label={`About ${BREAKDOWN_META[key]?.label}`}
                                >
                                  i
                                </button>
                                <strong>{value}</strong>
                              </div>
                              <div className="bar-shell">
                                <div
                                  className="bar-fill"
                                  style={{
                                    width: `${(value / maxVal) * 100}%`,
                                    background: BREAKDOWN_META[key]?.color ?? "var(--muted)",
                                  }}
                                />
                              </div>
                            </div>
                          ));
                        })()}
                      </div>
                      {breakdownInfo && BREAKDOWN_META[breakdownInfo] && (
                        <div className="breakdown-info-panel">
                          <span className="breakdown-dot" style={{ background: BREAKDOWN_META[breakdownInfo].color }} />
                          <div>
                            <strong>{BREAKDOWN_META[breakdownInfo].label}</strong>
                            <p>{BREAKDOWN_META[breakdownInfo].description}</p>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                  {wellbeingSheet === "family" && (
                    <>
                      <h3 className="sheet-section-title">Your load vs. family average</h3>
                      <div className="comparison-rings">
                        <div className="comparison-ring-item">
                          <ScoreRing score={data.my_strain.score} indicator={data.my_strain.indicator} size={120} />
                          <span className="comparison-ring-label">You</span>
                        </div>
                        <div className="comparison-ring-item">
                          <ScoreRing
                            score={data.my_strain.family_average_score}
                            indicator={
                              data.my_strain.family_average_score >= 70 ? "needs_support"
                                : data.my_strain.family_average_score >= 35 ? "stretched"
                                : "doing_well"
                            }
                            size={120}
                          />
                          <span className="comparison-ring-label">Family avg</span>
                        </div>
                      </div>
                      <h3 className="sheet-section-title">Family members</h3>
                      <div className="family-compare-grid">
                        {data.shared_strain.map((card) => (
                          <div key={card.member_id} className="family-compare-card">
                            <div className="family-compare-info">
                              <span
                                className="cal-avatar inline"
                                style={{ background: memberColor(card.member_id) }}
                              >
                                {memberInitials(card.name)}
                              </span>
                              <div>
                                <strong>{card.name}</strong>
                                <span className="family-compare-role">{card.relationship}</span>
                              </div>
                            </div>
                            <div className="family-compare-meta">
                              <span className={`battery-pill ${strainTone[card.indicator]}`}>{card.label}</span>
                              <span className="family-compare-events">{card.completed_events_this_month} completed</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                  {wellbeingSheet === "map" && (() => {
                    const me = data.family_members.find((m) => m.id === memberId);
                    const locationMap = new Map<string, { name: string; lat: number; lng: number; category: string }>();
                    for (const ev of data.care_events) {
                      if (ev.location && ev.location_lat != null && ev.location_lng != null && !locationMap.has(ev.location)) {
                        locationMap.set(ev.location, { name: ev.location, lat: ev.location_lat, lng: ev.location_lng, category: ev.category });
                      }
                    }
                    const locations = [...locationMap.values()]
                      .map((loc) => ({
                        ...loc,
                        minutes: me?.home_lat != null && me?.home_lng != null
                          ? driveMinutes(haversineKm(me.home_lat, me.home_lng, loc.lat, loc.lng))
                          : null,
                      }))
                      .sort((a, b) => (a.minutes ?? 99) - (b.minutes ?? 99));
                    return (
                      <>
                        <h3 className="sheet-section-title">Care locations in Durham, NC</h3>
                        <div className="map-container" ref={mapContainerRef} />
                        <div className="map-legend">
                          <span className="map-legend-item">
                            <span className="map-dot" style={{ background: "#143d34" }} />
                            Your home
                          </span>
                          <span className="map-legend-item">
                            <span className="map-dot" style={{ background: "#b85f42" }} />
                            {data.patient.name}
                          </span>
                          <span className="map-legend-item">
                            <span className="map-dot" style={{ background: "#c0392b" }} />
                            Medical
                          </span>
                          <span className="map-legend-item">
                            <span className="map-dot" style={{ background: "#2980b9" }} />
                            Daily life
                          </span>
                        </div>
                        <h3 className="sheet-section-title">Drive times from your home</h3>
                        <div className="drive-time-list">
                          {locations.map((loc) => (
                            <div key={loc.name} className="drive-time-row">
                              <span
                                className="map-dot"
                                style={{ background: loc.category === "medical" ? "#c0392b" : "#2980b9" }}
                              />
                              <span className="drive-time-name">{loc.name}</span>
                              <strong className="drive-time-value">
                                {loc.minutes != null ? `${loc.minutes} min` : "—"}
                              </strong>
                            </div>
                          ))}
                        </div>
                        {me?.home_address && (
                          <p className="map-home-note">
                            Distances calculated from {me.home_address}
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {view === "family" && (
        <section className="family-grid">
          {data.shared_strain.map((card) => (
            <article key={card.member_id} className="card family-card">
              <div className="section-header">
                <div>
                  <p className="section-label">{card.relationship}</p>
                  <h2>{card.name}</h2>
                </div>
                <span className={`battery-pill ${strainTone[card.indicator]}`}>{card.label}</span>
              </div>
              <p>{countSharedLoad(data.care_events, card.member_id)} total care events on the board this month.</p>
              <p>{card.completed_events_this_month} completed events logged this month.</p>
            </article>
          ))}
          <div className="card family-card">
            <div className="section-header">
              <div>
                <p className="section-label">Shared guardrails</p>
                <h2>What the family can see</h2>
              </div>
            </div>
            <ul className="plain-list">
              <li>Battery states show capacity, not exact scores.</li>
              <li>Availability snapshots never expose private schedule reasons.</li>
              <li>Care coverage is visible without turning into a scoreboard.</li>
            </ul>
          </div>
        </section>
      )}
    </main>
  );
}
