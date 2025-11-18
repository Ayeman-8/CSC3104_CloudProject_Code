import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import pg from 'pg';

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

// Auto-provision a profile row if it doesn't exist
async function ensureProfile(userId) {
  await pool.query(
    `INSERT INTO profiles (user_id, name, consent_given, interests, languages)
      VALUES ($1, NULL, FALSE, ARRAY[]::TEXT[], ARRAY[]::TEXT[])
      ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );
}

app.get('/api/profile/me', auth, async (req, res) => {
  try {
    await ensureProfile(req.user.id);
    
    // Get user basic info
    const userResult = await pool.query(
      'SELECT email, role FROM users WHERE id=$1',
      [req.user.id]
    );
    
    // Get profile info with bio from bio column
    const profileResult = await pool.query(
      `SELECT user_id, name, dob, locale, languages, interests, bio, consent_given 
       FROM profiles WHERE user_id=$1`,
      [req.user.id]
    );
    
    return res.json({
      email: userResult.rows[0].email,
      role: userResult.rows[0].role,
      profile: profileResult.rows[0]
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

app.get('/api/profile/:id(\\d+)', auth, async (req, res) => {
  try {
    const userId = Number(req.params.id);
    
    // Get user basic info
    const userResult = await pool.query(
      'SELECT email, role FROM users WHERE id=$1',
      [userId]
    );
    
    if (userResult.rowCount === 0) {
      return res.status(404).json({ error: 'user not found' });
    }
    
    // Ensure profile exists
    await ensureProfile(userId);
    
    // Get profile info with bio from bio column
    const profileResult = await pool.query(
      `SELECT user_id, name, dob, locale, languages, interests, bio, consent_given 
       FROM profiles WHERE user_id=$1`,
      [userId]
    );
    
    return res.json({
      email: userResult.rows[0].email,
      role: userResult.rows[0].role,
      profile: profileResult.rows[0]
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

app.put('/api/profile/:id(\\d+)', auth, async (req, res) => {
  try {
    const userId = Number(req.params.id);
    
    // Verify user is updating their own profile or is admin
    if (req.user.id !== userId && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'forbidden' });
    }
    
    const { name, dob, languages, interests, bio } = req.body;
    
    await ensureProfile(userId);
    
    // Update profile with bio in dedicated bio column
    const r = await pool.query(
      `UPDATE profiles 
       SET name=$1, dob=$2, languages=$3, interests=$4, bio=$5
       WHERE user_id=$6 
       RETURNING user_id, name, dob, languages, interests, bio, consent_given`,
      [name || null, dob || null, languages || [], interests || [], bio || null, userId]
    );
    
    return res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

app.put('/api/profile/consent', auth, async (req, res) => {
  try {
    const { consent } = req.body || {};
    const r = await pool.query('UPDATE profiles SET consent_given=$1 WHERE user_id=$2 RETURNING user_id, name, consent_given, interests', [!!consent, req.user.id]);
    return res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

app.put('/api/profile/name', auth, async (req, res) => {
  try {
    const { name } = req.body || {};
    const r = await pool.query('UPDATE profiles SET name=$1 WHERE user_id=$2 RETURNING user_id, name, consent_given, interests', [name || null, req.user.id]);
    return res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server error' });
  }
});

const port = process.env.PORT || 4002;
app.listen(port, () => console.log('profile-service on', port));
