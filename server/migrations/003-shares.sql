-- Schema 3: Freigabe-Links für Projekte.
-- Links werden beim Start automatisch migriert; bestehende Daten bleiben unberührt.
-- password_hash ist NULL, wenn der Link ohne Passwort erreichbar ist.
-- settings speichert die Freigabe-Einstellungen als JSON.

CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  label TEXT NOT NULL,
  password_hash TEXT,
  settings TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS shares_project_index ON shares (project_id);
