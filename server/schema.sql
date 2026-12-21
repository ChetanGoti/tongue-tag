-- Made from SCHEMA in collector.mjs (a test keeps them equal).
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, visitor TEXT NOT NULL, session TEXT NOT NULL,
  name TEXT NOT NULL, game TEXT, method TEXT, props TEXT NOT NULL,
  device TEXT, os TEXT, browser TEXT, country TEXT, lang TEXT, ref TEXT, source TEXT, campaign TEXT);
CREATE INDEX IF NOT EXISTS events_name ON events (name, ts);
CREATE TABLE IF NOT EXISTS visitors (id TEXT PRIMARY KEY, first INTEGER NOT NULL, last INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS results (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, game TEXT NOT NULL, mode TEXT NOT NULL, score INTEGER NOT NULL, good INTEGER NOT NULL, combo INTEGER NOT NULL) WITHOUT ROWID;
