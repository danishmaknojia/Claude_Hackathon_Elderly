import type {
  AvailabilitySnapshot,
  BootstrapResponse,
  CareEvent,
  PersonalCalendarEntry,
  SummaryResponse,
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
};
