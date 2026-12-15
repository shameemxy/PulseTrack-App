# PulseTrack — Project Engineering Guidelines & Audit Context

## 1. Architecture Overview (Two Connected Repositories)
PulseTrack is a smartphone-only multimodal emergency detection and response ecosystem:
- **Mobile Client (current root):** React Native + Expo + TypeScript + Zustand (`expo-audio`, `expo-camera`, `expo-location`, `expo-sensors`, `expo-sms`, `Fuse.js`, `react-native-maps`).
- **Web Companion (added via `--add-dir`):** Next.js (App Router) + Tailwind CSS v4 + Leaflet/OpenStreetMap deployed on Vercel (`/` Command Center, `/victim/[id]` Dedicated Victim Dossier, `/rescue` Field Ops Rescue Terminal, `/alert/[id]?token=...` SHA-256 Family Live Tracking).
- **Backend (connected via Supabase MCP):** Supabase PostgreSQL with Row-Level Security (`incidents_public`, `incidents_private`, `incident_media`, `incident_dispatches`, `family_links`, `responders`), private `emergency_media` Storage bucket, Realtime WebSockets, and Deno Edge Functions (`triage-incident`, `ccai-copilot`, `survival-rag`, `purge-expired`).

## 2. Hard Engineering Rules (DO NOT VIOLATE)
1. **Plan Before Editing:** Always inspect the actual files, Edge Function logs, and DB schema first. Present a concise root-cause report and fix plan before modifying code.
2. **Preserve Working Features:** Do NOT break or redesign features that already work:
   - Phone-number onboarding & Rescuer Medical Card
   - Protection Health Monitor (`ALL READY` checks)
   - 3 Operating Modes (Default Standby, Travel Solo/Group + OSRM Route Watchdog, Disaster Response)
   - OLED Pure-Black Stealth Mode, 3000 Hz offline siren, Incident Confidence Timeline, Family Live Tracking link
3. **Strict TypeScript & Clean Builds:** Run `npx tsc --noEmit` in both repos after edits. Never leave unused imports, syntax errors, or broken bindings.
4. **Honest Error Handling & Security:** Never hardcode API keys in client code (`EXPO_PUBLIC_*` or `NEXT_PUBLIC_*`). Keep `GEMINI_API_KEY` and service-role keys strictly in Supabase Edge Function secrets. Never fake AI outputs when an API call fails—log the real HTTP error and surface clean fallback status.
5. **Minimal, Surgical Diffs:** Make clean, targeted fixes rather than rewriting working UI layouts. Do not mention "zero-cost" or free-tier limitations anywhere in UI text.
- **UI Design System:** Strictly follow `UI_ARCHITECTURE.md` for all mobile UI, spacing, tokens, and screen layouts.

## 3. Known Critical Bugs to Diagnose & Fix (In Priority Order)

### Bug A — Broken Gemini AI Pipeline (Transcription, Translation, Context, Photo Captions, CCAI Copilot)
- **Symptom:** Web Command Center shows only raw fallback text (e.g., `DEFAULT SOS (IMPACT_5.2MS2)... P7/10`) with NO audio transcription, NO regional-to-English translation (Kannada/Hindi -> English), NO AI scene context explanation, and NO response from CCAI Copilot.
- **Known Platform Fact (Dec 2026):** `gemini-2.5-flash` was deprecated on Dec 1, 2026 and reroutes to `gemini-3.5-flash-lite` (and `gemini-2.5-pro` reroutes to `gemini-3.8-flash`). Legacy `generationConfig` parameters (`temperature`, `top_p`, `top_k`, `thinking_budget`) or outdated SDK/payload structures can cause HTTP 400 errors, or the `GEMINI_API_KEY` secret may be invalid/exhausted.
- **Required Fix:**
  1. Use Supabase MCP to inspect Edge Function logs and source code for `triage-incident`, `ccai-copilot`, and `survival-rag`.
  2. Update the Gemini model ID to `gemini-3.5-flash-lite` (or `gemini-3.8-flash` where needed) and strip any deprecated/unsupported generation parameters.
  3. Ensure `triage-incident` downloads signed audio/photo from `emergency_media`, passes audio + image natively to Gemini with strict JSON schema output, and writes `transcript`, `translated_text`, `ai_caption` into `incident_media` plus `ai_summary` and `ai_priority_score` into `incidents_private`.
  4. Verify the Web Command Center and `/victim/[id]` Dossier actually query, subscribe to (Realtime), and render `transcript`, `translated_text`, `ai_caption`, `ai_summary`, and `ccai-copilot` responses cleanly.

### Bug B — Dynamic Hybrid Priority Placement (Not Hardcoded P7/10)
- **Symptom:** Incidents default to `P7/10` regardless of actual severity.
- **Required Fix:** Implement a Hybrid Deterministic + AI Priority Engine inside `triage-incident`:
  - Compute deterministic base score from telemetry (Base 3; +2 if impact > 15 m/s², +2 if audio >= 85 dB, +1 if battery < 20%, +2 if route deviation > 300 m; immediate override to 10 if `is_duress = true`).
  - Let Gemini adjust by -2 to +3 based on audio/photo distress evidence (bleeding, screaming, fire, trapped, medical emergency) clamped to 1–10, returning a concise 1-line `priority_reason`.
  - Sort the Web Command Center Live Victim Queue by active status + highest priority score first.

### Bug C — Microphone Reaches 85 dB But Does NOT Trigger SOS
- **Symptom:** Live telemetry UI shows audio reaching `85 dB`, yet the SOS abort countdown modal does not trigger.
- **What to Audit in `TelemetryStrip.tsx` and `useEmergencyStore.ts`:**
  1. Check `>=` vs `>` comparison against `audioThreshold` (85 dB).
  2. Check stale React closures inside metering intervals/callbacks (ensure latest `audioThreshold`, `isMonitoring`, `isPaused`, `cooldownUntil`, and `warmupUntil` are read from refs or `useEmergencyStore.getState()`).
  3. Check the consecutive-sample sustain counter (`3 samples`): if polling is 300–350 ms, a brief loud spike/shout/clap hitting >= 85 dB for 1–2 ticks may reset the counter to 0 before reaching 3. Tune the sustain/decay window (e.g., 2 consecutive samples or sliding window / immediate trigger above 92 dB) so genuine loud shouts reliably trigger while keeping normal room speech (15–58 dB) false-alarm free.
  4. Verify `triggerAnomaly` actually opens the countdown modal and is not silently blocked by a stuck warm-up/cooldown timestamp.

### Bug D — Automatic Scene Photo Transfer on SOS
- **Symptom:** Web only receives photos when the user manually taps "Extra Photo"; no automatic photo is sent when SOS fires.
- **Required Fix:** Audit how `expo-camera` is currently wired on the Active SOS screen. If feasible without breaking iOS/Android permissions or blocking audio recording, mount a lightweight camera capture on SOS confirmation to auto-snap one compressed JPEG (`quality: 0.5`), upload it to `emergency_media`, insert into `incident_media`, and pass it to `triage-incident` (instructing Gemini to ignore dark/pocket frames gracefully). If camera permission is missing, fail silently without delaying SOS dispatch or audio recording.