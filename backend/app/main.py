from __future__ import annotations

from datetime import UTC, datetime

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .models import (
    BootstrapResponse,
    CareEvent,
    ClaimEventRequest,
    CompleteEventRequest,
    CreateCalendarEntryRequest,
    CreateEventRequest,
    CreateFamilyRequest,
    EventStatus,
    FamilyGroup,
    FamilyMember,
    JoinFamilyRequest,
    PersonalCalendarEntry,
)
from .services import availability_for_event, calculate_strain, generate_summary, shared_strain_cards
from .store import MemoryStore

app = FastAPI(title="CareCircle API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

store = MemoryStore()
generate_summary(store)


def require_member(member_id: str):
    member = store.get_member(member_id)
    if member is None:
        raise HTTPException(status_code=404, detail="Family member not found.")
    return member


def require_event(event_id: str):
    event = store.get_event(event_id)
    if event is None:
        raise HTTPException(status_code=404, detail="Care event not found.")
    return event


@app.get("/api/health")
def healthcheck() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/bootstrap", response_model=BootstrapResponse)
def bootstrap(member_id: str = Query("member-1")) -> BootstrapResponse:
    member = require_member(member_id)
    return BootstrapResponse(
        family=store.family,
        patient=store.patient,
        current_member=member,
        family_members=store.family_members,
        care_events=sorted(store.care_events, key=lambda event: event.starts_at),
        my_calendar=sorted(store.get_personal_entries(member_id), key=lambda entry: entry.starts_at),
        shared_strain=shared_strain_cards(store),
        my_strain=calculate_strain(store, member),
    )


@app.post("/api/family", response_model=FamilyGroup)
def create_family(payload: CreateFamilyRequest) -> FamilyGroup:
    family = FamilyGroup(
        id=store.new_id("family"),
        name=payload.family_name,
        invite_code=f"CARE-{store.new_id('invite')[-4:].upper()}",
    )
    store.family = family
    store.patient.family_id = family.id
    store.patient.name = payload.patient_name
    store.patient.age = payload.patient_age
    creator = store.family_members[0]
    creator.family_id = family.id
    creator.name = payload.creator_name
    creator.relationship = payload.relationship
    return family


@app.post("/api/family/join")
def join_family(payload: JoinFamilyRequest):
    if payload.invite_code != store.family.invite_code:
        raise HTTPException(status_code=404, detail="Invite code not found.")
    member = require_member("member-1")
    new_member = member.model_copy(
        update={
            "id": store.new_id("member"),
            "name": payload.name,
            "relationship": payload.relationship,
            "distance_minutes": payload.distance_minutes,
            "family_id": store.family.id,
            "energy_check_in": 3,
            "private_notes": "",
        }
    )
    store.family_members.append(new_member)
    return new_member


@app.get("/api/patient/events")
def get_patient_events():
    return sorted(store.care_events, key=lambda event: event.starts_at)


@app.post("/api/patient/events")
def create_patient_event(payload: CreateEventRequest):
    creator = require_member(payload.created_by) if payload.created_by else None
    new_event = CareEvent(
        id=store.new_id("event"),
        patient_id=store.patient.id,
        type=payload.type,
        title=payload.title,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        location=payload.location,
        notes=payload.notes,
        urgency=payload.urgency,
        status=EventStatus.UNASSIGNED,
        assigned_family_member_id=None,
        post_event_notes=None,
        doctor_notes=None,
        observations=None,
        documents=[],
        created_by=creator.id if creator else None,
    )
    store.care_events.append(new_event)
    return new_event


@app.patch("/api/events/{event_id}/claim")
def claim_event(event_id: str, payload: ClaimEventRequest):
    event = require_event(event_id)
    require_member(payload.member_id)
    event.assigned_family_member_id = payload.member_id
    event.status = EventStatus.CLAIMED
    return event


@app.patch("/api/events/{event_id}/complete")
def complete_event(event_id: str, payload: CompleteEventRequest):
    event = require_event(event_id)
    require_member(payload.member_id)
    event.assigned_family_member_id = payload.member_id
    event.status = EventStatus.COMPLETED
    event.post_event_notes = payload.post_event_notes
    event.doctor_notes = payload.doctor_notes
    event.observations = payload.observations
    event.documents = payload.documents
    generate_summary(store)
    return event


@app.get("/api/events/{event_id}/availability")
def get_event_availability(event_id: str):
    event = require_event(event_id)
    return availability_for_event(store, event)


@app.get("/api/me/calendar")
def get_my_calendar(member_id: str = Query(...)):
    require_member(member_id)
    return sorted(store.get_personal_entries(member_id), key=lambda entry: entry.starts_at)


@app.post("/api/me/calendar")
def create_calendar_entry(payload: CreateCalendarEntryRequest):
    require_member(payload.member_id)
    entry = PersonalCalendarEntry(
        id=store.new_id("cal"),
        family_member_id=payload.member_id,
        title=payload.title,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        availability=payload.availability,
        notes=payload.notes,
    )
    store.personal_entries.append(entry)
    return entry


@app.get("/api/me/strain")
def get_my_strain(member_id: str = Query(...)):
    member = require_member(member_id)
    return calculate_strain(store, member)


@app.get("/api/family/strain")
def get_family_strain():
    return shared_strain_cards(store)


@app.post("/api/summary/generate")
def refresh_summary():
    return generate_summary(store)


@app.get("/api/family/stats")
def get_family_stats():
    distribution = {
        member.id: 0
        for member in store.family_members
    }
    for event in store.care_events:
        if event.assigned_family_member_id:
            distribution[event.assigned_family_member_id] += 1
    return {
        "updated_at": datetime.now(UTC),
        "distribution": distribution,
    }
