-- Create meeting_requests table for request/accept workflow
CREATE TABLE IF NOT EXISTS meeting_requests (
  id SERIAL PRIMARY KEY,
  requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slot_owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slot_date DATE NOT NULL,
  slot_time VARCHAR(5) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
  message TEXT,
  created_at TIMESTAMP DEFAULT NOW(),
  responded_at TIMESTAMP,
  CONSTRAINT unique_pending_request UNIQUE (requester_id, slot_owner_id, slot_date, slot_time, status)
);

-- Create index for faster queries
CREATE INDEX idx_meeting_requests_slot_owner ON meeting_requests(slot_owner_id, status);
CREATE INDEX idx_meeting_requests_requester ON meeting_requests(requester_id, status);
