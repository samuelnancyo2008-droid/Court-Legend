# Court Legends 3D – Online-Deployment & iPhone 17 Pro Anleitung

Dieses Dokument erklärt Schritt für Schritt:
1. Wie du **Court Legends 3D** in **10 Sekunden** als Vollbild-App auf dein **iPhone 17 Pro** bekommst (inkl. eigenem App-Icon, Offline-Spiel & Online-Multiplayer — ohne Mac).
2. Wie du das Spiel in **5 Minuten** kostenlos **24/7 für alle weltweit** online stellst (Render oder Railway).
3. Optional: Wie du daraus bei Bedarf eine native App-Store-/TestFlight-App mit **Capacitor + Xcode** baust.

---

## 1. Sofort auf dein iPhone 17 Pro installieren (PWA – empfohlen, 10 Sekunden)

Apple unterstützt vollwertige Web-Apps (PWA) direkt über Safari: Vollbild ohne Browserleiste, eigenes Icon auf dem Home-Bildschirm, 60/120-Hz-WebGL, Ton, Haptik, Offline-Modus (Service Worker) und Echtzeit-Online-Multiplayer (WebSockets `WSS`).

### Schritt-für-Schritt auf dem iPhone 17 Pro:
1. Öffne **Safari** auf deinem iPhone 17 Pro *(wichtig: nutze Safari, nicht den In-App-Browser von WhatsApp/Instagram)*.
2. Rufe die **HTTPS-URL** des Spiels auf (entweder den aktiven Live-Testlink oder deine dauerhafte Render/Railway-URL).
3. Tippe unten in der Safari-Leiste auf das **Teilen-Symbol** *(Quadrat mit Pfeil nach oben)*.
4. Scrolle im Menü etwas nach unten und tippe auf **„Zum Home-Bildschirm“** *(Add to Home Screen)*.
5. Prüfe den Namen (**Court Legends**) und das schwarz-gelbe Tennisball-Icon → tippe oben rechts auf **„Hinzufügen“**.
6. Starte **Court Legends** jetzt direkt über das neue Icon auf deinem Home-Bildschirm!

### Online-Multiplayer mit Freunden spielen (1-Tap-Einladung):
- **Quick Match (ELO-Matchmaking):** Beide Spieler tippen auf `ONLINE → QUICK MATCH` und werden automatisch verbunden.
- **Privat gegen Freunde:**
  1. Spieler 1 tippt auf `ONLINE → RAUM-CODE → ERSTELLEN`.
  2. Spieler 1 tippt auf **„TEILEN“** (öffnet direkt das iPhone-Teilen-Menü für WhatsApp/iMessage) und schickt den Einladungslink `https://<deine-url>/?room=XXXXXX`.
  3. Spieler 2 tippt den Link auf seinem iPhone/Android/PC an → das Spiel öffnet direkt die Lobby und tritt automatisch bei!
  4. Spieler 2 tippt auf **BEREIT**, Spieler 1 tippt auf **START** — das 1v1-Match startet in Echtzeit.

> **Tipp (iPhone Stummschalter):** Stelle sicher, dass der Action-Button / Stummmodus nicht aktiv ist, falls du Schläger- & Publikums-Sound hören möchtest.

---

## 2. Dauerhaft 24/7 kostenlos für alle online stellen (Render.com – ca. 5 Minuten)

Ein lokaler Tunnel von deinem Windows-PC ist nur online, solange dein PC läuft. Damit **alle jederzeit 24/7** weltweit gegeneinander spielen können, lade das Projekt einfach auf **Render.com** (Region Frankfurt, automatisches HTTPS & WebSockets, Free Tier) hoch:

### Option A: Render.com (empfohlen, kostenlos, 1-Klick-Blueprint)
1. Erstelle ein kostenloses Konto bei [GitHub](https://github.com) und lade diesen Projektordner in ein neues Repository hoch (z. B. `court-legends-3d`).
   - *Hinweis:* `.gitignore` ist bereits fertig eingerichtet (`node_modules` und Build-Ordner werden automatisch ausgeschlossen).
2. Erstelle ein kostenloses Konto bei [Render.com](https://render.com) und verbinde GitHub.
3. Klicke im Render-Dashboard auf **New → Blueprint** und wähle dein Repository aus.
4. Render erkennt automatisch die fertige [render.yaml](render.yaml):
   - Region: **Frankfurt** (niedriger Ping in Deutschland/Europa!)
   - Build Command: `npm ci && npm run build`
   - Start Command: `npm start`
   - Health Check: `/api/health`
5. Klicke auf **Apply** → nach ca. 2–3 Minuten ist deine dauerhafte URL aktiv (z. B. `https://court-legends-3d.onrender.com`).
6. Öffne diese URL auf deinem **iPhone 17 Pro** in Safari → **„Zum Home-Bildschirm“** und teile den Link mit allen!

> **Hinweis zum Render Free Tier:** Nach 15 Minuten ohne Spieler schläft der kostenlose Server ein und wacht beim nächsten Öffnen in ca. 20–40 Sekunden automatisch wieder auf. Für 0 Sekunden Wartezeit + dauerhaften Festplatten-Speicher (`DATA_DIR=/data` für die globale ELO-Rangliste) kannst du bei Render oder Railway jederzeit einen kleinen Paid-Plan (~5–7 €/Monat) aktivieren.

### Option B: Railway.app (Docker 1-Klick)
1. GitHub-Repo auf [Railway.app](https://railway.app) verbinden → **New Project → Deploy from GitHub Repo**.
2. Railway erkennt automatisch [railway.json](railway.json) und [Dockerfile](Dockerfile), startet den Server inkl. WebSockets und vergibt eine öffentliche HTTPS-Domain unter **Settings → Networking → Generate Domain**.

### Option C: Eigener Server / VPS mit Docker
```bash
docker build -t court-legends-3d .
docker run -d --name court-legends -p 3001:3001 -e DATA_DIR=/data -v court_legends_data:/data court-legends-3d
```

---

## 3. Lokal auf diesem Windows-PC hosten (WLAN + Schnell-Tunnel)

Wenn du das Spiel lokal im Produktionsmodus starten möchtest (Frontend + Online-Multiplayer zusammen auf Port `3001`):

```powershell
npm run start:prod
```

- **Im eigenen WLAN (z. B. iPhone im selben WLAN):** Der Server zeigt beim Start automatisch deine WLAN-URL an (z. B. `http://192.168.x.x:3001`).
- **Öffentlicher HTTPS-Link für Freunde im Internet (ohne Account):**
  ```powershell
  cloudflared tunnel --url http://localhost:3001
  ```
  Cloudflare erzeugt sofort eine kostenlose `https://....trycloudflare.com`-Adresse inkl. WebSockets (`WSS`) für Online-Multiplayer.

---

## 4. Optional: Native iOS-App (TestFlight / App Store) mit Capacitor + Xcode

Das Projekt enthält bereits eine fertige Capacitor-iOS-Konfiguration ([client/capacitor.config.ts](client/capacitor.config.ts)). Für eine native `.ipa`-Datei schreibt Apple einen **Mac mit Xcode** (oder einen macOS-Cloud-Build wie Codemagic/GitHub Actions) und ein Apple-Entwicklerkonto vor:

```bash
# 1. Produktions-URL deines Multiplayer-Servers für die native App einbauen
VITE_SERVER_URL=https://deine-app.onrender.com npm run build

# 2. iOS-Projekt erzeugen & synchronisieren (auf einem Mac)
cd client
npx cap add ios
npx cap sync ios
npx cap open ios
```

In **Xcode** anschließend dein iPhone 17 Pro per USB-C anschließen, unter **Signing & Capabilities** dein Apple-Team wählen und auf **Run (▶)** klicken.
