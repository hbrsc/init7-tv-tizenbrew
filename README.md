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
 │         ├─ 102 HLS-Sender: direkt von Init7 (https://…cache.tv.init7.net)
 │         └─ 140 reine Multicast-Sender: http://127.0.0.1:8077/udp/<gruppe>:5000
 └─ startet service/relay.js im TizenBrew-Node.js-Service (package.json → serviceFile)
      ├─ /udp/…   tritt der Multicast-Gruppe bei und liefert MPEG-TS über HTTP (6-s-Puffer)
      ├─ /hls?…   HLS-Sender mit nur einer Audiospur
      ├─ /info/…  Audiospur-Beschreibungen aus der PMT
      └─ /proxy?… Init7-API mit CORS-Header (die Seite läuft auf 127.0.0.1, Init7 sendet kein CORS)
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

## Ungetestet / Vermutungen

Diese Punkte konnten ohne TV nicht geprüft werden:

1. Ob Tizens `<video>` die Init7-HLS-Streams (MPEG-TS, H.264/MPEG-2, MP2/AC-3) direkt abspielt.
   Wahrscheinlich ja (nativer Player), aber nicht bestätigt.
2. Ob der TizenBrew-Service Multicast empfangen darf (`dgram` + `addMembership`) und ob `<video>` einen
   endlosen MPEG-TS-Stream über HTTP abspielt. Davon hängen die 140 Multicast-Sender ab.
3. Ob Audiospur-Wechsel sauber laufen (über den Relay mit nur einer Spur, wie bei webOS).
4. Welche Node-Version TizenBrew auf Tizen 5.0 nutzt (das Relay ist absichtlich ES5).

Diagnose auf dem TV: `http://127.0.0.1:8077/stats` zeigt Node-Version, offene Multicast-Feeds und den
letzten Fehler (z. B. über den TizenBrew-Debug-Modus / Remote-Inspector).

## Installation (sobald das Repo veröffentlicht ist)

1. TizenBrew auf dem TV öffnen, **grüne Taste** → Modul hinzufügen.
2. Eingeben: `gh/<github-user>/init7-tv-tizenbrew` (oder bei npm-Veröffentlichung den Paketnamen).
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
