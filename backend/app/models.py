from __future__ import annotations

from datetime import datetime
from enum import Enum

from pydantic import BaseModel, Field


class EventStatus(str, Enum):
    UNASSIGNED = "unassigned"
    CLAIMED = "claimed"
    COMPLETED = "completed"


class AvailabilityState(str, Enum):
    AVAILABLE = "available"
    BUSY = "busy"
    MAYBE = "maybe"


class StrainIndicator(str, Enum):
    DOING_WELL = "doing_well"
    STRETCHED = "stretched"
    NEEDS_SUPPORT = "needs_support"


class CareContact(BaseModel):
    name: str
    role: str
    phone: str


class PatientProfile(BaseModel):
    id: str
    family_id: str
    name: str
    age: int
    conditions: list[str]
    medications: list[str]
    care_team_contacts: list[CareContact]
    summary: str = ""
    summary_source: str = "fallback"
    summary_updated_at: datetime | None = None


class FamilyMember(BaseModel):
    id: str
    family_id: str
    name: str
    relationship: str
    energy_check_in: int | None = Field(default=None, ge=1, le=5)
    distance_minutes: int = Field(default=0, ge=0)
    private_notes: str | None = None


class CareEvent(BaseModel):
    id: str
    patient_id: str
    type: str
    title: str
    starts_at: datetime
    ends_at: datetime
    location: str | None = None
    notes: str = ""
    urgency: int = Field(default=1, ge=1, le=3)
    status: EventStatus = EventStatus.UNASSIGNED
    assigned_family_member_id: str | None = None
    post_event_notes: str | None = None
    doctor_notes: str | None = None
    observations: str | None = None
    documents: list[str] = Field(default_factory=list)
    created_by: str | None = None


class PersonalCalendarEntry(BaseModel):
    id: str
    family_member_id: str
    title: str
    starts_at: datetime
    ends_at: datetime
    availability: AvailabilityState
    notes: str | None = None


class FamilyGroup(BaseModel):
    id: str
    name: str
    invite_code: str


class CreateFamilyRequest(BaseModel):
    family_name: str
    patient_name: str
    patient_age: int
    creator_name: str
    relationship: str


class JoinFamilyRequest(BaseModel):
    invite_code: str
    name: str
    relationship: str
    distance_minutes: int = Field(default=0, ge=0)


class CreateEventRequest(BaseModel):
    type: str
    title: str
    starts_at: datetime
    ends_at: datetime
    location: str | None = None
    notes: str = ""
    urgency: int = Field(default=1, ge=1, le=3)
    created_by: str | None = None


class ClaimEventRequest(BaseModel):
    member_id: str


class CompleteEventRequest(BaseModel):
    member_id: str
    post_event_notes: str
    doctor_notes: str | None = None
    observations: str | None = None
    documents: list[str] = Field(default_factory=list)


class CreateCalendarEntryRequest(BaseModel):
    member_id: str
    title: str
    starts_at: datetime
    ends_at: datetime
    availability: AvailabilityState
    notes: str | None = None


class SummaryResponse(BaseModel):
    summary: str
    source: str
    updated_at: datetime


class AvailabilitySnapshot(BaseModel):
    member_id: str
    name: str
    relationship: str
    state: AvailabilityState


class SharedStrainCard(BaseModel):
    member_id: str
    name: str
    relationship: str
    indicator: StrainIndicator
    label: str
    completed_events_this_month: int


class MyStrainResponse(BaseModel):
    member_id: str
    name: str
    score: int
    indicator: StrainIndicator
    label: str
    trend: list[dict[str, int | str]]
    breakdown: dict[str, int]
    suggestion: str


class BootstrapResponse(BaseModel):
    family: FamilyGroup
    patient: PatientProfile
    current_member: FamilyMember
    family_members: list[FamilyMember]
    care_events: list[CareEvent]
    my_calendar: list[PersonalCalendarEntry]
    shared_strain: list[SharedStrainCard]
    my_strain: MyStrainResponse

