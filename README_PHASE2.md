# PulseTrack Phase 2 — Mode-First Hub, 4 Mode Pages, Local Siren, Fixed Map & Real Services

## Apply (PowerShell from C:\Users\victus\Projects\PulseTrackApp)
```powershell
Expand-Archive -Path "$env:USERPROFILE\Downloads\phase2.zip" -DestinationPath "C:\Users\victus\Projects\PulseTrackApp" -Force
npx expo install react-native-maps -- --legacy-peer-deps
npx tsc --noEmit
```

## Run on iPhone (Expo Go)
```powershell
$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -like "172.20.10.*" } | Select-Object -First 1 -ExpandProperty IPAddress)
$env:REACT_NATIVE_PACKAGER_HOSTNAME = $ip
npx expo start --go --clear
```
