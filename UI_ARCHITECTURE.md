# PulseTrack — UI Architecture & Design System Specification

All UI changes in `PulseTrackApp` MUST follow this specification and reuse `src/theme/design.ts` (`getDesignTokens`, `cardShadow`, `pillShadow`, `tabular`, `MIN_TOUCH`, `ON_FILL`, `SCRIM`, `LAYOUT`, `TYPE`).

**Source of truth: commit `bff5315` (pre-Phase-5 Apple design).** Before any visual change, run `git show bff5315:<file>` for `src/theme/design.ts`, `src/components/emergency/TelemetryStrip.tsx`, `src/components/emergency/SOSHoldButton.tsx`, `src/screens/ProtectionScreen.tsx`, `src/screens/ModeHubScreen.tsx`, and compare with `PulseTrack_screenshots/pulsetrackimg1.jpeg`. Match those. Do not invent colours, tokens, borders or weights.

---

## 1. Visual Identity
- Clean Apple / iOS system look: true black canvas, matte `#1C1C1E` cards with soft shadow, zero borders, Apple system semantic colours in soft-tinted icon badges and pills.
- No gradients, glows, neon outlines, glass effects or heavy borders.
- Every interactive element meets `MIN_TOUCH` (48 px; `hitSlop` where the visual is smaller).

---

## 2. Colour (`design.ts` palette is exactly bff5315 — do not add colour tokens)
Always `const t = getDesignTokens(theme, isStealthMode)`.

| Token | Light | Dark | OLED / Stealth |
|---|---|---|---|
| `bg` | `#F7F7F8` | `#000000` | `#000000` |
| `card` | `#FFFFFF` | `#1C1C1E` | `#0A0A0C` |
| `cardInner` | `#F3F4F6` | `#2C2C2E` | `#141416` |
| `cardPressed` | `#ECEEF1` | `#3A3A3C` | `#3A3A3C` |
| `textPrimary / Secondary / Muted` | `#111317 / #525866 / #868C98` | `#FFFFFF / #AEAEB2 / #8E8E93` | as dark |
| `primaryBg / primaryText` | `#111317 / #FFFFFF` | `#FFFFFF / #000000` | as dark |
| `crimson` (+`Soft`) | `#DC2626` | `#FF453A` (16% soft) | as dark |
| `emerald` (+`Soft`) | `#059669` | `#30D158` (16% soft) | as dark |
| `amber` (+`Soft`) | `#D97706` | `#FFD60A` (16% soft) | as dark |
| `blue` (+`Soft`) | `#2563EB` | `#0A84FF` (16% soft) | as dark |
| `switchOn / switchOff` | `#34C759 / #D1D5DB` | `#30D158 / #39393D` | as dark |
| `divider` | `rgba(17,19,23,0.06)` | `rgba(255,255,255,0.08)` | as dark |

Two non-token constants carry bff5315's inline literals: `ON_FILL` (`#FFFFFF`, for text/icons on red fills and every switch `thumbColor`) and `SCRIM` (`rgba(0,0,0,0.55)`, the modal backdrop).

### 2.1 Semantic icon badges & pills (soft tint + full-colour icon)
- **Emerald:** Protection Armed shield, `ALL READY`, ok health dots, Medical Card, Stealth ON pill, Roll Call.
- **Blue:** Route Watchdog, Sensor Thresholds, Survival Assistant, `CHECKING`, Re-run Health Check, Set Rally Pin, Squad.
- **Crimson:** High-Sensitivity (Disaster), Siren, hotline numbers, error dots / `n ISSUES`, `UNLOCKED`, `MIC STALLED` chip.
- **Amber:** Paused state, Check-in Timer, `PARTIAL`, `LOCKED`, dev drift simulator.
- Card titles are always `t.textPrimary`; subtitles `t.textMuted` / `t.textSecondary`.
- **Switches:** standard Apple styling, `trackColor={{ false: t.switchOff, true: t.switchOn }}`, `thumbColor={ON_FILL}`.

### 2.2 Telemetry sparklines (light AND dark)
- `MOTION PEAK` bars = `t.blue`. `AUDIO PEAK` bars = `t.crimson`. Bar radius `2`, min height `3`.
- Never grey, monochrome or threshold-tinted bars.

### 2.3 Manual SOS (hold-to-SOS bar)
- bff5315 "Manual SOS" pill: `borderRadius: 999`, `minHeight: 56`, `cardShadow`, **zero border**.
- Rest: `t.primaryBg` + `t.primaryText` (white pill / black text in dark, ink pill / white text in light). In High-Sensitivity it rests as `t.crimson` with `ON_FILL` text.
- Hold: an Apple red (`t.crimson`) fill sweeps left to right over 1.5 s with haptics, and the text flips to `ON_FILL`. In High-Sensitivity a `SCRIM` overlay darkens the red. Active SOS = solid `t.crimson`.
- Never a red outline, tinted "neon box" or bordered surface.

---

## 3. Spacing & Typography
- **Layout (`LAYOUT`, from bff5315):** screen padding `18`, card radius `24`, card padding `18`, gap between cards `14`, icon badge `42` / radius `14`, compact tiles radius `18`.
- **2-column cards (Survival Assistant / Medical Card):** radius `22`, padding `16`, `34px` badge radius `10`.
- **Apple SF weight hierarchy — nothing heavier than 600:**
  - **600 Semibold:** screen title (`18`), card titles (`TYPE.cardTitle` 15; hero 17), primary buttons, metric numbers, hotline numbers, countdown digits.
  - **500 Medium:** uppercase labels (`TYPE.micro`, `TYPE.eyebrow`, `TYPE.sectionLabel`), pills (`TYPE.pill`), status notes, battery %, unit labels.
  - **400 Regular:** subtitles, descriptions, helper copy (`TYPE.sub`: 12 / 17).
- **Tracking:** negative letter-spacing only on large display metrics (`MOTION/AUDIO PEAK` value 26 px −0.8, check-in digits 40 px −1.5). Titles use default tracking; uppercase labels use small positive tracking.
- Numbers always use `tabular`.

---

## 4. Screen-by-Screen Layout

### A. `AppHeader` (bff5315)
- Row 1: white rounded-square pulse logo (`34`, radius `10`) + `Status: Safe`, then wifi (crimson offline / amber weak / primary) + battery % + hamburger. Back chevron only when `showBack && navigation.canGoBack()`.
- Row 2: two symmetrical pills, `Share Tracking` and `Stealth OFF/ON` (`t.card` + `pillShadow`, radius 16; Stealth ON = emerald soft).
- Settings lives in the hamburger menu.

### B. `ProtectionScreen` (home)
1. `AppHeader`.
2. Active SOS banner (`t.crimson`, `ON_FILL`) only while `isEmergencyActive`.
3. **One top card (`ProtectionArmedCard`):** emerald (armed) / amber (paused) shield badge + eyebrow + `Protection Armed/Paused` + `Pause` / `Re-arm` pill. Then the embedded `ProtectionHealthCard` row (`ALL READY` only when every check is ok). Then inline `MOTION PEAK` / `AUDIO PEAK` with blue / red sparklines.
4. Manual SOS hold bar (§2.3): `Hold 1.5s for SOS`.
5. `PROTECTION CONTROLS` Modes card with hairline dividers: High-Sensitivity (crimson badge), Route Watchdog (blue), Check-in Timer (amber).
6. Mode-dependent content: map, `SquadToolsCard`, `SirenCard`.
7. Survival Assistant (blue) + Medical Card (emerald) 2-column cards, as in bff5315 `ModeHubScreen`.
8. Sensor Thresholds (collapsed, amber `LOCKED`).
9. `EMERGENCY HOTLINES`: 4 tiles with crimson tabular numbers.

### C. `VictimDashboardScreen` (Active SOS)
- Immediately below the Responder Status Banner: **Primary Controls Row** (`Siren` · `Stealth` · `Mark Safe`) so the victim never has to scroll to silence the siren or cancel.
- Below that: Live Incident Timeline, Media Capture status, and a single collapsed `"Alerts Sent"` summary card (combining delivery + WhatsApp/SMS receipts).

### D. `SurvivalGuideScreen` (Offline + Online RAG)
- Must respect `isStealthMode` via `getDesignTokens(theme, isStealthMode)`.
- Sticky compact `112` emergency call chip (`t.crimson`) in the header or top bar.
- Search bar + Ask AI input card at top; clean numbered step cards with tappable `tel:` helpline CTA and honest `Protocol Grounded` / `General Guidance` / `AI Unavailable (reason)` badges.
- All offline protocol cards start **collapsed** by default (no giant pre-expanded card pushing results off-screen).

---

## 5. Anti-Patterns (Never)
- Do NOT add colour tokens or recolour the bff5315 palette (no sage, no SOS surface/border tokens, no custom switch colours).
- Do NOT make icons, sparklines or switches monochrome/grey "for discipline". The Apple semantic colours above are the design.
- Do NOT put borders, outlines or tinted boxes around the SOS bar.
- Do NOT use font weights 700/800/900 anywhere in these screens.
- Do NOT reintroduce the QUICK ACCESS chip row, a second stacked shield card, or header icon buttons.
- Do NOT show `ALL READY` while any health check is pending.
- Do NOT overlap or wrap header / metric text on a 375 px screen, break `KeyboardSafe`, or add UI libraries.
