import React, { useState } from 'react';
import { api } from '../api';

// Types and interfaces
interface MuteRequest {
    session_id: number;
    user_id: number;
}

interface EndSessionRequest {
    session_id: number;
}

// Main component
export default function Moderator(): JSX.Element {
    // State
    const [sessionId, setSessionId] = useState('');
    const [userId, setUserId] = useState('');
    
    // Event handlers
    const handleMute = async () => {
        try {
            const request: MuteRequest = {
                session_id: Number(sessionId),
                user_id: Number(userId)
            };
            
            await api('/admin/moderate/mute', {
                method: 'POST',
                body: JSON.stringify(request)
            });
        } catch (error) {
            console.error('Failed to mute user:', error);
        }
    };
    
    const handleEndSession = async () => {
        try {
            const request: EndSessionRequest = {
                session_id: Number(sessionId)
            };
            
            await api('/admin/moderate/end', {
                method: 'POST',
                body: JSON.stringify(request)
            });
        } catch (error) {
            console.error('Failed to end session:', error);
        }
    };

    // Styles
    const buttonGroupStyle = {
        marginLeft: 8
    };
    
    const auditMessageStyle = {
        opacity: 0.7
    };

    return (
        <div className='card'>
            <h3>Moderator Console</h3>
            
            <label>Session ID</label>
            <input
                value={sessionId}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => 
                    setSessionId(e.target.value)
                }
            />
            
            <label>User ID</label>
            <input
                value={userId}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => 
                    setUserId(e.target.value)
                }
            />
            
            <p>
                <button 
                    className='btn'
                    onClick={handleMute}
                >
                    Mute
                </button>
                
                <button 
                    className='btn'
                    style={buttonGroupStyle}
                    onClick={handleEndSession}
                >
                    End
                </button>
            </p>
            
            <p style={auditMessageStyle}>
                Actions logged to audit log.
            </p>
        </div>
    );
}