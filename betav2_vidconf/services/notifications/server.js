import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import cron from 'node-cron';
import nodemailer from 'nodemailer';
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

let transporter = null;
if (process.env.SMTP_HOST) {
    transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: false,
        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS
        }
    });
}

async function send(to, subject, text) {
    if (transporter) {
        await transporter.sendMail({
            from: process.env.SMTP_FROM || 'no-reply@intergen',
            to,
            subject,
            text
        });
    } else {
        console.log('[EMAIL]', to, subject, text);
    }
}

async function tick() {
    const r = await pool.query(`
        SELECT 
            s.id,
            s.scheduled_at,
            u1.email senior_email,
            u2.email volunteer_email 
        FROM sessions s 
        JOIN users u1 ON u1.id = s.senior_id 
        JOIN users u2 ON u2.id = s.volunteer_id 
        WHERE s.state = 'scheduled' 
        AND s.scheduled_at IS NOT NULL 
        AND (s.scheduled_at - NOW()) BETWEEN INTERVAL '14 minutes' AND INTERVAL '31 minutes'
    `);

    for (const x of r.rows) {
        const txt = 'Reminder: Session #' + x.id + ' starts at ' + new Date(x.scheduled_at).toISOString();
        await send(x.senior_email, 'Session reminder', txt);
        await send(x.volunteer_email, 'Session reminder', txt);
    }
}

cron.schedule('*/1 * * * *', tick);

// API endpoint to send notifications
app.post('/api/notifications/send', async (req, res) => {
    try {
        const { userId, type, message, sessionId } = req.body;
        
        if (!userId || !message) {
            return res.status(400).json({ error: 'userId and message required' });
        }

        // Get user email
        const userResult = await pool.query('SELECT email FROM users WHERE id = $1', [userId]);
        
        if (userResult.rows.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        const email = userResult.rows[0].email;
        const subject = type === 'booking_confirmed' ? 'Call Booking Confirmed' : 'Notification';
        
        await send(email, subject, message);
        
        res.json({ message: 'Notification sent successfully' });
    } catch (err) {
        console.error('Error sending notification:', err);
        res.status(500).json({ error: 'Failed to send notification' });
    }
});

app.get('/healthz', (_, res) => res.send('ok'));

const port = process.env.PORT || 4006;
app.listen(port, () => console.log('notifications-service on', port));
