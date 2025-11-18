import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import http from 'http';
import jwt from 'jsonwebtoken';
import { WebSocketServer } from 'ws';

const app = express();
app.use(cors());

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const JWT_SECRET = process.env.JWT_SECRET || 'changeme';
const rooms = new Map();

function parse(url) {
    const q = url.split('?')[1] || '';
    const o = {};
    q.split('&').forEach(p => {
        if (!p) return;
        const [k, v] = p.split('=');
        o[decodeURIComponent(k)] = decodeURIComponent(v || '');
    });
    return o;
}

server.on('upgrade', (req, socket, head) => {
    if (!req.url.startsWith('/ws/signaling')) return socket.destroy();
    
    const qs = parse(req.url);
    const token = qs['token'],
          sessionId = qs['sessionId'];
    
    if (!token || !sessionId) return socket.destroy();
    
    try {
        const p = jwt.verify(token, JWT_SECRET);
        if (p.scope !== 'join' || String(p.sid) !== String(sessionId)) return socket.destroy();
    } catch {
        return socket.destroy();
    }
    
    wss.handleUpgrade(req, socket, head, (ws) => {
        ws.sessionId = sessionId;
        let set = rooms.get(sessionId);
        
        if (!set) {
            set = new Set();
            rooms.set(sessionId, set);
        }
        
        set.add(ws);
        
        ws.on('message', (d) => {
            for (const c of set) {
                if (c !== ws && c.readyState === 1) {
                    c.send(d.toString());
                }
            }
        });
        
        ws.on('close', () => {
            set.delete(ws);
            if (set.size === 0) {
                rooms.delete(sessionId);
            }
        });
    });
});

const port = process.env.PORT || 4005;
server.listen(port, () => console.log('signaling-service on', port));
