# PulseTrack Phase 3 — Real Media Upload, Victim Console, Hybrid RAG & Edge Functions

## 1. Extract & Verify Mobile App (PowerShell)
```powershell
cd C:\Users\victus\Projects\PulseTrackApp
Expand-Archive -Path "$env:USERPROFILE\Downloads\phase3.zip" -DestinationPath "C:\Users\victus\Projects\PulseTrackApp" -Force
npx tsc --noEmit
```

## 2. Optional: Deploy Supabase Edge Functions (for live Gemini AI Triage & RAG)
```powershell
npx supabase login
npx supabase link --project-ref uchskguarketvgzapvsb
npx supabase secrets set GEMINI_API_KEY=your_gemini_api_key_here
npx supabase functions deploy triage-incident --no-verify-jwt
npx supabase functions deploy survival-rag --no-verify-jwt
npx supabase functions deploy purge-expired --no-verify-jwt
```
*(The mobile app works 100% cleanly even before deploying the Edge Functions — offline protocols and Storage uploads work immediately.)*
