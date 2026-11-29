# Aktenwerk

Aktenwerk erschließt Dokumente und Personen in einem Archiv auf dem App-Server, in einem WebDAV-Ordner oder bei Cloudflare Pages in R2. Es bietet Scans, Seitenabschriften, Metadaten, Steckbriefe, ausdrücklich belegte Beziehungen, einen Stammbaum und einen Zeitstrahl für Personen ohne bekannte Verbindung. Gleichnamige Personen behalten eigene IDs und werden nie automatisch zusammengeführt.

Die Seite **Forschung** hält offene Fragen und Befunde getrennt von gesicherten Angaben fest. Zu jeder Frage gehören Bearbeitungsstand, Priorität, nächster Schritt sowie Verweise auf mehrere Personen und Dokumente. Bei zwei oder mehr Personen zeigt sie deren bekannte Lebensdaten und die Zahl der verknüpften Dokumente nebeneinander, ohne Identitäten automatisch zusammenzuführen. Ein Zähler zeigt Dokumente ohne Datierung und Seiten ohne Abschrift.

## Start und Zugriff im Netzwerk

```bash
npm install
npm run dev
```

Der Server lauscht auf `0.0.0.0:5173` und zeigt im Terminal die lokale und die Netzwerkadresse. Die App ist nur mit Zugangscode erreichbar: Ohne Anmeldung erscheint eine eigene Anmeldeseite, und auch die Archiv-API verlangt den Code. Auch Geräte im selben Netzwerk können die angezeigte Netzwerkadresse öffnen. `npm run build` erstellt die Produktionsdateien; `npm start` beziehungsweise `npm run preview` startet die Vorschau ebenfalls auf `0.0.0.0` und schützt sie auf dieselbe Weise. In `vite.config.ts` sind `server.allowedHosts` und `preview.allowedHosts` auf `true` gesetzt, damit die App auch über eine eigene Domain (z. B. eine Coolify-Bereitstellung) ohne Host-Prüfblocker erreichbar ist.

**Zugriff beachten:** Wer den App-Server erreicht, sieht ohne Zugangscode nur die Anmeldeseite; Archiv und API bleiben geschlossen. Der Standardcode liegt in `server/auth.ts` (`accessCode`) und lässt sich beim Start mit der Umgebungsvariable `AKTENWERK_ACCESS_PASSWORD` überschreiben. Die Anmeldung gilt 14 Tage und liegt als `HttpOnly`-Cookie im Browser; die Prüfung erfolgt zeitkonstant auf dem Server. Betreibe den Server weiterhin nur in einem vertrauenswürdigen Netz und richte für eine Veröffentlichung HTTPS ein. WebDAV- und Transkribus-Passwörter werden bei HTTP auf dem Weg vom Browser zum App-Server unverschlüsselt übertragen.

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

## Speicherort und optionales WebDAV

Ohne Einrichtung ist die App sofort nutzbar. Der lokale App-Server speichert Archiv und Originale in einer SQLite-Datenbank unter `.aktenwerk-data/archive.sqlite`. Mit `AKTENWERK_DATA_DIR` lässt sich der Ablageordner beim Start ändern. Eine WebDAV-Verbindung ist optional und wird in **Archiv & Export** eingerichtet. Eine typische Nextcloud-Datei-URL lautet `https://cloud.example/remote.php/dav/files/BENUTZERNAME/`.

Beim ersten Start mit Daten aus einer älteren Aktenwerk-Version werden `archive.json`, `files/` und `backups/` einmal in die SQLite-Datenbank übernommen. Die alten Dateien bleiben zunächst als unveränderte Rückfallsicherung liegen; ab dann schreibt die App in die Datenbank. Das lokale SQLite-Archiv speichert:

- die Archivtabelle: Dokumentdaten, Abschriften, HTR-Entwürfe, Lesenotizen, Signaturen, Dokumenttypen, Personenprofile, Beziehungen, Forschungsfragen und Quellenverweise;
- die Dateitabelle: unveränderte Originaldateien als BLOB;
- die Backuptabelle: bewusst angelegte vollständige ZIP-Sicherungen.

Bei einer WebDAV-Verbindung ist `archive.json` nur noch ein kleiner Index: Einstellungen und Referenzen auf Datensätze. Jedes Dokument, jede Person, Beziehung und Forschungsaufgabe liegt als eigene JSON-Datei unter `records/<typ>/<id>/<sha256>.json`. Unveränderte Originale liegen getrennt unter `files/`, automatisch erzeugte PDF-Nutzungskopien unter `derived/` und Backups unter `backups/`. Beim ersten Zugriff migriert Aktenwerk ein vorhandenes Archivformat 1 oder 2 innerhalb desselben WebDAV-Ordners. Die neuen Datensätze werden vor dem Index geschrieben; falls die Migration unterbrochen wird, bleibt der bisherige Index gültig. Alte Archive können weiterhin gelesen werden.

Beim Verbinden führt Aktenwerk einen Schreib- und Lesetest aus. Nextcloud-Ordner mit **Secure View** oder deaktiviertem Download eignen sich nicht: Dort kann WebDAV Dateien annehmen, aber die App darf sie anschließend nicht anzeigen oder prüfen. In diesem Fall Secure View für den Ordner deaktivieren oder einen eigenen Ordner mit Lese-, Schreib- und Löschrecht verwenden.

Die App speichert **keine neuen Archivdaten in IndexedDB oder localStorage des Browsers**. Geöffnete Daten befinden sich während der Arbeit vorübergehend im Arbeitsspeicher. SQLite schreibt Änderungen dauerhaft auf den App-Server; Transaktionen und Write-Ahead-Logging schützen vor halbfertigen Aktualisierungen. WebDAV-Zugangsdaten werden ausschließlich serverseitig in der lokalen SQLite-Metadatentabelle gespeichert und nach einem Neustart automatisch wieder geladen. Die Datenbankdatei hat den Dateimodus `0600`, ist per `.gitignore` ausgeschlossen und die Zugangsdaten werden weder an den Browser zurückgegeben noch in ein Backup exportiert. Speichern mit ETags weist konkurrierende Änderungen zurück; danach das Archiv neu laden und die Änderung erneut eingeben.

Ein altes Aktenwerk-Browserarchiv wird beim Start nur gelesen. Seine Originale und Texte werden in das aktive Archiv übertragen, wieder gelesen und per SHA-256 verglichen. Zusätzlich wird ein vollständiges ZIP im Archiv erzeugt. **Erst nach erfolgreicher Prüfung** wird die alte IndexedDB gelöscht. Beim späteren Wechsel vom Serverarchiv zu WebDAV überträgt **Alles zu WebDAV hochladen** Originale, Metadaten, Abschriften, Personen, Beziehungen und Forschungsfragen, liest die Daten zur Prüfung erneut ein und legt ein WebDAV-ZIP an; danach wird der lokale Serverbestand entfernt. Wenn die Übertragung scheitert, bleibt der Serverbestand erhalten.

Der Aufruf über eine HTTP-Netzwerkadresse stellt im Browser `crypto.randomUUID` und `crypto.subtle` oft nicht bereit. Aktenwerk erzeugt deshalb IDs mit `crypto.getRandomValues` und berechnet SHA-256 auch ohne `crypto.subtle`.

## Auf Cloudflare Pages mit lokalem Archivserver betreiben

Pages liefert die Oberfläche aus; die SQLite-Datenbank bleibt auf dem Rechner, auf dem der Aktenwerk-App-Server läuft. Eine Pages Function leitet API-Anfragen verschlüsselt über Cloudflare One an diesen Server weiter. So braucht die Archivablage weder R2 noch WebDAV.

1. Auf dem Rechner mit dem Archiv `npm install`, `npm run build` und `npm start` ausführen. Die Produktionsvorschau mit API lauscht auf `0.0.0.0:4184`; SQLite liegt in `.aktenwerk-data/archive.sqlite`.
2. In Cloudflare One einen Tunnel mit einer eigenen API-Hostname-Route erstellen und den Dienst auf `http://localhost:4184` zeigen lassen. Den Hostnamen mit einer Access-Anwendung schützen, die **Service Auth** verlangt. Der Rechner selbst braucht keine offenen eingehenden Ports; `cloudflared` baut den ausgehenden Tunnel auf.
3. Einen Cloudflare Access Service Token anlegen. In den Pages-Projekteinstellungen `AKTENWERK_API_ORIGIN` als HTTPS-Ursprung des API-Hostnamens setzen, zum Beispiel `https://aktenwerk-api.example.org`. `AKTENWERK_CF_ACCESS_CLIENT_ID` und `AKTENWERK_CF_ACCESS_CLIENT_SECRET` als Secrets speichern.
4. Das Pages-Projekt aus diesem Git-Repository bauen: Befehl `npm run build`, Ausgabeordner `dist`, Projektwurzel ist das Repository. `functions/` muss beim Pages-Build enthalten sein. Nach dem Verbinden oder Ändern der Variablen neu deployen.

Die Service Function sendet `/api/*` mit dem Service Token durch den Tunnel an den lokalen App-Server. Anmeldung und Sitzungsprüfung laufen über `/api/auth/*` auf dieselbe Weise: Die App zeigt ihre Zugangsseite, bevor Oberfläche und Archiv erscheinen. Öffne die App weiterhin unter deiner Pages-Adresse. Der Tunnel-Hostname sollte ausschließlich durch Access geschützt sein; die Service-Token-Werte gehören weder in den Browser noch in Git.

### Cloud-Speicher als Alternative

Wenn der lokale App-Server dauerhaft nicht verfügbar sein soll, bieten die Pages Functions alternativ R2 oder WebDAV:

- **R2:** Im Cloudflare-Dashboard einen R2-Bucket anlegen. Im **Pages-Projekt → Settings → Bindings** eine R2-Bucket-Bindung mit dem Variablennamen `ARCHIVE_BUCKET` auf diesen Bucket setzen. Auch für Preview-Deployments die Bindung einrichten, falls sie dort funktionieren sollen. R2 muss im verwendeten Cloudflare-Konto aktiviert sein.
- **WebDAV:** Einen leeren Zielordner in Nextcloud oder einem anderen WebDAV-Server anlegen. Im **Pages-Projekt → Settings → Variables and Secrets** drei Secrets setzen: `AKTENWERK_WEBDAV_URL` (volle HTTPS-URL **dieses Zielordners**, abschließender Schrägstrich), `AKTENWERK_WEBDAV_USERNAME` und `AKTENWERK_WEBDAV_PASSWORD` (vorzugsweise ein App-Passwort). Die URL darf keine Zugangsdaten enthalten. Wenn R2 und WebDAV konfiguriert sind, verwendet die App R2. Bei WebDAV als Cloud-Speicher werden diese Werte serverseitig gesetzt; das Formular zum interaktiven Verbinden ist in der Cloud-Ansicht ausgeblendet.

Das Pages-Projekt muss Git-basiert gebaut werden, damit Pages die Functions veröffentlicht; das Repository muss Projektwurzel sein. Nach dem Setzen von Bindungen oder Secrets **neu deployen**. Für den lokalen Server muss `https://DEINE-DOMAIN/api/webdav/status` JSON liefern: ohne Anmeldung HTTP 401 mit `"error":"Anmeldung erforderlich."`, mit Sitzungscookie `"mode":"local"`. HTML bedeutet, dass Pages die Function nicht erreicht; JSON mit HTTP 502 bedeutet, dass der lokale Tunnelserver nicht erreichbar ist. Wenn ein vorgeschalteter Worker `/api/*` übernimmt, muss er Anfragen an Pages weiterreichen. Schütze die öffentliche Oberfläche zusätzlich mit Cloudflare Access. Bei verbundenem App-Server gilt für Archiv und API der Aktenwerk-Zugangscode; reine R2- oder WebDAV-Varianten ohne App-Server besitzen keinen eigenen Zugangscode.

Für die optionale Handschriftenerkennung zusätzlich ein Pages-Secret `AKTENWERK_SESSION_SECRET` mit mindestens 32 zufälligen Zeichen setzen und neu deployen. Es verschlüsselt das zeitlich begrenzte Transkribus-Sitzungscookie. Das Transkribus-Passwort wird nicht im Archiv gespeichert. Ohne das Secret funktioniert das Archiv weiterhin, aber die HTR-API meldet einen Einrichtungsfehler.

Die R2-Alternative lässt sich lokal nach `npm run build` mit `npx wrangler pages dev dist --r2=ARCHIVE_BUCKET` ausführen; die Simulation verwendet eigene Daten. Ein vorhandenes Serverarchiv kann über **Vollbackup als ZIP** gesichert und in einer anderen Aktenwerk-Instanz importiert werden. **Keine** Archivdateien oder Secrets in Git committen.

## Dokumente und Abschriften

JPEG, PNG, WebP, HEIC, RAW/DNG und PDF können als Seiten eines Dokuments oder als einzelne Dokumente erfasst werden. RAW- und DNG-Dateien (DNG, CR2, CR3, NEF, ARW, PEF, ORF, RAF, RW2, TIFF und weitere) bleiben Byte für Byte als Original im Archiv; für Vorschau, PDF-Nutzungskopie und HTR wird die in der Datei eingebettete JPEG-Vorschau verwendet – im Browser wird kein RAW-Datensatz neu dekodiert. Enthält eine Datei keine lesbare eingebettete Vorschau, meldet das Erfassen-Fenster das mit Grund und nimmt die Datei nicht auf. Im Erfassen-Fenster steht bei RAW-Dateien dazu der Hinweis mit den Maßen der Vorschaubilder. HEIC-Bilder vom iPhone oder iPad werden beim Auswählen automatisch in JPEG mit Qualität 0,97 umgewandelt; das unveränderte Original wird dabei nicht angefasst. Dateien ohne MIME-Typ – bei iOS-Dateien häufig – werden anhand der Dateikennung erkannt. Was nicht lesbar ist, wird im Erfassen-Fenster mit Grund gemeldet und nie stillschweigend übersprungen. Aktenwerk bewahrt jede hochgeladene Datei unverändert als Archivoriginal und erstellt für Bilder oder Zusammenstellungen zusätzlich eine zusammenhängende PDF-Nutzungskopie. Ein einzelnes hochgeladenes PDF wird nicht doppelt gespeichert, weil es bereits Original und direkt nutzbare PDF-Datei ist. Für Fotos ist das ursprüngliche JPEG oder PNG das maßgebliche Original; eine nachträgliche TIFF-Konvertierung würde keine verlorenen Bilddetails zurückbringen. Die Nutzungskopie ist derzeit ein normales PDF und noch kein validiertes PDF/A. Jede Seite besitzt eine eigene Abschrift, HTR-Entwurf und Lesenotizen. Metadaten enthalten unter anderem Datum oder unbekannte Datierung, Ort, Personen, Schlagwörter, Herkunft, Original-Signatur und Status. Fortlaufende Signaturen können formatiert werden, ohne die stabilen internen IDs zu ändern. Dokumenttypen werden im Frontend verwaltet.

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

„Vollbackup als ZIP“ lädt die gesamte Sammlung herunter. „Vollbackup auf Server“ oder „Vollbackup nach WebDAV“ legt das ZIP im aktiven Archiv unter `backups/` ab. Das ZIP enthält Originale, vorhandene PDF-Nutzungskopien, `manifest.json`, lesbare `transcripts/*.txt` und `profiles/*.txt` sowie `catalog.csv`, `people.csv`, `relations.csv` und `research.csv`. Es kann wieder importiert werden; vorhandene Dokumente, Personen und Forschungsfragen mit derselben internen ID werden aktualisiert. Backups der früheren Versionen 1–5 bleiben lesbar; neue Backups verwenden Version 6.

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

## Grenzen

Der WebDAV-Modus lädt beim Öffnen nur den kleinen Katalog. Originale und PDF-Nutzungskopien werden erst für Vorschau, HTR und Export angefordert. Sehr große Einzeldateien sind derzeit auf 100 MB begrenzt. Bei RAW-Dateien kann die eingebettete Vorschau kleiner als das eigentliche Sensorbild sein; maßgeblich für Auswertungen bleibt das archivierte Original. Die PDF-Nutzungskopie wird nur erstellt, wenn alle Seiten zusammen höchstens 150 MB umfassen; darüber hinaus – oder wenn das Gerät die PDF-Erstellung nicht verarbeitet – wird die Nutzungskopie mit Hinweis übersprungen, die Originale werden trotzdem vollständig gespeichert. Beim Erfassen zeigt der Fortschritt, welche Datei gerade gesichert wird. Großdateien sind derzeit; vollständige ZIP-Backups werden im Arbeitsspeicher erzeugt und sollten bei sehr großen Archiven zusätzlich extern automatisiert werden. Scannerdateien werden mit der üblichen Gerätesoftware erstellt und anschließend importiert; die eingebaute Kamera fotografiert dagegen mit Live-Ansicht, Kamerawechsel und Rückfall auf die Systemkamera. Eine native Nextcloud-App mit Benutzerverwaltung ist noch nicht enthalten.
