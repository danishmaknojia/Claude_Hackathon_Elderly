# CareCircle

**Coordinated caregiving for families, powered by Claude.**

CareCircle helps families share the load of caring for an aging loved one. It gives every family member a shared calendar of care tasks, a private view of their own availability, and an AI-generated patient summary — all while protecting each person's privacy.

Built for the [Claude Hackathon](https://github.com/danishmaknojia/Claude_Hackathon_Elderly).

---

## Key Features

| Feature | Description |
|---|---|
| **Shared Care Calendar** | View, claim, and complete care events (appointments, errands, visits) in one place |
| **Care-Energy Score** | A private strain metric that tells each caregiver how stretched they are — only a coarse "battery" indicator is shared with the group |
| **Wellbeing Insights** | Personalized recovery tips and workload recommendations powered by Claude |
| **Patient Summary** | An LLM-generated overview of the patient's recent care and upcoming needs, refreshed after every completed event |
| **Private Availability** | Block out personal time on a private calendar — the family only sees "available," "busy," or "maybe" |
| **Family Overview** | See who's doing well and who might need help, without exposing anyone's private details |

---

## Tech Stack

- **Frontend** — React 18, TypeScript, Vite
- **Backend** — Python 3, FastAPI
- **AI** — Anthropic Claude (patient summaries + wellbeing insights)
- **Data** — In-memory store with seeded demo data

---

## Getting Started

### Quick start (recommended)

```bash
git clone https://github.com/danishmaknojia/Claude_Hackathon_Elderly.git
cd Claude_Hackathon_Elderly
./start.sh
```

This installs dependencies, starts both servers, and opens the app. Press `Ctrl-C` to stop.

### Manual setup

**Backend**

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

API runs at `http://localhost:8000`.

**Frontend**

```bash
cd frontend
npm install
npm run dev
```

App runs at `http://localhost:5173`.

### Environment variables

Create `backend/.env` to enable Claude-powered features:

```
ANTHROPIC_API_KEY=your-key-here
ANTHROPIC_MODEL=claude-haiku-4-5-20251001
```

Without these, the app falls back to deterministic local summaries — everything still works.

---

## Architecture

```
frontend/          React SPA (Vite)
  src/App.tsx      All screens: dashboard, event detail, calendar, wellbeing, family
  src/api.ts       API client
  src/types.ts     Shared TypeScript types

backend/           FastAPI server
  app/main.py      Routes and CORS
  app/models.py    Pydantic models
  app/services.py  Business logic, strain scoring, Anthropic integration
  app/store.py     In-memory data store with demo seed data
```

### Privacy model

Private data (calendar details, exact strain scores, energy check-ins) never leaves the owning member's view. The family only sees derived, coarse signals — availability states and battery-level indicators.

---

## Demo Notes

- Data is seeded in-memory for demo speed. A PostgreSQL-backed store is the natural next step.
- Member switching is simulated via a dropdown in lieu of real authentication.
- The Anthropic integration gracefully degrades — if no API key is set or the call fails, the app uses local fallback logic.
