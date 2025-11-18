-- Create table for specific date-based availability (individual dates)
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

-- Index for faster queries
CREATE INDEX idx_availability_slots_user_date ON availability_slots(user_id, date);
CREATE INDEX idx_availability_slots_status ON availability_slots(status);

-- The existing 'availability' table will be used for recurring weekly patterns
-- This new 'availability_slots' table is for specific dates chosen by seniors
