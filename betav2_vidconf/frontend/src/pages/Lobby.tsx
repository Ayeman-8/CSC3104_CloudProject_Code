import React, { useEffect, useState, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api';

interface Session {
    id: string;
    scheduled_at: string;
    state?: string;
}

export default function Lobby(): JSX.Element {
    // Hooks
    const { id } = useParams<{ id: string }>();
    const [session, setSession] = useState<Session | null>(null);
    const [localStream, setLocalStream] = useState<MediaStream | null>(null);
    const [error, setError] = useState<string | null>(null);
    const localVideoRef = useRef<HTMLVideoElement>(null);
    const navigate = useNavigate();

    // Fetch session data
    useEffect(() => {
        const fetchSession = async () => {
            if (!id) return;
            try {
                const sessionData = await api(`/sessions/${id}`) as any;
                setSession(sessionData);
            } catch (error) {
                console.error('Failed to fetch session:', error);
            }
        };

        fetchSession();
    }, [id]);

    // Initialize camera/microphone preview
    useEffect(() => {
        const initMedia = async () => {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    video: true,
                    audio: true
                });
                setLocalStream(stream);
                if (localVideoRef.current) {
                    localVideoRef.current.srcObject = stream;
                }
            } catch (err) {
                setError('Failed to access camera/microphone');
                console.error(err);
            }
        };

        initMedia();

        return () => {
            if (localStream) {
                localStream.getTracks().forEach(track => track.stop());
            }
        };
    }, []);

    // Keep video element synced with stream
    useEffect(() => {
        if (localStream && localVideoRef.current) {
            localVideoRef.current.srcObject = localStream;
        }
    }, [localStream]);

    // Determine if this is an interview session
    const isInterview = session && (session as any).state === 'interview';

    const handleJoinCall = () => {
        // Set a flag in sessionStorage to auto-join
        sessionStorage.setItem('autoJoin', 'true');
        navigate(isInterview ? `/interview/${id}` : `/call/${id}`);
    };

    // Styles
    const containerStyle = {
        maxWidth: 800,
        margin: '0 auto',
        padding: '20px'
    };

    const videoContainerStyle = {
        display: 'flex',
        justifyContent: 'center',
        marginTop: '20px',
        marginBottom: '20px'
    };

    const videoWrapperStyle = {
        position: 'relative' as const,
        width: '100%',
        maxWidth: '640px',
        aspectRatio: '16/9',
        backgroundColor: '#000',
        borderRadius: '8px',
        overflow: 'hidden'
    };

    const videoStyle = {
        width: '100%',
        height: '100%',
        objectFit: 'cover' as const
    };

    const buttonContainerStyle = {
        display: 'flex',
        justifyContent: 'center',
        marginTop: '16px'
    };

    return (
        <div style={containerStyle}>
            <div className='card'>
                <h3>{isInterview ? 'Interview Lobby' : 'Session Lobby'}</h3>
                
                <p>Session ID: {id}</p>
                
                {session && (
                    <p>
                        Starts at: {new Date(session.scheduled_at).toLocaleString('en-US', { timeZone: 'Asia/Singapore' })}
                    </p>
                )}

                {error && (
                    <div style={{ color: '#c0342b', marginBottom: '16px' }}>
                        {error}
                    </div>
                )}

                {/* Video Preview */}
                <div style={videoContainerStyle}>
                    <div style={videoWrapperStyle}>
                        <video
                            ref={localVideoRef}
                            autoPlay
                            muted
                            playsInline
                            style={videoStyle}
                        />
                        <div style={{
                            position: 'absolute',
                            bottom: '10px',
                            left: '10px',
                            color: '#fff',
                            backgroundColor: 'rgba(0,0,0,0.5)',
                            padding: '4px 8px',
                            borderRadius: '4px'
                        }}>
                            Your Camera Preview
                        </div>
                    </div>
                </div>
                
                <div style={buttonContainerStyle}>
                    <button 
                        className='btn'
                        onClick={handleJoinCall}
                        disabled={!localStream}
                    >
                        {isInterview ? 'Join Interview' : 'Join Call'}
                    </button>
                </div>
            </div>
        </div>
    );
}