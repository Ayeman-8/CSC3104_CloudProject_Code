-- ============================================
-- COMPLETE DATABASE SCHEMA FOR INTERGEN VIDEO CONFERENCING SYSTEM
-- ============================================

-- Core User Management
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('senior', 'volunteer', 'guardian', 'admin')),
    created_at TIMESTAMP DEFAULT NOW()
);
-- ============================================
-- COMPLETE DATABASE SCHEMA FOR INTERGEN VIDEO CONFERENCING SYSTEM
-- Idempotent init script (safe to re-run)
-- ============================================

-- Core User Management
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('senior', 'volunteer', 'guardian', 'admin')),
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    name TEXT,
    dob DATE,
    locale TEXT,
    languages TEXT[],
    interests TEXT[] DEFAULT ARRAY[]::TEXT[],
    bio TEXT,
    accessibility_prefs JSONB DEFAULT '{}'::jsonb,
    consent_given BOOLEAN DEFAULT false
);

-- Application & Approval System
CREATE TABLE IF NOT EXISTS applications (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    interview_link TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    notes TEXT,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Availability Management
-- Table for recurring weekly patterns
CREATE TABLE IF NOT EXISTS availability (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    start_minute INTEGER NOT NULL,
    end_minute INTEGER NOT NULL
);

-- Table for specific date-based availability slots
CREATE TABLE IF NOT EXISTS availability_slots (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    time_slot TIME NOT NULL,
    status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'booked', 'pending', 'completed', 'cancelled')),
    booked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    UNIQUE(user_id, date, time_slot)
);

CREATE INDEX IF NOT EXISTS idx_availability_slots_user_date ON availability_slots(user_id, date);
CREATE INDEX IF NOT EXISTS idx_availability_slots_status ON availability_slots(status);

-- Meeting Request System (Request/Accept Workflow)
CREATE TABLE IF NOT EXISTS meeting_requests (
    id SERIAL PRIMARY KEY,
    requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slot_owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slot_date DATE NOT NULL,
    slot_time TIME NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
    message TEXT,
    created_at TIMESTAMP DEFAULT NOW(),
    responded_at TIMESTAMP,
    CONSTRAINT unique_pending_request UNIQUE (requester_id, slot_owner_id, slot_date, slot_time, status)
);

CREATE INDEX IF NOT EXISTS idx_meeting_requests_slot_owner ON meeting_requests(slot_owner_id, status);
CREATE INDEX IF NOT EXISTS idx_meeting_requests_requester ON meeting_requests(requester_id, status);

-- Session Management
CREATE TABLE IF NOT EXISTS sessions (
    id SERIAL PRIMARY KEY,
    code TEXT UNIQUE,
    senior_id INTEGER REFERENCES users(id),
    volunteer_id INTEGER REFERENCES users(id),
    state TEXT NOT NULL DEFAULT 'scheduled',
    scheduled_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS session_participants (
    session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    role TEXT,
    joined_at TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (session_id, user_id)
);

-- Messaging System
CREATE TABLE IF NOT EXISTS messages (
    id SERIAL PRIMARY KEY,
    session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
    sender_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    body TEXT,
    created_at TIMESTAMP DEFAULT NOW()
);

-- Matching System (Queue-based)
CREATE TABLE IF NOT EXISTS match_requests (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    interests TEXT[],
    created_at TIMESTAMP DEFAULT NOW(),
    claimed_by INTEGER,
    claimed_at TIMESTAMP
);

-- Authentication & Security
CREATE TABLE IF NOT EXISTS refresh_tokens (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMP NOT NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    revoked BOOLEAN DEFAULT false
);

-- Audit & Logging
CREATE TABLE IF NOT EXISTS audit_logs (
    id SERIAL PRIMARY KEY,
    actor_id INTEGER,
    action TEXT,
    entity TEXT,
    entity_id INTEGER,
    details JSONB,
    created_at TIMESTAMP DEFAULT NOW()
);

-- Notifications
CREATE TABLE IF NOT EXISTS notifications (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type VARCHAR(50) NOT NULL,
    message TEXT NOT NULL,
    related_session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
    related_meeting_request_id INTEGER REFERENCES meeting_requests(id) ON DELETE CASCADE,
    is_read BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_is_read ON notifications(is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at DESC);

-- Games
CREATE TABLE IF NOT EXISTS game_requests (
  id SERIAL PRIMARY KEY,
  session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
  requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_type VARCHAR(50) NOT NULL,
  status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  responded_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS games (
  id SERIAL PRIMARY KEY,
  session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
  game_type VARCHAR(50) NOT NULL,
  player1_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  player2_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_state JSONB NOT NULL DEFAULT '{"moves": [], "currentTurn": null}'::jsonb,
  winner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(20) DEFAULT 'active' CHECK (status IN ('active', 'completed', 'abandoned')),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_game_requests_recipient ON game_requests(recipient_id, status);
CREATE INDEX IF NOT EXISTS idx_game_requests_session ON game_requests(session_id);
CREATE INDEX IF NOT EXISTS idx_games_session ON games(session_id);
CREATE INDEX IF NOT EXISTS idx_games_players ON games(player1_id, player2_id);
CREATE INDEX IF NOT EXISTS idx_games_status ON games(status);

-- ============================================
-- SEED DATA (Test Users)
-- ============================================

-- Create test users (password for all: "password")
INSERT INTO users (email, password_hash, role)
VALUES (
    'senior@example.com',
    '$2b$10$0tIz1LRCqTJ8mPQt4hB3Ue7A8PLbCxl.9H3GZ0QzU2kTZBfU3YkJ2',
    'senior'
) ON CONFLICT (email) DO NOTHING;

INSERT INTO users (email, password_hash, role)
VALUES (
    'volunteer@example.com',
    '$2b$10$0tIz1LRCqTJ8mPQt4hB3Ue7A8PLbCxl.9H3GZ0QzU2kTZBfU3YkJ2',
    'volunteer'
) ON CONFLICT (email) DO NOTHING;

INSERT INTO users (email, password_hash, role)
VALUES (
    'admin@example.com',
    '$2b$10$0tIz1LRCqTJ8mPQt4hB3Ue7A8PLbCxl.9H3GZ0QzU2kTZBfU3YkJ2',
    'admin'
) ON CONFLICT (email) DO NOTHING;

-- Create test profiles
INSERT INTO profiles (user_id, name, locale, languages, interests, consent_given)
SELECT
    id,
    'Senior User',
    'en-SG',
    ARRAY['en'],
    ARRAY['stories', 'gardening'],
    true
FROM users
WHERE email = 'senior@example.com'
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO profiles (user_id, name, locale, languages, interests, consent_given)
SELECT
    id,
    'Volunteer User',
    'en-SG',
    ARRAY['en'],
    ARRAY['reading', 'music'],
    true
FROM users
WHERE email = 'volunteer@example.com'
ON CONFLICT (user_id) DO NOTHING;

-- Create test recurring availability (Mondays 9am-12pm)
INSERT INTO availability (user_id, weekday, start_minute, end_minute)
SELECT
    id,
    1,
    540,
    720
FROM users
WHERE email = 'senior@example.com'
ON CONFLICT DO NOTHING;

INSERT INTO availability (user_id, weekday, start_minute, end_minute)
SELECT
    id,
    1,
    540,
    720
FROM users
WHERE email = 'volunteer@example.com'
ON CONFLICT DO NOTHING;

-- ============================================
-- Migration patches / safety changes
-- Ensure `origin` column exists on sessions (migration 007)
ALTER TABLE sessions
ADD COLUMN IF NOT EXISTS origin TEXT DEFAULT 'unknown';
