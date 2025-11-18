import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import axios from 'axios';
import { createClient } from 'redis';

const app = express();
app.use(cors());
app.use(express.json());

const { Pool } = pg;
const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

// Redis client for event publishing
const redisClient = createClient({
  socket: {
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT || 6379)
  }
});

redisClient.on('error', (err) => console.error('Redis Client Error:', err));
await redisClient.connect();
console.log('Redis connected for event publishing');

const JWT_SECRET = process.env.JWT_SECRET || 'changeme';

function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!t) return res.status(401).json({ error: 'missing token' });
  try {
    req.user = jwt.verify(t, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'invalid token' });
  }
}

// Get availability slots for the authenticated user
app.get('/api/availability/my-slots', auth, async (req, res) => {
  try {
    console.log('[GET /my-slots] Fetching for user_id:', req.user.id);
    const result = await pool.query(
      `SELECT id, date, time_slot, status, booked_by, created_at, updated_at
       FROM availability_slots
       WHERE user_id = $1
       ORDER BY date, time_slot`,
      [req.user.id]
    );
    
    console.log('[GET /my-slots] Found', result.rows.length, 'slots:', JSON.stringify(result.rows, null, 2));
    res.json({ slots: result.rows });
  } catch (err) {
    console.error('[GET /my-slots] Error fetching availability:', err);
    res.status(500).json({ error: 'Failed to fetch availability' });
  }
});

// Save/update availability slots (bulk operation)
app.post('/api/availability/save', auth, async (req, res) => {
  try {
    const { slots } = req.body; // Array of { date: 'YYYY-MM-DD', timeSlots: ['09:00', '10:00', ...] }
    
    console.log('[POST /save] Received request from user_id:', req.user.id);
    console.log('[POST /save] Request body:', JSON.stringify(req.body, null, 2));
    
    if (!Array.isArray(slots)) {
      console.error('[POST /save] Invalid request: slots is not an array');
      return res.status(400).json({ error: 'Invalid request: slots must be an array' });
    }

    // Start transaction
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      console.log('[POST /save] Transaction started');

      // Delete all existing available slots for this user (keep booked/pending ones)
      const deleteResult = await client.query(
        `DELETE FROM availability_slots
         WHERE user_id = $1 AND status = 'available'`,
        [req.user.id]
      );
      console.log('[POST /save] Deleted', deleteResult.rowCount, 'existing available slots');

      // Insert new slots
      let insertedCount = 0;
      for (const slot of slots) {
        const { date, timeSlots } = slot;
        
        if (!date || !Array.isArray(timeSlots)) {
          throw new Error('Invalid slot format');
        }

        for (const time of timeSlots) {
          console.log('[POST /save] Inserting slot:', { date, time });
          await client.query(
            `INSERT INTO availability_slots (user_id, date, time_slot, status)
             VALUES ($1, $2, $3, 'available')
             ON CONFLICT (user_id, date, time_slot) 
             DO UPDATE SET updated_at = NOW()
             WHERE availability_slots.status = 'available'`,
            [req.user.id, date, time]
          );
          insertedCount++;
        }
      }

      await client.query('COMMIT');
      console.log('[POST /save] Transaction committed. Inserted/updated', insertedCount, 'slots');
      res.json({ message: 'Availability saved successfully' });
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('[POST /save] Transaction rolled back due to error:', err);
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('[POST /save] Error saving availability:', err);
    res.status(500).json({ error: 'Failed to save availability' });
  }
});

// Delete a specific availability slot
app.delete('/api/availability/slot/:id', auth, async (req, res) => {
  try {
    const { id } = req.params;
    
    const result = await pool.query(
      `DELETE FROM availability_slots
       WHERE id = $1 AND user_id = $2 AND status = 'available'
       RETURNING id`,
      [id, req.user.id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Slot not found or cannot be deleted' });
    }

    res.json({ message: 'Slot deleted successfully' });
  } catch (err) {
    console.error('Error deleting slot:', err);
    res.status(500).json({ error: 'Failed to delete slot' });
  }
});

// Helper function: Calculate match score (same as matching service)
function calculateMatchScore(seniorProfile, volunteerProfile) {
  const seniorInterests = new Set((seniorProfile.interests || []).map(i => i.toLowerCase().trim()));
  const volunteerInterests = new Set((volunteerProfile.interests || []).map(i => i.toLowerCase().trim()));
  const seniorLanguages = (seniorProfile.languages || []).map(l => l.toLowerCase().trim());
  const volunteerLanguages = (volunteerProfile.languages || []).map(l => l.toLowerCase().trim());
  
  // Find common interests (preserve original casing from senior)
  const commonInterests = (seniorProfile.interests || []).filter(i => 
    volunteerInterests.has(i.toLowerCase().trim())
  );
  
  // Find common languages (preserve original casing from senior)
  const commonLanguages = (seniorProfile.languages || []).filter(l =>
    volunteerLanguages.includes(l.toLowerCase().trim())
  );
  
  const commonCount = commonInterests.length;
  const union = new Set([...seniorInterests, ...volunteerInterests]);
  const jaccardScore = union.size > 0 ? commonCount / union.size : 0;
  const hasCommonLanguage = commonLanguages.length > 0;
  
  let matchPercentage = 0;
  
  if (commonCount > 0 || hasCommonLanguage) {
    const maxSize = Math.max(seniorInterests.size, volunteerInterests.size);
    const interestPercentage = maxSize > 0 ? (commonCount / maxSize) * 70 : 0;
    const jaccardPercentage = jaccardScore * 20;
    const languagePercentage = hasCommonLanguage ? 10 : 0;
    
    matchPercentage = Math.round(Math.min(100, interestPercentage + jaccardPercentage + languagePercentage));
  }
  
  return {
    matchPercentage,
    commonInterests,
    commonLanguages,
    hasCommonLanguage
  };
}

// Get available users of opposite role (seniors see volunteers, volunteers see seniors)
app.get('/api/availability/seniors', auth, async (req, res) => {
  try {
    const { date } = req.query;
    
    // Determine the opposite role to fetch
    const currentUserRole = req.user.role || 'volunteer';
    const targetRole = currentUserRole === 'senior' ? 'volunteer' : 'senior';
    
    // Get current user's profile for match calculation
    const currentUserProfile = await pool.query(
      'SELECT interests, languages FROM profiles WHERE user_id = $1',
      [req.user.id]
    );
    const currentUser = currentUserProfile.rows[0] || { interests: [], languages: [] };
    
    let query = `
      SELECT 
        u.id as user_id,
        u.email,
        p.name,
        p.interests,
        p.languages,
        a.date,
        a.time_slot,
        a.status
      FROM availability_slots a
      JOIN users u ON a.user_id = u.id
      LEFT JOIN profiles p ON u.id = p.user_id
      WHERE u.role = $1 AND a.status = 'available' AND u.id != $2
    `;
    
    const params = [targetRole, req.user.id];
    let paramIndex = 3;
    if (date) {
      query += ` AND a.date = $${paramIndex}`;
      params.push(date);
      paramIndex++;
    } else {
      query += ' AND a.date >= CURRENT_DATE';
    }
    
    query += ' ORDER BY a.date, a.time_slot';
    
    const result = await pool.query(query, params);
    
    // Calculate match data for each slot
    const slotsWithMatch = result.rows.map(slot => {
      const matchData = calculateMatchScore(
        { interests: slot.interests, languages: slot.languages },
        { interests: currentUser.interests, languages: currentUser.languages }
      );
      
      return {
        ...slot,
        matchPercentage: matchData.matchPercentage,
        commonInterests: matchData.commonInterests,
        commonLanguages: matchData.commonLanguages,
        hasCommonLanguage: matchData.hasCommonLanguage
      };
    });
    
    res.json({ availableSlots: slotsWithMatch });
  } catch (err) {
    console.error('Error fetching available users:', err);
    res.status(500).json({ error: 'Failed to fetch available users' });
  }
});

// Request a meeting with someone's time slot (creates pending request)
app.post('/api/availability/book', auth, async (req, res) => {
  try {
    const { slotId, seniorId, date, timeSlot, message } = req.body;
    
    // Accept either seniorId (legacy) or the slot owner's ID
    const slotOwnerId = seniorId;
    
    if (!slotOwnerId || !date || !timeSlot) {
      return res.status(400).json({ error: 'Missing required fields: seniorId, date, timeSlot' });
    }

    // Don't allow requesting your own slot
    if (slotOwnerId === req.user.id) {
      return res.status(400).json({ error: 'Cannot request your own time slot' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Check if slot is still available
      const slotCheck = await client.query(
        `SELECT id, user_id FROM availability_slots
         WHERE user_id = $1 AND date = $2 AND time_slot = $3 AND status = 'available'
         FOR UPDATE`,
        [slotOwnerId, date, timeSlot]
      );

      if (slotCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This time slot is no longer available' });
      }

      // Check if there's already a pending request for this slot
      const existingRequest = await client.query(
        `SELECT id FROM meeting_requests
         WHERE requester_id = $1 AND slot_owner_id = $2 AND slot_date = $3 AND slot_time = $4 AND status = 'pending'`,
        [req.user.id, slotOwnerId, date, timeSlot]
      );

      if (existingRequest.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'You already have a pending request for this time slot' });
      }

      // Create meeting request
      const requestResult = await client.query(
        `INSERT INTO meeting_requests (requester_id, slot_owner_id, slot_date, slot_time, status, message)
         VALUES ($1, $2, $3, $4, 'pending', $5)
         RETURNING id`,
        [req.user.id, slotOwnerId, date, timeSlot, message || null]
      );

      const requestId = requestResult.rows[0].id;

      // Get requester info for notification
      const requesterInfo = await client.query(
        `SELECT p.name FROM profiles p WHERE p.user_id = $1`,
        [req.user.id]
      );

      await client.query('COMMIT');

      // Send WebSocket notification to slot owner
      try {
        await fetch('http://matching-service:4003/api/matches/notify-meeting-request', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-internal-key': process.env.INTERNAL_NOTIFY_KEY || 'dev-key-123'
          },
          body: JSON.stringify({
            user_id: slotOwnerId,
            requester_name: requesterInfo.rows[0].name,
            request_id: requestId,
            date,
            time_slot: timeSlot
          })
        });
      } catch (notifErr) {
        console.error('Failed to send WebSocket notification:', notifErr);
        // Don't fail the request if notification fails
      }

      res.json({ 
        success: true, 
        message: 'Meeting request sent successfully',
        requestId 
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Error creating meeting request:', err);
    res.status(500).json({ error: 'Failed to send meeting request' });
  }
});

// Respond to a meeting request (accept or reject)
app.post('/api/availability/respond', auth, async (req, res) => {
  try {
    const { requestId, action } = req.body; // action: 'accept' or 'reject'
    
    console.log('Respond request received:', { requestId, action, userId: req.user.id });
    
    if (!requestId || !['accept', 'reject'].includes(action)) {
      return res.status(400).json({ error: 'Missing or invalid required fields' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Get request details and verify ownership
      console.log('Querying meeting request:', requestId, 'for user:', req.user.id);
      const requestResult = await client.query(
        `SELECT mr.*, 
                rp.name as requester_name,
                op.name as owner_name
         FROM meeting_requests mr
         JOIN users requester ON mr.requester_id = requester.id
         JOIN users owner ON mr.slot_owner_id = owner.id
         JOIN profiles rp ON rp.user_id = requester.id
         JOIN profiles op ON op.user_id = owner.id
         WHERE mr.id = $1 AND mr.slot_owner_id = $2 AND mr.status = 'pending'
         FOR UPDATE`,
        [requestId, req.user.id]
      );

      console.log('Request query result:', requestResult.rows.length, 'rows');

      if (requestResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Meeting request not found or already processed' });
      }

      const request = requestResult.rows[0];

      if (action === 'reject') {
        // Simply update status to rejected
        await client.query(
          `UPDATE meeting_requests 
           SET status = 'rejected', responded_at = NOW()
           WHERE id = $1`,
          [requestId]
        );

        await client.query('COMMIT');

        // Notify requester of rejection via WebSocket
        try {
          await fetch('http://matching-service:4003/api/matches/notify-meeting-rejected', {
            method: 'POST',
            headers: { 
              'Content-Type': 'application/json',
              'x-internal-key': process.env.INTERNAL_NOTIFY_KEY || 'dev-key-123'
            },
            body: JSON.stringify({
              user_id: request.requester_id,
              owner_name: request.owner_name,
              date: request.slot_date,
              time_slot: request.slot_time
            })
          });
        } catch (notifErr) {
          console.error('Failed to send WebSocket notification:', notifErr);
        }

        return res.json({ success: true, message: 'Meeting request rejected' });
      }

      // Accept: Book the slot and create session
      // Check if slot is still available
      const slotCheck = await client.query(
        `SELECT id FROM availability_slots
         WHERE user_id = $1 AND date = $2 AND time_slot = $3 AND status = 'available'
         FOR UPDATE`,
        [req.user.id, request.slot_date, request.slot_time]
      );

      if (slotCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This time slot is no longer available' });
      }

      // Update slot status to booked
      await client.query(
        `UPDATE availability_slots
         SET status = 'booked', booked_by = $1, updated_at = NOW()
         WHERE user_id = $2 AND date = $3 AND time_slot = $4 AND status = 'available'`,
        [request.requester_id, req.user.id, request.slot_date, request.slot_time]
      );

      // Update request status
      await client.query(
        `UPDATE meeting_requests 
         SET status = 'accepted', responded_at = NOW()
         WHERE id = $1`,
        [requestId]
      );

      // Create session
      // Format time properly - if it's already HH:MM:SS, use as is; if HH:MM, add :00
      const timeStr = request.slot_time.toString();
      console.log('Raw slot_time:', request.slot_time, 'toString:', timeStr);
      const formattedTime = timeStr.includes(':00:') || timeStr.endsWith(':00:00') 
        ? timeStr.substring(0, 5)  // Extract just HH:MM from HH:MM:SS
        : timeStr;  // Already HH:MM
      console.log('Formatted time:', formattedTime);
      
      // Format date properly - handle as local date string (YYYY-MM-DD)
      // If slot_date is already a string in YYYY-MM-DD format, use it directly
      let formattedDate;
      if (typeof request.slot_date === 'string' && request.slot_date.match(/^\d{4}-\d{2}-\d{2}$/)) {
        formattedDate = request.slot_date;
      } else {
        // If it's a Date object or timestamp, parse it carefully to avoid timezone shifts
        const dateObj = new Date(request.slot_date);
        const year = dateObj.getFullYear();
        const month = String(dateObj.getMonth() + 1).padStart(2, '0');
        const day = String(dateObj.getDate()).padStart(2, '0');
        formattedDate = `${year}-${month}-${day}`;
      }
      
      const scheduledTime = `${formattedDate}T${formattedTime}:00`;
      console.log('Creating session with:', {
        seniorId: req.user.id,
        volunteerId: request.requester_id,
        scheduledTime,
        originalDate: request.slot_date,
        formattedDate
      });
      
      // Event-driven architecture: Publish session request event
      console.log('[POST /respond] Publishing SessionRequested event to Redis');
      
      try {
        // Publish event for session-service to consume (async - no response needed)
        await redisClient.publish('session.requested', JSON.stringify({
          seniorId: req.user.id,
          volunteerId: request.requester_id,
          scheduledTime: scheduledTime,
          requestId: requestId
        }));
        
        console.log('[POST /respond] SessionRequested event published successfully');
        
      } catch (eventErr) {
        console.error('[POST /respond] Failed to publish event:', eventErr.message);
        await client.query('ROLLBACK');
        return res.status(500).json({ error: 'Failed to request session creation', details: eventErr.message });
      }

      await client.query('COMMIT');

      // Notify requester of acceptance via WebSocket (no session_id needed)
      try {
        await fetch('http://matching-service:4003/api/matches/notify-meeting-accepted', {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'x-internal-key': process.env.INTERNAL_NOTIFY_KEY || 'dev-key-123'
          },
          body: JSON.stringify({
            user_id: request.requester_id,
            owner_name: request.owner_name,
            date: request.slot_date,
            time_slot: request.slot_time
          })
        });
      } catch (notifErr) {
        console.error('Failed to send WebSocket notification:', notifErr);
      }

      res.json({ 
        success: true, 
        message: 'Meeting request accepted'
      });

    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Error responding to meeting request:', err);
    console.error('Error details:', err.message, err.stack);
    res.status(500).json({ error: 'Server error', details: err.message });
  }
});

// Get pending meeting requests for the current user
app.get('/api/availability/requests/pending', auth, async (req, res) => {
  try {
    // Get current user's profile for match calculation
    const currentUserProfile = await pool.query(
      'SELECT interests, languages FROM profiles WHERE user_id = $1',
      [req.user.id]
    );
    const currentUser = currentUserProfile.rows[0] || { interests: [], languages: [] };
    
    const result = await pool.query(
      `SELECT mr.id, mr.slot_date, mr.slot_time, mr.message, mr.created_at,
              requester.id as requester_id, rp.name as requester_name,
              rp.interests, rp.languages, rp.bio
       FROM meeting_requests mr
       JOIN users requester ON mr.requester_id = requester.id
       JOIN profiles rp ON rp.user_id = requester.id
       WHERE mr.slot_owner_id = $1 AND mr.status = 'pending'
       ORDER BY mr.created_at DESC`,
      [req.user.id]
    );
    
    // Calculate match data for each request
    const requestsWithMatch = result.rows.map(request => {
      const matchData = calculateMatchScore(
        { interests: request.interests, languages: request.languages },
        { interests: currentUser.interests, languages: currentUser.languages }
      );
      
      return {
        ...request,
        hasCommonLanguage: matchData.hasCommonLanguage,
        commonLanguages: matchData.commonLanguages,
        commonInterests: matchData.commonInterests
      };
    });
    
    res.json({ requests: requestsWithMatch });
  } catch (err) {
    console.error('Error fetching pending requests:', err);
    res.status(500).json({ error: 'Failed to fetch pending requests' });
  }
});

// Get recurring patterns for authenticated user
app.get('/api/availability/recurring', auth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, weekday, start_minute, end_minute
       FROM availability
       WHERE user_id = $1
       ORDER BY weekday, start_minute`,
      [req.user.id]
    );
    
    res.json({ patterns: result.rows });
  } catch (err) {
    console.error('Error fetching recurring patterns:', err);
    res.status(500).json({ error: 'Failed to fetch recurring patterns' });
  }
});

// Save recurring patterns (weekly schedule)
app.post('/api/availability/recurring', auth, async (req, res) => {
  try {
    const { patterns } = req.body; // Array of { weekday, start_minute, end_minute }
    
    if (!Array.isArray(patterns)) {
      return res.status(400).json({ error: 'Invalid request: patterns must be an array' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Delete all existing recurring patterns for this user
      await client.query(
        'DELETE FROM availability WHERE user_id = $1',
        [req.user.id]
      );

      // Insert new patterns
      for (const pattern of patterns) {
        const { weekday, start_minute, end_minute } = pattern;
        
        if (weekday === undefined || start_minute === undefined || end_minute === undefined) {
          throw new Error('Invalid pattern format');
        }

        await client.query(
          `INSERT INTO availability (user_id, weekday, start_minute, end_minute)
           VALUES ($1, $2, $3, $4)`,
          [req.user.id, weekday, start_minute, end_minute]
        );
      }

      await client.query('COMMIT');
      res.json({ message: 'Recurring pattern saved successfully' });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Error saving recurring pattern:', err);
    res.status(500).json({ error: 'Failed to save recurring pattern' });
  }
});

const PORT = process.env.PORT || 4008;
app.listen(PORT, () => {
  console.log(`Availability service listening on port ${PORT}`);
});
