-- Create notifications table for persistent notifications
CREATE TABLE IF NOT EXISTS notifications (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type VARCHAR(50) NOT NULL, -- 'meeting_cancelled', 'meeting_accepted', 'meeting_rejected', 'meeting_request'
    message TEXT NOT NULL,
    related_session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
    related_meeting_request_id INTEGER REFERENCES meeting_requests(id) ON DELETE CASCADE,
    is_read BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_notifications_user_id ON notifications(user_id);
CREATE INDEX idx_notifications_is_read ON notifications(is_read);
CREATE INDEX idx_notifications_created_at ON notifications(created_at DESC);
