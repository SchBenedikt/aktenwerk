# Aktenwerk

Aktenwerk erschließt Dokumente und Personen in einem Archiv auf dem App-Server oder optional in einem WebDAV-Ordner. Es bietet Scans, Seitenabschriften, Metadaten, Steckbriefe, ausdrücklich belegte Beziehungen, einen Stammbaum und einen Zeitstrahl für Personen ohne bekannte Verbindung. Gleichnamige Personen behalten eigene IDs und werden nie automatisch zusammengeführt.

Die Seite **Forschung** hält offene Fragen und Befunde getrennt von gesicherten Angaben fest. Zu jeder Frage gehören Bearbeitungsstand, Priorität, nächster Schritt sowie Verweise auf mehrere Personen und Dokumente. Bei zwei oder mehr Personen zeigt sie deren bekannte Lebensdaten und die Zahl der verknüpften Dokumente nebeneinander, ohne Identitäten automatisch zusammenzuführen. Ein Zähler zeigt Dokumente ohne Datierung und Seiten ohne Abschrift.

## Start und Zugriff im Netzwerk

```bash
npm install
npm run dev
```

Der Server lauscht auf `0.0.0.0:5173` und zeigt im Terminal die lokale und die Netzwerkadresse. Die App ist ohne Zugangscode erreichbar. Auch Geräte im selben Netzwerk können die angezeigte Netzwerkadresse öffnen. `npm run build` erstellt die Produktionsdateien; `npm run preview` startet die Vorschau ebenfalls auf `0.0.0.0`.

**Zugriff beachten:** Ohne Zugangscode können alle, die den App-Server erreichen, auch das Archiv und die API verwenden. Betreibe ihn daher nur in einem vertrauenswürdigen Netz oder richte vor einer Veröffentlichung eine eigene Zugriffskontrolle und HTTPS ein. WebDAV- und Transkribus-Passwörter werden bei HTTP auf dem Weg vom Browser zum App-Server unverschlüsselt übertragen.

## Mobilgeräte und PWA

Die Oberfläche hat eine mobile Navigation, größere Touch-Flächen und berücksichtigt die sicheren Bildschirmränder. Für eine installierbare PWA zuerst `npm run build` und `npm run preview` ausführen. Im Browser über **Zum Startbildschirm** beziehungsweise **App installieren** hinzufügen. Die PWA lädt ihre Oberfläche auch ohne Netzwerk; Archivdaten und Schreibvorgänge benötigen weiterhin den App-Server. Es gibt keine Offline-Warteschlange für Änderungen.

Auf dem eigenen Rechner funktioniert die PWA unter `localhost`. Für die Installation auf einem anderen Gerät benötigt die Browseradresse HTTPS mit einem dort vertrauenswürdigen Zertifikat. Ein Reverse Proxy kann HTTPS bereitstellen. Alternativ kann Vite direkt mit vorhandenen Zertifikatsdateien starten:

```bash
AKTENWERK_HTTPS_CERT=/pfad/zum/zertifikat.pem \
AKTENWERK_HTTPS_KEY=/pfad/zum/schluessel.pem npm run preview
```

Die Zertifikatsdateien gehören **nicht** in dieses Repository. `npm run dev` dient der Entwicklung; dessen Service Worker ist deaktiviert.

## Speicherort und optionales WebDAV

Ohne Einrichtung ist die App sofort nutzbar. Sie speichert Archivdaten im Verzeichnis `.aktenwerk-data/` auf dem Rechner, auf dem der App-Server läuft. Mit `AKTENWERK_DATA_DIR` lässt sich dieser Pfad beim Start ändern. Eine WebDAV-Verbindung ist optional und wird in **Archiv & Export** eingerichtet. Eine typische Nextcloud-Datei-URL lautet `https://cloud.example/remote.php/dav/files/BENUTZERNAME/`. Beide Speicherarten verwenden:

- `archive.json`: Dokumentdaten, Abschriften, HTR-Entwürfe, Lesenotizen, Signaturen, Dokumenttypen, Personenprofile, Beziehungen, Forschungsfragen und Quellenverweise;
- `files/`: unveränderte Originaldateien;
- `backups/`: bewusst angelegte vollständige ZIP-Sicherungen.

Die App speichert **keine neuen Archivdaten in IndexedDB oder localStorage des Browsers**. Geöffnete Daten befinden sich während der Arbeit vorübergehend im Arbeitsspeicher. WebDAV-Zugangsdaten bleiben im Arbeitsspeicher des App-Servers und müssen nach einem Neustart erneut eingegeben werden. Speichern mit ETags weist konkurrierende Änderungen zurück; danach das Archiv neu laden und die Änderung erneut eingeben.

Ein altes Aktenwerk-Browserarchiv wird beim Start nur gelesen. Seine Originale und Texte werden in das aktive Archiv übertragen, wieder gelesen und per SHA-256 verglichen. Zusätzlich wird ein vollständiges ZIP im Archiv erzeugt. **Erst nach erfolgreicher Prüfung** wird die alte IndexedDB gelöscht. Beim späteren Wechsel vom Serverarchiv zu WebDAV werden Originale, Personen, Beziehungen und Forschungsfragen übertragen, geprüft und als WebDAV-ZIP gesichert; danach wird der Serverbestand entfernt. Wenn die Übertragung scheitert, bleibt der Serverbestand erhalten.

Der Aufruf über eine HTTP-Netzwerkadresse stellt im Browser `crypto.randomUUID` und `crypto.subtle` oft nicht bereit. Aktenwerk erzeugt deshalb IDs mit `crypto.getRandomValues` und berechnet SHA-256 auch ohne `crypto.subtle`.

## Dokumente und Abschriften

JPEG, PNG, WebP und PDF können als Seiten eines Dokuments oder als einzelne Dokumente erfasst werden. Jede Seite besitzt eine eigene Abschrift, HTR-Entwurf und Lesenotizen. Metadaten enthalten unter anderem Datum oder unbekannte Datierung, Ort, Personen, Schlagwörter, Herkunft, Original-Signatur und Status. Fortlaufende Signaturen können formatiert werden, ohne die stabilen internen IDs zu ändern. Dokumenttypen werden im Frontend verwaltet.

Erwähnte Namen können zunächst als Freitext stehen bleiben. Wenn ein Steckbrief zugeordnet werden kann, erfolgt die Verbindung über dessen eindeutige Personen-ID. So werden gleichnamige Personen auseinandergehalten. Ein Dokument kann mehreren Steckbriefen zugeordnet sein.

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

„Vollbackup als ZIP“ lädt die gesamte Sammlung herunter. „Vollbackup auf Server“ oder „Vollbackup nach WebDAV“ legt das ZIP im aktiven Archiv unter `backups/` ab. Das ZIP enthält Originale, `manifest.json`, lesbare `transcripts/*.txt` und `profiles/*.txt` sowie `catalog.csv`, `people.csv`, `relations.csv` und `research.csv`. Es kann wieder importiert werden; vorhandene Dokumente, Personen und Forschungsfragen mit derselben internen ID werden aktualisiert. Backups der früheren Versionen 1–4 bleiben lesbar.

Ein ZIP im selben Speicherort schützt vor versehentlichem Überschreiben im laufenden Archiv, aber nicht vor Ausfall oder Verlust dieses Speicherorts. Für eine unabhängige Sicherung das ZIP zusätzlich auf einem zweiten Speicherort ablegen.

## Grenzen

Derzeit lädt der WebDAV-Modus beim Öffnen alle Originaldateien in den Arbeitsspeicher. Für sehr große Archive wäre ein seitenweise ladender Katalog sinnvoll. Scannerdateien werden mit der üblichen Gerätesoftware erstellt und anschließend importiert. Eine native Nextcloud-App mit Benutzerverwaltung ist noch nicht enthalten.
