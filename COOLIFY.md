# Aktenwerk auf Coolify betreiben

Aktenwerk läuft als einzelner Docker-Container mit einer lokalen SQLite-Datenbank. Das Image enthält die gebaute Oberfläche und den Produktionsserver; zur Laufzeit wird kein Vite und kein WebDAV benötigt.

## 1. Voraussetzungen

- Coolify-Instanz mit Docker
- Dieses Repository (`github.com/SchBenedikt/aktenwerk`)
- Ein langes Zugangspasswort für die Oberfläche
- Optional: WebDAV-Zugang des bisherigen Aktenwerk-Ordners für die einmalige Migration

Der Container braucht **ein persistentes Volume** auf `/data`. Ohne Volume geht die Datenbank bei jedem Deployment verloren.

## 2. Ressource anlegen

1. In Coolify **New Resource → Docker Compose** wählen.
2. Repository und Branch (`main`) verbinden, Compose-Datei `docker-compose.yml` verwenden.
3. Unter **Environment Variables** setzen:

| Variable | Pflicht | Bedeutung |
| --- | --- | --- |
| `AKTENWERK_ACCESS_PASSWORD` | ja | Zugangscode der Oberfläche. Ohne ihn gilt der unsichere Entwicklungsstandard. |
| `AKTENWERK_IMPORT_WEBDAV_URL` | nur Migration | Volle WebDAV-URL, z. B. `https://cloud.example/remote.php/dav/files/BENUTZER/` |
| `AKTENWERK_IMPORT_WEBDAV_FOLDER` | nur Migration | Archivordner, z. B. `Aktenwerk` |
| `AKTENWERK_IMPORT_WEBDAV_USERNAME` | nur Migration | WebDAV-Benutzername |
| `AKTENWERK_IMPORT_WEBDAV_PASSWORD` | nur Migration | App-Passwort des WebDAV-Benutzers |

4. Port **4184** als veröffentlichten/internal Port eintragen.
5. Domain zuweisen und HTTPS aktivieren.
6. Persistentes Volume `aktenwerk-data` → `/data` bestehen lassen.
7. Deployen.

Der Healthcheck ruft `http://127.0.0.1:4184/healthz` auf; die Anmeldung bleibt davon unberührt.

## 3. Bestand aus WebDAV migrieren

### Automatisch beim ersten Start (ein Klick)

Die vier `AKTENWERK_IMPORT_WEBDAV_*`-Variablen setzen und deployen. Beim Start prüft der Server, ob die Datenbank leer ist. Ist sie leer, liest er den WebDAV-Bestand einmalig ein:

- `archive.json` im Split-Format (Version 3) oder als älteres Gesamtmanifest (Version 1/2)
- alle Originaldateien unter `files/`
- vorhandene PDF-Nutzungskopien unter `derived/`
- Personen, Beziehungen und Forschungsfragen

Das Ergebnis steht im Container-Log (`[import] WebDAV-Bestand übernommen: …`). Danach die vier Import-Variablen löschen und erneut deployen. Ab diesem Moment schreibt Aktenwerk ausschließlich in SQLite und liest WebDAV nie wieder.

### Manuell in der Oberfläche

1. Anmelden und **Archiv & Export** öffnen.
2. Im Bereich **Lokale Datenbank** die WebDAV-Zugangsdaten eintragen.
3. **In die lokale Datenbank importieren** wählen.

Ist bereits ein lokaler Bestand vorhanden, muss **Vorhandene lokale Daten ersetzen** aktiviert werden. Vorher legt der Server eine Datei `archive.sqlite.pre-webdav-import-*.bak` im Datenordner ab. ZIP-Backups aus dem WebDAV-Ordner werden nicht automatisch übernommen; sie können separat heruntergeladen und über **Backup importieren** eingelesen werden.

## 4. Updates und Schema-Migrationen

Beim Start führt der Server alle neuen SQL-Dateien aus `server/migrations/` in einer Transaktion aus und registriert sie in `schema_migrations`. Vor einer Migration einer gefüllten Datenbank entsteht automatisch eine Sicherung `archive.sqlite.pre-v<alt>-<zeitstempel>.bak` unter `/data`.

Ablauf für eine Schemaänderung im Repository:

1. Neue Datei mit der nächsten Nummer in `server/migrations/` anlegen (bestehende Dateien nie ändern).
2. Lokal `npm run db:migrate` und `npm run db:stats` ausführen.
3. Committen, nach `main` mergen, in Coolify neu deployen.

Für große Umbauten vorher zusätzlich ein Volume-Backup oder ein ZIP-Backup über die Oberfläche erstellen. Rollback: Container stoppen, die passende `.bak`-Datei über die alte `archive.sqlite` kopieren und wieder starten. WAL-Dateien (`archive.sqlite-wal`, `archive.sqlite-shm`) dabei entfernen.

## 5. Backups

- **Fachliche Sicherung:** In der Oberfläche **Vollbackup als ZIP** herunterladen oder **Vollbackup in Datenbank ablegen** verwenden. Das ZIP enthält Originale, PDF-Nutzungskopien, Manifest, Abschriften, Steckbriefe und CSV-Tabellen.
- **Technische Sicherung:** Das Volume `/data` bzw. `archive.sqlite` regelmäßig sichern. Am einfachsten bei gestopptem Container oder mit `sqlite3 archive.sqlite ".backup '/backup/archive-$(date +%F).sqlite'"`.
- Die Datenbankdatei allein enthält auch die Tabelle `backups` mit den abgelegten ZIP-Backups.

## 6. Betriebsgrenzen

- Nur **eine** Instanz darf gleichzeitig auf dasselbe `/data`-Volume schreiben. Keine mehreren Coolify-Replikate für diesen Dienst starten.
- Einzeldateien sind auf 100 MB, der WebDAV-Import auf 2 GB Gesamtgröße begrenzt.
- Für die Migration muss der WebDAV-Server vom Container aus per HTTPS erreichbar sein. Nextcloud-**Secure View** oder deaktivierte Downloads verhindern das Lesen der Originale.
- Nach dem Import sollten die WebDAV-Zugangsdaten aus den Coolify-Umgebungsvariablen entfernt werden; sie werden nicht in der Datenbank gespeichert.

## 7. Fehlersuche

| Symptom | Ursache und Lösung |
| --- | --- |
| Anmeldeseite erscheint nicht / `502` | Port 4184 in Coolify prüfen; Healthcheck-Log ansehen. |
| `Der Aktenwerk-Server antwortet nicht mit der Archiv-API` | Container läuft nicht oder `/api/archive/status` wird von einem Proxy blockiert. |
| Import meldet `bereits … Dokumente` | Datenbank ist nicht leer. Entweder ersetzen oder ein leeres Volume verwenden. |
| Import meldet HTTP 401 | WebDAV-Benutzername/App-Passwort prüfen; bei Nextcloud ein App-Passwort statt des Kontopassworts verwenden. |
| Import meldet HTTP 403 oder Secure View | Download-Sperre im WebDAV-Ordner deaktivieren. |
| Nach Deployment sind Daten weg | Volume `aktenwerk-data` fehlt oder zeigt nicht auf `/data`. |
