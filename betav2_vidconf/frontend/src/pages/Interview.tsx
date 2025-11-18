import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api';

interface IceServer {
    urls: string | string[];
    username?: string;
    credential?: string;
}

export default function Interview(): JSX.Element {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    
    const [localStream, setLocalStream] = useState<MediaStream | null>(null);
    const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
    const [joined, setJoined] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [otherPartyName, setOtherPartyName] = useState<string>('Interviewer');
    const [isAudioMuted, setIsAudioMuted] = useState(false);
    const [isVideoOff, setIsVideoOff] = useState(false);
    
    const localVideoRef = useRef<HTMLVideoElement>(null);
    const remoteVideoRef = useRef<HTMLVideoElement>(null);
    const pcRef = useRef<RTCPeerConnection | null>(null);
    const wsRef = useRef<WebSocket | null>(null);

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
            if (pcRef.current) {
                pcRef.current.close();
            }
            if (wsRef.current) {
                wsRef.current.close();
            }
        };
    }, []);

    // Fetch session details to get other party's name
    useEffect(() => {
        const fetchSessionDetails = async () => {
            try {
                const token = localStorage.getItem('access');
                if (!token) {
                    console.log('No token found');
                    return;
                }

                // Decode token to get current user's ID
                const payload = JSON.parse(atob(token.split('.')[1]));
                const currentUserId = payload.id;
                console.log('Current user ID:', currentUserId);

                // Fetch session details
                const session = await api(`/sessions/${id}`);
                console.log('Session details:', session);
                
                // Determine the other party's ID
                const otherUserId = session.senior_id === currentUserId 
                    ? session.volunteer_id 
                    : session.senior_id;
                
                console.log('Other user ID:', otherUserId);

                if (otherUserId) {
                    // Fetch the other user's profile
                    const data = await api(`/profile/${otherUserId}`);
                    console.log('Profile fetched:', data);
                    const profileName = data.profile?.name || data.name;
                    if (profileName) {
                        console.log('Setting other party name to:', profileName);
                        setOtherPartyName(profileName);
                    } else {
                        console.log('No name in profile');
                    }
                } else {
                    console.log('No other user ID found');
                }
            } catch (err) {
                console.error('Failed to fetch session details:', err);
            }
        };

        if (id) {
            fetchSessionDetails();
        }
    }, [id]);

    useEffect(() => {
        if (remoteStream && remoteVideoRef.current) {
            remoteVideoRef.current.srcObject = remoteStream;
        }
    }, [remoteStream]);

    // Auto-join if coming from lobby
    useEffect(() => {
        const shouldAutoJoin = sessionStorage.getItem('autoJoin') === 'true';
        if (shouldAutoJoin && localStream && !joined) {
            sessionStorage.removeItem('autoJoin'); // Clear the flag
            handleJoin();
        }
    }, [localStream, joined]);

    const handleJoin = async () => {
        try {
            const token = localStorage.getItem('access');
            if (!token) {
                setError('Not authenticated');
                return;
            }

            const joinData = await api(`/sessions/${id}/join`, {
                method: 'POST',
                body: JSON.stringify({})
            });

            // Connect through the gateway on port 80
            const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const host = window.location.host;
            const wsUrl = `${protocol}//${host}/ws/signaling?sessionId=${id}&token=${encodeURIComponent(joinData.token)}`;
            const ws = new WebSocket(wsUrl);
            wsRef.current = ws;
            
            console.log('Connecting to WebSocket:', wsUrl);

            ws.onopen = async () => {
                setJoined(true);
                
                const iceServers: IceServer[] = joinData.turn_servers || [];
                const pc = new RTCPeerConnection({ iceServers });
                pcRef.current = pc;

                if (localStream) {
                    localStream.getTracks().forEach(track => {
                        pc.addTrack(track, localStream);
                    });
                }

                pc.ontrack = (event) => {
                    const [stream] = event.streams;
                    setRemoteStream(stream);
                };

                pc.onicecandidate = (event) => {
                    if (event.candidate) {
                        ws.send(JSON.stringify({
                            type: 'ice-candidate',
                            candidate: event.candidate
                        }));
                    }
                };

                const offer = await pc.createOffer();
                await pc.setLocalDescription(offer);
                ws.send(JSON.stringify({
                    type: 'offer',
                    sdp: offer
                }));
            };

            ws.onmessage = async (event) => {
                const message = JSON.parse(event.data);
                const pc = pcRef.current;
                if (!pc) return;

                switch (message.type) {
                    case 'answer':
                        await pc.setRemoteDescription(new RTCSessionDescription(message.sdp));
                        break;
                    case 'offer':
                        await pc.setRemoteDescription(new RTCSessionDescription(message.sdp));
                        const answer = await pc.createAnswer();
                        await pc.setLocalDescription(answer);
                        ws.send(JSON.stringify({
                            type: 'answer',
                            sdp: answer
                        }));
                        break;
                    case 'ice-candidate':
                        await pc.addIceCandidate(new RTCIceCandidate(message.candidate));
                        break;
                }
            };

            ws.onerror = () => {
                setError('WebSocket connection error');
            };

        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to join interview');
        }
    };

    const handleLeave = () => {
        if (localStream) {
            localStream.getTracks().forEach(track => track.stop());
        }
        if (pcRef.current) {
            pcRef.current.close();
        }
        if (wsRef.current) {
            wsRef.current.close();
        }
        navigate('/match');
    };

    const handleExit = () => {
        // Stop all media tracks
        if (localStream) {
            localStream.getTracks().forEach(track => track.stop());
        }
        if (remoteStream) {
            remoteStream.getTracks().forEach(track => track.stop());
        }
        
        // Close peer connection
        if (pcRef.current) {
            pcRef.current.close();
        }
        
        // Close WebSocket
        if (wsRef.current) {
            wsRef.current.close();
        }
        
        // Force full page reload to ensure cleanup
        const token = localStorage.getItem('access');
        if (token) {
            try {
                const payload = JSON.parse(atob(token.split('.')[1]));
                if (payload.role === 'admin') {
                    window.location.href = '/admin';
                    return;
                }
            } catch (e) {
                console.error('Failed to parse token:', e);
            }
        }
        window.location.href = '/match';
    };

    const toggleVideo = () => {
        if (localStream) {
            const videoTrack = localStream.getVideoTracks()[0];
            if (videoTrack) {
                videoTrack.enabled = !videoTrack.enabled;
                setIsVideoOff(!videoTrack.enabled);
            }
        }
    };

    const toggleAudio = () => {
        if (localStream) {
            const audioTrack = localStream.getAudioTracks()[0];
            if (audioTrack) {
                audioTrack.enabled = !audioTrack.enabled;
                setIsAudioMuted(!audioTrack.enabled);
            }
        }
    };

    const containerStyle = {
        maxWidth: 1200,
        margin: '0 auto',
        padding: '20px'
    };

    const videoContainerStyle = {
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gap: '20px',
        marginBottom: '20px'
    };

    const videoWrapperStyle = {
        position: 'relative' as const,
        backgroundColor: '#000',
        borderRadius: '8px',
        overflow: 'hidden'
    };

    const videoStyle = {
        width: '100%',
        height: 'auto',
        display: 'block'
    };

    const controlsStyle = {
        display: 'flex',
        gap: '12px',
        justifyContent: 'center',
        marginTop: '20px'
    };

    const exitButtonContainerStyle = {
        display: 'flex',
        justifyContent: 'flex-end',
        marginBottom: '16px'
    };

    const exitButtonStyle = {
        background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
        boxShadow: '0 4px 12px rgba(239, 68, 68, 0.4)',
        color: 'white',
        border: 'none',
        padding: '10px 20px',
        borderRadius: '8px',
        cursor: 'pointer',
        fontWeight: '600' as const,
        fontSize: '15px',
        transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)'
    };

    return (
        <div style={containerStyle}>
            <div style={exitButtonContainerStyle}>
                <button 
                    onClick={handleExit}
                    style={exitButtonStyle}
                >
                    Exit Call
                </button>
            </div>
            
            <div className='card'>
                <h2>Interview Session #{id}</h2>
                
                {error && (
                    <div style={{ color: '#c0342b', marginBottom: '16px' }}>
                        {error}
                    </div>
                )}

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
                            You {isAudioMuted && '🔇'}
                        </div>
                    </div>

                    <div style={videoWrapperStyle}>
                        <video
                            ref={remoteVideoRef}
                            autoPlay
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
                            {remoteStream ? otherPartyName : 'Waiting...'}
                        </div>
                    </div>
                </div>

                <div style={controlsStyle}>
                    {!joined ? (
                        <button className='btn' onClick={handleJoin}>
                            Join Interview
                        </button>
                    ) : (
                        <>
                            <button className='btn' onClick={toggleVideo}>
                                Toggle Video
                            </button>
                            <button className='btn' onClick={toggleAudio}>
                                Toggle Audio
                            </button>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
