# 🐾 I Am a Pet

**Giving every voiceless stray a living voice & a fighting chance — and a calm sanctuary for your own pet at home.**

Live Web App: **[https://iamapet.web.app](https://iamapet.web.app)**

---

## Why We Built I Am a Pet

Every day across India, injured, dehydrated, and frightened stray animals wait beside busy roads. Kind bystanders want to help—but freeze because they don't know how serious the condition is, what is safe to do right now, or which local rescue NGO or veterinary hospital to contact.

**I Am a Pet** turns a single photo into:
1. **The animal's own gentle first-person voice** (*"What happened to me?"*)
2. **Calibrated Gemini 4 urgency & care routing** (`gemini-decision-1` → `gemini-4-neon` / `gemini-4-hydrogen`)
3. **Action-first Guided Rescue Steps** (*"Do this right now"* + *"Avoid"*) powered by `gemini-3.5-flash-lite`
4. **Real-time hands-free "Talk to Pet" live voice** powered by `gemini-3.8-live` over scoped server-minted ephemeral tokens
5. **Live NGO & Volunteer Rescue Coordination** backed by **Firebase Auth + Cloud Firestore** and a **Pan-India directory of 896+ vet hospitals, shelters, rescue NGOs, and pet shops**
6. **"I Have a Pet" Magical Switch** — transforms the entire app and navigation into a **Personal Pet Care** sanctuary (multi-pet profiles, daily routines, Indian vaccine schedules, and an AI Pet Care Coach)

---

## Five-Model Gemini 4 Architecture

| Role | Model / API | What It Does |
| --- | --- | --- |
| **Calibrated Multimodal Triage** | `gemini-decision-1` (`v1beta` Decisions API) | Evaluates `noul` (distress), `choice` (urgency & care route), and `score` (3-level severity rubric) in one forward pass with zero output tokens billed |
| **Deep & Fast Reasoning** | `gemini-4-neon` ↔ `gemini-4-hydrogen` | Automatically escalates urgent or low-confidence (`< 75%`) cases to `gemini-4-neon`; keeps clear checks fast on `gemini-4-hydrogen` with automatic multi-model fallback |
| **Action-First Rescue Coach** | `gemini-3.5-flash-lite` | ~1.3s step-by-step coaching returning concrete **"Do this right now"** actions and **"Avoid"** warnings |
| **Real-Time "Talk to Pet"** | `gemini-3.8-live` (`v1alpha` ephemeral tokens) | Hands-free two-way voice (16 kHz PCM in → 24 kHz PCM out) with barge-in interruption and live transcripts |
| **Studio Animal Narration** | `gemini-3.8-flash-tts` (`v1beta`) | Warm studio audio playback for *"What happened to me?"* with browser speech fallback |

---

## What's Live & Connected

- **Firebase Authentication:** Google Sign-In + Email/Password with Forgot Password and unique-email enforcement in `firestore.rules`.
- **Cloud Firestore (`asia-south1`):** Real-time rescue cases, 5-stage rescue timelines (`Reported → Accepted → In transit → Under care → Resolved`), clickable case detail popup modals, NGO & volunteer dashboard, community posts, stories, notifications popover, adoption listings, and community care drives.
- **Pan-India Directory (896+ entries):** 658 rescue NGOs, 141 pet shops, 57 shelters, and 40 vet hospitals across 30 Indian states & UTs, plus GPS reverse geocoding, one-tap calling, and Google Maps directions.
- **Personal Pet Care Mode:** Dedicated desktop sidebar & mobile bottom nav (`My Pet Home`, `Daily Routine`, `Vaccines & Health`, `AI Care Coach`, `Vets & Pet Shops`).
- **Firebase Hosting:** Production frontend deployed at [https://iamapet.web.app](https://iamapet.web.app) with `Dockerfile` ready for Cloud Run / Node deployment.

---

## Safety & Responsible AI

- Never diagnoses medical conditions, prescribes human or veterinary medication, or falsely claims rescue has been dispatched.
- Conservative confidence gating (`< 75%` or high severity) flags **Volunteer review recommended** so humans always stay in control.
- `GEMINI_API_KEY` stays strictly server-side; Live API uses single-use, short-lived ephemeral tokens.

---

## Run Locally

Requirements: **Node.js 20+**

```bash
npm install
cp .env.example .env   # Windows: copy .env.example .env
# Add your GEMINI_API_KEY and VITE_FIREBASE_* values in .env
npm run dev
```

Open **http://localhost:5173** — Vite serves the React/TypeScript frontend and proxies `/api/*` to the Express backend on port `3001`.

### Production Build & Deploy

```bash
npm run typecheck
npm run build
npx firebase-tools deploy --only hosting --project iamapet
```

### Container Deployment (Cloud Run / Render / Docker)

```bash
docker build -t iam-a-pet .
docker run -p 8080:8080 -e GEMINI_API_KEY=your_key -e FIREBASE_PROJECT_ID=iamapet iam-a-pet
```
