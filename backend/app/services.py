from __future__ import annotations

import json
import os
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from urllib import error, request

from fastapi import HTTPException

from .models import (
    AvailabilitySnapshot,
    AvailabilityState,
    CareEvent,
    EventStatus,
    FamilyMember,
    MyStrainResponse,
    SharedStrainCard,
    StrainIndicator,
    SummaryResponse,
)
from .store import MemoryStore

EVENT_WEIGHTS = {
    "Cardiology appointment": 12,
    "Dentist appointment": 8,
    "Medication pickup": 5,
    "Physical therapy": 9,
    "Grocery run": 4,
    "Companionship visit": 4,
}


def overlaps(a_start: datetime, a_end: datetime, b_start: datetime, b_end: datetime) -> bool:
    return a_start < b_end and b_start < a_end


def availability_for_event(store: MemoryStore, event: CareEvent) -> list[AvailabilitySnapshot]:
    snapshots: list[AvailabilitySnapshot] = []
    for member in store.family_members:
        state = AvailabilityState.AVAILABLE
        overlapping_personal = [
            entry
            for entry in store.get_personal_entries(member.id)
            if overlaps(entry.starts_at, entry.ends_at, event.starts_at, event.ends_at)
        ]
        overlapping_claims = [
            care_event
            for care_event in store.care_events
            if care_event.id != event.id
            and care_event.assigned_family_member_id == member.id
            and care_event.status != EventStatus.COMPLETED
            and overlaps(care_event.starts_at, care_event.ends_at, event.starts_at, event.ends_at)
        ]
        if overlapping_claims or any(entry.availability == AvailabilityState.BUSY for entry in overlapping_personal):
            state = AvailabilityState.BUSY
        elif any(entry.availability == AvailabilityState.MAYBE for entry in overlapping_personal):
            state = AvailabilityState.MAYBE
        snapshots.append(
            AvailabilitySnapshot(
                member_id=member.id,
                name=member.name,
                relationship=member.relationship,
                state=state,
            )
        )
    return snapshots


def count_completed_this_month(store: MemoryStore, member_id: str) -> int:
    now = datetime.now(UTC)
    return sum(
        1
        for event in store.care_events
        if event.assigned_family_member_id == member_id
        and event.status == EventStatus.COMPLETED
        and event.starts_at.month == now.month
        and event.starts_at.year == now.year
    )


def strain_label(indicator: StrainIndicator) -> str:
    labels = {
        StrainIndicator.DOING_WELL: "Doing well",
        StrainIndicator.STRETCHED: "Stretched",
        StrainIndicator.NEEDS_SUPPORT: "Needs support",
    }
    return labels[indicator]


def calculate_strain(store: MemoryStore, member: FamilyMember) -> MyStrainResponse:
    now = datetime.now(UTC)
    member_events = [
        event
        for event in store.care_events
        if event.assigned_family_member_id == member.id and event.starts_at >= now - timedelta(days=30)
    ]
    score = 0.0
    recent_load = 0.0
    total_hours = 0.0
    clustering_penalty = 0.0
    travel_load = 0.0
    event_days: list[date] = []

    for event in member_events:
        base_weight = EVENT_WEIGHTS.get(event.type, 6)
        hours = max((event.ends_at - event.starts_at).total_seconds() / 3600, 0.5)
        total_hours += hours
        days_ago = max((now - event.starts_at).days, 0)
        recency_multiplier = 3.0 if days_ago <= 7 else 1.7 if days_ago <= 14 else 1.0
        urgency_multiplier = 1 + (event.urgency - 1) * 0.35
        load = (base_weight + hours * 4) * recency_multiplier * urgency_multiplier
        recent_load += load
        score += load
        travel_load += min(member.distance_minutes / 15, 5)
        event_days.append(event.starts_at.date())

    sorted_days = sorted(set(event_days))
    for earlier, later in zip(sorted_days, sorted_days[1:]):
        if (later - earlier).days == 1:
            clustering_penalty += 6
    score += clustering_penalty + travel_load

    if member.energy_check_in is not None:
        self_report_load = max(0, 5 - member.energy_check_in) * 7
        score += self_report_load
    else:
        self_report_load = 0

    normalized = max(0, min(int(round(score)), 100))
    if normalized >= 70:
        indicator = StrainIndicator.NEEDS_SUPPORT
        suggestion = "Ask the group to cover the next unassigned task or use the gentle nudge."
    elif normalized >= 35:
        indicator = StrainIndicator.STRETCHED
        suggestion = "Protect one low-demand block this week and avoid claiming back-to-back events."
    else:
        indicator = StrainIndicator.DOING_WELL
        suggestion = "You have some capacity. Claim a nearby task if the group needs coverage."

    trend = []
    for index in range(4):
        week_start = now - timedelta(days=(3 - index) * 7)
        week_score = 0
        for event in member_events:
            if week_start - timedelta(days=7) < event.starts_at <= week_start:
                week_score += int(EVENT_WEIGHTS.get(event.type, 6))
        trend.append(
            {
                "week": f"Week {index + 1}",
                "score": min(100, week_score + max(0, 5 - (member.energy_check_in or 3)) * 5),
            }
        )

    return MyStrainResponse(
        member_id=member.id,
        name=member.name,
        score=normalized,
        indicator=indicator,
        label=strain_label(indicator),
        trend=trend,
        breakdown={
            "base_load": int(round(recent_load)),
            "time_commitment": int(round(total_hours * 4)),
            "clustering": int(round(clustering_penalty)),
            "travel": int(round(travel_load)),
            "self_report": int(round(self_report_load)),
        },
        suggestion=suggestion,
    )


def shared_strain_cards(store: MemoryStore) -> list[SharedStrainCard]:
    cards = []
    for member in store.family_members:
        my_strain = calculate_strain(store, member)
        cards.append(
            SharedStrainCard(
                member_id=member.id,
                name=member.name,
                relationship=member.relationship,
                indicator=my_strain.indicator,
                label=my_strain.label,
                completed_events_this_month=count_completed_this_month(store, member.id),
            )
        )
    return cards


def build_structured_summary_input(store: MemoryStore) -> dict[str, object]:
    now = datetime.now(UTC)
    recent_events = [
        event.model_dump(mode="json")
        for event in store.care_events
        if event.starts_at >= now - timedelta(days=30)
    ]
    return {
        "patient": {
            "name": store.patient.name,
            "age": store.patient.age,
            "conditions": store.patient.conditions,
            "medications": store.patient.medications,
        },
        "events": recent_events,
    }


def fallback_summary(store: MemoryStore) -> str:
    now = datetime.now(UTC)
    recent_completed = sorted(
        [
            event
            for event in store.care_events
            if event.status == EventStatus.COMPLETED and event.starts_at >= now - timedelta(days=14)
        ],
        key=lambda event: event.starts_at,
        reverse=True,
    )
    upcoming = sorted(
        [event for event in store.care_events if event.starts_at >= now and event.status != EventStatus.COMPLETED],
        key=lambda event: event.starts_at,
    )

    recent_bits = []
    for event in recent_completed[:3]:
        detail = event.post_event_notes or event.doctor_notes or event.notes
        recent_bits.append(f"{event.title} on {event.starts_at.strftime('%b %d')} noted {detail.lower().rstrip('.')}.")

    upcoming_bits = []
    for event in upcoming[:3]:
        status = "currently unassigned" if event.status == EventStatus.UNASSIGNED else "already covered"
        upcoming_bits.append(
            f"{event.title} is scheduled for {event.starts_at.strftime('%b %d at %I:%M %p')} and is {status}."
        )

    recent_paragraph = (
        f"{store.patient.name} is managing {', '.join(store.patient.conditions[:-1])}, and {store.patient.conditions[-1]}. "
        + " ".join(recent_bits or ["No completed care events were logged in the last two weeks."])
    )
    upcoming_paragraph = (
        "Upcoming needs: "
        + " ".join(upcoming_bits or ["No upcoming care events are on the calendar yet."])
    )
    return f"{recent_paragraph}\n\n{upcoming_paragraph}"


def maybe_generate_anthropic_summary(store: MemoryStore) -> SummaryResponse | None:
    api_key = os.getenv("ANTHROPIC_API_KEY")
    model = os.getenv("ANTHROPIC_MODEL")
    if not api_key or not model:
        return None

    payload = {
        "model": model,
        "max_tokens": 350,
        "system": (
            "You are a caregiving coordinator assistant. Summarize the patient's current health and life "
            "situation based on recent care events and notes. Be concise, highlight changes or concerns, "
            "and note upcoming needs."
        ),
        "messages": [
            {
                "role": "user",
                "content": json.dumps(build_structured_summary_input(store)),
            }
        ],
    }
    req = request.Request(
        "https://api.anthropic.com/v1/messages",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "content-type": "application/json",
            "anthropic-version": "2023-06-01",
            "x-api-key": api_key,
        },
        method="POST",
    )
    try:
        with request.urlopen(req, timeout=20) as response:
            raw = json.loads(response.read().decode("utf-8"))
    except error.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Anthropic request failed with status {exc.code}.") from exc
    except error.URLError as exc:
        raise HTTPException(status_code=502, detail="Anthropic request could not be completed.") from exc

    blocks = raw.get("content", [])
    text = " ".join(block.get("text", "") for block in blocks if block.get("type") == "text").strip()
    if not text:
        raise HTTPException(status_code=502, detail="Anthropic response did not include summary text.")

    now = datetime.now(UTC)
    return SummaryResponse(summary=text, source="anthropic", updated_at=now)


def generate_summary(store: MemoryStore) -> SummaryResponse:
    live_summary = maybe_generate_anthropic_summary(store)
    if live_summary is not None:
        store.patient.summary = live_summary.summary
        store.patient.summary_source = live_summary.source
        store.patient.summary_updated_at = live_summary.updated_at
        return live_summary

    now = datetime.now(UTC)
    summary = SummaryResponse(summary=fallback_summary(store), source="fallback", updated_at=now)
    store.patient.summary = summary.summary
    store.patient.summary_source = summary.source
    store.patient.summary_updated_at = summary.updated_at
    return summary


def care_distribution(store: MemoryStore) -> dict[str, int]:
    distribution: dict[str, int] = defaultdict(int)
    for event in store.care_events:
        if event.assigned_family_member_id:
            distribution[event.assigned_family_member_id] += 1
    return dict(distribution)
