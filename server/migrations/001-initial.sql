-- Aktenwerk – lokale Datenbank, Schema 1
-- Der Archivbestand bleibt als versioniertes JSON-Dokument erhalten, damit
-- Snapshots und Backups verlustfrei zwischen Versionen wandern können.
-- Binärdateien und Backups liegen als BLOBs in eigenen Tabellen.

CREATE TABLE IF NOT EXISTS metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS archive (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS files (
  path TEXT PRIMARY KEY,
  data BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS backups (
  path TEXT PRIMARY KEY,
  data BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS import_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  stats TEXT NOT NULL
);
