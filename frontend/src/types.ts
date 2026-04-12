export type EventCategory = "medical" | "daily_life";
export type EventStatus = "unassigned" | "claimed" | "completed";
export type AvailabilityState = "available" | "busy" | "maybe";
export type StrainIndicator = "doing_well" | "stretched" | "needs_support";

export interface CareContact {
  name: string;
  role: string;
  phone: string;
}

export interface PatientProfile {
  id: string;
  family_id: string;
  name: string;
  age: number;
  conditions: string[];
  medications: string[];
  care_team_contacts: CareContact[];
  summary: string;
  summary_source: string;
  summary_updated_at: string | null;
  home_address: string;
  home_lat: number | null;
  home_lng: number | null;
}

export interface FamilyMember {
  id: string;
  family_id: string;
  name: string;
  relationship: string;
  energy_check_in: number | null;
  distance_minutes: number;
  private_notes: string | null;
  home_address: string;
  home_lat: number | null;
  home_lng: number | null;
}

export interface CareEvent {
  id: string;
  patient_id: string;
  type: string;
  category: EventCategory;
  title: string;
  starts_at: string;
  ends_at: string;
  location: string | null;
  location_lat: number | null;
  location_lng: number | null;
  notes: string;
  urgency: number;
  status: EventStatus;
  assigned_family_member_id: string | null;
  post_event_notes: string | null;
  doctor_notes: string | null;
  observations: string | null;
  documents: string[];
  created_by: string | null;
}

export interface PersonalCalendarEntry {
  id: string;
  family_member_id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  availability: AvailabilityState;
  notes: string | null;
}

export interface AvailabilitySnapshot {
  member_id: string;
  name: string;
  relationship: string;
  state: AvailabilityState;
}

export interface SharedStrainCard {
  member_id: string;
  name: string;
  relationship: string;
  indicator: StrainIndicator;
  label: string;
  completed_events_this_month: number;
}

export interface MyStrainResponse {
  member_id: string;
  name: string;
  score: number;
  indicator: StrainIndicator;
  label: string;
  trend: Array<{ week: string; score: number }>;
  breakdown: Record<string, number>;
  suggestion: string;
  family_average_score: number;
}

export interface FamilyGroup {
  id: string;
  name: string;
  invite_code: string;
}

export interface FamilyAvailabilityWindow {
  member_id: string;
  name: string;
  relationship: string;
  starts_at: string;
  ends_at: string;
  state: AvailabilityState;
}

export interface BootstrapResponse {
  family: FamilyGroup;
  patient: PatientProfile;
  current_member: FamilyMember;
  family_members: FamilyMember[];
  care_events: CareEvent[];
  my_calendar: PersonalCalendarEntry[];
  family_availability: FamilyAvailabilityWindow[];
  shared_strain: SharedStrainCard[];
  my_strain: MyStrainResponse;
}

export interface WellbeingInsights {
  member_id: string;
  recovery_tips: string[];
  workload_recommendations: string[];
  summary: string;
  source: string;
}

export interface SummaryResponse {
  summary: string;
  source: string;
  updated_at: string;
}
