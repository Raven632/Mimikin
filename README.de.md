<div align="center">

<picture>
  <source media="(prefers-color-scheme: light)" srcset="rest/img/mimikin-light.png">
  <img src="rest/img/mimikin.png" alt="Mimikin-Logo: eine Mimic-Truhe aus Pixeln" width="128">
</picture>

# Mimikin

Eine selbst gehostete Bibliothek für RPG-Maker-Spiele: MV und MZ, seit 8.0 auch XP, VX und VX Ace. Archiv hochladen, und das Spiel läuft im Browser-Tab, auch auf dem Handy. Ohne Installation ausprobieren: [die Live-Demo](https://raven632.github.io/Mimikin/demo/?lang=de) zeigt die echte Oberfläche mit erfundenen Spielen, direkt im Browser. Nichts wird gespeichert; nach dem Neuladen ist alles wie vorher. Teile, die einen eigenen Server brauchen, etwa „Zusammen spielen“, „Wer ist wer“ oder das Sprachmodell, zeigen ihre Bildschirme und sagen, dass es sie in der Demo nicht gibt.

[English](README.md) | [Русский](README.ru.md) | Deutsch

[![Release](https://img.shields.io/github/v/release/Raven632/Mimikin?style=flat-square&color=c9a84c)](https://github.com/Raven632/Mimikin/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/Raven632/Mimikin/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/Raven632/Mimikin/actions)
[![License](https://img.shields.io/badge/license-AGPL--3.0-c9a84c?style=flat-square)](LICENSE)
![Tests](https://img.shields.io/badge/tests-2324_server%2C_1467_UI%2C_510_unit%2C_22_OCR-3fb950?style=flat-square)
[![docker compose up](https://img.shields.io/badge/docker_compose-up-2496ED?style=flat-square&logo=docker&logoColor=white)](#schnellstart)
[![Demo](https://img.shields.io/badge/demo-in_the_browser-c9a84c?style=flat-square)](https://raven632.github.io/Mimikin/demo/?lang=de)

<img src="rest/img/demo.gif" alt="Rundgang durch die Demo-Bibliothek: Startseite, Raster der Bibliothek, ein Spielfenster mit Momenten und Figuren, eine Szene mit ihren Zeilen, eine Animation und ein Spiel mit RPG Maker VX Ace im Browser" width="880">

</div>

Spiele mit RPG Maker MV und MZ sind HTML5-Apps, verpackt in NW.js. Mimikin liefert den Spielordner von deinem Server aus und ersetzt die NW.js-Teile durch Browser-Code (`api/public/rpg-fixes.js`), sodass eine Windows-Version in Safari auf dem iPhone läuft. Spiele mit XP, VX und VX Ace sind Ruby-Spiele für Windows; für sie bringt Mimikin eine Engine mit, die für den Browser gebaut ist. Die Spielstände liegen auf dem Server: am Schreibtisch anfangen, auf dem Sofa weiterspielen.

Um den Player herum liegt eine Bibliothek. Sie holt Cover und Beschreibungen von itch.io, VNDB und Steam, baut aus den Bilddateien des Spiels eine Galerie und kann ein Spiel maschinell übersetzen, ohne ein Byte auf der Platte zu ändern. Freunde können von ihren eigenen Geräten aus in ein Spiel dazukommen.

Das Logo ist ein Mimic, die Schatztruhe, die beißt. Sie wohnt im Seitenkopf. Sie kaut, solange der Server beschäftigt ist, schnappt zu, wenn du auf Spielen drückst, und hüpft und lässt eine Münze fallen, wenn ein neues Spiel im Regal landet. Drück `H`, um die Cover zu verstecken, und sie macht die Augen zu.

<table>
  <tr>
    <td width="78%" valign="top"><img src="rest/img/library.webp" alt="Die Startseite der Bibliothek"></td>
    <td width="22%" valign="top"><img src="rest/img/phone.webp" alt="Die Startseite auf dem Handy"></td>
  </tr>
  <tr>
    <td align="center"><sub>Die Startseite. Alle Titel sind erfunden; das Demo-Set liegt im Repository.</sub></td>
    <td align="center"><sub>Dieselbe Seite auf dem Handy.</sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="rest/img/game.webp" alt="Das Spielfenster"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><sub>Das Spielfenster: oben Cover, „Spielen“ und Status, darunter Reiter mit Beschreibung und Bildern.</sub></td>
  </tr>
</table>

## Neu in 8.1

- **Szenen näher am Spiel.** Sie folgen der Erinnerungsliste des Spiels und übernehmen deren Namen, fehlende Szenen sind da, auch lange Zweige einer Entscheidung lassen sich abspielen, Bilder erscheinen, verblassen und bewegen sich im Tempo des Spiels, und mehrere Hintergrundgeräusche klingen zusammen.
- **Aussehen.** Lässt ein Spiel wählen, wie die Hauptfigur aussieht, zeigt die Galerie in allen Szenen ein Aussehen, und du kannst es wechseln.
- **Ähnliche Bilder als Stapel.** Nachbarn in einem Album, die sich kaum unterscheiden, sind eine Kachel mit Zahl; ein Klick öffnet sie an Ort und Stelle.
- **Spielen auf dem Handy.** Ein Tippen auf „Ausblenden“ macht den Bildschirm dunkel, hält das Spiel an und schaltet es stumm. Antworten erscheinen als große Schaltflächen unter dem Bild, die Tasten auf dem Bildschirm machen dem Text Platz, und „Zusammen spielen“ und „In der Nähe“ öffnen sich als Leisten, die das Bild frei lassen.
- **Zurückspulen** liest sich wie ein Gespräch: wer spricht, die ganze Zeile, die neueste unten.
- **Start und Bibliothek.** Auf der Startseite stehen die Spiele, die du wirklich spielst. Die Bibliothek merkt sich deine Stelle und deine Auswahl, ihre Suche verzeiht einen Tippfehler und die falsche Tastaturbelegung, und eine Änderung an mehreren Spielen lässt sich rückgängig machen. Handys im Querformat und Tablets haben eigene Anordnungen.
- **Leichter.** Das Image der Bibliothek belegt 0,51 GB statt 1,21, die App öffnet sich schneller, und der Dienst für Text auf Bildern gibt den Speicher frei, wenn ihn niemand braucht.

Das Update von 8.0 ist ein einfaches `git pull && docker compose up -d --build`; danach wird jede Galerie einmal im Hintergrund neu gebaut. Von 7.x braucht es einen Befehl mehr, siehe [Aktualisieren](#-aktualisieren). Alle Änderungen stehen im [Changelog](CHANGELOG.md).

<details>
<summary><b>Neu in 8.0</b></summary>

- **RPG Maker XP, VX und VX Ace.** Diese Spiele laufen jetzt auch im Browser. Die Engine liegt im Repository, und ein 2-GB-Spiel startet nach wenigen Megabyte, weil der Browser nur die Dateien holt, die das Spiel liest.
- **Zusammen spielen.** Freunde kommen von ihrem eigenen Handy oder Rechner in dein Spiel: Sie sehen und hören es und können die Steuerung übernehmen. Zu Hause und über Tailscale geht das direkt nach der Installation; übers Internet braucht es einen Vermittlungsserver.
- **Geister.** Andere Personen deiner Bibliothek, die dasselbe Spiel spielen, laufen über deine Karte. Winken, eine Notiz für den Nächsten hinterlassen, einen Gegenstand übergeben.
- **Wer ist wer.** Ein Tab im Spielfenster mit den Figuren des Spiels: Gesicht, Name in deiner Sprache, die Szenen, in denen sie vorkommen, und Werte wie Zuneigung oder Vertrauen, wenn das Spiel sie führt.
- **Hilfe im Spiel selbst.** Eine Karte aller Entscheidungen, die gefundenen Enden, „Wohin gehen“ mit einer Markierung, die dich hinführt, „Bisher im Spiel“ nach einer Pause, ein leichterer Kampf nach der zweiten Niederlage.
- **Ein Sprachmodell, wenn du willst.** Mit einem Schlüssel (DeepSeek, OpenRouter oder ein eigenes Modell in Ollama oder LM Studio) kannst du das Spiel etwas fragen, „Wie geht es weiter?“ bekommen, die Bibliothek mit eigenen Worten durchsuchen und ganze Szenen übersetzen. Jede bezahlte Aktion zeigt ihren Preis, bevor du drückst.
- **Galerie.** Ein Fenster „Galerie“ mit Feed, Favoriten und Szenen. Eine Szenen-Wiedergabe zeigt die Entscheidungen des Spiels als Schaltflächen, spielt Animationen im Tempo des Spiels mit dessen Ton und hat einen Modus „Ohne Spoiler“.
- **Sicherungen von selbst.** Eine am Tag, aufbewahrt 7 Tage, 4 Wochen und 12 Monate, einmal pro Woche geprüft und auf Wunsch auch auf einer zweiten Platte.
- **Analyse-Helfer.** Ein anderer Rechner, mit oder ohne NVIDIA-Karte, kann dem Server die Bildanalyse abnehmen. Sein Image baust du selbst aus diesem Repository.
- **Ruhiger anzusehen.** Eine Startseite mit einem großen Bild und Reihen von Covern, ein Spielfenster mit höchstens fünf Tabs, Einstellungen in zwei Teilen („Persönlich“ und „Server“), eine PIN-Sperre und Tab-Tarnung und eine Liste „Nicht zeigen“ für Themen, die du nie sehen willst.

</details>

## Was es kann

### Spielen

- PC-Versionen laufen im Handy-Browser. `rpg-fixes.js` liefert nach, was NW.js sonst bieten würde: Dateizugriff, Ton auf dem iPhone, Videos, Schriften, Ordnernamen in falscher Groß- und Kleinschreibung.
- Spiele mit XP, VX und VX Ace laufen auf mkxp-z, für den Browser gebaut. Sie bekommen Cloud-Spielstände, Spielstand-Verlauf und Spielzeit; Galerie, Übersetzung und die Werkzeuge im Spiel unten gibt es für MV- und MZ-Spiele.
- Spielstände liegen auf dem Server. Überschriebene Slots landen im „Spielstand-Verlauf“ (die letzten fünf, danach einer pro 10 Minuten, bis zu 30 je Slot). Ein offline gemachter Spielstand überschreibt nie einen neueren von einem anderen Gerät. Spielstände, die im Archiv mitkamen oder von einer früheren Kopie des Spiels übrig sind, erscheinen als „Gefundene Spielstände“ und werden übernommen, wenn du es sagst.
- `P` merkt sich einen Moment: ein Screenshot plus ein Spielstand, von dem aus du weiterspielen kannst. Das Spiel setzt außerdem Rücksprungpunkte vor Szenen, Entscheidungen, Kämpfen und Kartenwechseln, und `Backspace` spult zurück, bis auf eine einzelne Dialogzeile. Der „Weg“ listet den Durchlauf Tag für Tag auf und hält verschiedene Durchläufe auseinander.
- Im Spiel: Turbo ×3, automatischer und sofortiger Text, ein Cheat-Menü in einfachen Worten (Gruppe, Items, Variablen, Schalter, Teleport), Speichern an jeder Stelle der Karte, Gamepad auf dem Bildschirm und echte Gamepads, auf dem Handy Gesten und große Antwort-Schaltflächen, das Mausrad für frühere Zeilen.
- Hilfe, wenn du feststeckst: Der Tab „Entscheidungen“ zeichnet alle Entscheidungen als Karte, „Enden des Spiels“ zählt die gefundenen, „Wohin gehen“ listet die Ausgänge und die Leute, mit denen du noch nicht fertig geredet hast, und „Bring mich hin“ führt dich zu einem davon. Nach der zweiten Niederlage im selben Kampf bietet das Spiel an, ihn leichter zu machen.
- Nach einer Pause von drei Tagen oder mehr erinnert „Bisher im Spiel“ daran, wo du warst: deine eigene Notiz für das nächste Mal und, mit einem Sprachmodell, eine kurze Zusammenfassung von deinem „Weg“. Die Notizen des Autors aus dem Spielordner öffnen sich im Spielmenü, auf Wunsch übersetzt.
- Die Bibliothek auf dem Handy öffnen: Das Menü „Zusammen“ zeigt einen QR-Code der Adresse und wie man sie zum Startbildschirm hinzufügt. Ist dasselbe Spiel auf einem anderen deiner Geräte offen, holt „Hier spielen“ es herüber.
- Spiele kommen von einem zweiten Port. Die Skripte eines Spiels erreichen die API der Bibliothek nicht und rufen keine fremden Seiten auf.

<table>
  <tr>
    <td width="50%" valign="top"><img src="rest/img/game-moments.webp" alt="Momente eines Spiels"></td>
    <td width="50%" valign="top"><img src="rest/img/rgss.webp" alt="Ein RPG-Maker-VX-Ace-Spiel im Browser"></td>
  </tr>
  <tr>
    <td align="center"><sub>Momente: ein Bildschirmfoto und ein Spielstand, von dem aus du weiterspielst.</sub></td>
    <td align="center"><sub>Ein RPG-Maker-VX-Ace-Spiel läuft im Browser.</sub></td>
  </tr>
</table>

### Mit Freunden

- „Zusammen spielen“: Das Spiel läuft in einem Browser, bis zu drei Gäste sehen das Bild und hören den Ton. Vier Arten zu spielen: zusammen, abwechselnd, nur zusehen und „Zu zweit“, wobei ein Gast oder ein zweites Gamepad einen eigenen Helden führt. Gäste kommen über eine Einladung, einen Code aus sechs Zeichen oder die Schaltfläche „Verbinden“ auf deinem eigenen zweiten Gerät.
- Geister: Personen deiner Bibliothek, die gerade im selben Spiel sind, erscheinen auf deiner Karte. Sprechblasen und kurze Sätze, Notizen auf der Karte für andere, ein Gegenstand von Hand zu Hand im Umkreis von drei Schritten. „Gerade hier“ zeigt, wer die Bibliothek offen hat. Jede Person kann sich unter Einstellungen, „Für andere“ vor den anderen verbergen.
- Ein Spiel empfehlen oder jemandem in deiner Bibliothek Bilder schicken. Er findet sie im Regal „Von Freunden“.

### Galerie

- Aus den Dateien des Spiels gebaut, du musst also nicht erst spielen: CG, Figuren und Hintergründe in Alben, fast gleiche Nachbarn als ein Stapel, Bildfolgen als Animation, Videos, ein Soundraum. Spine-Sets und Live2D-Modelle spielt der Player des Spiels selbst.
- Ein Fenster „Galerie“ für die ganze Bibliothek, mit einem Bild-Feed, deinen Favoriten und den Szenen.
- „Szene ansehen“ spielt ein Album so ab, wie das Spiel es inszeniert: Bilder aus ihren Ebenen zusammengesetzt wie im Spiel, seine Musik und Stimmen, Animationen in seinem Tempo, eine Schleife nach der anderen. Entscheidungen erscheinen als Schaltflächen wie im Spiel. Lässt das Spiel wählen, wie die Hauptfigur aussieht, legt „Aussehen“ ein Aussehen für alle Szenen fest. „Ohne Spoiler“ verbirgt, was du noch nicht erreicht hast.
- Suche nach dem, was zu sehen ist, in deiner Sprache getippt. Das CLIP-Modell läuft auf deinem Server.
- `H` versteckt Cover und Tab-Titel auf einmal. Im Spiel macht es außerdem den Bildschirm schwarz und schaltet den Ton stumm. Auf dem Handy tut das auch ein kurzes Tippen mit zwei Fingern und im Spiel die Taste „Ausblenden“. PIN-Sperre und ein neutraler Tab-Titel stehen unter Einstellungen, „Sperre und Tarnung“.

<table>
  <tr>
    <td width="34%" valign="top"><img src="rest/img/gallery.webp" alt="Galerie, Szenen"></td>
    <td width="33%" valign="top"><img src="rest/img/scene.webp" alt="Eine Szene"></td>
    <td width="33%" valign="top"><img src="rest/img/animation.webp" alt="Eine Animation läuft"></td>
  </tr>
  <tr>
    <td align="center"><sub>Galerie → Szenen der ganzen Bibliothek.</sub></td>
    <td align="center"><sub>Eine Szene mit ihren Zeilen.</sub></td>
    <td align="center"><sub>Ein Animationsalbum läuft.</sub></td>
  </tr>
</table>

### Wer ist wer

- Ein Tab im Spielfenster mit den Personen des Spiels: ihr Gesicht aus den Bildern des Spiels, der Name in deiner Sprache, die Szenen, in denen sie vorkommen, und was das Spiel für sie zählt, etwa Zuneigung, Freundschaft oder Vertrauen.
- Im Spiel selbst listet das Menü die Personen, die du schon getroffen hast. Mit einem Sprachmodell schreibt „Wer ist wer“ zu jeder Person ein paar Zeilen: zwei über den Anfang der Geschichte, zwei oder drei über die ganze.

<table>
  <tr>
    <td width="100%" valign="top"><img src="rest/img/game-who.webp" alt="Wer ist wer"></td>
  </tr>
  <tr>
    <td align="center"><sub>Wer ist wer: die Figuren eines Spiels, ihre Szenen und Werte.</sub></td>
  </tr>
</table>

### Bibliothek

- Cover, Screenshots, Beschreibungen, Tags, Entwickler und Erscheinungsdatum kommen von itch.io, VNDB und Steam. Jeder Treffer wird mit allen Namen des Spiels abgeglichen (Ordner, Archiv, Readme). Passt nichts, listet das Spielfenster unter „Vielleicht ist es dieses“ ähnliche Treffer auf. Du kannst auch „Bearbeiten“ drücken und einen Link einfügen.
- Der Status folgt deiner Spielzeit („Spiele gerade“, „Nicht begonnen“). „Was spielen?“ wählt etwas aus, das du noch nicht angefangen hast.
- Neuerscheinungen aus dem itch.io-Katalog nach Tag, Zeitraum, Preis und Plattform, mit einer Liste „Will ich spielen“.
- Eine Audit-Seite: Spielzeit, fehlende Daten, Duplikate, die schwersten Spiele, Speicherplatz, Fehler, die deine Geräte gemeldet haben. Gelöschte Spiele bleiben 30 Tage im Papierkorb.
- Uploads in jeder Größe, auch vom Handy. Ein abgebrochener Upload setzt dort fort, wo er stand, auch von einem anderen Gerät aus. Archive mit Passwort und Archive in Archiven werden entpackt. Dasselbe Archiv wird nicht zweimal entpackt.
- Füge einen Link zu einem Datei-Hoster ein, dein MyJDownloader lädt die Datei, und die Bibliothek installiert, was ankommt. Ein Ordner `_inbox` und eine SFTP-Seedbox funktionieren genauso.
- Beim Aktualisieren bleiben Spielstände, Spielzeit und Daten erhalten. Die alte Version wandert nach `_old` und kommt mit einem Klick zurück.
- Mehrere Personen in einer Bibliothek. Der Besitzer legt sie unter Einstellungen, „Benutzer“ an; alle sehen dieselben Spiele und haben eigene Spielstände, Momente, Notizen, Listen, Bewertungen und Spielzeit. Die Bibliothek ändern darf nur der Besitzer.
- Eigene Sicht auf die Bibliothek: Ansichten (Details, groß, Liste, Wand) mit Gruppen nach Status, Liste oder Datum, Serien, mehrere Spiele auf einmal auswählen (mit „Rückgängig“), eine Suche, die einen Tippfehler verzeiht, eigene Listen und Notizen, ein Kalender „Meine Spieltage“ auf der Statistikseite.
- Bild-Tags: Jedes analysierte Bild bekommt Tags aus einer festen Liste, immer auf Englisch angezeigt (deutsche und russische Wörter finden sie auch). So lässt sich die Bibliothek danach filtern, was gezeichnet ist, alle Bilder als Feed durchblättern oder mit einem eigenen Bild suchen. „Nicht zeigen“ verbirgt die Tags, die du nie sehen willst, nur für dein Konto.

### Übersetzen und fragen

- Maschinelle Übersetzung von MV/MZ-Spielen auf dem Server: Dialoge, Plugin-Parameter, Text in Plugin-Dateien und Beschriftungen auf Bildern (PaddleOCR und manga-ocr). Der Spielserver tauscht den Text beim Ausliefern der Dateien aus, das Spiel auf der Platte bleibt also im Original, und die Übersetzung lässt sich sofort ausschalten.
- „Spielwörter“: Namen, Orte, Gegenstände und Menüwörter werden einmal für das ganze Spiel übersetzt, und du kannst jedes davon korrigieren. Eine lange Nachricht geht in einem Stück an den Übersetzer. „Beim Spielen“ übersetzt zuerst die Menüs und den Anfang, dann jeden Ort, wenn du ihn erreichst; „Ganzes Spiel sofort“ erledigt alles auf einmal. Hat das Spiel schon Text in deiner Sprache, sagt die Bibliothek das, bevor sie anfängt.
- Die Engines kommen der Reihe nach dran: DeepL, ein Sprachmodell, Microsoft, Google, LibreTranslate. Ist bei einer das kostenlose Kontingent aufgebraucht, übernimmt die nächste, und jede Zeile wird nur einmal für alle Spiele übersetzt. Ins Russische übersetzt zuerst das Sprachmodell. Die Schlüssel trägst du unter ⋯ → Einstellungen → Übersetzung und Sprachmodell ein.
- Mit einem Sprachmodell: „Das Spiel fragen“ (wo ist der Schlüssel, wohin als Nächstes) antwortet aus dem Text des Spiels selbst, mit oder ohne Spoiler; „Wie geht es weiter?“ schlägt einen nächsten Schritt von deinem Standort aus vor; die Suche in der Bibliothek versteht eine Beschreibung in eigenen Worten; Szenen bekommen Titel; das Spielfenster sagt, worum es im Spiel geht. Ohne Schlüssel durchsucht „Das Spiel fragen“ immerhin den Spieltext. Preise stehen in Cent, und Einstellungen, „Sprachmodell“ listet auf, wofür wie viel ausgegeben wurde.

<table>
  <tr>
    <td width="50%" valign="top"><img src="rest/img/translation.webp" alt="Der Reiter Übersetzung"></td>
    <td width="50%" valign="top"><img src="rest/img/game-hints.webp" alt="Der Reiter Hinweise"></td>
  </tr>
  <tr>
    <td align="center"><sub>Der Reiter „Übersetzung“ eines Spiels.</sub></td>
    <td align="center"><sub>Hinweise: ein Wort im Text des Spiels gesucht.</sub></td>
  </tr>
</table>

### Selbst betreiben

- Ein Befehl: `docker compose up -d --build`. Redis und der OCR-Dienst starten mit; LibreTranslate ist ein optionales Profil.
- Oberfläche auf Englisch, Russisch und Deutsch. Änderungen erscheinen sofort auf allen offenen Geräten.
- Die Anmeldung erlaubt 10 Versuche in 15 Minuten. In den Einstellungen eingetragene Schlüssel werden mit AES-256-GCM gespeichert. Telegram schickt, wenn du es verbindest, fertige Uploads, die tägliche Sicherung in Teilen und Problemmeldungen und sagt Bescheid, wenn der Server nach einem Ausfall wieder da ist.
- Sicherungen von selbst, eine wöchentliche Prüfung und ein zweiter Ort auf einer anderen Platte; ein Tab „Aufgaben“ mit allen Hintergrundarbeiten; ein Serverprotokoll, das einen Neustart übersteht; ein Wächter von außen, der dir schreibt, wenn der Server nicht mehr antwortet.
- In `deploy/` liegen systemd-Units für eine nächtliche Sicherung und ein Pull-Update, das die Datenbank sichert und auf das vorige Image und die vorige Datenbank zurückgeht, wenn die neue Version nicht binnen zwei Minuten antwortet.

<table>
  <tr>
    <td width="50%" valign="top"><img src="rest/img/settings.webp" alt="Einstellungen"></td>
    <td width="50%" valign="top"><img src="rest/img/settings-rig.webp" alt="Einstellungen, Analyse, Spine und Live2D"></td>
  </tr>
  <tr>
    <td align="center"><sub>Einstellungen: Persönlich und Server.</sub></td>
    <td align="center"><sub>Analyse → Spine und Live2D: Player aus den Spielen oder von dir hochgeladen.</sub></td>
  </tr>
</table>

<table>
  <tr>
    <td width="25%" valign="top"><img src="rest/img/phone-game.webp" alt="Spielfenster auf dem Handy"></td>
    <td width="25%" valign="top"><img src="rest/img/phone-scene.webp" alt="Eine Szene auf dem Handy"></td>
    <td width="25%" valign="top"><img src="rest/img/phone-gallery.webp" alt="Galerie auf dem Handy"></td>
    <td width="25%" valign="top"><img src="rest/img/phone-settings.webp" alt="Einstellungen auf dem Handy"></td>
  </tr>
  <tr>
    <td colspan="4" align="center"><sub>Auf dem Handy: Spielfenster, eine Szene, die Galerie und die Einstellungen.</sub></td>
  </tr>
</table>

## So hängt es zusammen

```mermaid
flowchart LR
    B["Browser<br/>Bibliotheksseite + Spiel-Frame"]
    F["Geräte von Freunden<br/>Zusammen spielen"]
    subgraph C["docker compose"]
        subgraph APP["Container rpg-library, ein Node-Prozess"]
            A["Bibliotheks-API<br/>Express + Socket.io<br/>HTTP_PORT, Standard 80"]
            G["Spielserver<br/>GAME_PORT, Standard 8081<br/>MV/MZ-Dateien, XP/VX/VX-Ace-Engine"]
            S["STUN<br/>STUN_PORT, UDP 3478"]
            T["FFmpeg · 7-Zip · CLIP"]
        end
        R[("Redis<br/>Cache")]
        O["OCR-Dienst<br/>PaddleOCR + manga-ocr"]
        LT["LibreTranslate<br/>optionales Profil"]
    end
    FS[("/games<br/>Spiele, Spielstände, Medien, Sicherungen,<br/>library.db (SQLite, WAL)")]
    EXT["itch.io · VNDB · Steam"]
    MT["DeepL · Microsoft · Google<br/>Sprachmodell (optional)"]
    J["MyJDownloader"]
    H["Analyse-Helfer<br/>anderer Rechner (optional)"]
    B <-->|"HTTP + WebSocket"| A
    B <-->|"Spieldateien und Spielstände,<br/>signierter Schlüssel in der URL"| G
    B <-->|"WebRTC: Bild, Ton, Tasten"| F
    B --> S
    A --- R
    A --> O
    A --> LT
    A --> MT
    A --> EXT
    A <-->|"Links zu Datei-Hostern"| J
    H <-->|"signierte Anfragen"| A
    APP --- FS
```

Bibliothek und Spiele liegen auf zwei Ports. Ein Spiel erreicht seine Dateien und Spielstände nur über einen signierten Schlüssel in seiner URL, sodass selbst ein bösartiges Spielskript die Bibliothek nicht lesen kann. „Zusammen spielen“ überträgt den Tab des Gastgebers per WebRTC an die Gäste; der STUN-Dienst im Container hilft den Geräten, einander zu finden.

## So kommt es auf den Server

Jeder Push auf `main` startet GitHub Actions: API-Tests (Node, Redis, ffmpeg, 7-Zip), eine Prüfung der Deploy-Skripte, OCR-Tests, Lint, Unit-Tests und Build der Oberfläche, 1467 Playwright-Tests in Docker ohne Netzzugang sowie Build und Rundgang der Browser-Demo. Sind Tests und Build grün, schiebt CI den Branch `deploy` weiter. Der Server fragt die GitHub-API nie ab. Ein systemd-Timer prüft diesen Branch jede Minute, baut neu und wartet, bis die Seite antwortet. Kommt binnen zwei Minuten keine Antwort, stellt das Skript das vorige Image und die vorige Datenbank wieder her und schickt eine Telegram-Meldung.

```mermaid
flowchart LR
    P["Push auf main"] --> CI["GitHub Actions<br/>API-Tests · OCR-Tests · Tests und Build der Oberfläche · Playwright in Docker · Demo"]
    CI -->|"alles grün"| D["Branch deploy rückt vor"]
    D --> T["Server: rpg-deploy.timer<br/>Pull, Build, Datenbank-Sicherung, Health-Check"]
    T -->|"Antwort binnen 2 Min."| OK["neue Version läuft"]
    T -->|"keine Antwort"| RB["zurück zum Image :previous und zur vorigen Datenbank<br/>Telegram-Meldung"]
```

## Schnellstart

Du brauchst Linux mit Docker Engine. Docker Desktop geht auch, aber große Archive sind durch dessen VM langsam. Ein fertiges Image gibt es nicht; Compose baut es aus diesem Repository.

```bash
git clone https://github.com/Raven632/Mimikin.git
cd Mimikin
cp .env.example .env              # optional; jede Einstellung ist darin beschrieben
docker compose up -d --build      # der erste Build dauert: Er kompiliert FFmpeg und lädt die OCR-Modelle (einige hundert MB)
```

Öffne `http://<server>` und lege gleich das Konto des Besitzers an: bis dahin kann jeder, der den Port erreicht, den Server übernehmen, also öffne den Port vorher nicht ins Internet. Der Server startet auch ohne `.env`. Das sind die Einstellungen, die du am ehesten anfasst:

| Variable | Standard | Wirkung |
|---|---|---|
| `SESSION_SECRET` | wird beim ersten Start erzeugt | Eigener Schlüssel: `openssl rand -hex 64` |
| `HTTP_PORT` | `80` | Die Bibliothek |
| `GAME_PORT` | `8081` | Die Spiele. Beide Ports müssen von deinen Geräten erreichbar sein (Heimnetz, Tailscale) |
| `STUN_PORT` | `3478` | UDP-Port für „Zusammen spielen“: Geräte finden einander zu Hause und über Tailscale. Von etwas anderem belegt: eine andere Nummer, oder `0` zum Abschalten |
| `GAMES_HOST_DIR` | `./games` | Wo Spiele, Spielstände und Datenbank liegen |
| `BACKUP_HOST_DIR` | `./backups` | Ein zweiter Ort für Sicherungen, eine andere Platte oder ein Netzwerkordner. Dort wird nichts geschrieben, bis du es unter Einstellungen, „Sicherungen“ einschaltest |
| `SCRAPER_API_KEY` | keiner | Kostenloser ScraperAPI-Schlüssel (1000 Credits im Monat) für itch.io-Seiten. Eine Seite kostet 10 Credits; `SCRAPER_DAILY_LIMIT` begrenzt einen Tag auf 30. VNDB und Steam brauchen keinen Schlüssel |
| `LLM_API` | keiner | Ein Sprachmodell: ein DeepSeek-Schlüssel oder Adresse, Modell und Schlüssel eines Dienstes mit OpenAI-kompatibler API (OpenRouter, Ollama, LM Studio) |
| `TELEGRAM_BOT_TOKEN` | keiner | Benachrichtigungen. Danach ⋯ → Einstellungen → Verbindungen → Benachrichtigungen → Verbinden |
| `COMPOSE_PROFILES` | keiner | `libretranslate` fügt einen eigenen Übersetzer hinzu (einige GB Modelle, 2 bis 4 GB Arbeitsspeicher) |

Schlüssel für Übersetzer und Sprachmodell, MyJDownloader, die Seedbox, den Telegram-Chat und den Vermittler für „Zusammen spielen“ kannst du auch später unter ⋯ → Einstellungen eintragen.

Um dich erst einmal umzusehen, füll eine Bibliothek, die noch keine eigenen Spiele hat, mit sechzehn erfundenen:

```bash
docker compose exec rpg-library node scripts/demo-library.js /games
```

<details>
<summary><b>Voraussetzungen</b></summary>

- Docker mit Compose 2.24.4 oder neuer (die `!override`-Beispiele unten brauchen das), auf einem 64-Bit-System.
- Arbeitsspeicher: Die Bildanalyse startet erst ab 2 GB; der OCR-Dienst kann selbst bis zu 2 GB belegen (`OCR_MEMORY`) und gibt sie nach 10 Minuten ohne Bilder zurück (`OCR_IDLE_SECONDS`).
- Platte: Die Images belegen etwa 1,5 GB (Bibliothek 0,51, Text auf Bildern 0,90), der Build-Cache noch ein paar GB. Dazu Platz für deine Spiele. Bevor ein Upload beginnt, prüft die Bibliothek, ob Platz zum Entpacken von etwa dem 1,5-Fachen des Archivs da ist.

**Ohne den Dienst für Text auf Bildern.** Neben `docker-compose.yml` eine `docker-compose.override.yml` anlegen:

```yaml
services:
  ocr:
    profiles: ["ocr"]
```

und in `.env` eine Zeile `OCR_URL=` eintragen. `docker compose up -d --build` baut und startet ihn dann nicht; es fällt nur das Lesen von Beschriftungen auf Bildern bei der Übersetzung eines Spiels weg. Im Repository gibt es diese Datei nicht, deshalb lässt `git pull` deine in Ruhe.

</details>

<details>
<summary><b>Wohin die Dateien kommen</b></summary>

`GAMES_HOST_DIR` wird als `/games` eingebunden:

- `/games/<Spiel>`: die Spiele, entpackt. In den Ordner eines Spiels wird nie etwas geschrieben.
- `/games/library.db`: die Datenbank.
- `/games/_saves`: Cloud-Spielstände. `_saves/.history` hält frühere Versionen der Slots.
- `/games/_media`: Cover, Screenshots, Galerie-Index und Vorschaubilder, geladene Modelle.
- `/games/_backups`: die täglichen Sicherungen.
- `/games/_old`: frühere Versionen aktualisierter oder gepatchter Spiele.
- `/games/_trash`: gelöschte Spiele, 30 Tage lang.
- `/games/_inbox`: Archive, die sich von selbst installieren.
- `/games/_tmp_uploads`: laufende Uploads.

`BACKUP_HOST_DIR` (standardmäßig `./backups` neben `docker-compose.yml`) wird als `/backups` eingebunden, der zweite Ort für Sicherungen.

</details>

<details>
<summary><b>Entwicklung</b></summary>

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

Die API startet von selbst neu, wenn sich `api/src` ändert (`node --watch`). Vite liefert die Oberfläche auf Port 5173 und sucht die API unter `HTTP_PORT` aus der `.env` (8080, wenn nicht gesetzt). Die Kompatibilitätsprüfung für Spiele läuft nur auf Anforderung: `docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm --build compat`, mit `COMPAT_USER` und `COMPAT_PASS` in der `.env`.

</details>

<details>
<summary><b>Tests</b></summary>

```bash
(cd api && npm ci && npm test)                          # 2324 Server- und HTTP-Tests; braucht ffmpeg, für http.test.js Redis, für die Sicherungstests 7-Zip
(cd frontend && npm ci && npm run lint && npm test)     # ESLint und 510 Unit-Tests der Oberfläche
tests/e2e/run.sh                                        # 1467 Playwright-Tests in Docker, offline, Desktop- und Handybreite
(cd ocr && python -m unittest test_pipeline)            # 22 OCR-Tests; brauchen numpy, pillow, opencv-python-headless
```

Die Servertests laufen im eingebauten Test-Runner von Node (`node:test`) und ohne Netz. Externe Quellen sind nachgebildet; Uploads und Spielserver laufen auf echten HTTP-Servern an freien Ports. Ohne `7zz` werden die 20 Tests für Sicherungen und Spielstand-Archive übersprungen. Eine eigene Prüfung, `tests/compat`, öffnet jedes Spiel einer Bibliothek in Headless-Chromium und meldet die erreichte Szene. `tests/demo` nimmt die Browser-Demo auf und prüft sie. Die Screenshots oben stammen aus einer Demo-Bibliothek erfundener Spiele (`api/scripts/demo-library.js`).

</details>

## Zusammen spielen

Das Spiel läuft in einem Browser, dem des Gastgebers. Gäste sehen das Bild, hören den Ton und dürfen Tasten drücken; die Adresse des Spiels und seine Dateien bekommen sie nie. Starte es mit **Zusammen spielen** im Fenster eines Spiels oder aus dem ⚙-Menü im Spiel. Gäste kommen über eine Einladung, einen Code aus sechs Zeichen (⋯ → „Zusammen“) oder die Schaltfläche „Verbinden“ auf deinem eigenen zweiten Gerät. Ein Code ist nur ein Anklopfen: Der Gastgeber lässt die Person herein.

**Zu Hause und über Tailscale** musst du nichts einrichten. Geräte im selben WLAN verbinden sich direkt. Für Tailscale und für WLANs, die Geräte voneinander trennen, beantwortet die Bibliothek STUN selbst auf **UDP 3478** (`STUN_PORT` in `.env`, `0` schaltet es ab). Gib diesen Port am Router nicht frei: Er ist nur für das Heimnetz und Tailscale gedacht.

**Übers Internet**, hinter einem Tunnel oder im Mobilfunk, erreichen sich die Geräte meist nicht direkt, dann braucht es einen TURN-Vermittler. Trag ihn unter ⋯ → Einstellungen → Verbindungen → Zusammen spielen ein (oder in `.env`); „Verbindung prüfen“ testet ihn dort aus dem Browser, in dem du gerade bist. Solange keiner gespeichert ist, wird kein Vermittler angefragt. Gäste bekommen nur eine Anmeldung für 12 Stunden; das Geheimnis bleibt auf dem Server.

- **Cloudflare Realtime TURN**, am Router ist nichts freizugeben. Im Cloudflare-Dashboard Realtime → TURN öffnen, einen Schlüssel anlegen und seine ID und sein API-Token unter „Cloudflare“ einfügen (oder `TURN_KEY_ID` und `TURN_SECRET` in `.env`). Die ersten 1000 GB im Monat sind frei, danach wird pro GB abgerechnet ([Preise](https://developers.cloudflare.com/realtime/pricing/)); eine Stunde mit einem Gast über den Vermittler sind etwa 0,7 GB. Das Bild ist Ende-zu-Ende verschlüsselt: Cloudflare sieht Adressen und Datenmengen, nicht das Spiel.
- **Eigener coturn** (`TURN_URL`, `TURN_SECRET`). Mimikin bringt keinen mit. Ein einfacher Dienst neben der Bibliothek; trag ihn in `docker-compose.override.yml` ein und starte ihn mit `docker compose --profile turn up -d`:

  ```yaml
  services:
    coturn:
      image: coturn/coturn:<version>@sha256:<digest>   # die geprüfte Version und den Digest festlegen
      profiles: ["turn"]
      restart: unless-stopped
      network_mode: host        # die Vermittler-Ports sind ein Bereich
      command: -n --use-auth-secret --static-auth-secret=${TURN_SECRET} --realm=mimikin --listening-port=3479
        --min-port=49160 --max-port=49200 --fingerprint --no-cli --no-tls --no-dtls
        --external-ip=${TURN_PUBLIC_IP}/${TURN_LAN_IP}
        --denied-peer-ip=10.0.0.0-10.255.255.255 --denied-peer-ip=172.16.0.0-172.31.255.255
        --denied-peer-ip=192.168.0.0-192.168.255.255 --denied-peer-ip=100.64.0.0-100.127.255.255
        --denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
        --denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
  ```

  Dann `TURN_URL=turn:deine.oeffentliche.adresse:3479`, dasselbe `TURN_SECRET` sowie `TURN_PUBLIC_IP` und `TURN_LAN_IP` (die öffentliche Adresse und die Adresse des Rechners im Heimnetz) setzen und am Router UDP 3479 und 49160–49200 freigeben. Lass die Zeilen `--denied-peer-ip` stehen: Ohne sie könnte ein Gast über den Vermittler andere Geräte in deinem Heimnetz erreichen. Der Vermittler braucht eine eigene öffentliche IPv4-Adresse (kein CGNAT und kein DS-Lite).

Grenzen: Der Tab des Gastgebers muss im Vordergrund bleiben, denn ein verborgener Tab zeichnet nicht mehr. Gäste sehen die Fenster über dem Spiel nicht (das ⚙-Menü, Zurückspulen, Hinweise, Cheat-Menü) und sehen Sprache und Übersetzung des Gastgebers. Spielstände, „Weg“ und Momente bleiben beim Gastgeber. Bis zu drei Gäste; jeder kostet den Gastgeber eine weitere Videokodierung. Das Spielmenü enthält die Spielstände des Gastgebers, deshalb darf es nur dein eigenes zweites Gerät öffnen, außer du erlaubst es für den Raum. Zu Hause läuft das Bild mit 60 Bildern pro Sekunde, über einen Vermittler mit 30; damit es überall 30 sind, schalte „60 Bilder im Heimnetz“ unter ⋯ → Einstellungen → Status → Über → Zum Testen aus oder setze `TOGETHER_FPS60=0`.

## Betrieb

<details>
<summary><b>Windows, macOS, NAS, ARM</b></summary>

Das Projekt läuft auf Linux mit Docker Engine auf x86-64. Die Hinweise unten folgen daraus, wie die anderen Systeme arbeiten; das Projekt hat sie dort nicht ausgeführt. Wenn etwas nicht stimmt, bitte ein Issue öffnen.

- **Windows:** Docker Desktop mit dem WSL-2-Backend. Klone und starte im Home-Ordner von WSL, nicht unter `/mnt/c`: Ein von Windows in die VM freigegebener Ordner macht große Archive langsam.
- **macOS:** Docker Desktop (Colima und OrbStack bieten denselben Befehl `docker`). Gib der VM unter Settings → Resources mindestens 3 GB, denn die Bildanalyse rechnet nur mit diesem Teil.
- **NAS (Synology, QNAP, Unraid, TrueNAS):** Port 80 belegt meist die eigene Seite des NAS, setze also `HTTP_PORT=8090` in `.env`. Beim Start gibt der Container den Ordner `games` an den Benutzer `node` (UID 1000). Ist dein NAS-Benutzer ein anderer, starte den Container als dieser Benutzer: `user: "1026:100"` (Zahlen aus `id <Benutzer>`) beim Dienst `rpg-library` in `docker-compose.override.yml`, oder übergib den Ordner einmal mit `sudo chown -R 1000:1000 /pfad/zu/games`. `games` gehört auf eine Platte des NAS selbst: SQLite ist auf einer NFS- oder SMB-Freigabe nicht zuverlässig. Das Bauen des Images ist für einen NAS-Prozessor schwer.
- **ARM (Raspberry Pi und andere Boards):** Ein 64-Bit-System ist nötig. Unter 2 GB Speicher startet die Bildanalyse nicht von selbst. Spiele und Datenbank gehören eher auf eine SSD als auf eine SD-Karte. Das Image des Analyse-Helfers gibt es nur für x86-64.
- **Fedora, RHEL und andere SELinux-Systeme:** Das `:z` am Spiele-Volume steht schon in `docker-compose.yml`. Archive in `games/_inbox` kopieren; `mv` behält das Label der Datei, und der Container wird abgewiesen.

</details>

<details>
<summary><b>Ports ändern</b></summary>

`HTTP_PORT`, `GAME_PORT` und `STUN_PORT` in `.env` setzen und `docker compose up -d` ausführen. Im Container bleiben es 3000, 3001 und 3478. Stimmt der Spiele-Port nicht mit dem überein, den die Seite kennt, oder antwortet dort etwas anderes, öffnet sich ein Spiel nicht: Die Bibliothek zeigt die Adresse, die sie versucht hat, und was zu ändern ist. Beide TCP-Ports müssen in der Firewall offen sein, der STUN-Port für UDP im Heimnetz (firewalld: `sudo firewall-cmd --permanent --add-port=80/tcp --add-port=8081/tcp --add-port=3478/udp && sudo firewall-cmd --reload`).

</details>

<a id="-aktualisieren"></a>
<details>
<summary><b>Aktualisieren</b></summary>

```bash
git pull && docker compose up -d --build
```

Spiele, Datenbank und Spielstände bleiben im Spieleordner. Vor einem Sprung auf eine neue Hauptversion eine Sicherung anlegen („⋯ → Einstellungen → Sicherungen“). Ob eine neue Version da ist, sagt ⋯ → Einstellungen → Status → Über. Alte Images bleiben liegen und belegen Platz; `docker image prune` entfernt sie und rührt die Daten nicht an.

**Von 8.0 auf 8.1.** Der Befehl oben, einzurichten ist nichts. Der erste Build dauert ein paar Minuten länger als bisher, weil FFmpeg jetzt aus dem Quellcode gebaut wird. Nach dem Start erledigt die Bibliothek einmal zwei Dinge im Hintergrund: Sie baut jede Galerie neu, ein Spiel nach dem anderen und nur, wenn niemand die App benutzt (die alte Galerie funktioniert, bis sie an der Reihe ist), und sie liest den Text auf Bildern noch einmal (bis zu einer Stunde je 3000 Bilder). Auch ein Analyse-Helfer braucht ein neues Image, siehe „Analyse-Helfer auf einem anderen Rechner“.

**Von 7.x auf 8.** Mit 8.0 hat das Repository eine neue Historie begonnen, deshalb bricht `git pull` in einem 7.x-Ordner ab. Aktualisiere einmal so:

```bash
git fetch origin && git reset --hard origin/main
docker compose up -d --build
```

Deine `.env`, `docker-compose.override.yml` und Spiele liegen nicht im Repository und bleiben; eigene Änderungen an Dateien des Repositorys gehen verloren. Danach funktioniert `git pull` wie gewohnt. Die Datenbank wird beim ersten Start aktualisiert; Spiele, Spielstände, Einstellungen, Schlüssel, Personen und Anmeldungen bleiben.

- 8.0 veröffentlicht einen Port mehr, `3478/udp` (STUN für „Zusammen spielen“). Belegt ihn schon etwas auf dem Rechner, startet der Container nicht („port is already allocated“): setze `STUN_PORT` in `.env` auf eine freie Nummer oder `STUN_PORT=0`.
- Ersetzt `docker-compose.override.yml` die Ports (`ports: !override`, siehe „Reverse-Proxy und HTTPS“), füge dort auch `- "3478:3478/udp"` hinzu: `!override` lässt jeden Port weg, der nicht in der Liste steht, auch den für STUN.
- Neben `docker-compose.yml` erscheint ein Ordner `backups`. Dort wird nichts geschrieben, bis du es unter Einstellungen, „Sicherungen“ einschaltest.
- Galerien werden einmal im Hintergrund neu gebaut; beim ersten Öffnen kann eine Galerie melden, dass sie vorbereitet wird.
- Bei eingeschalteter Bildanalyse wird ein Modell mehr geladen (Gesichtserkennung, 12 MB), und der OCR-Dienst liest die Texte auf Bildern im Hintergrund mit seiner neuen Version noch einmal (bis zu einer Stunde je 3000 Bilder).
- Eine in 7.1 heruntergeladene Sicherung („Sicherung herunterladen“) lässt sich in 8.x wiederherstellen.

**Update per Knopf.** Der Update-Helfer unter ⋯ → Einstellungen → Status → Über (Watchtower im HTTP-API-Modus oder ein kompatibler) lädt ein neues Image und startet den Container neu. Das ist für Installationen aus einem fertigen Image; mit Compose und diesem Repository aktualisierst du mit den zwei Befehlen oben. Der Helfer bekommt Zugriff auf Docker und damit auf den Host, also lass ihn nur in einem eigenen Netz lauschen.

**Ab 5.x oder älter:** Spiele öffnen sich auf einem eigenen Port, `GAME_PORT`; öffne ihn dort, wo du `HTTP_PORT` geöffnet hast.

</details>

<details>
<summary><b>Reverse-Proxy und HTTPS</b></summary>

Die Bibliothek spricht reines HTTP. Außerhalb des Heimnetzes nutze Tailscale oder ein VPN oder stell einen HTTPS-Proxy davor. Er braucht zwei Adressen, eine für die Bibliothek und eine für die Spiele, weil der Code eines Spiels die Anmeldung der Bibliothek nicht bekommen darf: `mimikin.example.com` auf Port 3000 und `games.example.com` auf Port 3001. Ein Unterordner (`/mimikin/`) geht nicht.

1. Die Ports nur für den Proxy veröffentlichen, in `docker-compose.override.yml`. Der STUN-Port geht am Proxy vorbei und bleibt veröffentlicht:
   ```yaml
   services:
     rpg-library:
       ports: !override
         - "127.0.0.1:3000:3000"
         - "127.0.0.1:3001:3001"
         - "3478:3478/udp"
   ```
2. Dem Server Bescheid geben, in `.env`:
   ```bash
   TRUST_PROXY=1                                  # ein Proxy vor dem Server; ohne Proxy weglassen
   GAME_ORIGIN=https://games.example.com          # eine HTTPS-Seite öffnet kein Spiel über HTTP
   ```
3. Caddy braucht nur zwei Blöcke; Zertifikate, WebSockets und große Uploads erledigt er selbst:
   ```caddy
   mimikin.example.com {
   	reverse_proxy 127.0.0.1:3000
   }

   games.example.com {
   	reverse_proxy 127.0.0.1:3001
   }
   ```

Bei nginx brauchen dieselben zwei Server `client_max_body_size 0` (Upload-Stücke sind 16 bis 256 MB), lange `proxy_read_timeout` und `proxy_send_timeout`, `proxy_http_version 1.1` sowie die Header `Upgrade` und `Connection` für die Live-Synchronisation. Kommt ein Analyse-Helfer über den Proxy, braucht `/api/helper/` außerdem `proxy_buffering off;`, damit Vorschaubilder nicht auf der Platte des Proxys landen.

</details>

<a id="-sicherung-und-wiederherstellung"></a>
<details>
<summary><b>Sicherung und Wiederherstellung</b></summary>

„⋯ → Einstellungen → Sicherungen → Sicherung herunterladen“ erzeugt ein Zip mit Datenbank, Spielständen und Covern, ohne Spiele, dein Passwort und Schlüssel; mit einem Sicherungspasswort ist es ein verschlossenes 7z. „Aus Sicherung wiederherstellen“ führt eine solche Datei ein: Anmeldung und Schlüssel bleiben, die bisherige Datenbank liegt 30 Tage im Papierkorb. Spiele, deren Ordner vorhanden sind, kommen vollständig zurück; die übrigen warten im Regal mit Spielzeit, Notizen und Spielständen, bis du das Archiv hochlädst.

**Von selbst.** Einmal am Tag schreibt die Bibliothek eine Sicherung nach `_backups` im Spieleordner und behält die letzten 7 Tage, 4 Wochen und 12 Monate. Einmal pro Woche öffnet sie die neueste und prüft, ob das Archiv lesbar und die Datenbank heil ist; eine fehlgeschlagene Prüfung färbt „Sicherungen“ rot und geht an Telegram. Ein verbundener Telegram-Bot schickt dieselbe Sicherung einmal am Tag, wenn sich etwas geändert hat, eine große in Teilen. `BACKUP_AUTO=0` schaltet die tägliche Sicherung ab.

**Ein zweiter Ort.** Sicherungen neben der Bibliothek schützen vor einem Fehler, nicht vor einer kaputten Platte. Setze `BACKUP_HOST_DIR` in `.env` auf einen Ordner auf einer anderen Platte oder einer Netzwerkfreigabe, führe `docker compose up -d` aus und schalte dann für diesen Ordner „Sicherungen auch hierher legen“ unter Einstellungen, „Sicherungen“ ein. Der Ordner muss eine eigene eingehängte Platte sein: Ein gewöhnlicher Ordner wie das voreingestellte `./backups` erscheint als „nicht verbunden“, und dort wird nichts geschrieben. Der zweite Ort nimmt Sicherungen nur mit gesetztem Sicherungspasswort an und vergleicht jede Kopie nach dem Schreiben mit dem Original. Hänge einen Netzwerkordner mit `soft,timeo=50` ein (NFS), damit ein ausgeschaltetes NAS den Server nicht blockiert.

Von Hand zuerst den Container anhalten (die Kopie einer laufenden Datenbank kann kaputt sein) und `library.db` (mit `-wal` und `-shm`, falls vorhanden), `_saves/` und `_media/.secrets.key` kopieren; ohne diesen Schlüssel müssen in den Einstellungen gespeicherte Schlüssel neu eingegeben werden. Eine manuelle Kopie enthält deine Anmeldung und verschlüsselte Schlüssel, behandle sie wie ein Passwort. `deploy/` enthält die Skripte des projekteigenen Servers und gehört nicht zur Installation.

</details>

<a id="optionale-dienste-neben-der-bibliothek"></a>
<details>
<summary><b>Optionale Dienste neben der Bibliothek</b></summary>

**LibreTranslate** ist der letzte Übersetzer in der Reihe: ohne Limits und ohne Internet, aber schwächer bei Japanisch. Er läuft im selben Compose-Projekt, und die Bibliothek findet ihn über den Namen, in den Einstellungen ist nichts einzutragen. Einschalten mit einer Zeile in `.env` und `docker compose up -d`:

```bash
COMPOSE_PROFILES=libretranslate
```

Sein erster Start lädt Sprachmodelle, einige GB; `LT_LOAD_ONLY` begrenzt die Sprachen, `LIBRETRANSLATE_MEMORY` den Speicher. Ein eigener LibreTranslate anderswo kommt unter ⋯ → Einstellungen → Übersetzung oder in `LIBRETRANSLATE_URL`.

**Ein Sprachmodell** läuft nicht im Compose-Projekt. Nimm einen Dienst (DeepSeek, OpenRouter) oder ein eigenes Modell in Ollama oder LM Studio und trag Adresse, Modell und Schlüssel unter ⋯ → Einstellungen → Sprachmodell oder in `LLM_API` ein. „Modell prüfen“ probiert es dort aus, bevor etwas ausgegeben wird.

</details>

<details>
<summary><b>Bildanalyse, Modelle und der Ordner _inbox</b></summary>

Der Server geht im Hintergrund die Bilder deiner Spiele durch: Jedes Bild bekommt einen Vektor und Tags. Bildsuche, Feed, Tags und die Gesichter in „Wer ist wer“ hängen davon ab. Die Analyse ist standardmäßig an und unter „⋯ → Einstellungen → Analyse“ schaltbar (ohne Neustart), wo eine Warteschlange zeigt, was noch fehlt. Der leise Modus braucht etwa einen Prozessorkern, der schnelle bis zu drei. Unter 2 GB Speicher startet sie nicht. Eine große Bibliothek braucht beim ersten Mal einige Tage, danach Minuten pro neuem Spiel. Die Modelle (etwa 750 MB) werden einmal von Hugging Face nach `games/_media/_models` geladen und per sha256 geprüft; bei ausgeschalteter Analyse wird nichts geladen.

Eine Datei `.zip`, `.7z` oder `.rar` in `games/_inbox` kommt von selbst in die Bibliothek. Der Ordner wird alle 15 Sekunden geprüft, ein Archiv wird genommen, wenn sich seine Größe nicht mehr ändert. Teile wie `.part1.rar`, `.part2.rar` warten aufeinander. Ein fehlgeschlagenes Archiv landet in `_inbox/_failed`; was dort liegt, zeigt ⋯ → Statistik → „Speicher“. `INBOX_DIR` verlegt den Ordner.

</details>

<details>
<summary><b>Analyse-Helfer auf einem anderen Rechner</b></summary>

Die Bildanalyse ist der langsame Teil einer großen Bibliothek. Ein zweiter Rechner, am besten mit NVIDIA-Grafikkarte, kann sie statt des Servers erledigen: Der Server bereitet Vorschaubilder vor, der Helfer lässt die Modelle laufen und schickt die Antworten zurück. Ein aktueller Helfer setzt außerdem die Szenenbilder selbst aus ihren Ebenen zusammen. Der Server vergleicht die Ergebnisse des Helfers mit seinen eigenen und nutzt einen Helfer nicht mehr, dessen Ergebnisse abweichen.

1. ⋯ → Einstellungen → Analyse → „Rechner verbinden“: ein Name, mit oder ohne Grafikkarte, und die Serveradresse, wie jener Rechner sie sieht (eine IP oder ein Name in Tailscale oder NetBird, nicht `localhost`). Mimikin zeigt eine Zeile `docker run` mit einem Schlüssel. Der Schlüssel wird nur einmal angezeigt; verloren, dann „Neuer Befehl“ drücken.
2. Das Image auf jenem Rechner bauen (unten) und die Zeile einfügen. Der Helfer geht nur selbst zum Server, eine Firewall-Regel ist nicht nötig. Beim ersten Start lädt er seine Modelle von deinem Server und erscheint in der Liste als verbunden.

Vorschaubilder der Bilder und ganze Ebenenbilder aus allen Spielen gehen an diesen Rechner: Verbinde nur einen Rechner, der dir gehört. Der Helfer speichert keine Bilder auf der Platte (dafür steht `--tmpfs /tmp` in der Zeile); sie bleiben in seinem Speicher, bis zu 1 GB. Standardmäßig wird er nur aus dem Heimnetz und über Tailscale hereingelassen; von woanders braucht der Schlüssel „Zugriff von außerhalb des Heimnetzes erlauben“ und eine `https://`-Adresse.

**Das Image.** Ein fertiges Helfer-Image gibt es nicht; bau es aus diesem Repository auf dem Helfer-Rechner:

```bash
docker build -f Dockerfile.helper -t mimikin-helper .
```

Im Image stecken der Code des Helfers, Node, FFmpeg und für die Grafikkarte die CUDA-Bibliotheken von NVIDIA und ONNX Runtime aus dem NuGet-Paket von Microsoft, per sha256 geprüft. Spiele, Modelle und Anmeldedaten sind nicht darin. Es gibt es nur für x86-64. Das Fenster „Rechner verbinden“ nimmt standardmäßig `mimikin-helper:latest`; einen anderen Namen trägst du in sein Feld „Helper-Image“ ein. Nach einem Server-Update meldet der Helfer „Veraltet“: Führ auf jenem Rechner im Ordner des Repositorys `git pull` aus, bau das Image neu, entferne den alten Container mit `docker rm -f mimikin-helper`, drück „Neuer Befehl“ und füg die neue Zeile ein. Die Modelle bleiben in ihrem Volume und werden nicht noch einmal geladen.

Mit Grafikkarte brauchst du den NVIDIA-Treiber, unter Linux außerdem das NVIDIA Container Toolkit; unter Windows Docker Desktop mit dem WSL-2-Backend und einen aktuellen Treiber in Windows selbst. „Ohne Grafikkarte“ startet dasselbe Image auf dem Prozessor: langsamer, etwa wie der Server selbst, aber es nimmt dem Server die Last ab.

</details>

<details>
<summary><b>Wenn etwas schiefgeht</b></summary>

- **Passwort vergessen:** Es gibt keinen Mailserver, also `docker exec -it <Container> node scripts/reset-password.js` ausführen (Containername aus `docker ps`). Das Skript fragt zweimal nach dem neuen Passwort. Mit dem Namen einer Person als Argument setzt es deren Passwort zurück.
- **PIN vergessen:** Sperre die Bibliothek und drück „PIN vergessen?“; nach der Anmeldung mit dem Passwort ist die PIN gelöscht.
- **Person anlegen oder sperren:** Einstellungen → Benutzer. „Anmeldung sperren“ meldet die Geräte ab und behält die Daten, „Löschen“ behält Spielstände und Notizen in Sicherungen, „Passwort zurücksetzen“ vergibt ein neues vorläufiges.
- **Die Seite sagt, die Datenbank sei nicht aufgegangen:** Der Server bleibt erreichbar und nennt den Grund (Rechte, volle Platte, beschädigte Datei). Die Datei ändert er nicht. Der genaue Fehler steht in `docker logs <Container>`, in der Zeile, die mit `[DB]` beginnt. Kann der Container den Spieleordner nicht übernehmen, hält er früher an, mit einer Zeile, die mit `Mimikin did not start` beginnt.
- **Ein Spiel mit XP, VX oder VX Ace startet nicht:** Diese Spiele brauchen die eigene Spieleadresse (`GAME_ISOLATION` darf nicht `off` sein). Ist ein Spiel größer als `RGSS_MAX_MB`, sagt das Spielfenster es.
- **Ein Problem melden:** Einstellungen → Status → Über zeigt die letzten Warnungen des Servers und die Schaltfläche „Problembericht kopieren“. Schlüssel, Cookies, Passwörter, Pfade und Spieltitel werden auf dem Server entfernt. „Protokoll“ daneben behält die Meldungen des Servers auch über einen Neustart. Füg den Bericht in einen [Bug Report](https://github.com/Raven632/Mimikin/issues/new?template=bug_report.md) ein.

</details>

## Unter der Haube

<details open>
<summary><b>Isolierung der Spiele</b></summary>

Spiele kommen von einer getrennten Origin (`GAME_PORT`). Seine Dateien und Spielstände bekommt ein Spiel nur über einen Schlüssel in der Adresse: ein HMAC aus dem Sitzungsgeheimnis, dem Spiel und seinem Ordner. Abmelden oder Austauschen des Spiels ändert ihn, und jeder Pfad muss im Ordner dieses Spiels bleiben. Eine Content-Security-Policy hindert den Code des Spiels daran, andere Seiten aufzurufen, und die API der Bibliothek prüft Fetch Metadata (`Sec-Fetch-Site`), sodass ein Spiel auch sie nicht aufrufen kann. Die Bibliothek öffnet das Spiel im Vollbild in einem Sandbox-Frame und spricht per `postMessage` mit ihm.

</details>

<details>
<summary><b>NW.js im Browser</b></summary>

`api/public/rpg-fixes.js` gibt PC-Versionen, was sie von NW.js erwarten: Ersatz für `fs` und `path` aus Node, einen eigenen `localStorage`-Bereich je Spiel, Cloud-Spielstände mit Offline-Warteschlange und Konflikterkennung, ein Touch-Gamepad, die Audio-Freischaltung für iOS und Fehlerberichte an den Server.

</details>

<details>
<summary><b>RPG Maker XP, VX und VX Ace</b></summary>

Diese Spiele laufen auf mkxp-z mit dem Web-Frontend von RetroArch, nach WebAssembly übersetzt. Die Engine hat keinen Netzwerkcode, und die Ruby-Skripte des Spiels bleiben in ihr. In `api/src/rgss/` liegen zwei festgelegte Builds: Build 3 nutzt JSPI, damit die Seite weiterzeichnet, während eine Datei noch geladen wird (Chrome 137+, Safari 27+, Firefox 153+); andere Browser bekommen Build 2. Der Server prüft beide beim Start per sha256. Der Browser liest ein Spiel Datei für Datei, nur was das Spiel anfordert, und behält die Stücke in seinem Cache; so startet ein 2-GB-Spiel nach wenigen MB, und der nächste Start lädt fast nichts. Spielstände werden als die Windows-Dateien des Spiels selbst geschrieben und mit dem Server abgeglichen. MIDI-Musik spielt über die Soundfont TimGM6mb. `tools/rgss-core-kit` baut die Engine in Docker aus festgelegten Quellen neu; wo der vollständige Quellcode der ausgelieferten Builds liegt, steht unter „Fremder Code“.

</details>

<details>
<summary><b>Spine und Live2D</b></summary>

Mimikin bringt keinen Spine-Player und keinen Live2D-Code mit. Bringt ein Spiel seinen eigenen Player mit (pixi-spine, den Live2D Cubism Core, einen Build von pixi-live2d-display oder ein eigenes Plugin), findet der Server diese Dateien nur im Spielordner, und der Browser lädt sie in einen eigenen Rahmen auf der Spieleadresse, nie in die Seite der Bibliothek. Hat ein Spiel keinen Player, kann der Besitzer unter ⋯ → Einstellungen → Analyse → „Spine und Live2D“ einen Ersatz hochladen: [pixi-spine](https://github.com/pixijs/spine/releases), das [Live2D Cubism SDK for Web](https://www.live2d.com/en/sdk/download/web/), [pixi-live2d-display](https://github.com/guansss/pixi-live2d-display/releases) oder [PixiJS](https://github.com/pixijs/pixijs/releases), von ihren offiziellen Seiten und unter ihren eigenen Lizenzen ([Spine Runtimes License](http://esotericsoftware.com/spine-runtimes-license), Live2D Proprietary Software License und Open Software License, MIT). Die Datei bleibt auf diesem Server und geht nur an diesen Rahmen. Ohne eigene Spieleadresse (`GAME_ISOLATION=off`) zeigen solche Alben ein Standbild.

</details>

<details>
<summary><b>Uploads zum Fortsetzen</b></summary>

Archive gehen in Stücken hoch, die zur Verbindung passen (16 bis 256 MB), und werden über einen Fingerabdruck der Datei fortgesetzt: Name, Größe und ein Hash des ersten und letzten Megabytes. Das geht nach einem Neuladen und von einem anderen Gerät aus. Das Entpacken läuft im Hintergrund und wird nach einem Neustart des Servers zu Ende geführt. Auf iOS kommt die Antwort auf eine große Anfrage nie an, deshalb bestätigt die Seite jedes Stück mit einer kurzen Statusabfrage.

</details>

<details>
<summary><b>Spielstände und Zurückspulen</b></summary>

Geschrieben wird atomar (temporäre Datei, dann Umbenennen). Der Verlauf je Slot wird ausgedünnt: die letzten fünf, danach einer pro 10 Minuten, höchstens 30. Konflikte entscheidet die Speicherzeit des Clients. Rücksprungpunkte sind Spielstände, die ihren Durchlauf mittragen, deshalb folgt das Zurückspulen dem Durchlauf, in dem man gerade ist.

</details>

<details>
<summary><b>Updates und Patches ohne Kopien</b></summary>

Ein Patch wird über eine Kopie des Spiels aus Hardlinks gelegt (`cp -al`). Geänderte Dateien werden vor dem Ersetzen gelöst, sodass die vorherige Version ihre eigenen behält. Wohin die Dateien eines Patches gehören, ergibt sich aus dem Abgleich mit den Dateien des Spiels, ohne Beachtung der Groß- und Kleinschreibung.

</details>

<details>
<summary><b>Galerie-Index und Szenen</b></summary>

Von jedem Bild werden nur die ersten 40 Bytes gelesen: PNG `IHDR`, WebP `VP8`/`VP8L`/`VP8X` und die verschlüsselten Header von RPG Maker liefern die Größe. Größe und Bytedichte sortieren Bilder in CG, Figuren, Hintergründe und Ebenen. Namen fassen Einzelbilder zu Alben zusammen, und die Events des Spiels, gelesen aus seinen Karten- und Common-Event-Dateien, ergeben Szenen mit Dialog, Entscheidungen, Musik und den Bildern, die das Spiel bewegt. Galerien werden in einem eigenen Prozess mit niedriger Priorität gebaut, ein misslungener Bau lässt die bisherige Galerie stehen, und die Szenenbilder setzt der Browser selbst aus den Ebenen zusammen, sodass der Server vor allem Dateien ausliefert. Vorschaubilder sind WebP, einmal von FFmpeg erzeugt; Dateien früherer Builds, die nichts mehr braucht, werden nach 14 Tagen gelöscht. Die Bildsuche lässt ein quantisiertes CLIP-Modell in `onnxruntime-node` laufen.

</details>

<details>
<summary><b>Datensuche</b></summary>

Eine Suche merkt sich, welche Quellen nicht geantwortet haben (`AsyncLocalStorage`), daher sind „nicht gefunden“ und „konnte nicht fragen“ verschiedene Ergebnisse: Eine Quelle, die nicht geantwortet hat, wird innerhalb weniger Stunden erneut gefragt. Titel werden bereinigt und über den Dice-Koeffizienten verglichen; ein Datum im Ordnernamen gilt als Version. Anfragen an ScraperAPI sind durch ein tägliches Credit-Budget gedeckelt.

</details>

<details>
<summary><b>Übersetzung und Sprachmodell</b></summary>

Texte werden aus den Daten- und Plugin-Dateien des Spiels geholt, wobei Angezeigtes von Code getrennt wird. Die Engine deiner Wahl übersetzt sie, und das Ergebnis liegt in der Datenbank: ein Eintrag je Zeichenkette für alle Spiele. Der Spielserver setzt die Übersetzung beim Ausliefern einer Datei ein, das Spiel auf der Platte bleibt also das Original. Beschriftungen auf Bildern liest ein eigener OCR-Dienst (`ocr/`, Python, ONNX), und die Seite zeichnet sie über das Bild. Das Sprachmodell bekommt jeweils eine Szene, mit vorab festgelegten Spielwörtern. Die Kosten werden je Anfrage gezählt und in den Einstellungen aufgelistet.

</details>

<details>
<summary><b>Betrieb</b></summary>

SQLite im WAL-Modus. Telegram-Meldungen: alles außer Problemen kommt ohne Ton, höchstens 10 Nachrichten pro Stunde. Sicherungen laufen von selbst, aus dem Menü oder über `rpg-backup.timer` um 04:00; das Archiv des projekteigenen Servers schreibt `deploy/backup.sh`. Die Hintergrundarbeiten stehen unter Einstellungen, „Aufgaben“. Der Deploy-Weg steht unter „So kommt es auf den Server“.

</details>

## Stack

| Teil | Was |
|---|---|
| Server | Node.js 22, Express, Socket.io, SQLite, Redis |
| Oberfläche | React 19, Vite |
| Engine für XP, VX, VX Ace | mkxp-z und RetroArch, WebAssembly (GPL-3.0-or-later) |
| Dienste | OCR in Python (`ocr/`), LibreTranslate (optional), Analyse-Helfer (optional) |
| Werkzeuge | FFmpeg, 7-Zip, Docker Engine |
| Tests | Node-Test-Runner, Playwright, unittest |
| CI/CD | GitHub Actions, Pull-Deploy mit systemd-Timern |

## Stand

8.1.0 ist der aktuelle Release. Mimikin ist ein Ein-Personen-Projekt, und ich betreibe es auf meinem eigenen Heimserver.

Bekannte Grenzen:

- Nur RPG Maker MV, MZ, XP, VX und VX Ace. Ein Spiel in 2000/2003, WOLF RPG, Ren'Py, Unity oder KiriKiri wird beim Upload erkannt und mit dem Namen der Engine abgelehnt.
- Für Spiele mit XP, VX und VX Ace gibt es noch keine Galerie, Übersetzung, kein Cheat-Menü und kein Zurückspulen.
- Spiele mit schweren eigenen Plugins können scheitern. `tests/compat` öffnet jedes Spiel einer Bibliothek in Headless-Chromium und meldet, wie weit es jeweils kam.
- Bildsuche und Bildanalyse laden ihre Modelle beim ersten Mal von Hugging Face.
- „Zusammen spielen“ übers Internet braucht einen TURN-Vermittler.

Jeder Release steht im [Changelog](CHANGELOG.md).

> [!WARNING]
> Noch auf 6.0? Aktualisiere. In 6.0 ließ sich der Adressschlüssel eines Spiels nutzen, um den ganzen Bibliotheksordner zu lesen. Mach vorher eine Sicherung (⋯ → Einstellungen → Sicherungen); die Datenbank migriert sich beim ersten Start selbst. Die Lizenz hat sich außerdem von MIT zu AGPL-3.0 geändert, und die Spieldaten kommen jetzt von itch.io (per Link), VNDB und Steam. Die Einstellungen sind in die Bibliothek umgezogen, und ein Schlüssel in der `.env` gilt weiterhin vorrangig.

## Lizenz

Copyright © 2026 Raven. Mimikin ist freie Software unter der [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). Du darfst sie nutzen, untersuchen, ändern und weitergeben. Wer eine geänderte Version weitergibt oder für andere über ein Netzwerk betreibt, muss ihren Quellcode unter derselben Lizenz veröffentlichen. Übernommene Komponenten und ihre Lizenzen stehen in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

### Fremder Code

Die Engine für Spiele mit RPG Maker XP, VX und VX Ace (mkxp-z mit dem Web-Frontend von RetroArch, für den Browser gebaut) ist nicht Mimikins Code. Sie steht unter GPL-3.0-or-later und liegt als zwei festgelegte Builds im Repository: Der Server prüft beim Start ihre sha256 und liefert nichts anderes aus. Der vollständige Quellcode jedes Builds liegt im Release [rgss-core-sources-2026-12-12](https://github.com/Raven632/Mimikin/releases/tag/rgss-core-sources-2026-12-12), und jeder Server nennt ihn neben der Engine (`/rgss/core/<Build>/SOURCE.md` auf der Spieleadresse).

Mimikin bringt keinen Spine-Player und keinen Live2D-Code mit. Spine-Sets und Live2D-Modelle spielt der Player, den das Spiel selbst mitbringt: Er wird aus dem Spielordner in einen Rahmen auf der Spieleadresse geladen. Hat ein Spiel keinen, kann der Besitzer unter Einstellungen → „Analyse“ → „Spine und Live2D“ einen Ersatz hochladen, von der offiziellen Seite und unter deren Lizenz (Spine Runtimes License, Live2D-Lizenzen); die Datei bleibt auf diesem Server und geht nur an diesen Rahmen. Ohne eigene Spieleadresse (`GAME_ISOLATION=off`) zeigen solche Alben ein Standbild.

Neuer fremder Code wird vor der Aufnahme geprüft: wer ihn pflegt, was Installations- und Build-Skripte tun, ob er ins Netz geht, ob er Daten versteckt. npm-Pakete sind über Lock-Dateien festgelegt, die Engine über Commit und sha256, Modelle werden beim Herunterladen per sha256 geprüft. Nicht alles wurde Zeile für Zeile gelesen: Den Code der Engine haben wir nach Netzzugriffen, Programmstarts und versteckten Daten durchsucht, etwa 8 % dessen, was ihr Fork hinzufügt, vollständig gelesen. Docker-Basisimages sind per Digest festgelegt, GitHub Actions per Commit, der Download von 7-Zip per sha256, und FFmpeg wird aus dem Quellpaket von Debian gebaut, dessen Signatur apt prüft. Lizenzen und Quellen: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Dank

Mimikin steht auf der Arbeit anderer. mkxp-z und RetroArch lassen die Spiele mit XP, VX und VX Ace laufen, TimGM6mb spielt ihre MIDI-Musik. PaddleOCR (über RapidOCR) und manga-ocr lesen den Text auf Bildern. LibreTranslate mit Argos-Modellen übersetzt ohne Cloud-Dienst. Die Bildsuche läuft auf CLIP in Xenovas ONNX-Export, die Bild-Tags kommen vom WD-Tagger. FFmpeg erzeugt die Vorschaubilder, 7-Zip öffnet die Archive, und Fira Sans und Tiny5 setzen die Schrift. Die Lizenzen stehen in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
