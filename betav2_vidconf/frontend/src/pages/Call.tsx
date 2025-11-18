import React, { useEffect, useRef, useState } from 'react'; 
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { GameSelector } from './GameSelector';
import { ChessGame } from './ChessGame';
import { GomokuGame } from './GomokuGame';
import { ChineseChessGame } from './ChineseChessGame';
import { GoGame } from './GoGame';
// Congkak and Carrom games removed — not currently supported
import ConfirmModal from '../components/ConfirmModal';
import InfoModal from '../components/InfoModal';
import { io, Socket } from 'socket.io-client'; 

// Global type declarations
declare global {
    interface Window {
        __WS_BASE__: string;
        __API_BASE__?: string;
        webkitSpeechRecognition: new () => SpeechRecognition;
        SpeechRecognition: new () => SpeechRecognition;
    }
}

// Interface definitions
interface SpeechRecognition extends EventTarget {
    continuous: boolean;
    onresult: (event: SpeechRecognitionEvent) => void;
    start(): void;
    stop(): void;
}

interface SpeechRecognitionEvent {
    resultIndex: number;
    results: {
        [index: number]: {
            [index: number]: {
                transcript: string;
            };
        };
        length: number;
    };
}

interface IceResponse {
    iceServers: RTCIceServer[];
}

interface TokenResponse {
    token: string;
}

interface DrawMessage {
    type: 'draw';
    x: number;
    y: number;
    isEnd?: boolean;
    color?: string;
    size?: number;
    isEraser?: boolean;
}

interface CaptionMessage {
    type: 'caption';
    user: string;
    text: string;
}

interface ClearCanvasMessage {
    type: 'clear';
}

interface MuteStatusMessage {
    type: 'muteStatus';
    isAudioMuted: boolean;
}

interface ChatMessage {
    type: 'chat';
    user: string;
    text: string;
    timestamp: string;
}

type DataChannelMessage = DrawMessage | CaptionMessage | ClearCanvasMessage | MuteStatusMessage | ChatMessage;

interface WebSocketMessage {
    type: 'offer' | 'answer' | 'ice';
    sdp?: RTCSessionDescription;
    candidate?: RTCIceCandidate;
}

interface Caption {
    user: string;
    text: string;
}

// Styles
const captionsContainerStyle = {
    height: 'auto',
    aspectRatio: '4/3',
    overflowY: 'auto' as const,
    padding: '15px',
    border: '1px solid #ccc',
    borderRadius: '4px',
    lineHeight: '1.25',
    fontSize: '16px',
    backgroundColor: '#f8f9fa',
    width: '100%'
};

const canvasStyle = (isEraser: boolean) => ({
    border: '1px solid #ccc',
    borderRadius: '4px',
    cursor: isEraser ? 'none' : 'crosshair',
    display: 'block',
    width: '100%',
    height: 'auto',
    marginBottom: '20px'
});

const drawingControlsStyle = {
    display: 'flex',
    gap: '10px',
    alignItems: 'center',
    marginBottom: '10px',
    flexWrap: 'wrap' as const
};

const colorButtonStyle = (color: string, isActive: boolean) => ({
    width: '32px',
    height: '32px',
    borderRadius: '50%',
    backgroundColor: color,
    border: isActive ? '3px solid #667eea' : '2px solid #dee2e6',
    cursor: 'pointer',
    transition: 'all 0.2s ease',
    boxShadow: isActive ? '0 2px 8px rgba(102, 126, 234, 0.4)' : '0 1px 3px rgba(0,0,0,0.1)'
});

const toolButtonStyle = (isActive: boolean) => ({
    padding: '8px 16px',
    borderRadius: '6px',
    border: 'none',
    backgroundColor: isActive ? '#667eea' : '#e9ecef',
    color: isActive ? '#ffffff' : '#495057',
    cursor: 'pointer',
    fontWeight: '600' as const,
    fontSize: '14px',
    transition: 'all 0.2s ease',
    boxShadow: isActive ? '0 2px 8px rgba(102, 126, 234, 0.3)' : 'none'
});

// Constants
const WS_BASE = window.__WS_BASE__ || 'ws://localhost:8080/ws';
const INAPPROPRIATE_WORDS = ['stupid', 'idiot', 'hate'];

// API functions
async function joinToken(id: string): Promise<TokenResponse> { 
    return api(`/sessions/${id}/joinToken`, {
        method: 'POST',
        body: JSON.stringify({})
    });
} 

async function ice(): Promise<IceResponse> { 
    return api('/config/ice');
} 

// Main component
export default function Call(): JSX.Element {
    const navigate = useNavigate();
    const [captions, setCaptions] = useState<Caption[]>([]); 
    const [isDrawing, setIsDrawing] = useState(false);
    const [lastPoint, setLastPoint] = useState<{x: number, y: number} | null>(null);
    const [otherPartyName, setOtherPartyName] = useState<string>('Them');
    const [myName, setMyName] = useState<string>('You');
    const [localStream, setLocalStream] = useState<MediaStream | null>(null);
    const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
    const [isAudioMuted, setIsAudioMuted] = useState(false);
    const [isVideoOff, setIsVideoOff] = useState(false);
    const [remoteAudioMuted, setRemoteAudioMuted] = useState(false);
    
    // Drawing tool states
    const [drawingColor, setDrawingColor] = useState('#000000');
    const [penSize, setPenSize] = useState(2);
    const [isEraser, setIsEraser] = useState(false);
    const [cursorPosition, setCursorPosition] = useState<{x: number, y: number} | null>(null);
    const [showCursor, setShowCursor] = useState(false);

    // Game states
    const [activeGame, setActiveGame] = useState<{ 
        gameId: string | number; 
        gameType: string; 
        isMyTurn: boolean;
        playerColor: 'white' | 'black';
        playerId?: number;
    } | null>(null);
    const [gameSocket, setGameSocket] = useState<Socket | null>(null);
    const [otherParticipantId, setOtherParticipantId] = useState<number | null>(null);
    const [currentUserId, setCurrentUserId] = useState<number | null>(null);
    const [showOpponentExitDialog, setShowOpponentExitDialog] = useState(false);
    
    // Whiteboard state
    const [whiteboardOpen, setWhiteboardOpen] = useState(false);
    const [showEndGameConfirm, setShowEndGameConfirm] = useState(false);
    
    // Chat and sidebar states
    const [sidebarTab, setSidebarTab] = useState<'captions' | 'chat'>('captions');
    const [chatMessages, setChatMessages] = useState<Array<{user: string, text: string, timestamp: Date}>>([]);
    const [chatInput, setChatInput] = useState('');

    // Initialize game socket - only when a game is active
    useEffect(() => {
        // Only connect to game socket if there's an active game
        if (!activeGame) {
            return;
        }
        
        // Use same connection method as GameSelector
        const gameWsUrl = window.location.origin.replace('http', 'ws');
        console.log('Connecting to game service:', gameWsUrl, 'with path /ws/game/socket.io');
        
        const socket = io(gameWsUrl, {
            path: '/ws/game/socket.io',
            transports: ['websocket'],
            auth: { token: localStorage.getItem('access') }
        });
        
        socket.on('connect', () => {
            console.log('Game socket connected! Socket ID:', socket.id);
            // Join the specific game room (not user room, that's for GameSelector)
            console.log('Joining game room:', activeGame.gameId);
            socket.emit('join:game', activeGame.gameId);
        });
        
        socket.on('connect_error', (error) => {
            console.error('Game socket connection error:', error);
        });
        
        socket.on('disconnect', (reason) => {
            console.log('Game socket disconnected:', reason);
        });
        
        // Listen for game reset to update player colors
        socket.on('game:reset', (data: any) => {
            console.log('Call: Game reset received, updating colors', data);
            if (activeGame && currentUserId) {
                // Determine new color based on who is player1 now
                const isNowPlayer1 = data.player1Id === currentUserId;
                const newColor = isNowPlayer1 ? 'white' : 'black';
                const newIsMyTurn = data.currentTurn === currentUserId;
                
                setActiveGame({
                    ...activeGame,
                    playerColor: newColor,
                    isMyTurn: newIsMyTurn
                });
            }
        });

        // Listen for opponent exiting the game
        socket.on('game:opponent-exited', (data: any) => {
            console.log('Call: Opponent exited game', data);
            // Show notification first, then close the game when dialog is dismissed
            setShowOpponentExitDialog(true);
        });
        
        setGameSocket(socket);

        return () => {
            socket.disconnect();
        };
    }, [currentUserId, activeGame]);

    const handleGameStart = (gameId: string | number, gameType: string, isMyTurn: boolean, playerId?: number) => {
        // Determine player color based on turn (white always goes first)
        const playerColor = isMyTurn ? 'white' : 'black';
        console.log('handleGameStart called with playerId:', playerId, 'color:', playerColor);
        setActiveGame({ gameId, gameType, isMyTurn, playerColor, playerId });
        // Reset the opponent exit dialog when starting a new game
        setShowOpponentExitDialog(false);
        
        // Socket will automatically connect and join game room via useEffect
    };

    // Drawing functions
    const draw = (e: React.MouseEvent | React.TouchEvent) => {
        if (!canvasRef.current || !isDrawing) return;

        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        
        const x = ('touches' in e) 
            ? (e.touches[0].clientX - rect.left) * scaleX
            : ((e as React.MouseEvent).clientX - rect.left) * scaleX;
        const y = ('touches' in e)
            ? (e.touches[0].clientY - rect.top) * scaleY
            : ((e as React.MouseEvent).clientY - rect.top) * scaleY;

        if (!lastPoint) {
            setLastPoint({ x, y });
            return;
        }

        ctx.beginPath();
        ctx.moveTo(lastPoint.x, lastPoint.y);
        ctx.lineTo(x, y);
        
        if (isEraser) {
            ctx.globalCompositeOperation = 'destination-out';
            ctx.strokeStyle = 'rgba(0,0,0,1)';
            ctx.lineWidth = penSize * 3;
        } else {
            ctx.globalCompositeOperation = 'source-over';
            ctx.strokeStyle = drawingColor;
            ctx.lineWidth = penSize;
        }
        
        ctx.stroke();
        ctx.closePath();

        setLastPoint({ x, y });

        // Send draw message through data channel
        if (dcRef.current?.readyState === 'open') {
            const message: DrawMessage = { 
                type: 'draw', 
                x, 
                y, 
                color: drawingColor, 
                size: penSize,
                isEraser 
            };
            dcRef.current.send(JSON.stringify(message));
        }
    };

    const handleMouseUp = () => {
        setIsDrawing(false);
        if (lastPoint && dcRef.current?.readyState === 'open') {
            const message: DrawMessage = { type: 'draw', x: lastPoint.x, y: lastPoint.y, isEnd: true };
            dcRef.current.send(JSON.stringify(message));
        }
        setLastPoint(null);
    };

    const handleMouseLeave = () => {
        setIsDrawing(false);
        if (lastPoint && dcRef.current?.readyState === 'open') {
            const message: DrawMessage = { type: 'draw', x: lastPoint.x, y: lastPoint.y, isEnd: true };
            dcRef.current.send(JSON.stringify(message));
        }
        setLastPoint(null);
    };

    useEffect(() => {
        captionsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [captions]);
    
    // Refs
    const localRef = useRef<HTMLVideoElement>(null);
    const remoteRef = useRef<HTMLVideoElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const pcRef = useRef<RTCPeerConnection | null>(null);
    const dcRef = useRef<RTCDataChannel | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const recognitionRef = useRef<SpeechRecognition | null>(null);
    const captionsEndRef = useRef<HTMLDivElement>(null);
    const remoteLastPointRef = useRef<{x: number, y: number} | null>(null);
    
    // Get session ID from URL
    const sessionId = window.location.pathname.split('/').pop()!;
    
    // Fetch session details to get other party's name
    useEffect(() => {
        const fetchSessionDetails = async () => {
            try {
                const token = localStorage.getItem('access');
                if (!token) return;

                const payload = JSON.parse(atob(token.split('.')[1]));
                const currentUserId = payload.id;
                setCurrentUserId(currentUserId);

                // Fetch current user's name
                const myData = await api(`/profile/me`);
                const myProfileName = myData.profile?.name || myData.name;
                if (myProfileName) {
                    setMyName(myProfileName);
                }

                const session = await api(`/sessions/${sessionId}`);
                
                const otherUserId = session.senior_id === currentUserId 
                    ? session.volunteer_id 
                    : session.senior_id;

                setOtherParticipantId(otherUserId);

                if (otherUserId) {
                    const data = await api(`/profile/${otherUserId}`);
                    const profileName = data.profile?.name || data.name;
                    if (profileName) {
                        setOtherPartyName(profileName);
                    }
                }
            } catch (err) {
                console.error('Failed to fetch session details:', err);
            }
        };

        if (sessionId) {
            fetchSessionDetails();
        }
    }, [sessionId]);
    
    // WebSocket reconnection logic
    function reconnect(url: string, onOpen: () => void): WebSocket { 
        let retryCount = 0;
        
        function connect(): WebSocket { 
            const ws = new WebSocket(url);
            
            ws.onopen = () => {
                retryCount = 0;
                onOpen();
            };
            
            ws.onclose = () => {
                retryCount++;
                const delay = Math.min(30000, 500 * Math.pow(2, retryCount));
                setTimeout(() => {
                    wsRef.current = connect();
                }, delay);
            };
            
            return ws;
        }
        
        return connect();
    }
    // Setup WebRTC and WebSocket connections
    useEffect(() => { 
        let peerConnection: RTCPeerConnection;
        let localStream: MediaStream;
        let speechRecognition: SpeechRecognition | null = null;
        
        (async () => { 
            // Get ICE configuration and set up media stream
            const config = await ice();
            localStream = await navigator.mediaDevices.getUserMedia({
                video: true,
                audio: true
            });
            
            setLocalStream(localStream);
            
            if (localRef.current) {
                localRef.current.srcObject = localStream;
            }
            
            // Initialize WebRTC peer connection
            peerConnection = new RTCPeerConnection({ iceServers: config.iceServers });
            pcRef.current = peerConnection;
            
            // Setup data channel for whiteboard
            const dataChannel = peerConnection.createDataChannel('whiteboard');
            dcRef.current = dataChannel;
            
            // Handle whiteboard drawing messages
            dataChannel.onmessage = (event) => {
                const message = JSON.parse(event.data) as DataChannelMessage;
                if (message.type === 'draw') {
                    if (message.isEnd) {
                        remoteLastPointRef.current = null;
                        return;
                    }
                    const context = canvasRef.current?.getContext('2d');
                    if (context) {
                        const remoteLastPoint = remoteLastPointRef.current;
                        if (remoteLastPoint) {
                            context.beginPath();
                            context.moveTo(remoteLastPoint.x, remoteLastPoint.y);
                            context.lineTo(message.x, message.y);
                            
                            if (message.isEraser) {
                                context.globalCompositeOperation = 'destination-out';
                                context.strokeStyle = 'rgba(0,0,0,1)';
                                context.lineWidth = (message.size || 2) * 3;
                            } else {
                                context.globalCompositeOperation = 'source-over';
                                context.strokeStyle = message.color || '#ff0000';
                                context.lineWidth = message.size || 2;
                            }
                            
                            context.stroke();
                            context.closePath();
                        }
                        remoteLastPointRef.current = { x: message.x, y: message.y };
                    }
                } else if (message.type === 'caption') {
                    setCaptions(currentCaptions => [
                        ...currentCaptions.slice(-9),
                        { user: message.user, text: message.text }
                    ]);
                } else if (message.type === 'chat') {
                    setChatMessages(currentMessages => [
                        ...currentMessages,
                        { user: message.user, text: message.text, timestamp: new Date(message.timestamp) }
                    ]);
                } else if (message.type === 'clear') {
                    const canvas = canvasRef.current;
                    if (canvas) {
                        const ctx = canvas.getContext('2d');
                        if (ctx) {
                            ctx.clearRect(0, 0, canvas.width, canvas.height);
                        }
                    }
                } else if (message.type === 'muteStatus') {
                    setRemoteAudioMuted(message.isAudioMuted);
                }
            };
            
            // Setup peer connection event handlers
            peerConnection.ondatachannel = (event) => { 
                const receivedChannel = event.channel;
                console.log('Received data channel:', receivedChannel.label);
                receivedChannel.onmessage = (channelEvent) => { 
                    console.log('Received message:', channelEvent.data);
                    const message = JSON.parse(channelEvent.data) as DataChannelMessage; 
                    if (message.type === 'draw') {
                        if (message.isEnd) {
                            remoteLastPointRef.current = null;
                            return;
                        }
                        const context = canvasRef.current?.getContext('2d');
                        if (context) {
                            const remoteLastPoint = remoteLastPointRef.current;
                            if (remoteLastPoint) {
                                context.beginPath();
                                context.moveTo(remoteLastPoint.x, remoteLastPoint.y);
                                context.lineTo(message.x, message.y);
                                
                                if (message.isEraser) {
                                    context.globalCompositeOperation = 'destination-out';
                                    context.strokeStyle = 'rgba(0,0,0,1)';
                                    context.lineWidth = (message.size || 2) * 3;
                                } else {
                                    context.globalCompositeOperation = 'source-over';
                                    context.strokeStyle = message.color || '#ff0000';
                                    context.lineWidth = message.size || 2;
                                }
                                
                                context.stroke();
                                context.closePath();
                            }
                            remoteLastPointRef.current = { x: message.x, y: message.y };
                        }
                    } else if (message.type === 'caption') {
                        console.log('Adding received caption:', message);
                        setCaptions(currentCaptions => [
                            ...currentCaptions.slice(-9),
                            { user: message.user, text: message.text }
                        ]);
                    } else if (message.type === 'chat') {
                        setChatMessages(currentMessages => [
                            ...currentMessages,
                            { user: message.user, text: message.text, timestamp: new Date(message.timestamp) }
                        ]);
                    } else if (message.type === 'clear') {
                        const canvas = canvasRef.current;
                        if (canvas) {
                            const ctx = canvas.getContext('2d');
                            if (ctx) {
                                ctx.clearRect(0, 0, canvas.width, canvas.height);
                            }
                        }
                    } else if (message.type === 'muteStatus') {
                        setRemoteAudioMuted(message.isAudioMuted);
                    }
                }; 
                // Don't overwrite dcRef if we already have a data channel
                if (!dcRef.current || dcRef.current.readyState === 'closed') {
                    dcRef.current = receivedChannel;
                }
            }; 
            
            peerConnection.onicecandidate = (event) => {
                if (event.candidate) {
                    wsRef.current?.send(JSON.stringify({
                        type: 'ice',
                        candidate: event.candidate
                    }));
                }
            };
            
            peerConnection.ontrack = (event) => {
                const stream = event.streams[0];
                setRemoteStream(stream);
                if (remoteRef.current) {
                    remoteRef.current.srcObject = stream;
                }
            };
            
            // Handle when peer connection closes (other party leaves)
            peerConnection.onconnectionstatechange = () => {
                console.log('Connection state:', peerConnection.connectionState);
                if (peerConnection.connectionState === 'disconnected' || 
                    peerConnection.connectionState === 'failed' ||
                    peerConnection.connectionState === 'closed') {
                    // Clear remote video when other party disconnects
                    setRemoteStream(null);
                    if (remoteRef.current) {
                        remoteRef.current.srcObject = null;
                    }
                    setOtherPartyName('Them');
                }
            };
            
            // Add local tracks to peer connection
            localStream.getTracks().forEach(track => 
                peerConnection.addTrack(track, localStream)
            );
            
            // Setup WebSocket connection
            const token = await joinToken(sessionId);
            const wsUrl = `${WS_BASE}/signaling?sessionId=${sessionId}&token=${encodeURIComponent(token.token)}`;
            
            wsRef.current = reconnect(wsUrl, async () => {
                const offer = await peerConnection.createOffer();
                await peerConnection.setLocalDescription(offer);
                wsRef.current?.send(JSON.stringify({
                    type: 'offer',
                    sdp: peerConnection.localDescription
                }));
            });
            // Handle WebSocket messages
            wsRef.current.onmessage = async (event: MessageEvent) => {
                const message: WebSocketMessage | DrawMessage = JSON.parse(event.data);
                
                if ('sdp' in message || 'candidate' in message) {
                    switch(message.type) {
                        case 'offer':
                            if (message.sdp) {
                                await peerConnection.setRemoteDescription(
                                    new RTCSessionDescription(message.sdp)
                                );
                                const answer = await peerConnection.createAnswer();
                                await peerConnection.setLocalDescription(answer);
                                wsRef.current?.send(JSON.stringify({
                                    type: 'answer',
                                    sdp: peerConnection.localDescription
                                }));
                            }
                            break;
                            
                        case 'answer':
                            if (message.sdp) {
                                await peerConnection.setRemoteDescription(
                                    new RTCSessionDescription(message.sdp)
                                );
                            }
                            break;
                            
                        case 'ice':
                            if (message.candidate) {
                                try {
                                    await peerConnection.addIceCandidate(
                                        new RTCIceCandidate(message.candidate)
                                    );
                                } catch {
                                    // Ignore ICE candidate errors
                                }
                            }
                            break;
                    }
                }
            };
            
            // Setup speech recognition
            const SpeechRecognitionAPI = window.webkitSpeechRecognition || window.SpeechRecognition;
            if (SpeechRecognitionAPI) {
                speechRecognition = new SpeechRecognitionAPI();
                recognitionRef.current = speechRecognition;
                
                if (speechRecognition) {
                    speechRecognition.continuous = true;
                    speechRecognition.onresult = (event: SpeechRecognitionEvent) => {
                        for (let i = event.resultIndex; i < event.results.length; i++) {
                            const transcriptText = event.results[i][0].transcript.trim();
                            
                            // Update captions with user info
                            const caption: Caption = {
                                user: 'You',
                                text: transcriptText
                            };
                            console.log('Adding local caption:', caption);
                            setCaptions(currentCaptions => [...currentCaptions.slice(-9), caption]);
                            
                            // Send caption to other party via data channel
                            if (dcRef.current?.readyState === 'open') {
                                const captionMessage: CaptionMessage = {
                                    type: 'caption',
                                    user: 'Them',
                                    text: transcriptText
                                };
                                console.log('Sending caption message:', captionMessage, 'Channel state:', dcRef.current.readyState);
                                dcRef.current.send(JSON.stringify(captionMessage));
                            } else {
                                console.log('Data channel not ready:', dcRef.current?.readyState);
                            }
                            
                            // Check for inappropriate words
                            if (INAPPROPRIATE_WORDS.some(word => 
                                transcriptText.toLowerCase().includes(word)
                            )) {
                                localStream.getAudioTracks().forEach(track => {
                                    track.enabled = false;
                                });
                            }
                        }
                    };
                    
                    try {
                        speechRecognition.start();
                    } catch (error) {
                        console.error('Failed to start speech recognition:', error);
                    }
                }
            }
        })();

        // Cleanup function
        return () => {
            wsRef.current?.close();
            pcRef.current?.close();
            localStream?.getTracks().forEach((track: MediaStreamTrack) => track.stop());
            speechRecognition?.stop();
        };
    }, [sessionId]); 

    // Drawing handler for whiteboard
    const handleDraw = (event: React.MouseEvent<HTMLCanvasElement>) => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const rect = canvas.getBoundingClientRect();
        const x = (event.clientX - rect.left) / (rect.right - rect.left) * canvas.width;
        const y = (event.clientY - rect.top) / (rect.bottom - rect.top) * canvas.height;
        
        const context = canvas.getContext('2d');
        if (context) {
            context.fillStyle = '#0b5ed7';
            context.fillRect(x, y, 4, 4);
            
            const drawMessage: DrawMessage = { type: 'draw', x, y };
            dcRef.current?.send(JSON.stringify(drawMessage));
        }
    };

    // Record and upload handler
    const handleRecord = async () => {
        const stream = remoteRef.current?.srcObject as MediaStream;
        if (!stream) return;

        const mediaRecorder = new MediaRecorder(stream);
        const chunks: BlobPart[] = [];

        mediaRecorder.ondataavailable = (event) => chunks.push(event.data);
        
        mediaRecorder.onstop = async () => {
            const blob = new Blob(chunks, { type: 'video/webm' });
            
            // Download file locally
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = 'session.webm';
            link.click();

            // Upload to server
            const formData = new FormData();
            formData.append('file', blob, 'session.webm');
            
            await fetch(
                `${window.__API_BASE__ || ''}/sessions/${sessionId}/upload`,
                {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${localStorage.getItem('access')}`
                    },
                    body: formData
                }
            );
        };

        mediaRecorder.start();
        setTimeout(() => mediaRecorder.stop(), 5000);
    };

    // Exit call handler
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
                const newMutedState = !audioTrack.enabled;
                setIsAudioMuted(newMutedState);
                
                // Send mute status to other user
                if (dcRef.current?.readyState === 'open') {
                    const muteMessage: MuteStatusMessage = { 
                        type: 'muteStatus', 
                        isAudioMuted: newMutedState 
                    };
                    dcRef.current.send(JSON.stringify(muteMessage));
                }
            }
        }
    };

    const sendChatMessage = () => {
        if (!chatInput.trim() || !dcRef.current) return;
        
        const chatMessage: ChatMessage = {
            type: 'chat',
            user: myName,
            text: chatInput,
            timestamp: new Date().toISOString()
        };
        
        // Add to local chat
        setChatMessages(prev => [...prev, { 
            user: myName, 
            text: chatInput, 
            timestamp: new Date() 
        }]);
        
        // Send to other party
        if (dcRef.current.readyState === 'open') {
            dcRef.current.send(JSON.stringify(chatMessage));
        }
        
        setChatInput('');
    };

    // Styles
    const isFullscreenMode = activeGame || whiteboardOpen;

    // Re-attach video streams when switching modes
    useEffect(() => {
        if (localStream && localRef.current) {
            localRef.current.srcObject = localStream;
        }
        if (remoteStream && remoteRef.current) {
            remoteRef.current.srcObject = remoteStream;
        }
    }, [isFullscreenMode, localStream, remoteStream]);
    
    const containerStyle = {
        maxWidth: isFullscreenMode ? '100%' : '100%',
        margin: '0',
        padding: isFullscreenMode ? '0' : '0',
        height: isFullscreenMode ? '100vh' : 'auto',
        display: isFullscreenMode ? 'flex' : 'flex',
        flexDirection: isFullscreenMode ? 'column' as const : 'row' as const
    };

    const videoContainerStyle = {
        display: 'flex',
        flexDirection: 'row' as const,
        gap: '10px',
        height: '80px',
        backgroundColor: 'white',
        padding: '10px',
        justifyContent: 'center',
        borderRadius: '8px'
    };

    const videoWrapperStyle = {
        position: 'relative' as const,
        backgroundColor: '#000',
        borderRadius: isFullscreenMode ? '4px' : '8px',
        overflow: 'hidden',
        flex: isFullscreenMode ? '0 0 auto' : 1,
        height: isFullscreenMode ? '140px' : 'auto',
        minHeight: isFullscreenMode ? 'auto' : '0',
        aspectRatio: isFullscreenMode ? 'auto' : '16/9',
        width: isFullscreenMode ? '249px' : '100%'
    };

    const videoStyle = {
        width: '100%',
        height: '100%',
        objectFit: 'cover' as const,
        display: 'block'
    };

    const controlsStyle = {
        display: 'flex',
        gap: '12px',
        justifyContent: 'center',
        marginBottom: '20px'
    };

    const exitButtonContainerStyle = {
        display: 'flex',
        justifyContent: 'flex-end',
        padding: '1rem'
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
            {!isFullscreenMode && (
                <div style={{
                    width: '90vw',
                    maxWidth: '2000px',
                    margin: '20px auto',
                    padding: '30px',
                    display: 'flex',
                    flexDirection: 'column',
                    backgroundColor: 'white',
                    borderRadius: '8px',
                    boxShadow: '0 2px 10px rgba(0,0,0,0.1)'
                }}>
                    <h2 style={{ margin: '0 0 20px 0' }}>Call Session #{sessionId}</h2>
                    
                    <div style={{ display: 'flex', gap: '20px' }}>
                        {/* LEFT SECTION - Videos and buttons */}
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                                {/* GREEN BOXES - Videos side by side */}
                                <div style={{
                                    display: 'grid',
                                    gridTemplateColumns: '1fr 1fr',
                                    gap: '15px',
                                    marginBottom: '20px'
                                }}>
                    <div style={videoWrapperStyle}>
                        <video 
                            ref={localRef}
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
                            borderRadius: '4px',
                            fontSize: activeGame ? '12px' : '14px'
                        }}>
                            You {isAudioMuted && '🔇'}
                        </div>
                    </div>
                    
                    <div style={videoWrapperStyle}>
                        <video 
                            ref={remoteRef}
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
                            borderRadius: '4px',
                            fontSize: activeGame ? '12px' : '14px'
                        }}>
                            {remoteStream ? otherPartyName : 'Waiting...'} {remoteAudioMuted && '🔇'}
                        </div>
                                </div>
                            </div>
                                
                                {/* YELLOW BOXES - Buttons below videos */}
                                <div style={{
                                    display: 'flex',
                                    gap: '10px',
                                    justifyContent: 'flex-start',
                                    flexWrap: 'nowrap',
                                    alignItems: 'center'
                                }}>
                                    <button 
                                        className='btn'
                                        onClick={handleExit}
                                        style={exitButtonStyle}
                                    >
                                        Exit Call
                                    </button>
                                    <button className='btn' onClick={toggleVideo}>
                                        Toggle Video
                                    </button>
                                    <button className='btn' onClick={toggleAudio}>
                                        Toggle Audio
                                    </button>
                                    <button className='btn' onClick={() => setWhiteboardOpen(true)}>
                                        🎨 Whiteboard
                                    </button>
                                    {otherParticipantId && currentUserId && (
                                        <GameSelector
                                            sessionId={sessionId}
                                            currentUserId={currentUserId}
                                            otherParticipantId={otherParticipantId}
                                            otherParticipantName={otherPartyName}
                                            onGameStart={handleGameStart}
                                        />
                                    )}
                                </div>
                            </div>
                            
                            {/* BLUE BOX - Sidebar for Captions and Chat on the right */}
                            <div style={{
                                flex: '0 0 350px',
                                display: 'flex',
                                flexDirection: 'column',
                                minWidth: '350px',
                                maxWidth: '400px'
                            }}>
                        {/* Tab Headers */}
                        <div style={{
                            display: 'flex',
                            gap: '8px',
                            marginBottom: '15px',
                            padding: '4px',
                            backgroundColor: '#f8f9fa',
                            borderRadius: '8px'
                        }}>
                            <button
                                onClick={() => setSidebarTab('captions')}
                                style={{
                                    flex: 1,
                                    padding: '10px 16px',
                                    border: 'none',
                                    background: sidebarTab === 'captions' 
                                        ? 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)' 
                                        : 'transparent',
                                    color: sidebarTab === 'captions' ? '#fff' : '#6c757d',
                                    cursor: 'pointer',
                                    fontWeight: '600',
                                    fontSize: '14px',
                                    borderRadius: '6px',
                                    transition: 'all 0.2s ease',
                                    boxShadow: sidebarTab === 'captions' 
                                        ? '0 4px 12px rgba(102, 126, 234, 0.3)' 
                                        : 'none'
                                }}
                            >
                                📝 Captions
                            </button>
                            <button
                                onClick={() => setSidebarTab('chat')}
                                style={{
                                    flex: 1,
                                    padding: '10px 16px',
                                    border: 'none',
                                    background: sidebarTab === 'chat' 
                                        ? 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)' 
                                        : 'transparent',
                                    color: sidebarTab === 'chat' ? '#fff' : '#6c757d',
                                    cursor: 'pointer',
                                    fontWeight: '600',
                                    fontSize: '14px',
                                    borderRadius: '6px',
                                    transition: 'all 0.2s ease',
                                    boxShadow: sidebarTab === 'chat' 
                                        ? '0 4px 12px rgba(102, 126, 234, 0.3)' 
                                        : 'none'
                                }}
                            >
                                💬 Chat
                            </button>
                        </div>

                        {/* Captions Tab */}
                        {sidebarTab === 'captions' && (
                            <div style={{
                                height: '560px',
                                overflowY: 'auto',
                                padding: '15px',
                                backgroundColor: 'white',
                                borderRadius: '8px',
                                border: '1px solid #e9ecef',
                                boxShadow: '0 2px 4px rgba(0,0,0,0.05)'
                            }}>
                                {captions.length === 0 ? (
                                    <div style={{ 
                                        textAlign: 'center', 
                                        color: '#adb5bd', 
                                        padding: '40px 20px',
                                        fontSize: '14px'
                                    }}>
                                        Live captions will appear here...
                                    </div>
                                ) : (
                                    captions.map((caption, index) => (
                                        <div key={index} style={{
                                            marginBottom: '10px',
                                            padding: '8px',
                                            backgroundColor: '#fff',
                                            borderRadius: '4px',
                                            fontSize: '14px'
                                        }}>
                                            {caption.user === 'You' ? (
                                                <div style={{ color: '#0b5ed7', fontStyle: 'italic' }}>
                                                    <strong>{caption.user}:</strong> {caption.text}
                                                </div>
                                            ) : (
                                                <><strong>{caption.user}:</strong> {caption.text}</>
                                            )}
                                        </div>
                                    ))
                                )}
                                <div ref={captionsEndRef} />
                            </div>
                        )}

                        {/* Chat Tab */}
                        {sidebarTab === 'chat' && (
                            <>
                                <div style={{
                                    height: '500px',
                                    overflowY: 'auto',
                                    padding: '15px',
                                    backgroundColor: 'white',
                                    borderRadius: '8px',
                                    marginBottom: '10px',
                                    border: '1px solid #e9ecef',
                                    boxShadow: '0 2px 4px rgba(0,0,0,0.05)'
                                }}>
                                    {chatMessages.length === 0 ? (
                                        <div style={{ 
                                            textAlign: 'center', 
                                            color: '#adb5bd', 
                                            padding: '40px 20px',
                                            fontSize: '14px'
                                        }}>
                                            No messages yet. Start chatting!
                                        </div>
                                    ) : (
                                        chatMessages.map((msg, index) => (
                                            <div key={index} style={{
                                                marginBottom: '12px',
                                                padding: '10px',
                                                backgroundColor: msg.user === myName ? '#d1ecf1' : '#e9ecef',
                                                borderRadius: '8px',
                                                borderLeft: msg.user === myName ? '3px solid #0b5ed7' : '3px solid #6c757d'
                                            }}>
                                                <div style={{ 
                                                    fontWeight: 'bold', 
                                                    fontSize: '12px',
                                                    color: msg.user === myName ? '#0b5ed7' : '#495057',
                                                    marginBottom: '4px'
                                                }}>
                                                    {msg.user} • {msg.timestamp.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                                                </div>
                                                <div style={{ 
                                                    fontSize: '14px', 
                                                    color: '#212529',
                                                    wordWrap: 'break-word',
                                                    overflowWrap: 'break-word',
                                                    wordBreak: 'break-word'
                                                }}>
                                                    {msg.text}
                                                </div>
                                            </div>
                                        ))
                                    )}
                                </div>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <input
                                        type="text"
                                        value={chatInput}
                                        onChange={(e) => setChatInput(e.target.value)}
                                        onKeyPress={(e) => e.key === 'Enter' && sendChatMessage()}
                                        placeholder="Type a message..."
                                        style={{
                                            flex: 1,
                                            padding: '12px 15px',
                                            border: '1px solid #e9ecef',
                                            borderRadius: '8px',
                                            fontSize: '14px',
                                            backgroundColor: 'white',
                                            transition: 'border-color 0.2s',
                                            outline: 'none'
                                        }}
                                        onFocus={(e) => e.target.style.borderColor = '#667eea'}
                                        onBlur={(e) => e.target.style.borderColor = '#e9ecef'}
                                    />
                                    <button
                                        className='btn'
                                        onClick={sendChatMessage}
                                        style={{ padding: '12px 24px', fontSize: '14px' }}
                                    >
                                        Send
                                    </button>
                                </div>
                            </>
                        )}
                        </div>
                    </div>
                </div>
            )}
            
            {isFullscreenMode && (
                <div style={{
                    width: '65vw',
                    maxWidth: '1100px',
                    margin: '0 auto',
                    display: 'flex',
                    flexDirection: 'column',
                    height: 'auto'
                }}>
                {/* Fullscreen mode - videos and buttons in one container */}
                <div style={{
                    backgroundColor: 'white',
                    borderRadius: '8px',
                    padding: '15px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '15px'
                }}>
                    {/* Videos */}
                    <div style={{
                        display: 'flex',
                        flexDirection: 'row',
                        gap: '10px',
                        justifyContent: 'center'
                    }}>
                        <div style={videoWrapperStyle}>
                            <video 
                                ref={localRef}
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
                                borderRadius: '4px',
                                fontSize: '12px'
                            }}>
                                You {isAudioMuted && '🔇'}
                            </div>
                        </div>
                        <div style={videoWrapperStyle}>
                            <video 
                                ref={remoteRef}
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
                                borderRadius: '4px',
                                fontSize: '12px'
                            }}>
                                {remoteStream ? otherPartyName : 'Waiting...'} {remoteAudioMuted && '🔇'}
                            </div>
                        </div>
                    </div>
                    
                    {/* Buttons */}
                    <div style={{
                        display: 'flex',
                        gap: '8px',
                        justifyContent: 'center'
                    }}>
                        <button 
                            className='btn' 
                            onClick={toggleVideo}
                            style={{ padding: '6px 12px', fontSize: '13px' }}
                        >
                            Toggle Video
                        </button>
                        <ConfirmModal visible={showEndGameConfirm} title={'End Game?'} message={'Are you sure you want to end the current game?'} confirmLabel={'End Game'} cancelLabel={'Cancel'} confirmColor={'red'} onCancel={() => setShowEndGameConfirm(false)} onConfirm={() => {
                            if (activeGame && gameSocket) {
                                gameSocket.emit('game:exit', { gameId: activeGame.gameId, playerId: currentUserId });
                            }
                            setActiveGame(null);
                            setWhiteboardOpen(false);
                            setShowEndGameConfirm(false);
                        }} />
                        <button 
                            className='btn' 
                            onClick={toggleAudio}
                            style={{ padding: '6px 12px', fontSize: '13px' }}
                        >
                            Toggle Audio
                        </button>
                        {otherParticipantId && currentUserId && (
                            <GameSelector
                                sessionId={sessionId}
                                currentUserId={currentUserId}
                                otherParticipantId={otherParticipantId}
                                otherParticipantName={otherPartyName}
                                onGameStart={handleGameStart}
                            />
                        )}
                        <button 
                            className='btn' 
                            onClick={() => setShowEndGameConfirm(true)}
                            style={{ padding: '6px 12px', fontSize: '13px', backgroundColor: '#dc3545' }}
                        >
                            {activeGame ? 'End Game' : 'Close Whiteboard'}
                        </button>
                    </div>
                </div>
                
            {/* Fullscreen Whiteboard */}
            {whiteboardOpen && (
                <div style={{
                    display: 'flex',
                    flexDirection: 'column',
                    backgroundColor: 'white',
                    overflow: 'hidden',
                    padding: '20px',
                    minHeight: '400px',
                    borderRadius: '8px',
                    marginTop: '15px',
                    boxSizing: 'border-box'
                }}>
                    <h3 style={{ marginTop: 0, marginBottom: '15px' }}>Whiteboard</h3>
                    
                    <div style={drawingControlsStyle}>
                        <button 
                            style={toolButtonStyle(!isEraser)}
                            onClick={() => setIsEraser(false)}
                        >
                            ✏️ Draw
                        </button>
                        <button 
                            style={toolButtonStyle(isEraser)}
                            onClick={() => setIsEraser(true)}
                        >
                            🧹 Eraser
                        </button>
                        
                        <div style={{ height: '32px', width: '1px', backgroundColor: '#dee2e6' }} />
                        
                        <button 
                            style={colorButtonStyle('#000000', drawingColor === '#000000')}
                            onClick={() => { setDrawingColor('#000000'); setIsEraser(false); }}
                            title="Black"
                        />
                        <button 
                            style={colorButtonStyle('#ff0000', drawingColor === '#ff0000')}
                            onClick={() => { setDrawingColor('#ff0000'); setIsEraser(false); }}
                            title="Red"
                        />
                        <button 
                            style={colorButtonStyle('#0000ff', drawingColor === '#0000ff')}
                            onClick={() => { setDrawingColor('#0000ff'); setIsEraser(false); }}
                            title="Blue"
                        />
                        <button 
                            style={colorButtonStyle('#00ff00', drawingColor === '#00ff00')}
                            onClick={() => { setDrawingColor('#00ff00'); setIsEraser(false); }}
                            title="Green"
                        />
                        <button 
                            style={colorButtonStyle('#ffff00', drawingColor === '#ffff00')}
                            onClick={() => { setDrawingColor('#ffff00'); setIsEraser(false); }}
                            title="Yellow"
                        />
                        <button 
                            style={colorButtonStyle('#ff00ff', drawingColor === '#ff00ff')}
                            onClick={() => { setDrawingColor('#ff00ff'); setIsEraser(false); }}
                            title="Magenta"
                        />
                        <button 
                            style={colorButtonStyle('#00ffff', drawingColor === '#00ffff')}
                            onClick={() => { setDrawingColor('#00ffff'); setIsEraser(false); }}
                            title="Cyan"
                        />
                        <button 
                            style={colorButtonStyle('#ffa500', drawingColor === '#ffa500')}
                            onClick={() => { setDrawingColor('#ffa500'); setIsEraser(false); }}
                            title="Orange"
                        />
                        
                        <div style={{ height: '32px', width: '1px', backgroundColor: '#dee2e6' }} />
                        
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <label style={{ fontSize: '14px', fontWeight: '500', color: '#495057' }}>
                                Size: {penSize}px
                            </label>
                            <input 
                                type="range" 
                                min="1" 
                                max="20" 
                                value={penSize} 
                                onChange={(e) => setPenSize(Number(e.target.value))}
                                style={{ width: '120px' }}
                            />
                        </div>
                        
                        <button 
                            style={{
                                ...toolButtonStyle(false),
                                marginLeft: 'auto',
                                backgroundColor: '#dc3545',
                                color: '#ffffff'
                            }}
                            onClick={() => {
                                const canvas = canvasRef.current;
                                if (canvas) {
                                    const ctx = canvas.getContext('2d');
                                    if (ctx) {
                                        ctx.clearRect(0, 0, canvas.width, canvas.height);
                                    }
                                }
                                // Send clear message to other user
                                if (dcRef.current?.readyState === 'open') {
                                    const clearMessage: ClearCanvasMessage = { type: 'clear' };
                                    dcRef.current.send(JSON.stringify(clearMessage));
                                }
                            }}
                        >
                            🗑️ Clear
                        </button>
                    </div>
                    
                    <div style={{ position: 'relative' }}>
                        <canvas 
                            ref={canvasRef}
                            width={800}
                            height={380}
                            onMouseDown={(e) => { e.preventDefault(); setIsDrawing(true); draw(e); }}
                            onMouseMove={(e) => { 
                                e.preventDefault(); 
                                if (isEraser || showCursor) {
                                    const rect = canvasRef.current?.getBoundingClientRect();
                                    if (rect) {
                                        setCursorPosition({
                                            x: e.clientX - rect.left,
                                            y: e.clientY - rect.top
                                        });
                                    }
                                }
                                if (isDrawing) draw(e); 
                            }}
                            onMouseUp={handleMouseUp}
                            onMouseLeave={(e) => { handleMouseLeave(); setShowCursor(false); }}
                            onMouseEnter={() => setShowCursor(true)}
                            onTouchStart={(e) => { e.preventDefault(); setIsDrawing(true); draw(e); }}
                            onTouchMove={(e) => { e.preventDefault(); if (isDrawing) draw(e); }}
                            onTouchEnd={handleMouseUp}
                            style={canvasStyle(isEraser)}
                        />
                        {isEraser && showCursor && cursorPosition && canvasRef.current && (
                            <div style={{
                                position: 'absolute',
                                left: cursorPosition.x,
                                top: cursorPosition.y,
                                width: (penSize * 3) * (canvasRef.current.getBoundingClientRect().width / 800),
                                height: (penSize * 3) * (canvasRef.current.getBoundingClientRect().height / 600),
                                border: '2px solid #667eea',
                                borderRadius: '50%',
                                pointerEvents: 'none',
                                transform: 'translate(-50%, -50%)',
                                backgroundColor: 'rgba(102, 126, 234, 0.1)',
                                zIndex: 1000
                            }} />
                        )}
                    </div>
                </div>
            )}
            {/* Game Container */}
            {activeGame && (
                <div style={{ 
                    display: 'flex',
                    flexDirection: 'column',
                    backgroundColor: 'white',
                    overflow: 'hidden',
                    borderRadius: '8px',
                    marginTop: '15px'
                }}>
                    {activeGame.gameType === 'chess' && (
                        <ChessGame
                            gameId={activeGame.gameId}
                            socket={gameSocket}
                            isPlayerTurn={activeGame.isMyTurn || false}
                            playerId={activeGame.playerId || currentUserId || 0}
                            playerColor={activeGame.playerColor || 'white'}
                        />
                    )}
                    {activeGame.gameType === 'gomoku' && (
                        <GomokuGame
                            gameId={activeGame.gameId}
                            socket={gameSocket}
                            isPlayerTurn={activeGame.isMyTurn || false}
                            playerId={activeGame.playerId || currentUserId || 0}
                            playerColor={activeGame.playerColor || 'white'}
                        />
                    )}
                    {activeGame.gameType === 'chinese-chess' && (
                        <ChineseChessGame
                            gameId={activeGame.gameId}
                            socket={gameSocket}
                            isPlayerTurn={activeGame.isMyTurn || false}
                            playerId={activeGame.playerId || currentUserId || 0}
                            playerColor={(activeGame.playerColor === 'white' ? 'red' : 'black') as 'red' | 'black'}
                        />
                    )}
                    {activeGame.gameType === 'go' && (
                        <GoGame
                            gameId={activeGame.gameId}
                            socket={gameSocket}
                            isPlayerTurn={activeGame.isMyTurn || false}
                            playerId={activeGame.playerId || currentUserId || 0}
                            playerColor={activeGame.playerColor || 'white'}
                        />
                    )}
                    {/* Congkak and Carrom removed from supported games */}
                </div>
            )}

            {/* Opponent Exit Notification Dialog (white themed using InfoModal) */}
            <InfoModal
                visible={showOpponentExitDialog}
                title={'Opponent Left'}
                message={'Your opponent has left the game.'}
                okLabel={'OK'}
                onOk={() => {
                    setShowOpponentExitDialog(false);
                    setActiveGame(null);
                }}
            />
                </div>
            )}
        </div>
    );
}