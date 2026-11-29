# TV7 (Init7) für Samsung Tizen – TizenBrew-Modul

Inoffizielle Portierung von [init7-tv-webos](https://github.com/ArdaDaMarda/init7-tv-webos) (MIT) auf
Samsung-Fernseher mit [TizenBrew](https://github.com/reisxd/TizenBrew). Funktioniert nur an einem
Init7-Anschluss (Init7 gibt die Streams anhand der IP frei). Nicht mit Init7 oder Samsung verbunden.

Ziel-TV: Samsung QE55Q70RATXZG (Q70R, 2019, Tizen 5.0).

## Was übernommen ist

Die gesamte Oberfläche der webOS-App: Senderliste mit Logos und Filtern, Favoriten, Now/Next-Banner,
Programmführer mit Bild-im-Bild, Sendungsdetails, Audiospur-Menü, Sendernummer-Eingabe, letzter Sender
beim Start, Full-HD-Varianten der SRG-Sender.

## Wie es auf Tizen funktioniert

```
TizenBrew (Widget auf dem TV)
 ├─ lädt app/index.html über seinen Proxy http://127.0.0.1:8081/module/<modul>/…  (Quelle: jsDelivr)
 │    └─ <video> (nativer Tizen-Player)
 │         ├─ 102 HLS-Sender: Playlist über das Relay (/m3u8), Segmente per HTTP direkt von *.cache.tv.init7.net
 │         └─ 140 reine Multicast-Sender: http://127.0.0.1:8077/udp/<gruppe>:5000
 └─ startet service/relay.js im TizenBrew-Node.js-Service (package.json → serviceFile)
      ├─ /udp/…   tritt der Multicast-Gruppe bei und liefert MPEG-TS über HTTP (6-s-Puffer)
      ├─ /m3u8?…  HLS-Playlist von Init7 (TLS macht das Relay, der TV kennt ISRG Root X2 nicht)
      ├─ /hls?…   HLS-Sender als ein TS-Stream (Rückfall, bzw. mit nur einer Audiospur)
      ├─ /info/…  Audiospur-Beschreibungen aus der PMT
      ├─ /proxy?… Init7-API und Logos mit CORS-Header (die Seite läuft auf 127.0.0.1)
      └─ /stop    kappt offene Streams vor einem Senderwechsel (der Tizen-Player hält sie sonst fest)
```

Unterschiede zur webOS-Version:

- **Kein AVPlay/webapis:** Seiten, die TizenBrew als App-Modul lädt, haben keinen Zugriff auf die
  Tizen-APIs. Wiedergabe daher über `<video>`, das auf Tizen den Hardware-Player nutzt.
- **Relay als TizenBrew-Service** statt webOS-Luna-Service, in ES5 geschrieben (alte TVs haben Node 4).
- **API über Proxy:** Die Seite versucht Init7 direkt; blockiert die Engine wegen CORS, gehen alle
  weiteren Anfragen über `/proxy` des Relays.
- **Tasten:** Tizen-Codes (Zurück 10009, CH 427/428, Farbtasten, Ziffern); registriert über `keys` in
  `package.json`.
- **Beenden:** Eine TizenBrew-Seite kann die App nicht schliessen. 2× Zurück springt zurück ins
  TizenBrew-Menü, sonst Home-Taste.
- **Ohne Bundler-Toolchain:** `tools/build.ps1` bündelt `src/js` zu einem klassischen Skript
  `app/app.js` (keine ES-Module nötig), CSS ohne Flexbox-`gap` (gibt es erst ab Chromium 84).

## Stand (getestet auf QE55Q70R, Tizen 5.0, TizenBrew-Node v4.4.3)

- HLS-Sender starten in 1–2 s, Multicast-Sender in ca. 20 s (Gruppenbeitritt ~3 s, danach puffert der
  Samsung-Player gut 10 s, bevor er das Bild zeigt).
- Multicast funktioniert im IOT-VLAN mit IGMP-Proxy auf dem Init7-WAN.
- SD-Sender (720×576, anamorph 16:9) werden auf 16:9 gestreckt, der Tizen-Player ignoriert das Formatsignal.
- Pro HLS-Sender lässt sich im Optionsmenü (▶) die Quelle auf Multicast umstellen.

## Bekannte Probleme

### Kanal 9 (Platz 46) friert ein – offen

Bild und Ton bleiben gleich zu Beginn stehen, über HLS **und** über Multicast. Die Daten kommen vollständig
an, der Player meldet `playing` und keinen Fehler. Analyse eines HLS-Segments (2026-11-29) im Vergleich
mit funktionierenden Sendern (TeleZüri, 3+):

| | Kanal 9 | TeleZüri / 3+ |
|---|---|---|
| Video | H.264 High, Level 4.1, 1920×1080 progressiv | H.264 High, Level 4.0, 1080 |
| Bildrate | **30 fps** (180 Access Units in 6 s) | 25/50 |
| SEI | **nur Payload-Typ 229** (reserviert), 1× pro IDR | Typ 0/1 (Buffering Period / Picture Timing) |
| Audio | MPEG-1 Layer II, 128 kbit/s, 48 kHz | MPEG-1 Layer II, 192 kbit/s, 48 kHz |
| PCR-Abstand | ~40 ms | ~20 ms |

Vermutung: Der Samsung-Player verträgt die nicht standardisierten SEI-Daten oder die 30 fps in diesem
Stream nicht. Mögliche Abhilfe (nicht umgesetzt): das Relay entfernt die SEI-NAL-Units vom Typ 229 aus
dem Videostrom (PES neu verpacken), Kanal 9 liefe dann über das Relay.

### Sonstiges

- Den Samsung-eigenen Player (AVPlay) können TizenBrew-App-Module nicht nutzen (keine `webapis`).
- `video.currentTime` bleibt bei Live-Streams auf Tizen 0, `webkitDecodedFrameCount` ebenfalls; der
  Stall-Watchdog verlässt sich deshalb auf `waiting`/`stalled`.

## Diagnose

Das Relay führt ein Protokoll (Player-Ereignisse, Tasten, Multicast-Beitritte). Aus dem Heimnetz lesbar
(nur lesend): `http://<TV-IP>:8078/log`, `http://<TV-IP>:8078/stats`,
`http://<TV-IP>:8078/mcast-test?group=233.50.230.x` (tritt 3 s einer Gruppe bei und zählt Pakete).

## Installation

1. TizenBrew auf dem TV öffnen, **grüne Taste** → Modul-Manager → **„Add GitHub Module“** (nicht NPM).
2. Eingeben: `hbrsc/init7-tv-tizenbrew` (ohne `gh/`, das setzt TizenBrew selbst davor).
3. Zurück in die Modulliste, **TV7 (Init7)** starten.

jsDelivr cached Branch-Stände bis zu einigen Stunden; für Updates ein Git-Tag/Release setzen.

## Entwicklung

```powershell
powershell -ExecutionPolicy Bypass -File tools\build.ps1      # src/ -> app/
powershell -ExecutionPolicy Bypass -File tools\devserver.ps1  # Vorschau auf dem PC
```

Vorschau: `http://127.0.0.1:8081/module/dev/app/index.html` (Tastatur: Pfeile, Enter, Esc = Zurück,
Bild↑/↓ = CH). Der Devserver ersetzt den Relay nur für `/stats` und `/proxy`; Streams spielt ein
Desktop-Browser nicht ab.

`app/` ist Build-Ausgabe, wird aber eingecheckt, weil TizenBrew die Dateien direkt über jsDelivr lädt.

## Tasten

| Taste | Live-TV | Senderliste | Programmführer |
|---|---|---|---|
| ▲ ▼ / CH | Sender wechseln | Bewegen (CH = Seite) | Sender |
| OK | Senderliste | Ansehen · **halten = Favorit** | Ansehen |
| ◀ | Programmführer | Filter zurück | Früher |
| ▶ | Optionen (Audio, Favorit, Details, Neu laden) | Filter vor | Später |
| Ziffern | Sendernummer | | |
| Zurück | Banner aus · 2× = zurück zu TizenBrew | Schliessen | Schliessen |
| Rot / Grün / Blau / Info | Favorit / Audiospur / Guide / Details | | |

## Lizenz

MIT, wie das Original (siehe LICENSE). Original-Copyright siehe LICENSE.
