import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import pg from 'pg';
import crypto from 'crypto';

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
const REFRESH_SECRET = process.env.REFRESH_SECRET || 'changeme';

const at = (payload) => jwt.sign(payload, JWT_SECRET, { expiresIn: '15m' });
const rt = (payload) => jwt.sign(payload, REFRESH_SECRET, { expiresIn: '7d' });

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

async function storeRefresh(userId, token) {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    
    await pool.query(
        'INSERT INTO refresh_tokens(user_id, token_hash, expires_at) VALUES($1, $2, $3)',
        [userId, tokenHash, expiresAt]
    );
}

async function verifyRefresh(uid, t) {
    const h = crypto.createHash('sha256').update(t).digest('hex');
    const r = await pool.query(
        'SELECT 1 FROM refresh_tokens WHERE user_id=$1 AND token_hash=$2 AND revoked=false AND expires_at>NOW()',
        [uid, h]
    );
    return r.rowCount > 0;
}

app.post('/api/auth/register', async (req, res) => {
    try {
        const {
            email,
            password,
            role = 'senior',
            consent = false,
            name = null
        } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                error: 'email and password required'
            });
        }

        const hash = await bcrypt.hash(password, 10);
        const u = await pool.query(
            'INSERT INTO users(email,password_hash,role) VALUES($1,$2,$3) RETURNING id,email,role',
            [email, hash, role]
        );

        await pool.query(
            `INSERT INTO profiles(user_id,name,consent_given) 
             VALUES($1,$2,$3) 
             ON CONFLICT (user_id) 
             DO UPDATE SET name=EXCLUDED.name, consent_given=EXCLUDED.consent_given`,
            [u.rows[0].id, name, !!consent]
        );

        if (role !== 'admin') {
            const link = 'https://example.com/interview/' + u.rows[0].id;
            await pool.query(
                'INSERT INTO applications(user_id,interview_link) VALUES($1,$2)',
                [u.rows[0].id, link]
            );
        }

        const A = at({ id: u.rows[0].id, email, role });
        const R = rt({ id: u.rows[0].id, email, role });
        await storeRefresh(u.rows[0].id, R);

        res.json({ access: A, refresh: R, user: u.rows[0] });
    } catch (e) {
        if (String(e).includes('unique')) {
            return res.status(409).json({ error: 'email exists' });
        }
        console.error(e);
        res.status(500).json({ error: 'server error' });
    }
});

app.post('/api/auth/login', async (req, res) => {
    const { email, password } = req.body;
    const r = await pool.query('SELECT * FROM users WHERE email=$1', [email]);

    if (r.rowCount === 0) {
        return res.status(401).json({ error: 'invalid credentials' });
    }

    const ok = await bcrypt.compare(password, r.rows[0].password_hash);
    if (!ok) {
        return res.status(401).json({ error: 'invalid credentials' });
    }

    const A = at({ id: r.rows[0].id, email: r.rows[0].email, role: r.rows[0].role });
    const R = rt({ id: r.rows[0].id, email: r.rows[0].email, role: r.rows[0].role });
    await storeRefresh(r.rows[0].id, R);

    res.json({
        access: A,
        refresh: R,
        user: {
            id: r.rows[0].id,
            email: r.rows[0].email,
            role: r.rows[0].role
        }
    });
});

app.post('/api/auth/refresh', async (req, res) => {
    const { refresh } = req.body;
    try {
        const p = jwt.verify(refresh, REFRESH_SECRET);
        const v = await verifyRefresh(p.id, refresh);
        
        if (!v) {
            return res.status(401).json({ error: 'invalid refresh' });
        }
        
        res.json({
            access: at({ id: p.id, email: p.email, role: p.role })
        });
    } catch {
        return res.status(401).json({ error: 'invalid refresh' });
    }
});

function admin(req, res, next) {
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
}

app.get('/api/auth/applications', admin, async (req, res) => {
    const r = await pool.query(`
        SELECT a.*, u.email, p.name 
        FROM applications a 
        JOIN users u ON u.id = a.user_id 
        LEFT JOIN profiles p ON p.user_id = u.id 
        ORDER BY a.created_at DESC
    `);
    res.json(r.rows);
});

app.get('/api/auth/application-status', auth, async (req, res) => {
    try {
        const r = await pool.query(
            'SELECT status FROM applications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1',
            [req.user.id]
        );
        
        if (r.rowCount === 0) {
            return res.json({ status: null, message: 'No application found' });
        }
        
        res.json({ status: r.rows[0].status });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'server error' });
    }
});

app.post('/api/auth/applications/:id/approve', admin, async (req, res) => {
    const r = await pool.query(
        "UPDATE applications SET status='approved', updated_at=NOW() WHERE id=$1 RETURNING *",
        [req.params.id]
    );
    res.json(r.rows[0]);
});

app.post('/api/auth/applications/:id/deny', admin, async (req, res) => {
    const r = await pool.query(
        "UPDATE applications SET status='denied', updated_at=NOW() WHERE id=$1 RETURNING *",
        [req.params.id]
    );
    res.json(r.rows[0]);
});

const port = process.env.PORT || 4001;
app.listen(port, () => console.log('auth-service on', port));
