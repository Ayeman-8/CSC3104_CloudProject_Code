import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import crypto from 'crypto';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { createClient } from 'redis';

const app = express();
app.use(cors());
app.use(express.json());

const upload = multer({ dest: '/tmp/uploads' });

const { Pool } = pg;
const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

// Redis subscriber for event-driven architecture
const redisSubscriber = createClient({
  socket: {
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT || 6379)
  }
});

redisSubscriber.on('error', (err) => console.error('Redis Subscriber Error:', err));
await redisSubscriber.connect();
console.log('Redis subscriber connected');

// Subscribe to session.requested events
await redisSubscriber.subscribe('session.requested', async (message) => {
  console.log('[EVENT] Received session.requested:', message);
  
  try {
    const { seniorId, volunteerId, scheduledTime, requestId } = JSON.parse(message);
    
    // Create session
    const code = crypto.randomBytes(4).toString('hex');
    const result = await pool.query(
      'INSERT INTO sessions(code, senior_id, volunteer_id, state, scheduled_at, origin) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',
      [code, seniorId, volunteerId, 'scheduled', new Date(scheduledTime), 'match']
    );
    
    console.log('[EVENT] Session created via event:', result.rows[0].id);
    
    // Publish session.created event (for other services that might need it)
    // Could use another Redis client for publishing here
    
  } catch (err) {
    console.error('[EVENT] Failed to create session from event:', err);
  }
});

const JWT_SECRET = process.env.JWT_SECRET || 'changeme';
const JOIN_TTL = Number(process.env.JOIN_TOKEN_TTL_MIN || 10); // minutes
const INTERNAL_KEY = process.env.INTERNAL_NOTIFY_KEY || '';
const PUBLIC_TURN_HOST = process.env.PUBLIC_TURN_HOST || ''; // e.g. 'localhost' or public IP

function auth(req, res, next) {
  // Allow internal service-to-service calls with internal key
  const internalKey = req.headers['x-internal-key'];
  console.log('[AUTH] Internal key received:', internalKey, 'Expected:', INTERNAL_KEY);
  
  if (internalKey && INTERNAL_KEY && internalKey === INTERNAL_KEY) {
    console.log('[AUTH] Internal key matched! Allowing request');
    req.user = { id: 0, role: 'internal' }; // Set a placeholder for internal calls
    return next();
  }
  
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!t) {
    console.log('[AUTH] No bearer token found');
    return res.status(401).json({ error: 'missing token' });
  }
  try {
    req.user = jwt.verify(t, JWT_SECRET);
    next();
  } catch {
    console.log('[AUTH] Invalid JWT token');
    return res.status(401).json({ error: 'invalid token' });
  }
}

const makeCode = () => crypto.randomBytes(4).toString('hex');

// Create session
app.post('/api/sessions', auth, async (req, res) => {
  const { partner_id, scheduled_at = null } = req.body || {};
  if (!partner_id) return res.status(400).json({ error: 'partner_id required' });

  const me = req.user;
  const senior_id = me.role === 'senior' ? me.id : Number(partner_id);
  const volunteer_id = me.role === 'volunteer' ? me.id : Number(partner_id);

  // Verify there is an active claim between these users
  try {
    const claim = await pool.query(
      'SELECT * FROM match_requests WHERE user_id = $1 AND claimed_by = $2 AND claimed_at > NOW() - INTERVAL \'1 hour\'',
      [senior_id, volunteer_id]
    );
    if (claim.rowCount === 0) {
      return res.status(400).json({ error: 'No active match claim found between these users' });
    }
  } catch (e) {
    console.error('Failed to verify match claim:', e);
    return res.status(500).json({ error: 'Failed to verify match claim' });
  }

  try {
    const r = await pool.query(
      'INSERT INTO sessions(code, senior_id, volunteer_id, state, scheduled_at, origin) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',
      [makeCode(), senior_id, volunteer_id, 'scheduled', scheduled_at ? new Date(scheduled_at) : new Date(), 'match']
    );

    // notify matching-service (websocket push)
    try {
      await fetch('http://matching-service:4003/api/matches/notify-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Internal-Key': INTERNAL_KEY },
        body: JSON.stringify({ session_id: r.rows[0].id, senior_id, volunteer_id }),
      });
    } catch (e) {
      console.error('notify-session failed', e?.message || e);
    }

    return res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

// Create interview session (admin only)
app.post('/api/sessions/interview', auth, async (req, res) => {
  const { senior_id } = req.body || {};
  
  // Check if user is admin
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'admin only' });
  }
  
  if (!senior_id) {
    return res.status(400).json({ error: 'senior_id required' });
  }

  try {
    const r = await pool.query(
      'INSERT INTO sessions(code, senior_id, volunteer_id, state, scheduled_at) VALUES($1,$2,$3,$4,$5) RETURNING *',
      [makeCode(), Number(senior_id), req.user.id, 'interview', new Date()]
    );
    
    // Notify matching-service to push WebSocket message to senior
    try {
      await fetch('http://matching-service:4003/api/matches/notify-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Internal-Key': INTERNAL_KEY },
        body: JSON.stringify({ session_id: r.rows[0].id, senior_id: Number(senior_id), volunteer_id: req.user.id }),
      });
    } catch (e) {
      console.error('notify-session failed', e?.message || e);
    }
    
    return res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

// Create session from booking (for availability bookings)
app.post('/api/sessions/create', auth, async (req, res) => {
  console.log('[POST /api/sessions/create] Request received!', req.body);
  const { seniorId, volunteerId, scheduledTime } = req.body || {};
  
  if (!seniorId || !volunteerId || !scheduledTime) {
    console.log('[POST /api/sessions/create] Missing required fields:', { seniorId, volunteerId, scheduledTime });
    return res.status(400).json({ error: 'seniorId, volunteerId, and scheduledTime required' });
  }
  console.log('[POST /api/sessions/create] Creating session with:', { seniorId, volunteerId, scheduledTime });

  // Get user roles to determine which is senior and which is volunteer
  let actualSeniorId, actualVolunteerId;
  
  try {
    const user1 = await pool.query('SELECT role FROM users WHERE id = $1', [Number(seniorId)]);
    const user2 = await pool.query('SELECT role FROM users WHERE id = $1', [Number(volunteerId)]);
    
    const user1Role = user1.rows[0]?.role;
    const user2Role = user2.rows[0]?.role;
    
    // Assign based on actual roles (handle bidirectional booking)
    if (user1Role === 'senior') {
      actualSeniorId = Number(seniorId);
      actualVolunteerId = Number(volunteerId);
    } else if (user2Role === 'senior') {
      actualSeniorId = Number(volunteerId);
      actualVolunteerId = Number(seniorId);
    } else {
      // If both are same role, just use the order provided
      actualSeniorId = Number(seniorId);
      actualVolunteerId = Number(volunteerId);
    }
  } catch (roleError) {
    console.error('Error fetching user roles:', roleError);
    // Fallback to original IDs if role lookup fails
    actualSeniorId = Number(seniorId);
    actualVolunteerId = Number(volunteerId);
  }

  try {
    const code = makeCode();
    const r = await pool.query(
      'INSERT INTO sessions(code, senior_id, volunteer_id, state, scheduled_at) VALUES($1,$2,$3,$4,$5) RETURNING *',
      [code, actualSeniorId, actualVolunteerId, 'scheduled', new Date(scheduledTime)]
    );
    
    console.log('[POST /api/sessions/create] Session created successfully:', r.rows[0].id);
    
    const responseData = { 
      sessionId: r.rows[0].id,
      sessionCode: r.rows[0].code,
      session: r.rows[0]
    };
    
    console.log('[POST /api/sessions/create] Sending response:', responseData);
    
    // Send response and explicitly end the connection
    res.status(200).json(responseData);
    res.end();
    return;
  } catch (e) {
    console.error('[POST /api/sessions/create] Error creating session:', e);
    return res.status(500).json({ error: 'Failed to create session: ' + e.message });
  }
});

// Get upcoming scheduled meetings (for Schedule page Upcoming Meetings tab)
app.get('/api/sessions/upcoming', auth, async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT s.*,
             sp.name as senior_name, sp.interests as senior_interests, sp.languages as senior_languages,
             vp.name as volunteer_name, vp.interests as volunteer_interests, vp.languages as volunteer_languages,
             u_senior.role as senior_role,
             u_volunteer.role as volunteer_role
      FROM sessions s
      LEFT JOIN profiles sp ON s.senior_id = sp.user_id
      LEFT JOIN profiles vp ON s.volunteer_id = vp.user_id
      LEFT JOIN users u_senior ON s.senior_id = u_senior.id
      LEFT JOIN users u_volunteer ON s.volunteer_id = u_volunteer.id
      WHERE (s.senior_id=$1 OR s.volunteer_id=$1)
        AND s.state = 'scheduled'
        AND s.scheduled_at >= NOW()
      ORDER BY s.scheduled_at ASC
    `, [req.user.id]);
    return res.json(r.rows);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

// Cancel a session
app.post('/api/sessions/:id(\\d+)/cancel', auth, async (req, res) => {
  const sessionId = Number(req.params.id);
  
  try {
    // Verify the session belongs to the user
    const sessionResult = await pool.query(
      `SELECT s.*, 
              sp.name as senior_name, 
              vp.name as volunteer_name
       FROM sessions s
       LEFT JOIN profiles sp ON s.senior_id = sp.user_id
       LEFT JOIN profiles vp ON s.volunteer_id = vp.user_id
       WHERE s.id=$1 AND (s.senior_id=$2 OR s.volunteer_id=$2)`,
      [sessionId, req.user.id]
    );
    
    if (sessionResult.rows.length === 0) {
      return res.status(404).json({ error: 'Session not found or access denied' });
    }
    
    const session = sessionResult.rows[0];
    
    // Determine who is cancelling and who to notify
    const otherUserId = session.senior_id === req.user.id ? session.volunteer_id : session.senior_id;
    const cancellerName = session.senior_id === req.user.id ? session.senior_name : session.volunteer_name;
    
    // Check if session was scheduled BEFORE updating state
    const wasScheduled = session.scheduled_at && session.state === 'scheduled';
    
    // Update session state to cancelled
    await pool.query(
      'UPDATE sessions SET state=$1 WHERE id=$2',
      ['cancelled', sessionId]
    );
    
    // If session was scheduled, free up the availability slot and notify other party
    if (wasScheduled) {
      const scheduledAtStr = session.scheduled_at.toISOString();
      const [datePart, timePart] = scheduledAtStr.includes('T') 
        ? scheduledAtStr.split('T') 
        : scheduledAtStr.split(' ');
      const dateStr = datePart.split('T')[0]; // Get just YYYY-MM-DD
      const timeStr = timePart.slice(0, 5); // Get just HH:MM
      
      // Update availability slot status back to available
      await pool.query(
        `UPDATE availability_slots 
         SET status='available', booked_by=NULL 
         WHERE date=$1 AND time_slot=$2 AND status='booked'`,
        [dateStr, timeStr + ':00']
      );
      
      // Notify the other party via matching service
      try {
        await fetch('http://matching-service:4003/api/matches/notify-meeting-cancelled', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-internal-key': process.env.INTERNAL_NOTIFY_KEY || 'default-internal-key'
          },
          body: JSON.stringify({
            user_id: otherUserId,
            canceller_name: cancellerName,
            date: dateStr,
            time_slot: timeStr,
            session_id: sessionId
          })
        });
      } catch (notifyError) {
        console.error('[POST /cancel] Failed to notify other party:', notifyError);
        // Continue even if notification fails
      }
    }
    
    return res.json({ success: true, message: 'Session cancelled successfully' });
    
  } catch (e) {
    console.error('[POST /cancel] Error:', e);
    return res.status(500).json({ error: 'Failed to cancel session' });
  }
});

// ORDER MATTERS
app.get('/api/sessions/mine', auth, async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT s.*,
             sp.name as senior_name,
             vp.name as volunteer_name
      FROM sessions s
      LEFT JOIN profiles sp ON s.senior_id = sp.user_id
      LEFT JOIN profiles vp ON s.volunteer_id = vp.user_id
      WHERE s.senior_id=$1 OR s.volunteer_id=$1 
      ORDER BY s.created_at DESC 
      LIMIT 20
    `, [req.user.id]);
    return res.json(r.rows);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

app.get('/api/sessions/:id(\\d+)', auth, async (req, res) => {
  const id = Number(req.params.id);
  try {
    const r = await pool.query('SELECT * FROM sessions WHERE id=$1', [id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'not found' });
    return res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

app.post('/api/sessions/:id(\\d+)/start', auth, async (req, res) => {
  const id = Number(req.params.id);
  try {
    const r = await pool.query("UPDATE sessions SET state='live' WHERE id=$1 RETURNING *", [id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'not found' });
    return res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

app.post('/api/sessions/:id(\\d+)/end', auth, async (req, res) => {
  const id = Number(req.params.id);
  try {
    // Check if user is a participant
    const checkSession = await pool.query('SELECT * FROM sessions WHERE id=$1', [id]);
    if (checkSession.rowCount === 0) return res.status(404).json({ error: 'not found' });
    
    const s = checkSession.rows[0];
    if (![s.senior_id, s.volunteer_id].includes(req.user.id) && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'not participant' });
    }
    
    const r = await pool.query("UPDATE sessions SET state='ended' WHERE id=$1 RETURNING *", [id]);
    return res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

app.post('/api/sessions/:id(\\d+)/join', auth, async (req, res) => {
  const id = Number(req.params.id);
  try {
    const r = await pool.query('SELECT * FROM sessions WHERE id=$1', [id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'not found' });
    const s = r.rows[0];
    
    // Allow admin to join interview sessions
    if (s.state === 'interview' && req.user.role === 'admin') {
      // Admin can join any interview session
    } else if (![s.senior_id, s.volunteer_id].includes(req.user.id)) {
      return res.status(403).json({ error: 'not participant' });
    }
    
    const token = jwt.sign({ sub: req.user.id, sid: s.id, scope: 'join' }, JWT_SECRET, {
      expiresIn: `${JOIN_TTL}m`,
    });
    
    // Get TURN servers
    const turn_servers = [{ urls: ['stun:stun.l.google.com:19302'] }];
    if (PUBLIC_TURN_HOST && process.env.TURN_SECRET) {
      turn_servers.push({
        urls: [
          `turn:${PUBLIC_TURN_HOST}:3478?transport=udp`,
          `turn:${PUBLIC_TURN_HOST}:3478?transport=tcp`,
        ],
        username: 'user',
        credential: process.env.TURN_SECRET,
      });
    }
    
    return res.json({ token, ttl_min: JOIN_TTL, turn_servers });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

app.post('/api/sessions/:id(\\d+)/joinToken', auth, async (req, res) => {
  const id = Number(req.params.id);
  try {
    const r = await pool.query('SELECT * FROM sessions WHERE id=$1', [id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'not found' });
    const s = r.rows[0];
    if (![s.senior_id, s.volunteer_id].includes(req.user.id)) {
      return res.status(403).json({ error: 'not participant' });
    }
    const token = jwt.sign({ sub: req.user.id, sid: s.id, scope: 'join' }, JWT_SECRET, {
      expiresIn: `${JOIN_TTL}m`,
    });
    return res.json({ token, ttl_min: JOIN_TTL });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

app.get('/api/config/ice', (req, res) => {
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302'] }];
  if (PUBLIC_TURN_HOST && process.env.TURN_SECRET) {
    iceServers.push({
      urls: [
        `turn:${PUBLIC_TURN_HOST}:3478?transport=udp`,
        `turn:${PUBLIC_TURN_HOST}:3478?transport=tcp`,
      ],
      username: 'user',
      credential: process.env.TURN_SECRET,
    });
  }
  return res.json({ iceServers });
});

app.post('/api/sessions/:id(\\d+)/upload', auth, upload.single('file'), async (req, res) => {
  try {
    const dir = '/app/uploads';
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    const dest = path.join(dir, `${req.params.id}-${Date.now()}-${req.file?.originalname || 'recording.webm'}`);
    fs.renameSync(req.file.path, dest);
    return res.json({ ok: true, path: dest });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

const port = process.env.PORT || 4004;
app.listen(port, () => console.log('session-service on', port));
