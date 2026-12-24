CREATE TABLE notes (
 id TEXT PRIMARY KEY,
 drive_file_id TEXT NOT NULL UNIQUE,
 body TEXT NOT NULL CHECK(json_valid(body)),
 visibility TEXT NOT NULL CHECK(visibility IN ('draft','published','private','deleted')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
 updated_at TEXT NOT NULL
);
CREATE INDEX notes_visibility ON notes(visibility);
CREATE TABLE publication_events (
 note_id TEXT PRIMARY KEY REFERENCES notes(id),
 status TEXT NOT NULL CHECK(status IN ('pending','sending','sent','failed','cancelled')),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
-- Only transitions to published create a notification. Imported rows are INSERTs,
-- never UPDATEs, and hence don't notify. Repeated publication never re-notifies.
CREATE TRIGGER note_publication AFTER UPDATE OF visibility ON notes
WHEN NEW.visibility='published' AND OLD.visibility!='published'
BEGIN
 INSERT OR IGNORE INTO publication_events(note_id,status,created_at,updated_at)
 VALUES(NEW.id,'pending',NEW.updated_at,NEW.updated_at);
END;
CREATE TRIGGER cancel_pending_notification AFTER UPDATE OF visibility ON notes
WHEN NEW.visibility!='published'
BEGIN
 UPDATE publication_events SET status='cancelled', updated_at=NEW.updated_at
 WHERE note_id=NEW.id AND status='pending';
END;
