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
    password: process.env.DB_PASSWORD
});

const JWT_SECRET = process.env.JWT_SECRET || 'changeme';

const admin = (req, res, next) => {
    const h = req.headers.authorization || '';
    const t = h.startsWith('Bearer ') ? h.slice(7) : null;
    
    if (!t) {
        return res.status(401).json({ error: 'missing token' });
    }
    
    try {
        const u = jwt.verify(t, JWT_SECRET);
        if (u.role !== 'admin') {
            return res.status(403).json({ error: 'forbidden' });
        }
        req.user = u;
        next();
    } catch {
        return res.status(401).json({ error: 'invalid token' });
    }
};

app.post('/api/admin/moderate/mute', admin, async (req, res) => {
    const { session_id, user_id } = req.body;
    
    await pool.query(
        'INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1, $2, $3, $4, $5)',
        [req.user.id, 'mute', 'session', session_id, { user_id }]
    );
    
    res.json({ ok: true });
});

app.post('/api/admin/moderate/end', admin, async (req, res) => {
    const { session_id } = req.body;
    
    await pool.query(
        "UPDATE sessions SET state='ended' WHERE id=$1",
        [session_id]
    );
    
    await pool.query(
        'INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1, $2, $3, $4, $5)',
        [req.user.id, 'end_session', 'session', session_id, {}]
    );
    
    res.json({ ok: true });
});

const port = process.env.PORT || 4007;
app.listen(port, () => console.log('admin-service on', port));
