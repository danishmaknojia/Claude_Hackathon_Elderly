import { FormEvent, useEffect, useState } from "react";

import { api } from "./api";
import type {
  AvailabilitySnapshot,
  AvailabilityState,
  BootstrapResponse,
  CareEvent,
  SharedStrainCard,
  StrainIndicator,
} from "./types";

type View = "dashboard" | "calendar" | "wellbeing" | "family";

const eventTypes = [
  "Doctor appointment",
  "Medication pickup",
  "Physical therapy",
  "Grocery run",
  "Companionship visit",
];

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

const strainTone: Record<StrainIndicator, string> = {
  doing_well: "doing-well",
  stretched: "stretched",
  needs_support: "needs-support",
};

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

function formatDay(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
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

function groupEventsByDay(events: CareEvent[]) {
  const grouped = new Map<string, CareEvent[]>();
  for (const event of events) {
    const key = new Date(event.starts_at).toDateString();
    const list = grouped.get(key) ?? [];
    list.push(event);
    grouped.set(key, list);
  }
  return Array.from(grouped.entries()).map(([day, dayEvents]) => ({
    day,
    label: formatDay(dayEvents[0].starts_at),
    events: dayEvents.sort((left, right) => left.starts_at.localeCompare(right.starts_at)),
  }));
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
  const eventGroups = groupEventsByDay(data.care_events);
  const claimedOverlay = data.care_events
    .filter((event) => event.assigned_family_member_id === data.current_member.id)
    .map((event) => ({
      id: event.id,
      title: `${event.title} (care event)`,
      starts_at: event.starts_at,
      ends_at: event.ends_at,
      availability: "available" as AvailabilityState,
      notes: event.notes,
      type: "care",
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

      {view === "dashboard" && (
        <section className="dashboard-grid">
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

          <div className="calendar-panel card">
            <div className="section-header">
              <div>
                <p className="section-label">Patient calendar</p>
                <h2>Upcoming needs and coverage</h2>
              </div>
            </div>
            <div className="event-groups">
              {eventGroups.map((group) => (
                <div key={group.day} className="day-group">
                  <div className="day-label">{group.label}</div>
                  {group.events.map((event) => (
                    <button
                      key={event.id}
                      type="button"
                      className={`event-card ${selectedEvent?.id === event.id ? "selected" : ""}`}
                      onClick={() => setSelectedEventId(event.id)}
                    >
                      <div className="event-card-top">
                        <span className={`status-pill ${statusTone[event.status]}`}>{event.status}</span>
                        <span className="event-time">{formatDateTime(event.starts_at)}</span>
                      </div>
                      <strong>{event.title}</strong>
                      <p>{event.location ?? "Location to be confirmed"}</p>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <aside className="event-detail card">
            <div className="section-header">
              <div>
                <p className="section-label">Care event detail</p>
                <h2>{selectedEvent?.title ?? "Select an event"}</h2>
              </div>
            </div>
            {selectedEvent ? (
              <>
                <div className="detail-meta">
                  <span className={`status-pill ${statusTone[selectedEvent.status]}`}>{selectedEvent.status}</span>
                  <span>Urgency {selectedEvent.urgency}/3</span>
                </div>
                <p>{selectedEvent.type}</p>
                <p>{formatDateTime(selectedEvent.starts_at)} to {formatDateTime(selectedEvent.ends_at)}</p>
                <p>{selectedEvent.location ?? "No location added yet"}</p>
                <p>{selectedEvent.notes || "No prep notes yet."}</p>
                {nudge && <div className="nudge-box">{nudge}</div>}

                <div className="roster">
                  <h3>Availability snapshot</h3>
                  {availability.map((snapshot) => (
                    <div key={snapshot.member_id} className="roster-row">
                      <div>
                        <strong>{snapshot.name}</strong>
                        <span>{snapshot.relationship}</span>
                      </div>
                      <span className={`availability-pill ${availabilityTone[snapshot.state]}`}>
                        {snapshot.state}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="detail-actions">
                  <button
                    type="button"
                    className="primary-button"
                    onClick={handleClaimEvent}
                    disabled={submitting || selectedEvent.status === "completed"}
                  >
                    I&apos;ll take this
                  </button>
                </div>

                {(selectedEvent.assigned_family_member_id === memberId || selectedEvent.status === "unassigned") && (
                  <form className="stacked-form" onSubmit={handleCompleteEvent}>
                    <h3>Close the loop after the visit</h3>
                    <label className="field">
                      <span>Post-event notes</span>
                      <textarea
                        required
                        value={completeForm.post_event_notes}
                        onChange={(event) =>
                          setCompleteForm((current) => ({
                            ...current,
                            post_event_notes: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Doctor notes</span>
                      <textarea
                        value={completeForm.doctor_notes}
                        onChange={(event) =>
                          setCompleteForm((current) => ({
                            ...current,
                            doctor_notes: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Observations</span>
                      <textarea
                        value={completeForm.observations}
                        onChange={(event) =>
                          setCompleteForm((current) => ({
                            ...current,
                            observations: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <button type="submit" className="secondary-button" disabled={submitting}>
                      Mark complete
                    </button>
                  </form>
                )}
              </>
            ) : (
              <p>Select a care event to see availability and actions.</p>
            )}
          </aside>

          <form className="composer card" onSubmit={handleCreateEvent}>
            <div className="section-header">
              <div>
                <p className="section-label">Quick add</p>
                <h2>Create a new care need</h2>
              </div>
            </div>
            <label className="field">
              <span>Type</span>
              <select
                value={eventForm.type}
                onChange={(event) => setEventForm((current) => ({ ...current, type: event.target.value }))}
              >
                {eventTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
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
            <div className="field-row">
              <label className="field">
                <span>Starts</span>
                <input
                  required
                  type="datetime-local"
                  value={eventForm.starts_at}
                  onChange={(event) => setEventForm((current) => ({ ...current, starts_at: event.target.value }))}
                />
              </label>
              <label className="field">
                <span>Ends</span>
                <input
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
      )}

      {view === "calendar" && (
        <section className="two-column">
          <div className="card">
            <div className="section-header">
              <div>
                <p className="section-label">Private schedule</p>
                <h2>My calendar</h2>
              </div>
            </div>
            <p className="privacy-note">
              Only you can see the titles and notes below. The family only sees the derived availability state.
            </p>
            <div className="timeline">
              {calendarRail.map((entry) => (
                <div key={entry.id} className="timeline-item">
                  <div className={`timeline-mark ${entry.type === "care" ? "care" : availabilityTone[entry.availability]}`} />
                  <div>
                    <strong>{entry.title}</strong>
                    <p>{formatDateTime(entry.starts_at)} to {formatDateTime(entry.ends_at)}</p>
                    {entry.notes && <p>{entry.notes}</p>}
                  </div>
                </div>
              ))}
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
                  onChange={(event) => setCalendarForm((current) => ({ ...current, starts_at: event.target.value }))}
                />
              </label>
              <label className="field">
                <span>Ends</span>
                <input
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
      )}

      {view === "wellbeing" && (
        <section className="two-column">
          <div className="card wellbeing-card">
            <div className="section-header">
              <div>
                <p className="section-label">Private wellbeing</p>
                <h2>My care energy</h2>
              </div>
            </div>
            <div className={`battery-card ${strainTone[data.my_strain.indicator]}`}>
              <span className="battery-label">{data.my_strain.label}</span>
              <strong>{data.my_strain.score}/100</strong>
              <p>{data.my_strain.suggestion}</p>
            </div>
            <div className="trend-grid">
              {data.my_strain.trend.map((point) => (
                <div key={point.week} className="trend-bar">
                  <span>{point.week}</span>
                  <div className="bar-shell">
                    <div className="bar-fill" style={{ width: `${point.score}%` }} />
                  </div>
                  <strong>{point.score}</strong>
                </div>
              ))}
            </div>
            <div className="breakdown-grid">
              {Object.entries(data.my_strain.breakdown).map(([key, value]) => (
                <div key={key} className="metric-card">
                  <span>{key.replace("_", " ")}</span>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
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
