# CareCircle

CareCircle is a patient-centered caregiving coordination MVP with a shared patient calendar, private family availability blocks, a privacy-preserving care-energy system, and an LLM-ready patient life summary flow.

## What is included

- `backend/`: FastAPI API with seeded demo data and the product-plan endpoint surface.
- `frontend/`: React + Vite single-page app with dashboard, event detail, private calendar, wellbeing, and family overview screens.
- Privacy boundary: only derived availability and coarse strain indicators are shared. Private calendar details and detailed strain stay scoped to the selected member view.
- Summary generation: falls back to a deterministic local summary and can call Anthropic if `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` are set.

## Local run

### One-command start

```bash
cd /Users/danishmak/Documents/Claude_Hackathon_Elderly
./start.sh
```

This starts both the backend and frontend, installs missing dependencies if needed, writes logs into `.run/`, and stops both servers when you press `Ctrl-C`.

### Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

The API defaults to `http://127.0.0.1:8000`.

Optional Anthropic configuration:

```bash
export ANTHROPIC_API_KEY=...
export ANTHROPIC_MODEL=...
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

The Vite dev server runs on `http://127.0.0.1:5173` and points at `http://127.0.0.1:8000` by default. Override with `VITE_API_BASE_URL` if needed.

## Implemented MVP scope

- Shared patient calendar with unassigned, claimed, and completed care events
- Care-event detail with availability roster and claim/complete actions
- Post-event notes feeding the patient summary refresh flow
- Private calendar blocks that only expose `available`, `busy`, or `maybe` to the group
- Private strain score and shared battery indicators
- Simulated multi-member view switching for demo purposes in lieu of auth

## Notes

- Data is seeded in-memory for demo velocity. Replacing the `MemoryStore` with PostgreSQL models is the next backend step.
- Invite codes and member switching are simplified for MVP demonstration and not secure authentication.
