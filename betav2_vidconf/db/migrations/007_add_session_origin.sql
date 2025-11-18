-- Migration 007: add origin column to sessions

ALTER TABLE sessions
ADD COLUMN IF NOT EXISTS origin TEXT DEFAULT 'unknown';

-- Backfill recent sessions that likely came from matchmaking (optional):
-- We will leave historic sessions with origin='unknown'.
