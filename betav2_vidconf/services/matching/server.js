import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import http from 'http';
import { WebSocketServer } from 'ws';

const app = express();
app.use(cors());
app.use(express.json());

const { Pool } = pg;
const pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD
});

const JWT_SECRET = process.env.JWT_SECRET || 'changeme';

const auth = (req, res, next) => {
    const h = req.headers.authorization || '';
    const t = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!t) return res.status(401).json({ error: 'missing token' });
    try {
        req.user = jwt.verify(t, JWT_SECRET);
        next();
    } catch {
        return res.status(401).json({ error: 'invalid token' });
    }
};

// Helper function to format date and time for notifications
function formatDateTimeForNotification(dateStr, timeStr) {
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    
    // Parse date (YYYY-MM-DD or ISO format)
    // Build a Date object representing the event time in Singapore timezone.
    // Input may be just a date (YYYY-MM-DD) and time (HH:MM(:SS)), so combine into an ISO string
    // and explicitly mark +08:00 (Singapore) to avoid ambiguity.
    let iso = '';
    if (dateStr.includes('T')) {
        // If full ISO provided, use it
        iso = dateStr;
        if (timeStr) {
            // If time is provided separately, append it (use the provided timezone if any)
            if (iso.includes('T')) iso = `${dateStr.split('T')[0]}T${timeStr}`;
        }
    } else {
        // Compose ISO with Singapore offset
        const timeOnly = timeStr.includes(':') ? timeStr.split('.')[0] : timeStr;
        iso = `${dateStr}T${timeOnly}:00+08:00`;
    }

    const dt = new Date(iso);
    // Format date/time string in Singapore timezone explicitly
    const options = {
        day: '2-digit', month: '2-digit', year: '2-digit', weekday: 'long',
        hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Singapore'
    };
    const formatted = new Intl.DateTimeFormat('en-GB', options).format(dt);
    // formatted example: "17/11/25, Monday, 09:00"
    // Map to desired format: "DD/MM/YY, DayOfWeek at HH:MM"
    // Split weekday out
    const parts = formatted.split(',').map(p => p.trim());
    const datePart = parts[0];
    const dayOfWeekPart = parts.length > 1 ? parts[1] : '';
    const timePart = parts.length > 2 ? parts[2] : '';

    return `${datePart}, ${dayOfWeekPart} at ${timePart}`;
}

// --- WebSocket hub ---
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const sockets = new Map(); // id -> ws
const byRole = {
    senior: new Set(),
    volunteer: new Set(),
    admin: new Set()
};

server.on('upgrade', (req, socket, head) => {
    const { url = '' } = req;
    if (!url.startsWith('/ws/matching')) return;
    
    const q = Object.fromEntries(
        (url.split('?')[1] || '').split('&')
            .map(kv => kv.split('=').map(decodeURIComponent))
            .filter(x => x.length === 2)
    );
    
    const token = q.token || '';
    let user = null;
    
    try {
        user = jwt.verify(token, JWT_SECRET);
    } catch (e) {
        socket.destroy();
        return;
    }
    
    wss.handleUpgrade(req, socket, head, (ws) => {
        ws.user = user;
        sockets.set(user.id, ws);
        (byRole[user.role] || new Set()).add(user.id);
        
        ws.on('close', () => {
            sockets.delete(user.id);
            (byRole[user.role] || new Set()).delete(user.id);
        });
        
        ws.send(JSON.stringify({
            type: 'hello',
            user: { id: user.id, role: user.role }
        }));
    });
});

function pushTo(id, payload) {
    const ws = sockets.get(id);
    if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify(payload));
    }
}

function pushRole(role, payload) {
    for (const id of (byRole[role] || new Set())) {
        pushTo(id, payload);
    }
}

// Seniors enqueue (requires consent)
app.post('/api/matches/request', auth, async (req, res) => {
    if (req.user.role !== 'senior') {
        return res.status(403).json({ error: 'seniors only' });
    }
    
    const prof = await pool.query(
        'SELECT interests, consent_given FROM profiles WHERE user_id=$1',
        [req.user.id]
    );
    
    const ints = prof.rows[0]?.interests || [];
    const consent = !!prof.rows[0]?.consent_given;
    
    if (!consent) {
        return res.status(400).json({
            error: 'Please give consent in My Schedule before joining the queue.'
        });
    }
    
    const r = await pool.query(
        'INSERT INTO match_requests(user_id,interests) VALUES($1,$2) RETURNING *',
        [req.user.id, ints]
    );
    
    pushRole('volunteer', { type: 'queue_update' });
    res.json(r.rows[0]);
});

// Helper function: Calculate hybrid match score
function calculateMatchScore(seniorProfile, volunteerProfile, waitTimeMinutes) {
    const seniorInterests = new Set(seniorProfile.interests || []);
    const volunteerInterests = new Set(volunteerProfile.interests || []);
    const seniorLanguages = seniorProfile.languages || [];
    const volunteerLanguages = volunteerProfile.languages || [];
    
    // 1. Common interests count (primary factor)
    const commonInterests = [...seniorInterests].filter(i => volunteerInterests.has(i));
    const commonCount = commonInterests.length;
    
    // 2. Jaccard similarity (secondary factor)
    const union = new Set([...seniorInterests, ...volunteerInterests]);
    const jaccardScore = union.size > 0 ? commonCount / union.size : 0;
    
    // 3. Language match bonus
    const hasCommonLanguage = seniorLanguages.some(l => volunteerLanguages.includes(l));
    const languageBonus = hasCommonLanguage ? 0.5 : 0;
    
    // 4. Wait time factor (fairness - prioritize seniors who waited longer)
    // Add 0.1 per 5 minutes waited (max bonus: 1.0 after 50 minutes)
    const waitBonus = Math.min(1.0, (waitTimeMinutes / 5) * 0.1);
    
    // Combined score (weighted)
    const finalScore = (commonCount * 2.0) + (jaccardScore * 5.0) + languageBonus + waitBonus;
    
    // Calculate match percentage (0-100%) - more generous formula
    // Base the max on actual common interests potential, not theoretical max
    let matchPercentage = 0;
    
    if (commonCount > 0 || hasCommonLanguage) {
        // Interest match contribution (0-70%)
        const maxInterestScore = Math.max(seniorInterests.size, volunteerInterests.size) * 0.7;
        const interestPercentage = maxInterestScore > 0 
            ? (commonCount / Math.max(seniorInterests.size, volunteerInterests.size)) * 70 
            : 0;
        
        // Jaccard quality bonus (0-20%)
        const jaccardPercentage = jaccardScore * 20;
        
        // Language bonus (0-10%)
        const languagePercentage = hasCommonLanguage ? 10 : 0;
        
        matchPercentage = Math.round(Math.min(100, interestPercentage + jaccardPercentage + languagePercentage));
    } else {
        // No common ground
        matchPercentage = 0;
    }
    
    return {
        score: finalScore,
        matchPercentage: matchPercentage,
        commonInterests: commonInterests,
        commonInterestsCount: commonCount,
        jaccardScore: jaccardScore,
        hasCommonLanguage: hasCommonLanguage,
        waitBonus: waitBonus
    };
}

// Volunteers claim (smart matching)
app.post('/api/matches/claim', auth, async (req, res) => {
    if (req.user.role !== 'volunteer' && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'volunteers only' });
    }
    
    // Get volunteer's profile
    const vProfile = await pool.query(
        'SELECT interests, languages FROM profiles WHERE user_id=$1',
        [req.user.id]
    );
    const volunteerProfile = vProfile.rows[0] || { interests: [], languages: [] };
    
    const c = await pool.connect();
    try {
        await c.query('BEGIN');
        
        // First, lock pending match requests
        const r = await c.query(`
            SELECT mr.id, mr.user_id, mr.created_at,
                   EXTRACT(EPOCH FROM (NOW() - mr.created_at))/60 as wait_minutes
            FROM match_requests mr 
            WHERE mr.claimed_by IS NULL 
            ORDER BY mr.created_at ASC 
            LIMIT 50 
            FOR UPDATE OF mr SKIP LOCKED
        `);
        
        if (r.rowCount === 0) {
            await c.query('COMMIT');
            return res.status(404).json({ error: 'no pending requests' });
        }
        
        // Then get profile data for those seniors
        const userIds = r.rows.map(row => row.user_id);
        const profiles = await c.query(`
            SELECT user_id, name, interests, languages 
            FROM profiles 
            WHERE user_id = ANY($1)
        `, [userIds]);
        
        // Merge the data
        const profileMap = new Map(profiles.rows.map(p => [p.user_id, p]));
        const seniorsWithProfiles = r.rows.map(senior => ({
            ...senior,
            name: profileMap.get(senior.user_id)?.name,
            interests: profileMap.get(senior.user_id)?.interests || [],
            languages: profileMap.get(senior.user_id)?.languages || []
        }));
        
        // Calculate match scores for all pending seniors
        const scoredMatches = seniorsWithProfiles.map(senior => {
            const matchData = calculateMatchScore(
                { interests: senior.interests, languages: senior.languages },
                volunteerProfile,
                senior.wait_minutes || 0
            );
            return {
                ...senior,
                ...matchData
            };
        });
        
        // Filter: only consider matches with score > 1.5 (minimum threshold)
        const qualityMatches = scoredMatches.filter(m => m.score > 1.5);
        
        if (qualityMatches.length === 0) {
            // If no quality matches, fall back to best available
            scoredMatches.sort((a, b) => b.score - a.score);
            const chosen = scoredMatches[0];
            
            const up = await c.query(
                'UPDATE match_requests SET claimed_by=$1, claimed_at=NOW() WHERE id=$2 AND claimed_by IS NULL RETURNING *',
                [req.user.id, chosen.id]
            );
            
            await c.query('COMMIT');
            
            if (up.rowCount === 0) {
                return res.status(404).json({ error: 'request already claimed' });
            }
            
            pushTo(up.rows[0].user_id, {
                type: 'claimed',
                request_id: up.rows[0].id,
                claimed_by: req.user.id
            });
            
            pushRole('volunteer', { type: 'queue_update' });
            
            return res.json({
                ...up.rows[0],
                matchPercentage: chosen.matchPercentage,
                commonInterests: chosen.commonInterests,
                matchScore: chosen.score
            });
        }
        
        // Sort quality matches by score (highest first)
        qualityMatches.sort((a, b) => b.score - a.score);
        
        // Weighted random selection from top 5 matches (favor higher scores)
        const topMatches = qualityMatches.slice(0, 5);
        const weights = topMatches.map(m => Math.exp(m.score));
        const totalWeight = weights.reduce((a, b) => a + b, 0);
        
        let random = Math.random() * totalWeight;
        let chosenIndex = 0;
        
        for (let i = 0; i < weights.length; i++) {
            random -= weights[i];
            if (random <= 0) {
                chosenIndex = i;
                break;
            }
        }
        
        const chosen = topMatches[chosenIndex];
        
        const up = await c.query(
            'UPDATE match_requests SET claimed_by=$1, claimed_at=NOW() WHERE id=$2 AND claimed_by IS NULL RETURNING *',
            [req.user.id, chosen.id]
        );
        
        await c.query('COMMIT');
        
        if (up.rowCount === 0) {
            return res.status(404).json({ error: 'request already claimed' });
        }
        
        pushTo(up.rows[0].user_id, {
            type: 'claimed',
            request_id: up.rows[0].id,
            claimed_by: req.user.id
        });
        
        pushRole('volunteer', { type: 'queue_update' });
        
        res.json({
            ...up.rows[0],
            matchPercentage: chosen.matchPercentage,
            commonInterests: chosen.commonInterests,
            matchScore: chosen.score
        });
    } catch (e) {
        await c.query('ROLLBACK');
        console.error(e);
        res.status(500).json({ error: 'server error' });
    } finally {
        c.release();
    }
});

// Volunteers: list queue with match scores
app.get('/api/matches/pending', auth, async (req, res) => {
    if (req.user.role !== 'volunteer' && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'volunteers only' });
    }
    
    // Get volunteer's profile
    const vProfile = await pool.query(
        'SELECT interests, languages FROM profiles WHERE user_id=$1',
        [req.user.id]
    );
    const volunteerProfile = vProfile.rows[0] || { interests: [], languages: [] };
    
    const lim = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    const r = await pool.query(`
        SELECT mr.id, mr.user_id, mr.created_at, 
               p.name, p.interests, p.languages,
               EXTRACT(EPOCH FROM (NOW() - mr.created_at))/60 as wait_minutes
        FROM match_requests mr 
        LEFT JOIN profiles p ON p.user_id = mr.user_id
        WHERE mr.claimed_by IS NULL 
        ORDER BY mr.created_at ASC 
        LIMIT $1
    `, [lim]);
    
    // Calculate match scores for each senior
    const scoredSeniors = r.rows.map(senior => {
        const matchData = calculateMatchScore(
            { interests: senior.interests, languages: senior.languages },
            volunteerProfile,
            senior.wait_minutes || 0
        );
        return {
            id: senior.id,
            user_id: senior.user_id,
            name: senior.name,
            interests: senior.interests,
            created_at: senior.created_at,
            matchPercentage: matchData.matchPercentage,
            commonInterests: matchData.commonInterests,
            matchScore: matchData.score,
            hasCommonLanguage: matchData.hasCommonLanguage
        };
    });
    
    // Sort by match score (highest first)
    scoredSeniors.sort((a, b) => b.matchScore - a.matchScore);
    
    res.json(scoredSeniors);
});

// Volunteers: claim specific
app.post('/api/matches/claim/:id', auth, async (req, res) => {
    if (req.user.role !== 'volunteer' && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'volunteers only' });
    }
    
    const id = Number(req.params.id);
    const r = await pool.query(`
        UPDATE match_requests 
        SET claimed_by=$1, claimed_at=NOW() 
        WHERE id=$2 AND claimed_by IS NULL 
        RETURNING *
    `, [req.user.id, id]);
    
    if (r.rowCount === 0) {
        return res.status(409).json({ error: 'already claimed or not found' });
    }
    
    pushTo(r.rows[0].user_id, {
        type: 'claimed',
        request_id: r.rows[0].id,
        claimed_by: req.user.id
    });
    
    pushRole('volunteer', { type: 'queue_update' });
    res.json(r.rows[0]);
});

// Senior: poll fallback
app.get('/api/matches/my-request', auth, async (req, res) => {
    const r = await pool.query(`
        SELECT * FROM match_requests 
        WHERE user_id = $1 
        AND (
            claimed_by IS NULL 
            OR (
                claimed_at > NOW() - INTERVAL '1 hour'
                AND claimed_by IS NOT NULL
            )
        )
        ORDER BY id DESC 
        LIMIT 1
    `, [req.user.id]);
    
    if (r.rowCount === 0) {
        return res.status(404).json({ error: 'no request' });
    }
    
    res.json(r.rows[0]);
});

// Note: Suggest overlap endpoint was removed — UI no longer calls it.

// INTERNAL: session created notifier (from session-service)
const INTERNAL_KEY = process.env.INTERNAL_NOTIFY_KEY || '';
app.post('/api/matches/notify-session', async (req,res)=>{
  const key=req.headers['x-internal-key']; if(!key || key!==INTERNAL_KEY) return res.status(403).json({error:'forbidden'});
  const { session_id, senior_id, volunteer_id } = req.body||{};
  if(!session_id || !senior_id || !volunteer_id) return res.status(400).json({error:'missing fields'});
  // Push to both participants
  pushTo(Number(senior_id),{type:'session_ready', session_id});
  pushTo(Number(volunteer_id),{type:'session_ready', session_id});
  return res.json({ok:true});
});

// Notify user of meeting request received
app.post('/api/matches/notify-meeting-request', async (req,res)=>{
  const key=req.headers['x-internal-key']; if(!key || key!==INTERNAL_KEY) return res.status(403).json({error:'forbidden'});
  const { user_id, requester_name, request_id, date, time_slot } = req.body||{};
  if(!user_id || !requester_name || !request_id) return res.status(400).json({error:'missing fields'});
  pushTo(Number(user_id),{
    type:'meeting_request_received', 
    request_id,
    requester_name,
    date,
    time_slot,
    message: `${requester_name} wants to meet on ${date} at ${time_slot}`
  });
  return res.json({ok:true});
});

// Notify user that their meeting request was accepted
app.post('/api/matches/notify-meeting-accepted', async (req,res)=>{
  const key=req.headers['x-internal-key']; if(!key || key!==INTERNAL_KEY) return res.status(403).json({error:'forbidden'});
  const { user_id, owner_name, session_id, date, time_slot } = req.body||{};
  if(!user_id || !owner_name) return res.status(400).json({error:'missing fields'});
  const formattedDateTime = formatDateTimeForNotification(date, time_slot);
  const message = `${owner_name} accepted your meeting request for ${formattedDateTime}!`;
  
  // Save notification to database for persistence
  try {
    await pool.query(
      `INSERT INTO notifications (user_id, type, message, related_session_id, is_read)
       VALUES ($1, $2, $3, $4, FALSE)`,
      [user_id, 'meeting_request_accepted', message, session_id || null]
    );
  } catch (dbErr) {
    console.error('Failed to save accepted notification to database:', dbErr);
  }
  
  // Also send via WebSocket for real-time notification
  pushTo(Number(user_id),{
    type:'meeting_request_accepted', 
    owner_name,
    session_id,
    date,
    time_slot,
    message
  });
  return res.json({ok:true});
});

// Notify user that their meeting request was rejected
app.post('/api/matches/notify-meeting-rejected', async (req,res)=>{
  const key=req.headers['x-internal-key']; if(!key || key!==INTERNAL_KEY) return res.status(403).json({error:'forbidden'});
  const { user_id, owner_name, date, time_slot } = req.body||{};
  if(!user_id || !owner_name) return res.status(400).json({error:'missing fields'});
  const formattedDateTime = formatDateTimeForNotification(date, time_slot);
  const message = `${owner_name} declined your meeting request for ${formattedDateTime}`;
  
  // Save notification to database for persistence
  try {
    await pool.query(
      `INSERT INTO notifications (user_id, type, message, is_read)
       VALUES ($1, $2, $3, FALSE)`,
      [user_id, 'meeting_request_rejected', message]
    );
  } catch (dbErr) {
    console.error('Failed to save rejected notification to database:', dbErr);
  }
  
  // Also send via WebSocket for real-time notification
  pushTo(Number(user_id),{
    type:'meeting_request_rejected', 
    owner_name,
    date,
    time_slot,
    message
  });
  return res.json({ok:true});
});

// Notify user that a meeting was cancelled
app.post('/api/matches/notify-meeting-cancelled', async (req,res)=>{
  const key=req.headers['x-internal-key']; if(!key || key!==INTERNAL_KEY) return res.status(403).json({error:'forbidden'});
  const { user_id, canceller_name, date, time_slot, session_id } = req.body||{};
  if(!user_id || !canceller_name) return res.status(400).json({error:'missing fields'});
  const formattedDateTime = formatDateTimeForNotification(date, time_slot);
  const message = `${canceller_name} cancelled the meeting scheduled for ${formattedDateTime}`;
  
  // Save to database for persistence
  try {
    await pool.query(
      `INSERT INTO notifications (user_id, type, message, related_session_id, is_read)
       VALUES ($1, $2, $3, $4, FALSE)`,
      [user_id, 'meeting_cancelled', message, session_id || null]
    );
  } catch (err) {
    console.error('Failed to save notification to database:', err);
  }
  
  // Send via WebSocket if user is online
  pushTo(Number(user_id),{
    type:'meeting_cancelled', 
    canceller_name,
    date,
    time_slot,
    message
  });
  return res.json({ok:true});
});

// Get unread notifications for a user
app.get('/api/matches/notifications/unread', auth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, type, message, related_session_id, related_meeting_request_id, created_at
             FROM notifications 
             WHERE user_id = $1 AND is_read = FALSE
             ORDER BY created_at DESC`,
            [req.user.id]
        );
        
        res.json({ notifications: result.rows });
    } catch (err) {
        console.error('Error fetching notifications:', err);
        res.status(500).json({ error: 'Failed to fetch notifications' });
    }
});

// Mark notifications as read
app.post('/api/matches/notifications/mark-read', auth, async (req, res) => {
    try {
        const { notificationIds } = req.body;
        if (!notificationIds || !Array.isArray(notificationIds)) {
            return res.status(400).json({ error: 'notificationIds array required' });
        }
        
        await pool.query(
            `UPDATE notifications 
             SET is_read = TRUE 
             WHERE id = ANY($1) AND user_id = $2`,
            [notificationIds, req.user.id]
        );
        
        res.json({ success: true });
    } catch (err) {
        console.error('Error marking notifications as read:', err);
        res.status(500).json({ error: 'Failed to mark notifications as read' });
    }
});

// Seniors exit queue
app.post('/api/matches/exit-queue', auth, async (req, res) => {
    if (req.user.role !== 'senior' && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'seniors only' });
    }

    try {
        // Delete the most recent unclaimed request for this user
        const r = await pool.query(`
            DELETE FROM match_requests 
            WHERE user_id = $1 
            AND claimed_by IS NULL 
            RETURNING *
        `, [req.user.id]);

        if (r.rowCount === 0) {
            return res.status(404).json({ error: 'no pending request found' });
        }

        // Notify volunteers about queue update
        pushRole('volunteer', { type: 'queue_update' });
        res.json({ success: true });
    } catch (e) {
        console.error('Error exiting queue:', e);
        res.status(500).json({ error: 'server error' });
    }
});

const port=process.env.PORT||4003; server.listen(port,()=>console.log('matching-service on',port));
