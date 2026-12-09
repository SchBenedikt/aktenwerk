# Aktenwerk

Aktenwerk erschließt Dokumente und Personen in einer lokalen SQLite-Datenbank auf dem App-Server. Die Anwendung läuft als Docker-Container, zum Beispiel über Coolify; WebDAV wird nur noch für den einmaligen Import eines bestehenden Bestands gelesen. Es bietet Scans, Seitenabschriften, Metadaten, Steckbriefe, ausdrücklich belegte Beziehungen, einen Stammbaum und einen Zeitstrahl für Personen ohne bekannte Verbindung. Gleichnamige Personen behalten eigene IDs und werden nie automatisch zusammengeführt.

Die Seite **Forschung** hält offene Fragen und Befunde getrennt von gesicherten Angaben fest. Zu jeder Frage gehören Bearbeitungsstand, Priorität, nächster Schritt sowie Verweise auf mehrere Personen und Dokumente. Bei zwei oder mehr Personen zeigt sie deren bekannte Lebensdaten und die Zahl der verknüpften Dokumente nebeneinander, ohne Identitäten automatisch zusammenzuführen. Ein Zähler zeigt Dokumente ohne Datierung und Seiten ohne Abschrift.

## Start und Zugriff im Netzwerk

```bash
npm install
npm run dev
```

Der Server lauscht auf `0.0.0.0:5173` und zeigt im Terminal die lokale und die Netzwerkadresse. Die App ist nur mit Zugangscode erreichbar: Ohne Anmeldung erscheint eine eigene Anmeldeseite, und auch die Archiv-API verlangt den Code. Auch Geräte im selben Netzwerk können die angezeigte Netzwerkadresse öffnen. `npm run build` erstellt die Produktionsdateien; `npm start` startet den eigenständigen Produktionsserver auf `0.0.0.0:4184` (Port über `PORT` änderbar) und schützt ihn auf dieselbe Weise. `npm run preview` startet weiterhin die Vite-Vorschau. Der Produktionsserver benötigt kein Vite zur Laufzeit. In `vite.config.ts` sind `server.allowedHosts` und `preview.allowedHosts` auf `true` gesetzt, damit die App auch über eine eigene Domain (z. B. eine Coolify-Bereitstellung) ohne Host-Prüfblocker erreichbar ist.

**Zugriff beachten:** Wer den App-Server erreicht, sieht ohne Zugangscode nur die Anmeldeseite; Archiv und API bleiben geschlossen. Der Standardcode liegt in `server/auth.ts` (`accessCode`) und lässt sich beim Start mit der Umgebungsvariable `AKTENWERK_ACCESS_PASSWORD` überschreiben. Die Anmeldung gilt 14 Tage und liegt als `HttpOnly`-Cookie im Browser; die Prüfung erfolgt zeitkonstant auf dem Server. Betreibe den Server weiterhin nur in einem vertrauenswürdigen Netz und richte für eine Veröffentlichung HTTPS ein. Transkribus-Passwörter und die beim einmaligen WebDAV-Import eingegebenen Zugangsdaten werden bei HTTP unverschlüsselt übertragen; für den Betrieb außerhalb von localhost daher immer HTTPS über den Reverse Proxy verwenden.

## Mobilgeräte und PWA

Die Oberfläche hat eine mobile Navigation, größere Touch-Flächen und berücksichtigt die sicheren Bildschirmränder. Im Browser über **Zum Startbildschirm** beziehungsweise **App installieren** hinzufügen. Die PWA lädt ihre Oberfläche auch ohne Netzwerk; Archivdaten und Schreibvorgänge benötigen weiterhin den App-Server. Es gibt keine Offline-Warteschlange für Änderungen.

Der Knopf mit Monitor-, Sonnen- oder Mondsymbol in der Kopfzeile wechselt die Darstellung zwischen **System**, **Hell** und **Dunkel**. Vorgestellt ist **System**: Hell oder Dunkel folgt automatisch der Betriebssystem-Einstellung und wechselt auch während des laufenden Betriebs mit. Die Auswahl wird nur lokal im Browser gespeichert (`aktenwerk-theme`) und gehört nicht zum Archiv; ohne gespeicherte Wahl gilt ebenfalls **System**. Die Farbwerte liegen als CSS-Variablen in `src/styles.css` in einem hellen und einem dunklen Block, sodass beide Themes denselben Code benutzen. `Strg/⌘ + K` öffnet die Archivsuche.

Der lokale Server verwendet HTTPS automatisch, wenn `.aktenwerk-data/https/server.crt` und `server.key` eingerichtet sind. Für einen vertrauenswürdigen HTTPS-Zugang im eigenen LAN kann eine lokale Zertifizierungsstelle erzeugt werden:

1. Im Ordner `.aktenwerk-data/https` mit OpenSSL eine private CA und ein Serverzertifikat erstellen. Das Serverzertifikat muss die LAN-IP als `subjectAltName` enthalten. Den CA-Schlüssel auf dem Server schützen und niemals verteilen.
2. Die öffentliche Datei `public/aktenwerk-local-ca.crt` über `npm run https:ca` bereitstellen und auf dem Mac unter `http://192.168.178.162:4185/aktenwerk-local-ca.crt` herunterladen. Vor dem Vertrauen den SHA-256-Fingerabdruck des CA-Zertifikats mit dem Fingerabdruck auf dem Server vergleichen.
3. In **Schlüsselbundverwaltung** das Zertifikat in den Anmelde-Schlüsselbund importieren, öffnen und unter **Vertrauen** für SSL auf **Immer vertrauen** setzen. Danach den Browser neu starten.
4. `npm start` ausführen und die App über `https://192.168.178.162:4184/` öffnen. Nach Eingabe des Zugangscodes öffnet die Anwendung; der Browser kann nun Kamera- und PWA-Funktionen für diesen vertrauenswürdigen LAN-Ursprung freigeben.

Die lokale CA bleibt privat für dieses vertrauenswürdige Heimnetz. Deinstalliere sie wieder aus dem Schlüsselbund, wenn du sie nicht mehr brauchst. Die Serverzertifikate liegen unter `.aktenwerk-data/https`, das per `.gitignore` vom Repository ausgeschlossen ist. Das Serverzertifikat läuft nach 397 Tagen ab und muss dann erneuert werden.

Ein Reverse Proxy kann stattdessen ein öffentlich vertrauenswürdiges Zertifikat bereitstellen. Alternativ kann Vite direkt mit Zertifikatsdateien starten:

```bash
AKTENWERK_HTTPS_CERT=/pfad/zum/zertifikat.pem \
AKTENWERK_HTTPS_KEY=/pfad/zum/schluessel.pem npm run preview
```

Die Zertifikatsdateien gehören **nicht** in dieses Repository. `npm run dev` dient der Entwicklung; dessen Service Worker ist deaktiviert.

## Lokale Datenbank

Aktenwerk speichert den gesamten Bestand in einer SQLite-Datenbank, standardmäßig unter `.aktenwerk-data/archive.sqlite`. Mit `AKTENWERK_DATA_DIR` lässt sich der Ordner ändern; im Docker-Image ist `/data` vorgegeben und als Volume eingebunden. Die Datenbank enthält:

- `archive`: den versionierten Archivstand mit Dokumenten, Abschriften, HTR-Entwürfen, Lesenotizen, Signaturen, Dokumenttypen, Personen, Beziehungen, Forschungsfragen und Quellenverweisen;
- `files`: unveränderte Originaldateien und PDF-Nutzungskopien als BLOB;
- `backups`: bewusst angelegte vollständige ZIP-Sicherungen;
- `metadata`: Einstellungen und technische Kennzeichen;
- `import_runs`: protokollierte WebDAV-Importe;
- `shares`: Freigabe-Links für Projekte samt Einstellungen, Passwort-Hash und Ablaufdatum;
- `schema_migrations`: die angewendeten Datenbankschemata.

Das Signaturformat samt nächster Nummer liegt im Archivstand der Tabelle `archive` und wird damit zusammen mit dem Bestand in der Datenbank gespeichert und gesichert. Die Datenbankdatei hat den Dateimodus `0600`, ist per `.gitignore` ausgeschlossen und wird nur vom Server geöffnet. Schreibvorgänge laufen transaktional mit Write-Ahead-Logging. Speichern mit ETags weist konkurrierende Änderungen zurück; danach das Archiv neu laden und die Änderung erneut eingeben.

### Datenbankschema ändern

Das Schema liegt in `server/migrations/` als nummerierte SQL-Dateien (`001-initial.sql`, `002-metadata-columns.sql`, `003-shares.sql`, …). Bei jedem Start – im Container, bei `npm start`, `npm run dev` und `npm run db:migrate` – wendet der Server alle noch nicht registrierten Migrationen automatisch in einer Transaktion an und trägt sie in `schema_migrations` ein. Ein manueller Migrationsschritt ist nicht nötig; `npm run db:stats` zeigt die aktuelle Version. Für eine neue Änderung:

1. Eine neue Datei mit der nächsten Nummer anlegen, zum Beispiel `003-neue-tabelle.sql`. Bestehende Migrationen nie nachträglich ändern.
2. `npm run db:migrate` lokal ausführen und `npm run db:stats` prüfen.
3. Die Datei mit committen. Beim nächsten Containerstart wird sie automatisch angewendet.

Vor jeder Migration einer bereits gefüllten Datenbank legt der Server eine Datei `archive.sqlite.pre-v<alt>-<zeitstempel>.bak` im Datenordner ab. Für große Umbauten zusätzlich ein ZIP-Backup über die Oberfläche oder ein Dateisystem-Backup des `/data`-Volumes erstellen. Migrationen müssen rückwärtskompatibel mit den vorhandenen Daten sein; ein Rollback erfolgt durch Zurückkopieren der `.bak`-Datei bei gestopptem Container.

Aktenwerk ist für **eine** Serverinstanz mit dieser SQLite-Datei ausgelegt. Keine mehreren Replikate gleichzeitig auf dasselbe Volume starten. Für horizontale Skalierung wäre später ein Wechsel auf eine Server-Datenbank nötig; die SQL-Schicht ist dafür in `server/db.ts` gekapselt.

## WebDAV einmalig importieren

WebDAV ist kein aktiver Speicher mehr. Es dient nur dazu, einen bestehenden Aktenwerk-Bestand in die lokale Datenbank zu übernehmen. In **Archiv & Export → Lokale Datenbank** die WebDAV-Datei-URL, den Archivordner sowie Benutzername und App-Passwort eingeben und **In die lokale Datenbank importieren** wählen. Der Import liest:

- `archive.json` im aktuellen Split-Format (Version 3) oder als älteres Gesamtmanifest (Version 1/2),
- alle Originaldateien unter `files/<dokument>/<datei>--<name>`,
- vorhandene PDF-Nutzungskopien unter `derived/<dokument>/document.pdf`.

Personen, Beziehungen und Forschungsfragen werden mit übernommen. ZIP-Backups aus dem WebDAV-Ordner werden nicht automatisch übertragen; sie lassen sich bei Bedarf separat herunterladen und über **Backup importieren** einlesen. Fehlende Originaldateien werden gezählt und im Ergebnis gemeldet.

Ist die lokale Datenbank bereits gefüllt, verweigert der Import den Lauf, solange nicht **Vorhandene lokale Daten ersetzen** aktiviert ist. In diesem Fall wird vorher die SQLite-Datei als `archive.sqlite.pre-webdav-import-*.bak` gesichert; vorhandene Backups in der Datenbank bleiben erhalten.

Für eine automatisierte Migration direkt beim Deployment des Coolify-Containers können die Zugangsdaten als Umgebungsvariablen gesetzt werden:

```bash
AKTENWERK_IMPORT_WEBDAV_URL=https://cloud.example/remote.php/dav/files/BENUTZER/
AKTENWERK_IMPORT_WEBDAV_FOLDER=Aktenwerk
AKTENWERK_IMPORT_WEBDAV_USERNAME=benutzer
AKTENWERK_IMPORT_WEBDAV_PASSWORD=app-passwort
```

Beim Start prüft der Server, ob die Datenbank leer ist. Nur dann liest er den WebDAV-Bestand einmalig ein und protokolliert das Ergebnis im Container-Log. Danach die vier Variablen wieder entfernen; die Anwendung schreibt nie zurück nach WebDAV. Nextcloud-Ordner mit **Secure View** oder deaktiviertem Download eignen sich nicht, weil die Originale sonst nicht gelesen werden können.

## Docker und Coolify

Das Repository enthält ein mehrstufiges `Dockerfile`, eine `docker-compose.yml` und dokumentierte Umgebungsvariablen. Das Image baut die Oberfläche mit Vite und startet anschließend `server/serve.ts` ohne Vite zur Laufzeit. Das Volume `aktenwerk-data` wird auf `/data` eingebunden; dort liegt `archive.sqlite` samt WAL-Dateien und Migrationssicherungen.

Lokal:

```bash
AKTENWERK_ACCESS_PASSWORD='ein-langes-passwort' docker compose up --build
```

Danach `http://localhost:4184` öffnen. In Coolify:

1. **New Resource → Docker Compose** wählen und dieses Repository sowie `docker-compose.yml` als Compose-Datei eintragen.
2. Unter **Environment Variables** mindestens `AKTENWERK_ACCESS_PASSWORD` setzen. Für die einmalige Migration die vier `AKTENWERK_IMPORT_WEBDAV_*`-Variablen ergänzen.
3. Das persistente Volume `aktenwerk-data` beibehalten und ein Backup des Volumes einplanen.
4. Als Port **4184** eintragen und eine Domain mit HTTPS zuweisen. Der Healthcheck fragt `/healthz` ab.
5. Deployen, Container-Log auf den Import prüfen, danach die WebDAV-Zugangsdaten aus den Umgebungsvariablen entfernen und erneut deployen.

Die vollständige Schritt-für-Schritt-Anleitung steht in [`COOLIFY.md`](COOLIFY.md).

## Dokumente und Abschriften

JPEG, PNG, WebP, HEIC, RAW/DNG und PDF können als Seiten eines Dokuments oder als einzelne Dokumente erfasst werden. RAW- und DNG-Dateien (DNG, CR2, CR3, NEF, ARW, PEF, ORF, RAF, RW2, TIFF und weitere) bleiben Byte für Byte als Original im Archiv; für Vorschau, PDF-Nutzungskopie und HTR wird die in der Datei eingebettete JPEG-Vorschau verwendet – im Browser wird kein RAW-Datensatz neu dekodiert. Enthält eine Datei keine lesbare eingebettete Vorschau, meldet das Erfassen-Fenster das mit Grund und nimmt die Datei nicht auf. Im Erfassen-Fenster steht bei RAW-Dateien dazu der Hinweis mit den Maßen der Vorschaubilder. HEIC-Bilder vom iPhone oder iPad werden beim Auswählen automatisch in JPEG mit Qualität 0,97 umgewandelt; das unveränderte Original wird dabei nicht angefasst. Dateien ohne MIME-Typ – bei iOS-Dateien häufig – werden anhand der Dateikennung erkannt. Was nicht lesbar ist, wird im Erfassen-Fenster mit Grund gemeldet und nie stillschweigend übersprungen. Aktenwerk bewahrt jede hochgeladene Datei unverändert als Archivoriginal und erstellt für Bilder oder Zusammenstellungen zusätzlich eine zusammenhängende PDF-Nutzungskopie. Ein einzelnes hochgeladenes PDF wird nicht doppelt gespeichert, weil es bereits Original und direkt nutzbare PDF-Datei ist. Für Fotos ist das ursprüngliche JPEG oder PNG das maßgebliche Original; eine nachträgliche TIFF-Konvertierung würde keine verlorenen Bilddetails zurückbringen. Die Nutzungskopie ist derzeit ein normales PDF und noch kein validiertes PDF/A. Jede Seite besitzt eine eigene Abschrift, HTR-Entwurf und Lesenotizen. In Bildern lassen sich zusätzlich beliebige Bereiche markieren und mit einer Notiz versehen; die Markierungen bleiben pro Seite erhalten. Metadaten enthalten unter anderem ein optionales exaktes Datum (Tag, Monat, Jahr), eine Freitext-Datierung oder unbekannte Datierung, Ort, Personen, Schlagwörter, Herkunft, externe Archivsignatur und Status. Die Aktenwerk-Signatur (`SCH-00001`) wird beim Anlegen automatisch vergeben und ist in der Oberfläche nicht bearbeitbar; das Signaturformat (Kürzel, Trennzeichen, Ziffern, nächste Nummer) wird in den Einstellungen konfiguriert und gilt gemeinsam für Dokumente, Projekte und Quellenkandidaten. Über „Zitat“ in der Detailansicht lässt sich das Vollzitat mit Signatur kopieren; im Quellenkatalog kopiert „Zitierliste kopieren“ die Zitate aller Treffer als Text, sodass im Fließtext mit `SCH-00001` auf die Quelle verwiesen werden kann. Die externe Archivsignatur bzw. Bestandsnummer bleibt ein separates, frei erfassbares Metadatenfeld. Dokumenttypen werden im Frontend verwaltet und können an jeder Auswahlstelle neu angelegt werden.

Ein leer gelassener Dokumenttitel wird automatisch durch die vergebene Signatur ersetzt. Erwähnte Namen können zunächst als Freitext stehen bleiben. Wenn ein Steckbrief zugeordnet werden kann, erfolgt die Verbindung über dessen eindeutige Personen-ID. So werden gleichnamige Personen auseinandergehalten. Ein Dokument kann mehreren Steckbriefen zugeordnet sein.

Das Erfassen-Fenster kann die Kamera direkt öffnen. Das Umschalt-Symbol in der Kopfzeile des Kamerafensters wechselt zwischen hinterer und vorderer Kamera; erscheint zusätzlich eine Auswählleiste, kann jedes erkannte Gerät direkt gewählt werden. Standard ist die hintere Kamera für Dokumentseiten. Die Kamera wird mit einer Wunschauflösung von bis zu 8000 × 6000 Pixel geöffnet; die Kopfzeile zeigt die tatsächlich erreichte Auflösung, denn die Kamera und der Browser bestimmen das tatsächliche Maximum – Handyeinzelobjektive liefern oft 4032 × 3024, Laptop-Webcams meist 1920 × 1080. Bleibt die Auflösung unter 1080p, probiert Aktenwerk die anderen Kameras durch und behält die schärfste, ohne die Rückkamera durch eine Selfie-Kamera zu ersetzen. Fotos werden in voller Sensorgröße mit JPEG-Qualität 0,97 abgelegt; kann das Gerät die Datei nicht erzeugen, wird automatisch kleiner erneut versucht. Die Originale bleiben unverändert. Der Vorspiegel bleibt nach dem Auslösen geöffnet, sodass mehrere Seiten ohne Umweg nacheinander fotografiert werden können. Lässt sich die Live-Kamera nicht öffnen – fehlende HTTPS-Berechtigung, Kamera von einer anderen App belegt oder kein Zugriff –, stehen Buttons für die Systemkamera hinten und vorn bereit; auf iPhone und iPad springt die Systemkamera automatisch, wenn die Live-Ansicht nicht verfügbar ist. Kamerawahl und Aufnahmen bleiben im laufenden Erfassen erhalten und werden nicht ins Archiv gespeichert.

## Steckbriefe, Stammbaum und Zeitstrahl

Jeder Steckbrief hat eine ID wie `P-00001`, auch wenn Name oder Datierung noch unsicher sind. Er enthält weitere Namensformen, genaue oder ungefähre Lebensdaten, Orte, Beruf, Wohnort, Lebenslauf, Forschungsnotizen, Schlagwörter und frei ergänzbare Felder. Ein Bild kann aus einem vorhandenen Dokument gewählt werden; dieses Dokument wird dann mit dem Steckbrief verknüpft.

Eltern-Kind- und Partnerschaftsbeziehungen werden ausdrücklich eingetragen. Ein Hinweis und ein Belegdokument können ergänzt werden. Doppelte Beziehungen und Kreise in Eltern-Kind-Linien werden verhindert. Der Stammbaum zeigt nur verbundene Gruppen. Noch nicht verbundene Personen erscheinen im Zeitstrahl nach bekanntem oder ungefährem Geburtsjahr; Personen ohne Jahr stehen unter „Zeit offen“. Die zeitliche Nähe stellt **keine behauptete Verwandtschaft** dar.

## KI für Kurrent und Sütterlin einrichten

Aktenwerk nutzt optional die [Transkribus-API](https://docs.transkribus.org/start/auth). Ein Transkribus-Konto mit **Scholar-Tarif oder höher** ist für den API-Zugriff erforderlich. Die Erkennung verbraucht Credits. Die Zugangsdaten werden nur in der laufenden App-Server-Sitzung gehalten und nicht im Archiv gespeichert. Ohne diese Einrichtung lassen sich alle Dokumente manuell erfassen und abschreiben.

1. Ein Transkribus-Konto anlegen und den für die API erforderlichen Tarif aktivieren. Die Anmeldung in Aktenwerk verwendet den Transkribus-Benutzernamen und das Passwort, keinen separat erzeugten API-Schlüssel.
2. In Aktenwerk **Archiv & Export → Kurrent & Sütterlin lesen** öffnen, Modell auswählen und mit dem Transkribus-Konto verbinden.
3. Als Startmodell **German Kurrent and Sütterlin** (Modell-ID `36508`) wählen. Für gemischte historische deutsche Schriften kann **German Genius Super Model** (Modell-ID `265149`) ausprobiert werden. Die [Modellübersicht](https://www.transkribus.org/models/german-kurrent-and-sutterlin-17th-20th-century) beschreibt die unterstützten Schriften. Die Qualität hängt stark von Handschrift, Bild und Modell ab; einige Testseiten vergleichen, bevor viele Credits eingesetzt werden.
4. Ein Dokument mit gut lesbaren, möglichst geraden JPEG- oder PNG-Seiten erfassen. Im Dokument bei der gewünschten Seite den Bereich **Handschrift erkennen** öffnen und die Erkennung starten. Jede Seite wird nur nach dem Klick übertragen. Die API erlaubt auch TIFF bis 20 MB pro Bild; die aktuelle Aktenwerk-Oberfläche sendet JPEG oder PNG. PDF und WebP vorher seitenweise in JPEG oder PNG umwandeln.
5. Den gelieferten Text mit dem Original vergleichen und im Abschriftenfeld korrigieren. Das Ergebnis bleibt zunächst ein **ungeprüfter HTR-Entwurf**; es wird nicht automatisch zur verifizierten Abschrift. Unsichere Stellen und Namensvarianten dokumentieren.

Bei HTTP 401/403 zuerst Zugangsdaten und API-Tarif prüfen; bei fehlendem Ergebnis Scanqualität und ein anderes Modell testen. Die [Transkribus-Dokumentation](https://docs.transkribus.org/processing/text-recognition) erklärt Dateiformate und Jobs. Eine echte Erkennung konnte hier mangels Transkribus-Konto nicht getestet werden. Es gibt keine lokale Sütterlin-KI im Projekt; Bilder werden für diesen Schritt an Transkribus übertragen.

## Sicherungen und Wiederherstellung

„Vollbackup als ZIP“ lädt die gesamte Sammlung herunter. „Vollbackup in Datenbank ablegen“ speichert das ZIP in der Tabelle `backups` der lokalen SQLite-Datenbank. Das ZIP enthält Originale, vorhandene PDF-Nutzungskopien, `manifest.json`, lesbare `transcripts/*.txt` und `profiles/*.txt` sowie `catalog.csv`, `people.csv`, `relations.csv` und `research.csv`. Es kann wieder importiert werden; vorhandene Dokumente, Personen und Forschungsfragen mit derselben internen ID werden aktualisiert. Backups der früheren Versionen 1–6 bleiben lesbar; neue Backups verwenden Version 7 und enthalten auch Projekte mit ihren Quellenkandidaten.

Ein ZIP im selben Speicherort schützt vor versehentlichem Überschreiben im laufenden Archiv, aber nicht vor Ausfall oder Verlust dieses Speicherorts. Für eine unabhängige Sicherung das ZIP zusätzlich auf einem zweiten Speicherort ablegen.

## Forschungsarbeitsplatz

Der Arbeitsplatz zeigt offene Forschungsakten mit dem nächsten konkreten Schritt sowie Quellen, deren Herkunft, Fundstelle oder Abschrift noch ergänzt bzw. geprüft werden muss. Die Hinweise zeigen dokumentierte Lücken und ersetzen keine fachliche Bewertung.

Im Quellenkatalog lassen sich alle Suchbegriffe gemeinsam in Metadaten, Zitierangaben und Abschriften suchen. Filter für Arbeitsstand, Quellentyp und offene Arbeit sowie Sortierung nach Archiv-ID, Titel, Jahr oder Bearbeitung erleichtern die Erschließung. Die gefilterte Trefferliste kann als CSV exportiert werden.

Jede Quelle kann Archiv/Aufbewahrungsort, Bestand, Urheber, Blatt/Seite, Online-Fundstelle, Abrufdatum und ein eigenes Quellenzitat aufnehmen. Ein Zitierentwurf lässt sich kopieren; genaue Fundstellen und die gewünschte Zitierkonvention sind vor Verwendung zu prüfen. Quellenbeschreibung und Transkriptionsregeln bleiben mit dem Dokument gespeichert. Einzelne Abschriften können als am Original geprüft markiert werden. Jede spätere Änderung des transkribierten Texts setzt diesen Seitenstatus zurück; ein zuvor als geprüft markiertes Dokument wird dann auf transkribiert zurückgesetzt.

Forschungsakten enthalten vier Bereiche:

- **Fragestellung:** Frage, Arbeitshypothese, Rechercheplan, Arbeitsstand, Priorität und nächster Schritt.
- **Quellen und Belege:** nummerierte Quellen, genaue Fundstellen, Überlieferungsform, Informationsnähe und direkter, indirekter oder negativer Aussagewert. Ein Negativbeleg muss anhand des erwarteten Eintrags und der Vollständigkeit des Bestands begründet werden.
- **Auswertung:** Widersprüche, Schlussfolgerung mit Belegverweisen und eigene Einordnung als offen, vorläufig oder durch die dokumentierten Belege gestützt. Arbeitsabschluss und Ergebnisstärke sind getrennte Angaben.
- **Protokoll:** datierte Suchwege und Ergebnisse einschließlich erfolgloser Recherchen.

Forschungsakten werden mit „Akte speichern“ gesichert. Die Navigation warnt bei ungespeicherten Änderungen. Jede Akte ist als lesbare Markdown-Datei exportierbar; Vollbackups enthalten die Akten außerdem unter `research/`. Neue Felder und das Forschungsprotokoll bleiben im Manifest und beim Wiederimport erhalten.

Dokument- und Personenänderungen werden nach kurzer Eingabepause gebündelt gespeichert. Fehlgeschlagene Änderungen bleiben in der Speicherwarteschlange und können erneut versucht werden. Vor Export, Datenimport oder Speicherwechsel wird die Warteschlange abgeschlossen; bei verbleibenden Speicherfehlern bricht der betreffende Vorgang mit einer Meldung ab.

„Originale & PDFs als ZIP“ lädt unveränderte Originaldateien in nach Signatur und Titel geordneten Ordnern sowie PDF-Nutzungskopien herunter. Fehlende Nutzungskopien werden aus den vorhandenen Originalen erzeugt. Ein verlorenes Original kann aus Metadaten oder Abschrift nicht wiederhergestellt werden. Dokumente ohne erfasste Originale stehen im ZIP-README; fehlen bereits erfasste Originale, wird der Export mit dem betreffenden Dateinamen abgebrochen.

## Projekte und Quellenkandidaten

Ein Projekt bündelt eine Fragestellung mit den Quellen, die dafür in Frage kommen. Es hat einen Projektnamen, eine eigene Signatur aus dem gemeinsamen Quellenformat (standardmäßig `SCH-…`), die Fragestellung und beliebig viele Notizzettel. Auch jeder Quellenkandidat erhält eine Signatur aus demselben laufenden Zähler. Jeder Zettel lässt sich einzeln mit „In Freigaben zeigen“ für geteilte Links freischalten oder dort ausblenden. Die Liste darunter nimmt Quellenkandidaten auf: Bezeichnung, Art (Kirchenbuch, Standesamt, Archiv, Literatur, Zeitung, Online-Quelle, Sonstiges), Archiv oder Aufbewahrung, Signatur bzw. Bestand, Online-Fundstelle und eine Notiz. Unter „Weitere Quellenangaben“ kommen Urheber, Bestand/Serie, Blatt oder Eintrag, Zeitraum, Ort, Sprache, Überlieferung, Umfang, Erhaltung, Rechte, Aussagekraft, eigenes Quellenzitat und Abrufdatum hinzu. Die allgemeinen Quellenangaben in der Detailansicht erfassen zusätzlich Sprache, Überlieferung, Umfang, Erhaltung, Rechte und Zuverlässigkeit. Über „＋ Neue Quellenart …“ lässt sich direkt in der Auswahl eine eigene Art anlegen; dasselbe gilt für Dokumenttypen beim Erfassen und in der Detailansicht.

Kandidaten sind ausdrücklich Vormerkungen. Sie brauchen keine erfasste Datei und erscheinen trotzdem im Quellenkatalog: mit Signatur, Projekt, Metadaten und dem Arbeitsstand „Vorgemerkt“, solange keine Datei vorliegt. Dort lassen sie sich nach Projekt filtern und öffnen die zugehörige Projektakte. Der Status lässt sich als Idee, Gesucht, Gefunden, Verknüpft oder Verworfen führen. Sobald das Material im Archiv liegt, wird der Kandidat über „Mit vorhandener Quelle verknüpfen“ mit dem Dokument verbunden; die Verknüpfung zeigt Kennung und Titel und öffnet die Quelle direkt. Umgekehrt lässt sich eine erfasste Quelle in der Detailansicht einem Projekt zuordnen; sie erscheint dann unter „Zugeordnete Archivquellen“ im Projekt. Wird ein Dokument gelöscht, löst sich nur die Verknüpfung – der Kandidat und seine Notizen bleiben erhalten.

Projekte werden mit „Projekt speichern“ gesichert; die Navigation warnt bei ungespeicherten Änderungen. Sie liegen im Archivmanifest und sind damit in Vollbackups enthalten. Beim Speichern wird die Projektfrage in eine verknüpfte Forschungsakte übernommen: Es gibt pro Projekt genau eine Akte, die Titel und Frage aktualisiert, ohne die dokumentierte Auswertung zu überschreiben. Wird die Frage in der Forschungsakte geändert, schreibt das Speichern sie zurück ins Projekt. Beim Löschen eines Projekts bleibt die Forschungsakte erhalten und wird nur vom Projekt gelöst. Alle Signaturen – Dokumente, Projekte und Kandidaten – werden vor jedem Schreibvorgang zentral auf Eindeutigkeit geprüft; fehlende oder doppelte Kennungen erhalten automatisch die nächste freie Nummer.

### Freigabe-Links

In der Projektakte unter „Teilen“ lassen sich mehrere Links pro Projekt anlegen. Jeder Link hat eine Bezeichnung, ein optionales Passwort, eine Laufzeit (7, 30, 90 Tage oder unbegrenzt) und eigene Einstellungen: Projektnotizen, Notizen der Kandidaten, Archiv/Signatur, verknüpfte Quellen und Download der Originaldateien. Der Link auf `/share/<token>` öffnet eine lesende Ansicht ohne den Zugangscode des Archivs; ist ein Passwort gesetzt, fragt die Seite danach und merkt es für den aktuellen Tab, sodass ein Neuladen nicht erneut fragt. Nach dem Erstellen wird der Link direkt kopiert und lässt sich aus der Liste im neuen Tab öffnen; Freigaben verwenden immer den zuletzt gespeicherten Projektstand. Jeder Link lässt sich endgültig löschen; gelöschte oder abgelaufene Links werden abgewiesen, das Projekt bleibt unverändert. Sind verknüpfte Quellen freigegeben, erscheinen deren Bilder als Vorschau mit vergrößerbarer Ansicht; der Download der Originaldateien bleibt eine separate Einstellung. Freigaben liegen in der Tabelle `shares`; Passwörter werden mit Salt und scrypt gehasht gespeichert. Der Link selbst ist das Geheimnis – wer ihn kennt, sieht die freigegebenen Inhalte.

### Export für die Seminararbeit

Jedes Projekt lässt sich als Word (`docx`), LaTeX (`tex`) und Markdown exportieren. Der Export enthält Projekt-Signatur, Fragestellung, Notizen, alle Kandidaten mit Kennung, Status, Archiv/Signatur, Verknüpfung und Quellenzitat sowie die verknüpften Quellen. Dokumente, Projekte und Quellenkandidaten teilen sich eine einzige laufende Signatur (Standard `SCH-00001`, konfigurierbar in den Einstellungen); Personen behalten `P-00001`. Damit lassen sich Quellen und Projektstände in der W-Seminar-Arbeit eindeutig zitieren und wiederfinden. Die Word-Datei ist ein schlichtes DOCX ohne Vorlage; für die Abgabe gegebenenfalls an die Formatvorgaben der Schule anpassen.

## Grenzen

Beim Öffnen lädt die App nur den Katalog; Originale und PDF-Nutzungskopien werden erst für Vorschau, HTR und Export über die Archiv-API angefordert. Die SQLite-Datenbank ist auf eine gleichzeitig schreibende Serverinstanz ausgelegt. Sehr große Einzeldateien sind derzeit auf 100 MB begrenzt. Bei RAW-Dateien kann die eingebettete Vorschau kleiner als das eigentliche Sensorbild sein; maßgeblich für Auswertungen bleibt das archivierte Original. Die PDF-Nutzungskopie wird nur erstellt, wenn alle Seiten zusammen höchstens 150 MB umfassen; darüber hinaus – oder wenn das Gerät die PDF-Erstellung nicht verarbeitet – wird die Nutzungskopie mit Hinweis übersprungen, die Originale werden trotzdem vollständig gespeichert. Beim Erfassen zeigt der Fortschritt, welche Datei gerade gesichert wird. Großdateien sind derzeit; vollständige ZIP-Backups werden im Arbeitsspeicher erzeugt und sollten bei sehr großen Archiven zusätzlich extern automatisiert werden. Scannerdateien werden mit der üblichen Gerätesoftware erstellt und anschließend importiert; die eingebaute Kamera fotografiert dagegen mit Live-Ansicht, Kamerawechsel und Rückfall auf die Systemkamera. Eine native Nextcloud-App mit Benutzerverwaltung ist noch nicht enthalten.
