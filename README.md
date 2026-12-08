# Court Legends 3D – Mobiles 3D-Tennis-Spiel (iOS, Android & Web)

Vollständiges Konzept und sofort lauffähiger Prototyp eines mobilen 3D-Tennis-Spiels mit **Online-Multiplayer (1v1 Echtzeit)** und **Offline-Modus (Einzelmatch, Turnier-Karriere & Training)** gegen 12 individuelle Profis & Tennis-Legenden auf 8 realen und kreativen Schauplätzen.

---

## 1. Architektur-Übersicht

| Schicht | Ordner | Technologien & Verantwortung |
| :--- | :--- | :--- |
| **Gemeinsamer Kern** | `shared/` | Reines TypeScript (plattformunabhängig): ITF-Spielfeldmaße, 3D-Ballphysik inkl. Magnus-Spin & Belag-Eigenschaften, Ballistic Shot Solver, Tennis-Regel-Engine (Klassisch & *First to 7*), 12 Spielerprofile, 8 Locations, KI-Controller & deterministische `MatchSimulation`. |
| **Mobiles 3D-Frontend** | `client/` | Vite + TypeScript + Three.js + Capacitor (iOS/Android) + PWA Service Worker: 60-FPS-3D-Engine, 8 prozedurale Stadien/Welten, artikulierte 3D-Spieleranimationen (Vorhand, 1H/2H-Rückhand, Aufschlag, Volley, Smash, Sand-Slide), Third-Person-Kamera von hinten über dem Spieler, Touch-/Maus-Swipe-Zielsteuerung, Web-Audio-Synthesizer + Haptik, Socket.io-Client mit Prediction & Interpolation. |
| **Multiplayer-Server** | `server/` | Node.js + Express + Socket.io: Authoritative 60-Hz-Simulation (`GameRoom`), 25-Hz-State-Sync, schnelles ELO-Matchmaking, private 6-stellige Raum-Code-Lobbys, 30-Sekunden-Reconnect-Fenster per `sessionToken` und ELO-/Trophäen-Rangliste. |
| **Tests** | `tests/` | Vitest Unit- & Integrations-Tests für Ballphysik/Beläge, Tennis-Regeln, KI-Skalierung und realen 2-Client-Socket.io-Multiplayer inkl. Reconnect & Timeout. |

---

## 2. Highlights & Features

- **Kamera & 3D-Look:** Leicht erhöhte Third-Person-Perspektive von hinten über dem eigenen Spieler (Portrait-Modus 9:16 als Standard für Einhand-Bedienung, jederzeit umschaltbar auf Querformat). Im Online-Multiplayer wird Spieler 2 lokal gespiegelt, sodass **beide** ihren eigenen Spieler stets von hinten sehen.
- **Animationen:** Flüssige 3-Phasen-Animationen (Ausholen → Treffpunkt → Durchschwung) für **Vorhand**, **einhändige und zweihändige Rückhand** (je nach Spielertyp), **Aufschlag**, **Volley**, **Smash**, **Split-Step** und **Sandplatz-Rutschen**.
- **12 Spieler (6 aktive Profis + 6 Ex-Profis / Legenden):** Lizenzsichere, frei in `shared/src/data/players.ts` editierbare Profile mit 7 real wirksamen Attributen, Händigkeit (Rechts/Links), Rückhand-Stil und KI-Persönlichkeit.
- **8 Locations & 4 Beläge:**
  - *Reale Vorbilder:* Paris Terre Battue (Sand), London All-Grass Centre (Rasen), Melbourne Blue Arena (Hartplatz), New York Grand Night (Flutlicht-Hartplatz).
  - *Kreative Plätze:* Tokyo Skyline Rooftop, Maldives Coral Beach, Swiss Alpine Panorama (Höhenluft!), Neo-Cyber Indoor Arena (Teppich).
- **Mobile Swipe-Steuerung & Taktik:**
  - **Zielen per Wischen:** Wischrichtung = Platzierung (Cross/Longline/Mitte), Wischlänge & -tempo = Schlaghärte & Tiefe (kurz/sanft = Stoppball, schnell/lang = Topspin/Flat, flach seitlich = Slice, hoch/langsam = Lob) inkl. 3D-Zielring & Flugbahn-Vorschau.
  - **Aufschlag:** Tippen für Ballwurf (mit Timing-Anzeige) oder direktes Hochwischen ins markierte diagonale Aufschlagfeld.
  - **Grundlinie & Netzangriff:** Klassisches Grundlinienspiel plus aktives Vorrücken ans Netz per **„⚡ Ans Netz“-Button**, **Doppeltipp im oberen Feld** (oder Taste `W` / `↑`), um Punkte mit **Volleys** & **Smashes** abzuschließen (mit realistischem Lob-/Passierschlag-Risiko!).

---

## 3. Lokale Start- & Testanleitung

### Voraussetzungen
- **Node.js 20+ (LTS)** & npm

### Schritt 1: Abhängigkeiten installieren
```powershell
npm install
```

### Schritt 2: Automatisierte Tests & Build prüfen
```powershell
npm run typecheck
npm test
npm run build
```

### Schritt 3: Spiel lokal starten (Client + Multiplayer-Server gleichzeitig)
```powershell
npm run dev
```
- **Client (Spiel):** http://localhost:5173
- **Multiplayer-Server:** http://localhost:3001 (Health-Check: http://localhost:3001/api/health)

*(Alternativ getrennt in zwei Terminals starten: `npm run dev:server` und `npm run dev:client`.)*

### Schritt 4: Offline-Modus testen
1. Öffne http://localhost:5173 (funktioniert auch ohne laufenden Server!).
2. Wähle unter **Spieler (12)** einen Profi oder eine Legende (z. B. *Roger Valmont* mit einhändiger Rückhand) und unter **Plätze (8)** einen Spielort (z. B. *Paris Terre Battue* oder *Tokyo Skyline Rooftop*).
3. Klicke auf **Offline Einzelmatch**, **Turnier-Karriere** oder **Training**.
4. **Steuerung:**
   - Beim Aufschlag: kurz tippen/klicken für den Ballwurf (oder direkt nach oben ins gelb markierte Aufschlagfeld wischen/ziehen).
   - Im Ballwechsel: mit Maus oder Finger Richtung gegnerisches Feld wischen/ziehen (Zielkreis & Flugbahn-Vorschau erscheinen live!).
   - **Netzangriff:** Klicke auf **⚡ Ans Netz** (oder Doppeltipp im oberen Feld / Taste `W`).

### Schritt 5: Online-Multiplayer lokal mit 2 Clients testen
1. Stelle sicher, dass `npm run dev` (Server + Client) läuft.
2. Öffne **zwei Browser-Tabs** (oder zwei Fenster nebeneinander) auf http://localhost:5173.
3. Optional: Gib in Tab 2 unter **Einstellungen** einen eigenen Spielernamen ein (z. B. `Freund2`).
4. Gehe in beiden Tabs auf **Online 1v1 Multiplayer**:
   - **Option A – Private Lobby per Raum-Code:** Klicke in Tab 1 auf **Neuen Raum-Code erstellen**, gib den 6-stelligen Code in Tab 2 ein (**Beitreten**) und klicke in Tab 1 auf **Match starten**.
   - **Option B – Schnelles Matchmaking:** Klicke in beiden Tabs auf **Schnelles 1v1 suchen** – der Server paart beide automatisch.
5. **Reconnect testen:** Schließe oder aktualisiere einen Tab während des Matches → der andere Tab zeigt den **30-Sekunden-Reconnect-Countdown**; bei erneutem Öffnen verbindet sich der Client per `sessionToken` automatisch zurück ins laufende Match!

---

## 4. Öffentlich hosten (24/7 + Multiplayer) & iPhone 17 Pro Installation

Ausführliche Schritt-für-Schritt-Anleitung für **iPhone 17 Pro (PWA Vollbild-App & Capacitor)** sowie **kostenloses 24/7-Hosting (Render / Railway / Docker)**:

- 👉 **[DEPLOY_AND_IPHONE.md](DEPLOY_AND_IPHONE.md)**

Kurzstart im Produktionsmodus (Single-Origin: 3D-Frontend + Online-Multiplayer auf Port `3001`):
```powershell
npm run start:prod
```

Native iOS & Android App-Build (Capacitor):
```powershell
npm run build
cd client
npx cap add android
npx cap add ios
npx cap sync
npx cap open android   # oder: npx cap open ios
```
