import type {
  AvailabilitySnapshot,
  BootstrapResponse,
  CareEvent,
  PersonalCalendarEntry,
  SummaryResponse,
  WellbeingInsights,
} from "./types";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:8000";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || "Request failed");
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  getBootstrap(memberId: string) {
    return request<BootstrapResponse>(`/api/bootstrap?member_id=${memberId}`);
  },
  getAvailability(eventId: string) {
    return request<AvailabilitySnapshot[]>(`/api/events/${eventId}/availability`);
  },
  createEvent(payload: {
    type: string;
    category: string;
    title: string;
    starts_at: string;
    ends_at: string;
    location: string;
    notes: string;
    urgency: number;
    created_by: string;
  }) {
    return request<CareEvent>("/api/patient/events", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  updateEvent(eventId: string, payload: Partial<Pick<CareEvent, "type" | "category" | "title" | "starts_at" | "ends_at" | "location" | "notes" | "urgency">>) {
    return request<CareEvent>(`/api/events/${eventId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },
  updateCalendarEntry(entryId: string, payload: Partial<Pick<PersonalCalendarEntry, "title" | "starts_at" | "ends_at" | "availability" | "notes">>) {
    return request<PersonalCalendarEntry>(`/api/me/calendar/${entryId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },
  deleteEvent(eventId: string) {
    return request<void>(`/api/events/${eventId}`, { method: "DELETE" });
  },
  deleteCalendarEntry(entryId: string) {
    return request<void>(`/api/me/calendar/${entryId}`, { method: "DELETE" });
  },
  claimEvent(eventId: string, memberId: string) {
    return request<CareEvent>(`/api/events/${eventId}/claim`, {
      method: "PATCH",
      body: JSON.stringify({ member_id: memberId }),
    });
  },
  completeEvent(
    eventId: string,
    payload: {
      member_id: string;
      post_event_notes: string;
      doctor_notes: string;
      observations: string;
      documents: string[];
    },
  ) {
    return request<CareEvent>(`/api/events/${eventId}/complete`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },
  createCalendarEntry(payload: {
    member_id: string;
    title: string;
    starts_at: string;
    ends_at: string;
    availability: string;
    notes: string;
  }) {
    return request<PersonalCalendarEntry>("/api/me/calendar", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  refreshSummary() {
    return request<SummaryResponse>("/api/summary/generate", {
      method: "POST",
    });
  },
  getWellbeingInsights(memberId: string) {
    return request<WellbeingInsights>(
      `/api/me/wellbeing-insights?member_id=${memberId}`,
    );
  },
};
