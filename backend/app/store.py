from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from .models import (
    AvailabilityState,
    CareContact,
    CareEvent,
    EventStatus,
    FamilyGroup,
    FamilyMember,
    PatientProfile,
    PersonalCalendarEntry,
)


class MemoryStore:
    def __init__(self) -> None:
        self.family = FamilyGroup(
            id="family-1",
            name="Brooks Care Circle",
            invite_code="CARE-4831",
        )
        self.patient = PatientProfile(
            id="patient-1",
            family_id=self.family.id,
            name="Evelyn Brooks",
            age=82,
            conditions=["Hypertension", "Mild heart failure", "Arthritis"],
            medications=["Lisinopril", "Furosemide", "Vitamin D"],
            care_team_contacts=[
                CareContact(name="Dr. Ana Rivera", role="Primary Care", phone="(555) 013-2201"),
                CareContact(name="Marcus Lee, PT", role="Physical Therapy", phone="(555) 018-4470"),
            ],
        )
        self.family_members = [
            FamilyMember(
                id="member-1",
                family_id=self.family.id,
                name="Maya Brooks",
                relationship="Daughter",
                energy_check_in=3,
                distance_minutes=18,
                private_notes="Balancing work travel this week.",
            ),
            FamilyMember(
                id="member-2",
                family_id=self.family.id,
                name="James Brooks",
                relationship="Son",
                energy_check_in=4,
                distance_minutes=35,
                private_notes="Prefers morning appointments.",
            ),
            FamilyMember(
                id="member-3",
                family_id=self.family.id,
                name="Priya Nair",
                relationship="Niece",
                energy_check_in=2,
                distance_minutes=12,
                private_notes="Can cover evenings but not Thursdays.",
            ),
        ]
        now = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
        self.care_events = [
            CareEvent(
                id="event-1",
                patient_id=self.patient.id,
                type="Cardiology appointment",
                title="Cardiology follow-up",
                starts_at=now - timedelta(days=5, hours=2),
                ends_at=now - timedelta(days=5, hours=1),
                location="Westside Heart Center",
                notes="Bring blood pressure log and updated medication list.",
                urgency=3,
                status=EventStatus.COMPLETED,
                assigned_family_member_id="member-1",
                post_event_notes="Blood pressure improved. Fatigue still present in the afternoon.",
                doctor_notes="Continue current medication plan; monitor swelling and review again in 6 weeks.",
                observations="Evelyn seemed steadier walking out than last visit.",
                created_by="member-1",
            ),
            CareEvent(
                id="event-2",
                patient_id=self.patient.id,
                type="Grocery run",
                title="Weekly grocery restock",
                starts_at=now - timedelta(days=2, hours=1),
                ends_at=now - timedelta(days=2) + timedelta(hours=1),
                location="Fresh Market",
                notes="Low-sodium soup, bananas, and refill sparkling water.",
                urgency=1,
                status=EventStatus.COMPLETED,
                assigned_family_member_id="member-3",
                post_event_notes="Picked up groceries and spent 30 minutes visiting.",
                observations="Appetite was better than last week.",
                created_by="member-2",
            ),
            CareEvent(
                id="event-3",
                patient_id=self.patient.id,
                type="Physical therapy",
                title="Home PT session",
                starts_at=now + timedelta(days=1, hours=3),
                ends_at=now + timedelta(days=1, hours=4),
                location="Evelyn's home",
                notes="Therapist requested someone stay for the first 15 minutes.",
                urgency=2,
                status=EventStatus.CLAIMED,
                assigned_family_member_id="member-2",
                created_by="member-1",
            ),
            CareEvent(
                id="event-4",
                patient_id=self.patient.id,
                type="Medication pickup",
                title="Pharmacy pickup",
                starts_at=now + timedelta(days=2, hours=2),
                ends_at=now + timedelta(days=2, hours=3),
                location="Oak Pharmacy",
                notes="Check whether vitamin D refill is ready too.",
                urgency=2,
                status=EventStatus.UNASSIGNED,
                created_by="member-1",
            ),
            CareEvent(
                id="event-5",
                patient_id=self.patient.id,
                type="Dentist appointment",
                title="Routine dental visit",
                starts_at=now + timedelta(days=4, hours=5),
                ends_at=now + timedelta(days=4, hours=7),
                location="River Dental",
                notes="Needs ride both ways.",
                urgency=1,
                status=EventStatus.UNASSIGNED,
                created_by="member-3",
            ),
        ]
        self.personal_entries = [
            PersonalCalendarEntry(
                id="cal-1",
                family_member_id="member-1",
                title="Team offsite",
                starts_at=now + timedelta(days=2, hours=1),
                ends_at=now + timedelta(days=2, hours=5),
                availability=AvailabilityState.BUSY,
                notes="Private work commitment.",
            ),
            PersonalCalendarEntry(
                id="cal-2",
                family_member_id="member-2",
                title="School pickup",
                starts_at=now + timedelta(days=4, hours=4),
                ends_at=now + timedelta(days=4, hours=6),
                availability=AvailabilityState.MAYBE,
                notes="Could shift if needed.",
            ),
            PersonalCalendarEntry(
                id="cal-3",
                family_member_id="member-3",
                title="Open evening",
                starts_at=now + timedelta(days=2, hours=1),
                ends_at=now + timedelta(days=2, hours=4),
                availability=AvailabilityState.AVAILABLE,
                notes="Marked open for care coverage.",
            ),
        ]

    @staticmethod
    def new_id(prefix: str) -> str:
        return f"{prefix}-{uuid4().hex[:8]}"

    def get_member(self, member_id: str) -> FamilyMember | None:
        return next((member for member in self.family_members if member.id == member_id), None)

    def get_event(self, event_id: str) -> CareEvent | None:
        return next((event for event in self.care_events if event.id == event_id), None)

    def get_personal_entries(self, member_id: str) -> list[PersonalCalendarEntry]:
        return [entry for entry in self.personal_entries if entry.family_member_id == member_id]

