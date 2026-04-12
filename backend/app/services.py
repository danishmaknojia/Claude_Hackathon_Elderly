from __future__ import annotations

import json
import os
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from math import atan2, cos, radians, sin, sqrt
from urllib import error, request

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
    WellbeingInsightsResponse,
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


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    R = 6371.0
    d_lat = radians(lat2 - lat1)
    d_lng = radians(lng2 - lng1)
    a = sin(d_lat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(d_lng / 2) ** 2
    return R * 2 * atan2(sqrt(a), sqrt(1 - a))


def _event_travel_minutes(member: FamilyMember, event: CareEvent) -> float:
    """Compute drive-time from member home to event location, falling back to flat distance_minutes."""
    if (
        member.home_lat is not None
        and member.home_lng is not None
        and event.location_lat is not None
        and event.location_lng is not None
    ):
        km = _haversine_km(member.home_lat, member.home_lng, event.location_lat, event.location_lng)
        return km / 30.0 * 60.0  # ~30 km/h avg city driving
    return float(member.distance_minutes)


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


def _member_score(store: MemoryStore, member: FamilyMember) -> int:
    now = datetime.now(UTC)
    events = [
        e for e in store.care_events
        if e.assigned_family_member_id == member.id and e.starts_at >= now - timedelta(days=30)
    ]
    raw = 0.0
    event_days: list[date] = []
    for e in events:
        base = EVENT_WEIGHTS.get(e.type, 6)
        hours = max((e.ends_at - e.starts_at).total_seconds() / 3600, 0.5)
        days_ago = max((now - e.starts_at).days, 0)
        recency = 3.0 if days_ago <= 7 else 1.7 if days_ago <= 14 else 1.0
        urgency = 1 + (e.urgency - 1) * 0.35
        raw += (base + hours * 4) * recency * urgency
        raw += min(_event_travel_minutes(member, e) / 15, 5)
        event_days.append(e.starts_at.date())
    for a, b in zip(sorted(set(event_days)), sorted(set(event_days))[1:]):
        if (b - a).days == 1:
            raw += 6
    if member.energy_check_in is not None:
        raw += max(0, 5 - member.energy_check_in) * 7
    return max(0, min(int(round(raw)), 100))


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
        travel_load += min(_event_travel_minutes(member, event) / 15, 5)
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
        range_start = (week_start - timedelta(days=6)).date()
        range_end = week_start.date()
        week_label = f"{range_start.strftime('%b %d')} – {range_end.strftime('%b %d')}"
        trend.append(
            {
                "week": week_label,
                "score": min(100, week_score + max(0, 5 - (member.energy_check_in or 3)) * 5),
            }
        )

    all_scores = [_member_score(store, fm) for fm in store.family_members]
    family_avg = int(round(sum(all_scores) / len(all_scores))) if all_scores else 0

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
        family_average_score=family_avg,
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
    recent_cutoff = now - timedelta(hours=24)
    events_out = []
    for event in store.care_events:
        if event.starts_at < now - timedelta(days=30):
            continue
        dumped = event.model_dump(mode="json")
        created = event.created_at or now - timedelta(days=30)
        dumped["is_new"] = created >= recent_cutoff
        events_out.append(dumped)
    return {
        "patient": {
            "name": store.patient.name,
            "age": store.patient.age,
            "conditions": store.patient.conditions,
            "medications": store.patient.medications,
        },
        "events": events_out,
        "current_time": now.isoformat(),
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
        "max_tokens": 300,
        "system": (
            "You are a caregiving coordinator. Write a brief patient summary for family caregivers.\n\n"
            "Structure (three short paragraphs separated by blank lines):\n\n"
            "Paragraph 1 -- New items: If any events have is_new=true, mention them first. "
            "Combine similar items into one sentence (e.g. '3 new tasks added this week: X on Mon, Y on Tue, Z on Wed -- all unassigned'). "
            "If nothing is new, skip this paragraph.\n\n"
            "Paragraph 2 -- Upcoming needs: Summarize unassigned upcoming events in 2-3 sentences. "
            "Group by urgency or type. Include dates. Do not list each event separately.\n\n"
            "Paragraph 3 -- Health update: 2-3 sentences on current health based on completed event notes and observations.\n\n"
            "Rules: Maximum 120 words total. Short direct sentences. "
            "No markdown. No headings. No titles. No bullets. No bold. No italics. No emojis. "
            "No labels like 'New items:' or 'Health update:'. Plain text only. "
            "Start the first paragraph directly with the content."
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
    except (error.HTTPError, error.URLError):
        return None

    blocks = raw.get("content", [])
    text = " ".join(block.get("text", "") for block in blocks if block.get("type") == "text").strip()
    if not text:
        return None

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


def _fallback_wellbeing_insights(
    member: FamilyMember, strain: MyStrainResponse
) -> WellbeingInsightsResponse:
    if strain.indicator == StrainIndicator.NEEDS_SUPPORT:
        tips = [
            "Take at least one full day off from caregiving duties this week.",
            "Schedule a 30-minute activity you enjoy — even a short walk helps reset energy.",
            "Reach out to a friend or support group; talking about the load lightens it.",
        ]
        recs = [
            "Delegate upcoming unassigned tasks to family members with lower strain.",
            "Avoid claiming back-to-back care events for the next two weeks.",
            "Ask a family member to cover your next assigned task so you can rest.",
        ]
        summary = (
            f"{member.name}, your care energy score of {strain.score}/100 indicates you need support. "
            f"Your breakdown shows the heaviest contributors are high base load and clustering of events. "
            f"Prioritize rest and let the family absorb some of the upcoming tasks."
        )
    elif strain.indicator == StrainIndicator.STRETCHED:
        tips = [
            "Protect one low-demand block in your schedule this week for personal time.",
            "Try a brief mindfulness or breathing exercise before and after care visits.",
            "Keep meals simple and batch-prep to conserve energy on busy days.",
        ]
        recs = [
            "Space out your care events — avoid more than one task per day when possible.",
            "Consider swapping a high-effort task with a lighter one from another member.",
            "Set a personal limit of 3 care events this week to avoid tipping into burnout.",
        ]
        summary = (
            f"{member.name}, your care energy score of {strain.score}/100 shows you're stretched. "
            f"You're managing a moderate load but the trend suggests it could escalate. "
            f"Small adjustments now — like spacing events and protecting downtime — will help sustain your energy."
        )
    else:
        tips = [
            "Maintain your current balance — you're in a good rhythm.",
            "Use spare capacity to check in on family members who may be stretched.",
            "Consider volunteering for a nearby unassigned task if it fits your schedule.",
        ]
        recs = [
            "You have capacity to take on one or two additional tasks this week.",
            "Offer to cover a task for a family member showing higher strain.",
            "Keep your calendar updated so the family can see your availability.",
        ]
        summary = (
            f"{member.name}, your care energy score of {strain.score}/100 shows you're doing well. "
            f"You have bandwidth to help others in the care circle. "
            f"Staying proactive with your availability helps the whole family coordinate better."
        )

    return WellbeingInsightsResponse(
        member_id=member.id,
        recovery_tips=tips,
        workload_recommendations=recs,
        summary=summary,
        source="fallback",
    )


def generate_wellbeing_insights(
    store: MemoryStore, member: FamilyMember
) -> WellbeingInsightsResponse:
    strain = calculate_strain(store, member)

    api_key = os.getenv("ANTHROPIC_API_KEY")
    model = os.getenv("ANTHROPIC_MODEL")
    if not api_key or not model:
        return _fallback_wellbeing_insights(member, strain)

    now = datetime.now(UTC)
    member_events = [
        {
            "title": ev.title,
            "type": ev.type,
            "category": ev.category.value,
            "status": ev.status.value,
            "starts_at": ev.starts_at.isoformat(),
            "urgency": ev.urgency,
        }
        for ev in store.care_events
        if ev.assigned_family_member_id == member.id
        and ev.starts_at >= now - timedelta(days=30)
    ]

    context = {
        "member_name": member.name,
        "relationship": member.relationship,
        "strain_score": strain.score,
        "strain_indicator": strain.indicator.value,
        "strain_label": strain.label,
        "breakdown": strain.breakdown,
        "trend": strain.trend,
        "energy_check_in": member.energy_check_in,
        "distance_minutes": member.distance_minutes,
        "recent_events": member_events,
        "patient_name": store.patient.name,
        "patient_conditions": store.patient.conditions,
    }

    payload = {
        "model": model,
        "max_tokens": 600,
        "system": (
            "You are a compassionate caregiving wellness advisor. Based on the caregiver's strain data "
            "and recent care events, provide personalized recovery tips and workload recommendations. "
            "Respond with ONLY valid JSON (no markdown, no code fences) using this exact structure:\n"
            '{"recovery_tips": ["tip1", "tip2", "tip3"], '
            '"workload_recommendations": ["rec1", "rec2", "rec3"], '
            '"summary": "A brief personalized paragraph."}\n'
            "Provide exactly 3 recovery tips (self-care, rest, emotional support) and "
            "3 workload recommendations (task distribution, scheduling, delegation). "
            "Be warm, specific, and actionable. Reference the actual data provided."
        ),
        "messages": [
            {
                "role": "user",
                "content": json.dumps(context),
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
        with request.urlopen(req, timeout=25) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
    except (error.HTTPError, error.URLError):
        return _fallback_wellbeing_insights(member, strain)

    blocks = raw.get("content", [])
    text = " ".join(
        block.get("text", "") for block in blocks if block.get("type") == "text"
    ).strip()
    if not text:
        return _fallback_wellbeing_insights(member, strain)

    cleaned = text.strip()
    if cleaned.startswith("```"):
        first_newline = cleaned.index("\n")
        cleaned = cleaned[first_newline + 1 :]
    if cleaned.endswith("```"):
        cleaned = cleaned[: cleaned.rfind("```")]
    cleaned = cleaned.strip()

    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError:
        return _fallback_wellbeing_insights(member, strain)

    return WellbeingInsightsResponse(
        member_id=member.id,
        recovery_tips=parsed.get("recovery_tips", [])[:4],
        workload_recommendations=parsed.get("workload_recommendations", [])[:4],
        summary=parsed.get("summary", ""),
        source="anthropic",
    )
