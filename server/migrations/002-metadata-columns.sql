-- Schema 2: Änderungszeiten für den Archivstand und für Backups.
-- ALTER TABLE ergänzt bestehende Datenbanken ohne Datenverlust.

ALTER TABLE archive ADD COLUMN updated_at TEXT;
ALTER TABLE backups ADD COLUMN created_at TEXT;
