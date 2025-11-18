import React, { useState, useEffect, useRef } from 'react';
import InfoModal from '../components/InfoModal';
import ConfirmModal from '../components/ConfirmModal';
import { useNavigate } from 'react-router-dom';
import { jwtDecode } from 'jwt-decode';
import { api } from '../api';

// Types and interfaces
interface DecodedToken {
    id: number;
    email: string;
    role: 'senior' | 'volunteer' | 'admin' | string;
    exp: number;
}

interface MatchCandidate {
    id: number;
    name?: string;
    email: string;
    role: string;
}

interface MatchRequest {
    id?: number;
    user_id?: number;
    claimed_by?: number;
}

interface PendingMatch {
    id: number;
    user_id: number;
    name?: string;
    interests?: string[];
    matchPercentage?: number;
    commonInterests?: string[];
    matchScore?: number;
    hasCommonLanguage?: boolean;
}

interface WebSocketMessage {
    type: string;
    claimed_by?: number;
    request_id?: number;
    session_id?: number;
    message?: string;
    owner_name?: string;
    canceller_name?: string;
}

interface Session {
    id: number;
    state?: string;
    scheduled_at?: string;
    created_at?: string;
    senior_id?: number;
    volunteer_id?: number;
    senior_name?: string;
    volunteer_name?: string;
    origin?: string;
}

interface ApplicationStatus {
    status: 'pending' | 'approved' | 'denied' | null;
    message?: string;
}

// Helper functions
function getCurrentUser(): DecodedToken | null {
    const token = localStorage.getItem('access');
    if (!token) return null;
    
    try {
        return jwtDecode<DecodedToken>(token);
    } catch {
        return null;
    }
}

function formatTime12Hour(dateString: string): string {
    if (!dateString) return '';
    
    // Use Intl.DateTimeFormat with Asia/Singapore timezone to show Singapore time explicitly
    try {
        const dt = new Date(dateString);
        const options: Intl.DateTimeFormatOptions = {
            // Keep this for fallback/time-only uses - returns localized date+time
            year: 'numeric', month: 'numeric', day: 'numeric',
            hour: 'numeric', minute: '2-digit', hour12: true,
            timeZone: 'Asia/Singapore'
        };
        return new Intl.DateTimeFormat('en-US', options).format(dt);
    } catch (err) {
        return dateString;
    }
}

// Format date as dd/mm/yyyy in Singapore timezone
function formatDateDDMM(dateString: string): string {
    if (!dateString) return '';
    try {
        const dt = new Date(dateString);
        return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Singapore' }).format(dt);
    } catch (err) {
        return dateString;
    }
}

// Format time in 12-hour format for Singapore timezone (e.g., 5:00 PM)
function formatTime12HourSG(dateString: string): string {
    if (!dateString) return '';
    try {
        const dt = new Date(dateString);
        return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Singapore' }).format(dt);
    } catch (err) {
        return dateString;
    }
}

// Main component
export default function Match(): JSX.Element {
    // User context
    const user = getCurrentUser();
    const role = user?.role || null;
    
    // State
    const [candidate, setCandidate] = useState<MatchCandidate | null>(null);
    const [request, setRequest] = useState<MatchRequest | null>(null);
    const [pendingMatches, setPendingMatches] = useState<PendingMatch[]>([]);
    const [sessionId, setSessionId] = useState<number | null>(null);
    const [message, setMessage] = useState<string>('');
    const [error, setError] = useState<string | null>(null);
    const [inQueue, setInQueue] = useState<boolean>(false);
    const [infoModal, setInfoModal] = useState<{ title?: string; message?: string } | null>(null);
    // Show info modal only when it differs from current content to prevent duplicate popups
    const showInfoModalUnique = (modal: { title?: string; message?: string } | null) => {
        setInfoModal(prev => {
            if (!modal) return null;
            if (prev && prev.title === modal.title && prev.message === modal.message) return prev;
            return modal;
        });
    };
    const [bookConfirm, setBookConfirm] = useState<{ seniorId: number; seniorName: string; date: string; timeSlot: string } | null>(null);
    const [selectedSenior, setSelectedSenior] = useState<{ id: number; name: string } | null>(null);
    const [sessions, setSessions] = useState<Session[]>([]);
    const [otherProfiles, setOtherProfiles] = useState<Record<number, any>>({});
    const [activatedScheduledSessionIds, setActivatedScheduledSessionIds] = useState<number[]>([]);

    // Persist activated scheduled session ids in localStorage so activation survives page reloads
    useEffect(() => {
        try {
            const raw = localStorage.getItem('activatedScheduledSessionIds');
            if (raw) {
                const parsed = JSON.parse(raw) as number[];
                if (Array.isArray(parsed)) setActivatedScheduledSessionIds(parsed);
            }
        } catch (e) {
            console.error('Failed to load activatedScheduledSessionIds from localStorage', e);
        }
    }, []);
    const [applicationStatus, setApplicationStatus] = useState<ApplicationStatus>({ status: null });
    const isBlockedByAdmin = role === 'senior' && applicationStatus.status !== 'approved';
    const [sessionsPage, setSessionsPage] = useState<number>(0);
    const [sessionTab, setSessionTab] = useState<'active' | 'ended'>('active');
    
    // Notification states
    const [pendingRequests, setPendingRequests] = useState<any[]>([]);
    const [ackNotifications, setAckNotifications] = useState<any[]>([]);
    // Add ack notification only if message isn't already present
    const addAckNotificationUnique = (notif: any) => {
        setAckNotifications(prev => {
            if (prev.some(n => n.message === notif.message)) return prev;
            return [...prev, notif];
        });
    };
    const [showAllNotificationsModal, setShowAllNotificationsModal] = useState(false);
    const [userProfile, setUserProfile] = useState<any>(null); // Full user profile with languages and interests
    
    // Main tabs state
    const [activeTab, setActiveTab] = useState<'matchmaking' | 'browse-connect'>('matchmaking');
    
    // Browse & Connect state (for scheduling meetings)
    const [availableSeniors, setAvailableSeniors] = useState<any[]>([]);
    const [volunteerSelectedDate, setVolunteerSelectedDate] = useState<string | null>(null);
    const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth());
    const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
    
    // Refs
    const wsRef = useRef<WebSocket | null>(null);
    const navigate = useNavigate();

  // Set initial message based on role
    useEffect(() => {
        // Load unread notifications from database
        const loadUnreadNotifications = async () => {
            try {
                const token = localStorage.getItem('access');
                const response = await fetch('/api/matches/notifications/unread', {
                    headers: { 'Authorization': `Bearer ${token}` }
                });

                if (response.ok) {
                    const data = await response.json();
                    const dbNotifications = data.notifications.map((n: any) => ({
                        id: n.id,
                        type: n.type,
                        message: n.message,
                        sessionId: n.related_session_id,
                        meetingRequestId: n.related_meeting_request_id,
                        timestamp: new Date(n.created_at).getTime()
                    }));

                    // Merge with localStorage notifications (for backwards compatibility)
                    const savedNotifications = localStorage.getItem('ackNotifications');
                    let localNotifications: any[] = [];
                    if (savedNotifications) {
                        try {
                            localNotifications = JSON.parse(savedNotifications);
                        } catch (err) {
                            console.error('Failed to parse saved notifications:', err);
                        }
                    }

                    // Combine and deduplicate
                    const allNotifications = [...dbNotifications, ...localNotifications];
                    const uniqueNotifications = allNotifications.filter((n, index, self) =>
                        index === self.findIndex((t) => t.id === n.id)
                    );

                    setAckNotifications(uniqueNotifications);
                }
            } catch (err) {
                console.error('Failed to load unread notifications:', err);
            }
        };

        // Load user profile
        const loadUserProfile = async () => {
            try {
                const token = localStorage.getItem('access');
                const response = await fetch('/api/profile/me', {
                    headers: { 'Authorization': `Bearer ${token}` }
                });

                if (response.ok) {
                    const profile = await response.json();
                    setUserProfile(profile);
                }
            } catch (err) {
                console.error('Failed to load user profile:', err);
            }
        };

        // Load pending meeting requests
        const loadPendingRequests = async () => {
            try {
                const token = localStorage.getItem('access');
                const response = await fetch('/api/availability/requests/pending', {
                    headers: { 'Authorization': `Bearer ${token}` }
                });

                if (response.ok) {
                    const data = await response.json();
                    setPendingRequests(data.requests || []);
                }
            } catch (err) {
                console.error('Failed to load pending requests:', err);
            }
        };

        loadUnreadNotifications();
        loadUserProfile();
        loadPendingRequests();

        setMessage(
            role === 'senior' 
                ? 'Join Queue and wait for a volunteer. When paired, you will see "Paired!". After the volunteer opens the room, a "Join Call" button will appear.'
                : role === 'volunteer'
                    ? 'Pick a senior from the live queue, then click "Open Room" to create the call. Senior will instantly see a "Join Call" button.'
                    : 'Admins can test either flow.'
        );
        
        // Fetch sessions
        const fetchSessions = async () => {
            try {
                const sessionsData = await api('/sessions/mine') as Session[];
                // Sort by most recent first (created_at or scheduled_at)
                const sortedSessions = sessionsData.sort((a, b) => {
                    const dateA = new Date(a.created_at || a.scheduled_at || 0).getTime();
                    const dateB = new Date(b.created_at || b.scheduled_at || 0).getTime();
                    return dateB - dateA; // Descending order (most recent first)
                });
                setSessions(sortedSessions);
                // Prefetch other participant profiles for sessions so we can show interests/languages
                sortedSessions.forEach(s => {
                    const otherId = (s.senior_id === (user?.id) ? s.volunteer_id : s.senior_id) as number | undefined;
                    if (otherId && !(otherId in otherProfiles)) {
                        // fire-and-forget
                        api(`/profile/${otherId}`).then((p: any) => {
                            setOtherProfiles(prev => ({ ...prev, [otherId]: p }));
                        }).catch(() => {});
                    }
                });
            } catch (e) {
                console.error('Failed to fetch sessions:', e);
            }
        };
        
        // Check application status for seniors
        const checkApplicationStatus = async () => {
            if (role === 'senior') {
                try {
                    const statusData = await api('/auth/application-status') as ApplicationStatus;
                    setApplicationStatus(statusData);
                } catch (e) {
                    console.error('Failed to fetch application status:', e);
                    // Treat unknown/error as pending so both pages show the same pending banner
                    setApplicationStatus({ status: 'pending' });
                }
            }
        };
        
        fetchSessions();
        checkApplicationStatus();
    }, [role]);

    // Load available seniors for Browse & Connect
    useEffect(() => {
        loadAvailableSeniors();
    }, []);

    // Restore queue status for seniors on page load
    useEffect(() => {
        const restoreQueueStatus = async () => {
            if (role === 'senior') {
                try {
                    const requestData = await api('/matches/my-request') as MatchRequest;
                    if (requestData && !requestData.claimed_by) {
                        setRequest(requestData);
                        setInQueue(true);
                    }
                } catch (e) {
                    // 404 means no active request, which is fine
                    console.log('No active queue request found');
                }
            }
        };
        
        restoreQueueStatus();
    }, [role]);

    // Cleanup function to cancel pending request
    const cleanupRequest = async () => {
        try {
            if (request?.id) {
                await api(`/matches/request/${request.id}`, {
                    method: 'DELETE'
                });
            }
            // Clear all state
            setRequest(null);
            setInQueue(false);
            setSessionId(null);
            setError(null);
        } catch (error) {
            console.error('Failed to cleanup request:', error);
        }
    };

    // Cleanup on unmount or role change
    useEffect(() => {
        return () => {
            if (role === 'senior') {
                cleanupRequest();
            }
        };
    }, [role]);

    // WebSocket connection for real-time updates
    useEffect(() => {
        const WS_BASE = window.__WS_BASE__ || import.meta.env.VITE_WS_BASE || 'ws://localhost:8080/ws';
        const token = localStorage.getItem('access');
        if (!token) {
            // Clear all state if no token
            setRequest(null);
            setInQueue(false);
            setSessionId(null);
            return;
        }

        const url = `${WS_BASE.replace(/\/$/,'')}/matching?token=${encodeURIComponent(token)}`;
        const ws = new WebSocket(url);
        wsRef.current = ws;

        ws.onmessage = (event) => {
            try {
                const message = JSON.parse(event.data) as WebSocketMessage;
                
                // Handle claim message only for seniors
                if (message.type === 'claimed' && role === 'senior' && message.claimed_by && message.request_id) {
                    // Set the request data directly from the WebSocket message
                    setRequest({
                        id: message.request_id,
                        claimed_by: message.claimed_by,
                        user_id: user?.id
                    });
                    setInQueue(false);
                }

                if (message.type === 'queue_update' && (role === 'volunteer' || role === 'admin')) {
                    refreshPendingMatches();
                }
                
                if (message.type === 'session_ready' && typeof message.session_id === 'number') {
                    // Refresh sessions list to show new interview/session
                    refreshSessions();
                    
                    // Verify the session exists and is valid
                    api(`/sessions/${message.session_id}`).then(session => {
                        if (session?.id === message.session_id) {
                            setSessionId(session.id);
                        }
                    }).catch(error => {
                        console.error('Failed to verify session:', error);
                    });
                }

                // Handle request cancellation or expiration
                if (message.type === 'request_ended' && message.request_id) {
                    setRequest(null);
                    setInQueue(false);
                    setSessionId(null);
                }
                
                // Handle meeting notifications (from Schedule page)
                if (message.type === 'meeting_request_received') {
                    console.log('[WebSocket] Meeting request received! Refreshing...');
                    // Refresh pending requests
                    const token = localStorage.getItem('access');
                    if (token) {
                        fetch('/api/availability/requests/pending', {
                            headers: { 'Authorization': `Bearer ${token}` }
                        }).then(response => {
                            if (response.ok) {
                                return response.json();
                            }
                        }).then(data => {
                            if (data) {
                                setPendingRequests(data.requests || []);
                            }
                        }).catch(err => {
                            console.error('Failed to load pending requests:', err);
                        });
                    }
                } else if (message.type === 'meeting_request_rejected') {
                    console.log('[WebSocket] Meeting request rejected! Refreshing...');
                    // Add to acknowledgment notifications (no info modal shown)
                    addAckNotificationUnique({
                        id: Date.now(), 
                        type: 'rejected', 
                        message: message.message || `${message.owner_name} declined your meeting request`,
                        timestamp: new Date()
                    });
                    // Refresh pending requests (fetch fresh list)
                    const token = localStorage.getItem('access');
                    if (token) {
                        fetch('/api/availability/requests/pending', {
                            headers: { 'Authorization': `Bearer ${token}` }
                        }).then(response => {
                            if (response.ok) return response.json();
                        }).then(data => {
                            if (data) setPendingRequests(data.requests || []);
                        }).catch(err => console.error('Failed to load pending requests:', err));
                    }
                } else if (message.type === 'meeting_cancelled') {
                    console.log('[WebSocket] Meeting cancelled!');
                    addAckNotificationUnique({
                        id: Date.now(), 
                        type: 'cancelled', 
                        message: message.message || `${message.canceller_name} cancelled your meeting`,
                        timestamp: new Date()
                    });
                    showInfoModalUnique({ title: 'Meeting cancelled', message: `⚠ ${message.message || 'A meeting was cancelled'}` });
                    refreshSessions();
                } else if (message.type === 'meeting_request_accepted') {
                    console.log('[WebSocket] Meeting request accepted! Refreshing...');
                    // Add ack notification for the requester only
                    addAckNotificationUnique({
                        id: Date.now(),
                        type: 'accepted',
                        message: message.message || `${message.owner_name} accepted your meeting request!`,
                        timestamp: new Date()
                    });
                    // Do not show a popup modal; follow the declined/cancel behaviour
                    refreshSessions();
                }
            } catch (error) {
                console.error('Failed to parse WebSocket message:', error);
            }
        };

        return () => {
            try {
                ws.close();
            } catch (error) {
                console.error('Failed to close WebSocket:', error);
            }
        };
    }, [role, user?.id]);

    // Effect to clear state when role changes
    useEffect(() => {
        if (role !== 'senior') {
            setRequest(null);
            setInQueue(false);
            setSessionId(null);
        }
    }, [role]); // Remove sessionId from dependencies to prevent re-polling



  // // Polling fallback for seniors to see "Paired!" and "Join Call"
  // useEffect(() => {
  //   if (role !== 'senior') return;

  //   // poll whether my request got claimed
  //   const pollClaim = setInterval(async () => {
  //     try {
  //       const r = await api('/matches/my-request');
  //       if (r?.claimed_by) setRequest(r);
  //     } catch {}
  //   }, 4000);

  //   // poll for a newly created session I’m part of
  //   const pollSession = setInterval(async () => {
  //     if (sessionId) return;
  //     try {
  //       const items = await api('/sessions/mine');
  //       if (Array.isArray(items) && items.length) {
  //         // pick the latest scheduled session
  //         setSessionId(items[0].id);
  //       }
  //     } catch {}
  //   }, 5000);

  //   return () => { clearInterval(pollClaim); clearInterval(pollSession); };
  // }, [role, sessionId]);

    // Refresh pending matches
    const refreshPendingMatches = async () => {
        try {
            const matches = await api('/matches/pending');
            setPendingMatches(matches);
        } catch (error) {
            console.error('Failed to refresh pending matches:', error);
        }
    };

    // Refresh sessions list
    const refreshSessions = async () => {
        try {
            const sessionsData = await api('/sessions/mine') as Session[];
            // Sort by most recent first
            const sortedSessions = sessionsData.sort((a, b) => {
                const dateA = new Date(a.created_at || a.scheduled_at || 0).getTime();
                const dateB = new Date(b.created_at || b.scheduled_at || 0).getTime();
                return dateB - dateA; // Descending order (most recent first)
            });
            setSessions(sortedSessions);
        } catch (error) {
            console.error('Failed to refresh sessions:', error);
        }
    };

    // Poll for pending matches if volunteer or admin
    useEffect(() => {
        if (role !== 'volunteer' && role !== 'admin') return;

        refreshPendingMatches();
        const pollInterval = setInterval(refreshPendingMatches, 5000);
        
        return () => clearInterval(pollInterval);
    }, [role]);

    // Match action handlers
    

    const handleJoinQueue = async () => {
        try {
            // Clear all state first
            setRequest(null);
            setSessionId(null);
            setInQueue(false);
            setError(null);
            
            const requestData = await api('/matches/request', {
                method: 'POST',
                body: JSON.stringify({})
            });

            // Only set request if not claimed (should never be claimed at creation)
            if (!requestData.claimed_by) {
                setRequest(requestData);
                setInQueue(true);
            }
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to join queue');
        }
    };

    const handleExitQueue = async () => {
        try {
            await api('/matches/exit-queue', {
                method: 'POST',
                body: JSON.stringify({})
            });
            // Clear all relevant state
            setRequest(null);
            setInQueue(false);
            setSessionId(null);
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to exit queue');
            // Still try to clear state on error
            setRequest(null);
            setInQueue(false);
            setSessionId(null);
        }
    };

    const handleClaimRandom = async () => {
        try {
            const requestData = await api('/matches/claim', {
                method: 'POST',
                body: JSON.stringify({})
            });
            
            // Find the matched senior in pendingMatches
            const matchedSenior = pendingMatches.find(match => match.user_id === requestData.user_id);
            if (matchedSenior) {
                setSelectedSenior({
                    id: matchedSenior.user_id,
                    name: matchedSenior.name || `Senior #${matchedSenior.user_id}`
                });
            }
            
            setRequest(requestData);
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to claim match');
            setSelectedSenior(null);
        }
    };

    const handleClaimById = async (matchId: number, seniorName: string) => {
        try {
            const requestData = await api(`/matches/claim/${matchId}`, {
                method: 'POST',
                body: JSON.stringify({})
            });
            setRequest(requestData);
            setSelectedSenior({ id: requestData.user_id, name: seniorName });
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to claim match');
            setSelectedSenior(null);
        }
    };

    const handleOpenRoom = async () => {
        try {
            if (!(role === 'volunteer' || role === 'admin')) {
                throw new Error('Only volunteers can open the room.');
            }

            const partnerId = candidate?.id || request?.user_id;
            if (!partnerId) {
                throw new Error('Pick a senior first.');
            }

            const session = await api('/sessions', {
                method: 'POST',
                body: JSON.stringify({ partner_id: partnerId })
            });

            setSessionId(session.id);
            navigate(`/lobby/${session.id}`);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to open room');
        }
    };

    const markSessionActivated = (id: number) => {
        setActivatedScheduledSessionIds(prev => {
            if (prev.includes(id)) return prev;
            const next = [...prev, id];
            try { localStorage.setItem('activatedScheduledSessionIds', JSON.stringify(next)); } catch (e) { /* ignore */ }
            return next;
        });
    };

    const handleEndSession = async (sessionId: number) => {
        try {
            await api(`/sessions/${sessionId}/end`, {
                method: 'POST'
            });
            
            // Refresh sessions list
            const sessionsData = await api('/sessions/mine') as Session[];
            const sortedSessions = sessionsData.sort((a, b) => {
                const dateA = new Date(a.created_at || a.scheduled_at || 0).getTime();
                const dateB = new Date(b.created_at || b.scheduled_at || 0).getTime();
                return dateB - dateA;
            });
            setSessions(sortedSessions);
            // Remove from activated list if present and persist change
            setActivatedScheduledSessionIds(prev => {
                const next = prev.filter(id => id !== sessionId);
                try { localStorage.setItem('activatedScheduledSessionIds', JSON.stringify(next)); } catch (e) { /* ignore */ }
                return next;
            });
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to end session');
        }
    };

    // Notification functions
    const dismissNotification = async (notificationId: number) => {
        // Remove from state immediately for responsive UI
        setAckNotifications(prev => prev.filter(n => n.id !== notificationId));
        
        // Mark as read in database
        try {
            const token = localStorage.getItem('access');
            await fetch('/api/matches/notifications/mark-read', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ notificationIds: [notificationId] })
            });
        } catch (err) {
            console.error('Failed to mark notification as read:', err);
        }
    };

    const handleRespondToRequest = async (requestId: number, action: 'accept' | 'reject') => {
        try {
            const token = localStorage.getItem('access');
            const response = await fetch('/api/availability/respond', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ requestId, action })
            });

                if (response.ok) {
                    const data = await response.json().catch(() => null);
                    if (action === 'accept') {
                        // Do not add a notification to the acceptor's notification box
                        // Show a small info modal to confirm accept action
                        showInfoModalUnique({ title: 'Meeting accepted', message: '✓ Meeting request accepted!' });
                    }
                
                // Refresh pending requests
                const requestsResponse = await fetch('/api/availability/requests/pending', {
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                if (requestsResponse.ok) {
                    const requestsData = await requestsResponse.json();
                    setPendingRequests(requestsData.requests || []);
                }

                // Refresh sessions after accepting
                if (action === 'accept') {
                    refreshSessions();
                }
            } else {
                const error = await response.json();
                setInfoModal({ title: 'Request failed', message: `Failed to ${action} request: ${error.error || 'Unknown error'}` });
            }
        } catch (err) {
            console.error(`Failed to ${action} request:`, err);
            setInfoModal({ title: 'Request failed', message: `Failed to ${action} request` });
        }
    };

    // Browse & Connect functions
    const loadAvailableSeniors = async () => {
        try {
            const token = localStorage.getItem('access');
            const response = await fetch('/api/availability/seniors', {
                headers: { 'Authorization': `Bearer ${token}` }
            });

            if (response.ok) {
                const data = await response.json();
                setAvailableSeniors(data.availableSlots || []);
            }
        } catch (err) {
            console.error('Failed to load available users:', err);
        }
    };

    const handleBookSlot = async (seniorId: number, seniorName: string, date: string, timeSlot: string) => {
        // Ask user to confirm using shared ConfirmModal
        setBookConfirm({ seniorId, seniorName, date, timeSlot });
        return;

        try {
            const token = localStorage.getItem('access');
            const response = await fetch('/api/availability/book', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                    seniorId,
                    date,
                    timeSlot
                })
            });

            if (response.ok) {
                const data = await response.json();
                setInfoModal({ title: 'Meeting request sent', message: `✓ Meeting request sent successfully! ${seniorName} will be notified.` });
                
                // Refresh the available users list
                await loadAvailableSeniors();
            } else {
                const error = await response.json();
                setInfoModal({ title: 'Request failed', message: `Failed to send request: ${error.error || 'Unknown error'}` });
            }
        } catch (err) {
            console.error('Failed to send meeting request:', err);
            setInfoModal({ title: 'Request failed', message: 'Failed to send the meeting request. Please try again.' });
        }
    };

    // Perform booking after user confirms in ConfirmModal
    const confirmBookSlot = async () => {
        if (!bookConfirm) return;
        const { seniorId, seniorName, date, timeSlot } = bookConfirm;

        setBookConfirm(null);

        try {
            const token = localStorage.getItem('access');
            const response = await fetch('/api/availability/book', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ seniorId, date, timeSlot })
            });

            if (response.ok) {
                setInfoModal({ title: 'Meeting request sent', message: `✓ Meeting request sent successfully! ${seniorName} will be notified.` });
                await loadAvailableSeniors();
            } else {
                const error = await response.json();
                setInfoModal({ title: 'Request failed', message: `Failed to send request: ${error.error || 'Unknown error'}` });
            }
        } catch (err) {
            console.error('Failed to send meeting request:', err);
            setInfoModal({ title: 'Request failed', message: 'Failed to send the meeting request. Please try again.' });
        }
    };

    const formatDate = (year: number, month: number, day: number): string => {
        return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    };

    // Styles
    const cardStyle = {
        marginTop: 16,
        maxWidth: '1200px',
        margin: '16px auto 0 auto'
    };

    const messageStyle = {
        color: '#5b6b7a',
        marginTop: 0
    };

    const actionsContainerStyle = {
        display: 'flex',
        flexDirection: 'column' as const,
        gap: 12,
        maxWidth: 320
    };

    const queueItemStyle = {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        borderTop: '1px solid #cfe2ff',
        padding: '8px 0'
    };

    const queueItemInfoStyle = {
        opacity: 0.7,
        fontSize: 13
    };

    const errorStyle = {
        color: '#c0342b'
    };

    // Format date and time for display (DD/MM/YY, Day, HH:MM)
    const formatDateTime = (dateStr: string, timeStr: string) => {
        const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        
        // Handle date - could be YYYY-MM-DD or ISO format
        let formattedDate = '';
        let dayOfWeek = '';
        
        if (dateStr.includes('T')) {
            // ISO format like "2025-11-15T00:00:00.000Z"
            const dateObj = new Date(dateStr);
            const day = String(dateObj.getDate()).padStart(2, '0');
            const month = String(dateObj.getMonth() + 1).padStart(2, '0');
            const year = String(dateObj.getFullYear()).slice(2);
            dayOfWeek = days[dateObj.getDay()];
            formattedDate = `${day}/${month}/${year}, ${dayOfWeek}`;
        } else {
            // Simple YYYY-MM-DD format
            const [year, month, day] = dateStr.split('-');
            const shortYear = year.slice(2);
            // Create date object for day of week calculation (using noon to avoid timezone issues)
            const dateObj = new Date(parseInt(year), parseInt(month) - 1, parseInt(day), 12, 0, 0);
            dayOfWeek = days[dateObj.getDay()];
            formattedDate = `${day}/${month}/${shortYear}, ${dayOfWeek}`;
        }
        
        // Format time - handle HH:MM:SS or HH:MM
        const formattedTime = timeStr.includes(':') ? timeStr.slice(0, 5) : timeStr;
        
        return { date: formattedDate, time: formattedTime };
    };

    // Calendar styles
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    
    const calendarHeaderStyle = {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: '20px'
    };

    const navigationButtonsStyle = {
        display: 'flex',
        gap: '12px'
    };

    const navButtonStyle = {
        padding: '12px 20px',
        borderRadius: '10px',
        border: 'none',
        background: 'linear-gradient(135deg, #a78bfa 0%, #8b5cf6 100%)',
        color: 'white',
        cursor: 'pointer',
        fontWeight: '700',
        fontSize: '18px',
        boxShadow: '0 4px 12px rgba(139, 92, 246, 0.3)',
        transition: 'all 0.2s'
    };

    return (
        <div className='page-container'>
            {infoModal && (
                <InfoModal visible={true} title={infoModal.title} message={infoModal.message} okLabel={'OK'} onOk={() => setInfoModal(null)} />
            )}

        
            {bookConfirm && (
                <ConfirmModal
                    visible={true}
                    title={'Request a meeting?'}
                    message={`Request a meeting with ${bookConfirm.seniorName} on ${bookConfirm.date} at ${bookConfirm.timeSlot}?`}
                    confirmLabel={'Request'}
                    cancelLabel={'Cancel'}
                    confirmColor={'primary'}
                    onCancel={() => setBookConfirm(null)}
                    onConfirm={confirmBookSlot}
                />
            )}
            {/* Hero Section */}
            <div style={{
                background: 'rgba(255,255,255,.95)',
                backdropFilter: 'blur(10px)',
                borderRadius: '16px',
                padding: '32px',
                marginBottom: '24px',
                boxShadow: '0 10px 15px rgba(0,0,0,.1)',
                textAlign: 'center',
                maxWidth: '1200px',
                margin: '0 auto 24px auto'
            }}>
                <h2 style={{ 
                    fontSize: '32px', 
                    fontWeight: '700',
                    background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                    WebkitBackgroundClip: 'text',
                    WebkitTextFillColor: 'transparent',
                    marginBottom: '12px'
                }}>
                    👥 Matchmaking
                </h2>
                <p style={{ color: '#6c757d', fontSize: '16px', maxWidth: '700px', margin: '0 auto' }}>
                    {message}
                </p>
            </div>
            

            {/* Application Status Warning for Seniors */}
            {role === 'senior' && applicationStatus.status !== 'approved' && (
                <div style={{
                    backgroundColor: applicationStatus.status === 'denied' ? '#f8d7da' : '#fff3cd',
                    color: applicationStatus.status === 'denied' ? '#721c24' : '#856404',
                    padding: '20px',
                    borderRadius: '12px',
                    border: `2px solid ${applicationStatus.status === 'denied' ? '#f5c6cb' : '#ffeaa7'}`,
                    boxShadow: '0 4px 6px rgba(0,0,0,.07)',
                    maxWidth: '1200px',
                    margin: '0 auto 24px'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '8px' }}>
                        <span style={{ fontSize: '24px' }}>
                            {(applicationStatus.status === 'pending' || applicationStatus.status === null) && '⏳'}
                            {applicationStatus.status === 'denied' && '❌'}
                        </span>
                        <strong style={{ fontSize: '18px' }}>
                            {(applicationStatus.status === 'pending' || applicationStatus.status === null) && 'Application Pending'}
                            {applicationStatus.status === 'denied' && 'Application Denied'}
                        </strong>
                    </div>
                    <div style={{ marginLeft: '36px', lineHeight: '1.6' }}>
                        {(applicationStatus.status === 'pending' || applicationStatus.status === null) && 
                            'Your application is pending admin review. You will receive an interview invitation. Matchmaking is disabled until your application is approved.'}
                        {applicationStatus.status === 'denied' && 
                            'Your application has been denied. Please contact support for more information.'}
                    </div>
                </div>
            )}

            {/* Notification Section */}
            <div className="card" style={{ marginBottom: '20px', backgroundColor: '#fef3c7', borderColor: '#f59e0b' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                    <h3 style={{ color: '#92400e', margin: 0 }}>
                        📬 Notifications {(pendingRequests.length + ackNotifications.length) > 0 && `(${pendingRequests.length + ackNotifications.length})`}
                    </h3>
                    <div style={{ display: 'flex', gap: '8px' }}>
                        {ackNotifications.length > 0 && (
                            <button 
                                onClick={() => {
                                    const notificationIds = ackNotifications.map(n => n.id);
                                    setAckNotifications([]);
                                    // Mark all as read in database
                                    const token = localStorage.getItem('access');
                                    fetch('/api/matches/notifications/mark-read', {
                                        method: 'POST',
                                        headers: { 
                                            'Authorization': `Bearer ${token}`,
                                            'Content-Type': 'application/json'
                                        },
                                        body: JSON.stringify({ notificationIds })
                                    }).catch(err => console.error('Failed to mark notifications as read:', err));
                                }}
                                style={{
                                    background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                                    color: 'white',
                                    border: 'none',
                                    padding: '8px 16px',
                                    borderRadius: '6px',
                                    cursor: 'pointer',
                                    fontWeight: '600',
                                    fontSize: '13px',
                                    transition: 'all 0.2s',
                                    boxShadow: '0 2px 6px rgba(239, 68, 68, 0.3)'
                                }}
                                onMouseEnter={(e) => {
                                    e.currentTarget.style.background = 'linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)';
                                }}
                                onMouseLeave={(e) => {
                                    e.currentTarget.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';
                                }}
                            >
                                Clear All
                            </button>
                        )}
                        <button 
                            onClick={() => setShowAllNotificationsModal(true)}
                            style={{
                                background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                                color: 'white',
                                border: 'none',
                                padding: '8px 16px',
                                borderRadius: '6px',
                                cursor: 'pointer',
                                fontWeight: '600',
                                fontSize: '13px',
                                transition: 'all 0.2s',
                                boxShadow: '0 2px 6px rgba(245, 158, 11, 0.3)'
                            }}
                            onMouseEnter={(e) => {
                                e.currentTarget.style.background = 'linear-gradient(135deg, #d97706 0%, #b45309 100%)';
                            }}
                            onMouseLeave={(e) => {
                                e.currentTarget.style.background = 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)';
                            }}
                        >
                            Show All
                        </button>
                    </div>
                </div>
                
                {pendingRequests.length === 0 && ackNotifications.length === 0 ? (
                    <div style={{
                        padding: '20px',
                        textAlign: 'center',
                        color: '#92400e',
                        fontSize: '14px',
                        fontStyle: 'italic',
                        backgroundColor: 'white',
                        borderRadius: '8px',
                        border: '1px solid #e5e7eb'
                    }}>
                        No notifications currently
                    </div>
                ) : (
                    <div style={{ 
                        display: 'flex', 
                        flexDirection: 'column', 
                        gap: '12px',
                        maxHeight: '400px',
                        overflowY: 'auto',
                        paddingRight: '8px'
                    }}>
                        {/* Acknowledgment Notifications (Accepted/Rejected/Cancelled) with dismiss button */}
                        {ackNotifications
                            .sort((a, b) => {
                                const timeA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
                                const timeB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
                                return timeB - timeA; // Latest first
                            })
                            .map((notification: any) => {
                                // Fix: accepted should be GREEN, rejected/cancelled should be RED
                                const isAccepted = notification.type === 'accepted' || notification.type === 'meeting_request_accepted';
                                const bgColor = isAccepted ? '#dcfce7' : '#fee2e2';
                                const borderColor = isAccepted ? '#10b981' : '#ef4444';
                                const textColor = isAccepted ? '#065f46' : '#991b1b';
                                
                                // Parse message to extract name, action, date and time
                                // Message format: "Name accepted/declined/cancelled your meeting request for DD/MM/YY, Day at HH:MM!"
                                const messageMatch = notification.message.match(/^(.+?)\s(accepted|declined|cancelled)\s.+?for\s(.+?)$/i);
                                const name = messageMatch ? messageMatch[1] : '';
                                const action = messageMatch ? messageMatch[2] : '';
                                const dateTimeStr = messageMatch ? messageMatch[3].replace('!', '') : '';
                                
                                // Build message without emoji
                                let displayMessage = '';
                                if (name && action) {
                                    displayMessage = ` ${action} your meeting request`;
                                } else {
                                    displayMessage = notification.message;
                                }
                                
                                // Format timestamp - show relative time for recent (< 24h), full date/time for older
                                const timestamp = notification.timestamp ? new Date(notification.timestamp) : new Date();
                                const now = new Date();
                                const diffMs = now.getTime() - timestamp.getTime();
                                const diffMins = Math.floor(diffMs / 60000);
                                const diffHours = Math.floor(diffMs / 3600000);
                                
                                let timeDisplay = '';
                                if (diffMins < 1) {
                                    timeDisplay = 'Just now';
                                } else if (diffMins < 60) {
                                    timeDisplay = `${diffMins}m ago`;
                                } else if (diffHours < 24) {
                                    timeDisplay = `${diffHours}h ago`;
                                } else {
                                    // Show full date and time for older notifications
                                    const options: Intl.DateTimeFormatOptions = { 
                                        month: 'short', 
                                        day: 'numeric', 
                                        year: 'numeric',
                                        hour: '2-digit', 
                                        minute: '2-digit' 
                                        , timeZone: 'Asia/Singapore'
                                    };
                                    timeDisplay = timestamp.toLocaleString('en-US', options);
                                }
                                
                                return (
                                <div key={notification.id} style={{
                                    backgroundColor: bgColor,
                                    borderRadius: '12px',
                                    padding: '18px',
                                    borderLeft: `5px solid ${borderColor}`,
                                    boxShadow: '0 2px 4px rgba(0,0,0,.05)',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center'
                                }}>
                                    <div style={{ flex: 1 }}>
                                        <p style={{ 
                                            margin: '0 0 8px 0', 
                                            fontSize: '17px', 
                                            fontWeight: '400',
                                            color: textColor,
                                            lineHeight: '1.4'
                                        }}>
                                            <strong style={{ fontWeight: '700' }}>{name}</strong>{displayMessage}
                                        </p>
                                        {dateTimeStr && (
                                            <p style={{ 
                                                margin: '0 0 8px 0', 
                                                fontSize: '16px', 
                                                fontWeight: '700',
                                                color: textColor
                                            }}>
                                                {dateTimeStr}
                                            </p>
                                        )}
                                        <p style={{ 
                                            margin: 0, 
                                            fontSize: '13px', 
                                            color: isAccepted ? '#059669' : '#dc2626',
                                            opacity: 0.8
                                        }}>
                                            {timeDisplay}
                                        </p>
                                    </div>
                                    <button
                                        onClick={() => dismissNotification(notification.id)}
                                        style={{
                                            background: 'transparent',
                                            border: 'none',
                                            fontSize: '22px',
                                            cursor: 'pointer',
                                            color: textColor,
                                            marginLeft: '12px',
                                            padding: '4px 8px',
                                            borderRadius: '4px',
                                            transition: 'background 0.2s'
                                        }}
                                        onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(0,0,0,0.1)'}
                                        onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                                        title="Dismiss notification"
                                    >
                                        ×
                                    </button>
                                </div>
                                );
                            })}

                        {/* Pending Request Notifications (need action) */}
                        {pendingRequests.slice().reverse().map((request: any) => {
                            const { date, time } = formatDateTime(request.slot_date, request.slot_time);
                            
                            // Parse interests for display (all interests)
                            const requesterInterests = request.interests 
                                ? (typeof request.interests === 'string' 
                                    ? request.interests.split(',').map((i: string) => i.trim()) 
                                    : Array.isArray(request.interests) ? request.interests : [])
                                : [];
                            
                            // Use backend-calculated common interests and language match
                            const commonInterests = request.commonInterests || [];
                            const languageMatch = request.hasCommonLanguage || false;
                            
                            return (
                                <div key={request.id} style={{
                                    backgroundColor: '#fef2f2',
                                    borderRadius: '12px',
                                    padding: '18px',
                                    borderLeft: '5px solid #f59e0b',
                                    boxShadow: '0 2px 4px rgba(0,0,0,.05)',
                                    transition: 'transform 0.2s, box-shadow 0.2s',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center'
                                }}
                                onMouseEnter={(e) => {
                                    e.currentTarget.style.transform = 'translateY(-2px)';
                                    e.currentTarget.style.boxShadow = '0 4px 8px rgba(0,0,0,.1)';
                                }}
                                onMouseLeave={(e) => {
                                    e.currentTarget.style.transform = 'translateY(0)';
                                    e.currentTarget.style.boxShadow = '0 2px 4px rgba(0,0,0,.05)';
                                }}>
                                    <div style={{ flex: 1 }}>
                                        <div style={{ marginBottom: '12px' }}>
                                            <div style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '8px',
                                                marginBottom: '10px',
                                                flexWrap: 'wrap'
                                            }}>
                                                <span style={{
                                                    fontWeight: '700',
                                                    fontSize: '16px',
                                                    color: '#7c2d12'
                                                }}>
                                                    {request.requester_name || 'Someone'}
                                                </span>
                                                {languageMatch && request.commonLanguages && request.commonLanguages.length > 0 && (
                                                    <span style={{
                                                        background: 'linear-gradient(135deg, #06b6d4 0%, #0891b2 100%)',
                                                        color: 'white',
                                                        padding: '4px 12px',
                                                        borderRadius: '20px',
                                                        fontSize: '12px',
                                                        fontWeight: '600',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: '4px'
                                                    }}>
                                                        💬 {request.commonLanguages.join(', ')}
                                                    </span>
                                                )}
                                            </div>
                                            <div style={{
                                                fontSize: '18px',
                                                color: '#92400e',
                                                fontWeight: '600',
                                                marginBottom: '10px'
                                            }}>
                                                {date} at {time}
                                            </div>
                                            {commonInterests.length > 0 && (
                                                <div style={{
                                                    fontSize: '14px',
                                                    color: '#059669',
                                                    marginBottom: '6px',
                                                    fontWeight: '500'
                                                }}>
                                                    ✓ Common interests: {commonInterests.join(', ')}
                                                </div>
                                            )}
                                            {requesterInterests.length > 0 && (
                                                <div style={{
                                                    fontSize: '13px',
                                                    color: '#78716c',
                                                    fontStyle: 'italic'
                                                }}>
                                                    All interests: {requesterInterests.join(', ')}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                    
                                    <div style={{ display: 'flex', gap: '8px', marginLeft: '16px' }}>
                                        <button
                                            onClick={() => handleRespondToRequest(request.id, 'accept')}
                                            style={{
                                                background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                                                color: 'white',
                                                border: '2px solid #10b981',
                                                fontWeight: '600',
                                                minWidth: '100px',
                                                boxShadow: '0 4px 12px rgba(16, 185, 129, 0.25)',
                                                padding: '10px 20px',
                                                fontSize: '14px',
                                                borderRadius: '6px',
                                                cursor: 'pointer',
                                                transition: 'all 0.2s'
                                            }}
                                            onMouseOver={(e) => {
                                                e.currentTarget.style.transform = 'scale(1.05)';
                                                e.currentTarget.style.boxShadow = '0 6px 16px rgba(16, 185, 129, 0.4)';
                                            }}
                                            onMouseOut={(e) => {
                                                e.currentTarget.style.transform = 'scale(1)';
                                                e.currentTarget.style.boxShadow = '0 4px 12px rgba(16, 185, 129, 0.25)';
                                            }}
                                        >
                                            ✓ Accept
                                        </button>
                                        <button
                                            onClick={() => handleRespondToRequest(request.id, 'reject')}
                                            style={{
                                                background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                                                color: 'white',
                                                border: '2px solid #ef4444',
                                                fontWeight: '600',
                                                minWidth: '100px',
                                                boxShadow: '0 4px 12px rgba(239, 68, 68, 0.25)',
                                                padding: '10px 20px',
                                                fontSize: '14px',
                                                borderRadius: '6px',
                                                cursor: 'pointer',
                                                transition: 'all 0.2s'
                                            }}
                                            onMouseOver={(e) => {
                                                e.currentTarget.style.transform = 'scale(1.05)';
                                                e.currentTarget.style.boxShadow = '0 6px 16px rgba(239, 68, 68, 0.4)';
                                            }}
                                            onMouseOut={(e) => {
                                                e.currentTarget.style.transform = 'scale(1)';
                                                e.currentTarget.style.boxShadow = '0 4px 12px rgba(239, 68, 68, 0.25)';
                                            }}
                                        >
                                            ✕ Decline
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* Tab Navigation */}
            <div style={{ 
                display: 'flex', 
                gap: '4px', 
                marginBottom: '0',
                maxWidth: '1200px',
                margin: '0 auto'
            }}>
                <button
                    onClick={() => setActiveTab('matchmaking')}
                    style={{
                        padding: '12px 24px',
                        fontSize: '16px',
                        fontWeight: '600',
                        border: 'none',
                        borderTopLeftRadius: '8px',
                        borderTopRightRadius: '8px',
                        backgroundColor: activeTab === 'matchmaking' ? 'white' : '#f8f9fa',
                        color: activeTab === 'matchmaking' ? '#667eea' : '#6c757d',
                        cursor: 'pointer',
                        transition: 'all 0.2s',
                        boxShadow: activeTab === 'matchmaking' ? '0 -2px 8px rgba(0,0,0,0.05)' : 'none'
                    }}
                >
                    Matchmaking
                </button>
                <button
                    onClick={() => !isBlockedByAdmin && setActiveTab('browse-connect')}
                    disabled={isBlockedByAdmin}
                    style={{
                        padding: '12px 24px',
                        fontSize: '16px',
                        fontWeight: '600',
                        border: 'none',
                        borderTopLeftRadius: '8px',
                        borderTopRightRadius: '8px',
                        backgroundColor: activeTab === 'browse-connect' ? 'white' : '#f8f9fa',
                        color: activeTab === 'browse-connect' ? '#667eea' : '#6c757d',
                        opacity: isBlockedByAdmin ? 0.5 : 1,
                        cursor: isBlockedByAdmin ? 'not-allowed' : 'pointer',
                        transition: 'all 0.2s',
                        boxShadow: activeTab === 'browse-connect' ? '0 -2px 8px rgba(0,0,0,0.05)' : 'none'
                    }}
                >
                    Browse & Connect
                </button>
            </div>

            {/* Matchmaking Tab */}
            {activeTab === 'matchmaking' && (
                        <>
            <div className='card' style={{ borderTopLeftRadius: '0', marginTop: '0', maxWidth: '1200px', margin: '0 auto' }}>
                <h3>Quick Actions</h3>
            <div style={actionsContainerStyle}>
                {/* Suggest Overlap removed */}
                
                {(role === 'senior' || role === 'admin') && (
                    <>
                        {!inQueue ? (
                            <button 
                                className='btn'
                                onClick={handleJoinQueue}
                                disabled={role === 'senior' && applicationStatus.status !== 'approved'}
                                style={{
                                    fontSize: '16px',
                                    padding: '12px 24px'
                                }}
                            >
                                🚀 Join Queue (I'm ready)
                            </button>
                        ) : (
                            <>
                                <div style={{ 
                                    background: 'linear-gradient(135deg, #e0f7fa 0%, #b2ebf2 100%)',
                                    border: '2px solid #00acc1',
                                    borderRadius: '12px',
                                    padding: '16px',
                                    marginBottom: '12px',
                                    textAlign: 'center'
                                }}>
                                    <div style={{ fontSize: '24px', marginBottom: '8px' }}>⏳</div>
                                    <div style={{ color: '#00838f', fontWeight: '600', fontSize: '16px' }}>
                                        You're in the queue!
                                    </div>
                                    <div style={{ color: '#00838f', fontSize: '14px', marginTop: '4px' }}>
                                        Waiting for a volunteer to connect...
                                    </div>
                                </div>
                                <button 
                                    className='btn'
                                    onClick={handleExitQueue}
                                    style={{
                                        background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                                        boxShadow: '0 4px 12px rgba(239, 68, 68, 0.4)'
                                    }}
                                >
                                    Exit Queue
                                </button>
                            </>
                        )}
                    </>
                )}
                
                {(role === 'volunteer' || role === 'admin') && (
                    <>
                        <button 
                            className='btn'
                            onClick={handleClaimRandom}
                        >
                            Pick from Queue (random)
                        </button>
                        
                        {/* Open Room moved to the selected senior banner */}
                    </>
                )}
                

            </div>
            </div>

            {(role === 'volunteer' || role === 'admin') && (
                <>
                    
                    <div className='card' style={cardStyle}>
                        <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span>👥</span> Live Queue
                            <span className='badge badge-info' style={{ marginLeft: 'auto' }}>
                                {pendingMatches.length} waiting
                            </span>
                        </h3>
                        
                        {pendingMatches.length === 0 && (
                            <div style={{ 
                                padding: '40px 20px', 
                                textAlign: 'center',
                                color: '#6c757d',
                                background: '#f8f9fa',
                                borderRadius: '8px'
                            }}>
                                <div style={{ fontSize: '48px', marginBottom: '12px' }}>🔍</div>
                                <div style={{ fontWeight: '500' }}>No seniors waiting</div>
                                <div style={{ fontSize: '14px', marginTop: '4px' }}>Check back soon!</div>
                            </div>
                        )}
                        {pendingMatches.length > 0 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            {pendingMatches.map(match => {
                                const matchPercentage = match.matchPercentage || 0;
                                const commonInterests = match.commonInterests || [];
                                const hasGoodMatch = matchPercentage >= 60;
                                const hasFairMatch = matchPercentage >= 30 && matchPercentage < 60;
                                
                                // Determine match quality color
                                let matchColor = '#dc3545'; // red for poor match
                                let matchBgColor = '#fee';
                                if (hasGoodMatch) {
                                    matchColor = '#28a745'; // green for good match
                                    matchBgColor = '#e8f5e9';
                                } else if (hasFairMatch) {
                                    matchColor = '#ffc107'; // yellow for fair match
                                    matchBgColor = '#fff8e1';
                                }
                                
                                return (
                                    <div key={match.id} style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        background: matchBgColor,
                                        borderRadius: '12px',
                                        padding: '16px',
                                        borderLeft: `5px solid ${matchColor}`,
                                        boxShadow: '0 2px 4px rgba(0,0,0,.05)',
                                        transition: 'transform 0.2s, box-shadow 0.2s',
                                        cursor: 'pointer'
                                    }}
                                    onMouseEnter={(e) => {
                                        e.currentTarget.style.transform = 'translateY(-2px)';
                                        e.currentTarget.style.boxShadow = '0 4px 8px rgba(0,0,0,.1)';
                                    }}
                                    onMouseLeave={(e) => {
                                        e.currentTarget.style.transform = 'translateY(0)';
                                        e.currentTarget.style.boxShadow = '0 2px 4px rgba(0,0,0,.05)';
                                    }}
                                    >
                                        <div style={{ flex: 1 }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px', flexWrap: 'wrap' }}>
                                                <strong style={{ fontSize: '16px' }}>
                                                    {match.name || `Senior #${match.user_id}`}
                                                </strong>
                                                <span style={{
                                                    background: matchColor,
                                                    color: '#fff',
                                                    padding: '4px 12px',
                                                    borderRadius: '20px',
                                                    fontSize: '13px',
                                                    fontWeight: '600',
                                                    letterSpacing: '0.5px'
                                                }}>
                                                    {matchPercentage}% match
                                                </span>
                                                {match.hasCommonLanguage && (
                                                    <span style={{
                                                        background: '#17a2b8',
                                                        color: '#fff',
                                                        padding: '4px 10px',
                                                        borderRadius: '20px',
                                                        fontSize: '12px',
                                                        fontWeight: '600'
                                                    }}>
                                                        🌐 Common Language
                                                    </span>
                                                )}
                                            </div>
                                            
                                            {commonInterests.length > 0 && (
                                                <div style={{
                                                    fontSize: '14px',
                                                    color: '#198754',
                                                    marginBottom: '6px',
                                                    fontWeight: '500',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '6px'
                                                }}>
                                                    <span style={{ fontSize: '16px' }}>✓</span>
                                                    <span>Common interests: {commonInterests.join(', ')}</span>
                                                </div>
                                            )}
                                            
                                            <div style={{ 
                                                fontSize: '13px', 
                                                color: '#6c757d',
                                                marginTop: '4px'
                                            }}>
                                                All interests: {(match.interests || []).join(', ') || 'no interests provided'}
                                            </div>
                                        </div>
                                        <button 
                                            className='btn'
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleClaimById(match.id, match.name || `Senior #${match.user_id}`);
                                            }}
                                            style={{
                                                background: `linear-gradient(135deg, ${matchColor} 0%, ${matchColor}dd 100%)`,
                                                color: 'white',
                                                border: `2px solid ${matchColor}`,
                                                fontWeight: '600',
                                                minWidth: '140px',
                                                boxShadow: `0 4px 12px ${matchColor}40`
                                            }}
                                        >
                                            Select →
                                        </button>
                                    </div>
                                );
                            })}
                            </div>
                        )}
                    </div>
                </>
            )}

            {role === 'senior' && request?.claimed_by && (
                <div style={{
                    background: 'linear-gradient(135deg, #d4edda 0%, #c3e6cb 100%)',
                    border: '2px solid #28a745',
                    borderRadius: '12px',
                    padding: '20px',
                    maxWidth: '1200px',
                    margin: '16px auto',
                    textAlign: 'center',
                    boxShadow: '0 4px 6px rgba(0,0,0,.1)'
                }}>
                    <div style={{ fontSize: '48px', marginBottom: '12px' }}>🎉</div>
                    <div style={{ fontSize: '20px', fontWeight: '700', color: '#155724', marginBottom: '8px' }}>
                        Paired!
                    </div>
                    <div style={{ color: '#155724', fontSize: '15px' }}>
                        A volunteer has connected with you.
                    </div>
                    {sessionId && (
                        <>
                            <div style={{ 
                                marginTop: '16px',
                                color: '#155724',
                                fontWeight: '500',
                                fontSize: '16px'
                            }}>
                                📞 The volunteer has opened the room. You can join now!
                            </div>
                            <button 
                                className='btn'
                                style={{ 
                                    marginTop: '16px',
                                    background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                                    fontSize: '16px',
                                    padding: '12px 32px',
                                    fontWeight: '600',
                                    boxShadow: '0 4px 12px rgba(16, 185, 129, 0.4)'
                                }}
                                onClick={() => navigate(`/lobby/${sessionId}`)}
                            >
                                Join Call →
                            </button>
                        </>
                    )}
                </div>
            )}

            {selectedSenior && (
                <div style={{
                    background: 'linear-gradient(135deg, #d4edda 0%, #c3e6cb 100%)',
                    border: '2px solid #28a745',
                    borderRadius: '12px',
                    padding: '20px',
                    maxWidth: '1200px',
                    margin: '16px auto',
                    textAlign: 'center',
                    boxShadow: '0 4px 6px rgba(0,0,0,.1)'
                }}>
                    <div style={{ fontSize: '48px', marginBottom: '12px' }}>🎉</div>
                    <div style={{ fontSize: '20px', fontWeight: '700', color: '#155724', marginBottom: '8px' }}>
                        Senior Selected
                    </div>
                    <div style={{ color: '#155724', fontSize: '15px', marginBottom: '12px' }}>
                        {selectedSenior.name}
                    </div>
                    <div style={{ color: '#155724', fontSize: '15px', marginBottom: '12px' }}>
                        You can now click "Open Room" to start the video call
                    </div>
                    <div>
                        <button
                            className='btn'
                            style={{
                                marginTop: '8px',
                                background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                                fontSize: '16px',
                                padding: '12px 32px',
                                fontWeight: '600',
                                boxShadow: '0 4px 12px rgba(16, 185, 129, 0.4)',
                                color: 'white',
                                border: 'none',
                                borderRadius: '8px',
                                cursor: 'pointer'
                            }}
                            onClick={handleOpenRoom}
                        >
                            Open Room →
                        </button>
                    </div>
                </div>
            )}
            
            {error && (
                <div style={{
                    background: '#f8d7da',
                    border: '2px solid #dc3545',
                    borderRadius: '12px',
                    padding: '16px',
                    margin: '16px 0',
                    color: '#721c24',
                    fontWeight: '500'
                }}>
                    ⚠️ {error}
                </div>
            )}
            
            {/* My Sessions Section */}
            <div className='card' style={cardStyle}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '8px' }}>
                    <h3 style={{ marginBottom: '0' }}>📋 My Sessions</h3>
                </div>
                
                {/* Tabs */}
                <div style={{
                    display: 'flex',
                    gap: '4px',
                    marginBottom: '20px',
                    borderBottom: '3px solid #e9ecef',
                    background: '#f8f9fa',
                    padding: '4px',
                    borderRadius: '8px 8px 0 0'
                }}>
                    <button
                        onClick={() => {
                            setSessionTab('active');
                            setSessionsPage(0);
                        }}
                        style={{
                            flex: 1,
                            padding: '12px 20px',
                            border: 'none',
                            background: sessionTab === 'active' ? '#fff' : 'transparent',
                            cursor: 'pointer',
                            fontSize: '15px',
                            fontWeight: sessionTab === 'active' ? '600' : '500',
                            color: sessionTab === 'active' ? '#0d6efd' : '#6c757d',
                            borderRadius: '6px',
                            transition: 'all 0.2s',
                            boxShadow: sessionTab === 'active' ? '0 2px 4px rgba(0,0,0,.1)' : 'none'
                        }}
                    >
                        <span style={{ marginRight: '8px' }}>🟢</span>
                        Active ({sessions.filter(s => {
                            // Treat future scheduled sessions as "scheduled meetings" (hide unless activated)
                            const scheduledAtMs = s.scheduled_at ? new Date(s.scheduled_at).getTime() : 0;
                            const isFutureScheduled = s.state === 'scheduled' && scheduledAtMs > Date.now();
                            if (isFutureScheduled) return activatedScheduledSessionIds.includes(s.id) && s.state !== 'ended';
                            // Include interview sessions (state==='interview') as active
                            if (s.state === 'interview') return true;
                            // Otherwise include matchmaking-origin sessions that aren't ended
                            return s.origin === 'match' && s.state !== 'ended';
                        }).length})
                    </button>
                    <button
                        onClick={() => {
                            setSessionTab('ended');
                            setSessionsPage(0);
                        }}
                        style={{
                            flex: 1,
                            padding: '12px 20px',
                            border: 'none',
                            background: sessionTab === 'ended' ? '#fff' : 'transparent',
                            cursor: 'pointer',
                            fontSize: '15px',
                            fontWeight: sessionTab === 'ended' ? '600' : '500',
                            color: sessionTab === 'ended' ? '#0d6efd' : '#6c757d',
                            borderRadius: '6px',
                            transition: 'all 0.2s',
                            boxShadow: sessionTab === 'ended' ? '0 2px 4px rgba(0,0,0,.1)' : 'none'
                        }}
                    >
                        <span style={{ marginRight: '8px' }}>⚫</span>
                        Ended ({sessions.filter(s => {
                            // Count ended matchmaking sessions and ended activated scheduled meetings
                            const scheduledAtMs = s.scheduled_at ? new Date(s.scheduled_at).getTime() : 0;
                            const wasFutureScheduled = s.scheduled_at && scheduledAtMs > Date.now();
                            if (s.state === 'ended' && wasFutureScheduled) return activatedScheduledSessionIds.includes(s.id);
                            return s.state === 'ended' && s.origin === 'match';
                        }).length})
                    </button>
                </div>
                
                {/* Session List */}
                {sessions && sessions.length > 0 && (() => {
                    // Show only sessions created via the matchmaking queue in both tabs
                    // Include matchmaking-origin sessions as before. Additionally, allow scheduled meetings
                    // to appear under Active/Ended only after the user has opened their lobby (activated them).
                    // Debug logging to help trace why scheduled meetings appear
                    try {
                        console.groupCollapsed && console.groupCollapsed('[Match] computing filteredSessions');
                        sessions.forEach(s => {
                            const info = {
                                id: s.id,
                                origin: s.origin,
                                state: s.state,
                                scheduled_at: s.scheduled_at,
                                activated: activatedScheduledSessionIds.includes(s.id)
                            };
                            console.log('[Match] session', info);
                        });
                    } catch (e) {
                        /* ignore logging errors */
                    } finally {
                        try { console.groupEnd && console.groupEnd(); } catch (e) {}
                    }

                    const filteredSessions = sessionTab === 'active'
                        // Active: include matchmaking sessions that aren't ended; treat future scheduled sessions (state==='scheduled' and scheduled_at in future)
                        // as scheduled meetings and hide them unless activated by the user.
                        ? sessions.filter(s => {
                            const scheduledAtMs = s.scheduled_at ? new Date(s.scheduled_at).getTime() : 0;
                            const isFutureScheduled = s.state === 'scheduled' && scheduledAtMs > Date.now();
                            if (isFutureScheduled) {
                                return activatedScheduledSessionIds.includes(s.id) && s.state !== 'ended';
                            }
                            // Include interviews explicitly
                            if (s.state === 'interview') return true;
                            return s.state !== 'ended' && s.origin === 'match';
                        })
                        // Ended: include ended matchmaking sessions and ended scheduled meetings that were activated
                        : sessions.filter(s => {
                            const scheduledAtMs = s.scheduled_at ? new Date(s.scheduled_at).getTime() : 0;
                            const wasFutureScheduled = s.scheduled_at && scheduledAtMs > Date.now();
                            if (s.state === 'ended' && wasFutureScheduled) return activatedScheduledSessionIds.includes(s.id);
                            return s.state === 'ended' && s.origin === 'match';
                        });
                    
                    if (filteredSessions.length === 0) {
                        return (
                            <div style={{ padding: '20px', textAlign: 'center', color: '#888' }}>
                                {sessionTab === 'active' 
                                    ? 'No active sessions' 
                                    : 'No ended sessions'}
                            </div>
                        );
                    }
                    
                    const sessionsPerPage = 10;
                    const startIndex = sessionsPage * sessionsPerPage;
                    const endIndex = startIndex + sessionsPerPage;
                    const paginatedSessions = filteredSessions.slice(startIndex, endIndex);
                    const totalPages = Math.ceil(filteredSessions.length / sessionsPerPage);
                    
                    return (
                        <>
                            {paginatedSessions.map(session => {
                                const isInterview = session.state === 'interview';
                                const isEnded = session.state === 'ended';
                                
                                // Determine who the other participant is
                                const token = localStorage.getItem('access');
                                let currentUserId = null;
                                if (token) {
                                    try {
                                        const payload = JSON.parse(atob(token.split('.')[1]));
                                        currentUserId = payload.id;
                                    } catch (e) {
                                        console.error('Failed to parse token:', e);
                                    }
                                }
                                
                                const isSenior = session.senior_id === currentUserId;
                                const otherParticipantName = isSenior 
                                    ? (session.volunteer_name || 'Volunteer')
                                    : (session.senior_name || 'Senior');
                                
                                return (
                                    <div 
                                        key={session.id}
                                        style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            gap: '12px',
                                            alignItems: 'center',
                                            background: 'linear-gradient(135deg, #f7f3ff 0%, #f3e8ff 100%)',
                                            opacity: isEnded ? 0.7 : 1,
                                            padding: '18px',
                                            borderRadius: '12px',
                                            border: '1px solid rgba(99,102,241,0.08)',
                                            boxShadow: '0 6px 18px rgba(99,102,241,0.08)',
                                            margin: '8px 0',
                                            transition: 'all 0.15s ease-in-out'
                                        }}
                                        onMouseEnter={(e) => {
                                            if (!isEnded) {
                                                (e.currentTarget as HTMLDivElement).style.transform = 'translateY(-3px)';
                                                (e.currentTarget as HTMLDivElement).style.boxShadow = '0 6px 20px rgba(16,24,40,0.06)';
                                            }
                                        }}
                                        onMouseLeave={(e) => {
                                            (e.currentTarget as HTMLDivElement).style.transform = 'translateY(0)';
                                            (e.currentTarget as HTMLDivElement).style.boxShadow = '0 2px 6px rgba(16,24,40,0.03)';
                                        }}
                                    >
                                        <div style={{ flex: 1 }}>
                                            <div style={{ marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                <strong style={{ fontSize: '18px', color: '#1f2937' }}>
                                                    {isInterview ? '🎤 Interview' : '📞 Video Call'}
                                                </strong>
                                                <span style={{ display: 'flex', alignItems: 'center', gap: '8px', marginLeft: 6 }}>
                                                    <span style={{ fontSize: '13px', color: '#9ca3af' }}>with</span>
                                                    <span style={{ fontWeight: 800, color: '#111827', fontSize: '16px' }}>{otherParticipantName}</span>
                                                </span>
                                            </div>

                                            {/* Date / Time row + interests / languages (interests above languages) */}
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                                    <div style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '8px',
                                                        background: '#f3e8ff',
                                                        color: '#6b21a8',
                                                        padding: '6px 10px',
                                                        borderRadius: '9999px',
                                                        fontSize: '15px',
                                                        fontWeight: 600
                                                    }}>
                                                        <span>📅</span>
                                                        {formatDateDDMM(session.scheduled_at || session.created_at || '')}
                                                    </div>

                                                    <div style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '8px',
                                                        background: '#ecfeff',
                                                        color: '#065f46',
                                                        padding: '6px 10px',
                                                        borderRadius: '9999px',
                                                        fontSize: '15px',
                                                        fontWeight: 600
                                                    }}>
                                                        <span>⏰</span>
                                                        {formatTime12HourSG(session.scheduled_at || session.created_at || '')}
                                                    </div>
                                                </div>

                                                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                                                    {(() => {
                                                        // Fallback to other participant's profile if session lacks explicit interests/languages
                                                        const otherId = (session.senior_id === (user?.id) ? session.volunteer_id : session.senior_id) as number | undefined;
                                                        const otherProfile = otherId ? otherProfiles[otherId] : null;

                                                        const sInterests = (session as any).interests && (session as any).interests.length
                                                            ? (typeof (session as any).interests === 'string'
                                                                ? (session as any).interests.split(',').map((i: string) => i.trim())
                                                                : Array.isArray((session as any).interests) ? (session as any).interests : [])
                                                            : (otherProfile && otherProfile.profile && otherProfile.profile.interests) ? otherProfile.profile.interests : [];

                                                        const commonInterests = (session as any).commonInterests && (session as any).commonInterests.length
                                                            ? (session as any).commonInterests
                                                            : [];

                                                        const commonLanguages = (session as any).commonLanguages && (session as any).commonLanguages.length
                                                            ? (session as any).commonLanguages
                                                            : (otherProfile && otherProfile.profile && otherProfile.profile.languages) ? otherProfile.profile.languages : [];

                                                        return (
                                                            <>
                                                                {commonInterests.length > 0 && (
                                                                    <div style={{
                                                                        width: '100%',
                                                                        display: 'flex',
                                                                        alignItems: 'center',
                                                                        gap: '10px',
                                                                        background: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)',
                                                                        color: '#92400e',
                                                                        padding: '8px 12px',
                                                                        borderRadius: '9999px',
                                                                        fontSize: '14px',
                                                                        fontWeight: 600,
                                                                        marginBottom: '4px'
                                                                    }}>
                                                                        <span style={{ fontSize: '15px' }}>💡</span>
                                                                        <span>{commonInterests.join(', ')}</span>
                                                                    </div>
                                                                )}

                                                                {sInterests.length > 0 && (
                                                                    <div style={{
                                                                        width: '100%',
                                                                        display: 'flex',
                                                                        alignItems: 'center',
                                                                        gap: '10px',
                                                                        background: '#fff7ed',
                                                                        color: '#7c2d12',
                                                                        padding: '6px 12px',
                                                                        borderRadius: '9999px',
                                                                        fontSize: '13px',
                                                                        marginBottom: '4px'
                                                                    }}>
                                                                        <span style={{ fontSize: '15px' }}>✨</span>
                                                                        <span>{sInterests.join(', ')}</span>
                                                                    </div>
                                                                )}

                                                                {commonLanguages.length > 0 && (
                                                                    <div style={{
                                                                        width: '100%',
                                                                        display: 'flex',
                                                                        alignItems: 'center',
                                                                        gap: '10px',
                                                                        background: '#e6f2ff',
                                                                        color: '#0f4c81',
                                                                        padding: '8px 12px',
                                                                        borderRadius: '9999px',
                                                                        fontSize: '14px',
                                                                        fontWeight: 600
                                                                    }}>
                                                                        <span style={{ fontSize: '15px' }}>🌐</span>
                                                                        <span>{commonLanguages.join(', ')}</span>
                                                                    </div>
                                                                )}
                                                            </>
                                                        );
                                                    })()}
                                                </div>
                                            </div>
                                        </div>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginLeft: '12px', alignItems: 'center', justifyContent: 'center', alignSelf: 'center', height: '100%' }}>
                                            {!isEnded && (
                                                <>
                                                    <button
                                                        className="btn"
                                                        onClick={() => {
                                                            // If this is a scheduled meeting, mark it as activated so it will appear under My Sessions
                                                            if (session.scheduled_at) {
                                                                markSessionActivated(session.id);
                                                            }
                                                            navigate(`/lobby/${session.id}`);
                                                        }}
                                                        style={{
                                                            minHeight: '64px',
                                                            width: '160px',
                                                            padding: '0 22px',
                                                            fontSize: '15px',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            borderRadius: '10px'
                                                        }}
                                                    >
                                                        {isInterview ? 'Join Interview' : 'Open Lobby'}
                                                    </button>
                                                    <button
                                                        className="btn"
                                                        onClick={() => handleEndSession(session.id)}
                                                        style={{ 
                                                            background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                                                            boxShadow: '0 4px 12px rgba(239, 68, 68, 0.4)',
                                                            minHeight: '64px',
                                                            width: '160px',
                                                            padding: '0 18px',
                                                            fontSize: '15px',
                                                            borderRadius: '10px',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            color: 'white'
                                                        }}
                                                    >
                                                        End Session
                                                    </button>
                                                </>
                                            )}
                                            {isEnded && (
                                                <span style={{ 
                                                    color: '#6c757d', 
                                                    fontSize: '14px',
                                                    fontStyle: 'italic' 
                                                }}>
                                                    Session ended
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                            
                            {totalPages > 1 && (
                                <div style={{
                                    display: 'flex',
                                    justifyContent: 'flex-end',
                                    alignItems: 'center',
                                    gap: '10px',
                                    marginTop: '15px',
                                    paddingTop: '10px',
                                    borderTop: '1px solid #e0e0e0'
                                }}>
                                    <span style={{ fontSize: '14px', color: '#666' }}>
                                        Page {sessionsPage + 1} of {totalPages}
                                    </span>
                                    <button
                                        className="btn"
                                        onClick={() => setSessionsPage(p => Math.max(0, p - 1))}
                                        disabled={sessionsPage === 0}
                                        style={{
                                            padding: '4px 12px',
                                            opacity: sessionsPage === 0 ? 0.5 : 1,
                                            cursor: sessionsPage === 0 ? 'not-allowed' : 'pointer'
                                        }}
                                    >
                                        ← Prev
                                    </button>
                                    <button
                                        className="btn"
                                        onClick={() => setSessionsPage(p => Math.min(totalPages - 1, p + 1))}
                                        disabled={sessionsPage >= totalPages - 1}
                                        style={{
                                            padding: '4px 12px',
                                            opacity: sessionsPage >= totalPages - 1 ? 0.5 : 1,
                                            cursor: sessionsPage >= totalPages - 1 ? 'not-allowed' : 'pointer'
                                        }}
                                    >
                                        Next →
                                    </button>
                                </div>
                            )}
                        </>
                    );
                })()}
                
                {(!sessions || sessions.length === 0) && (
                    <div style={{ padding: '20px', textAlign: 'center', color: '#888' }}>
                        No sessions yet
                    </div>
                )}
            </div>
            </>
            )}

            {/* Browse & Connect Tab */}
            {activeTab === 'browse-connect' && (
            <div className="card" style={{ borderTopLeftRadius: '0', marginTop: '0' }}>
                <h3>Browse & Connect</h3>
                <p style={{ marginBottom: '20px', color: '#666' }}>
                    Browse when others are available and request meetings. Click on a date to view available time slots.
                </p>

                {isBlockedByAdmin && (
                    <div style={{
                        backgroundColor: applicationStatus.status === 'denied' ? '#f8d7da' : '#fff3cd',
                        color: applicationStatus.status === 'denied' ? '#721c24' : '#856404',
                        padding: '16px',
                        borderRadius: '10px',
                        marginBottom: '16px',
                        border: `2px solid ${applicationStatus.status === 'denied' ? '#f5c6cb' : '#ffeaa7'}`
                    }}>
                        <strong style={{ display: 'block', marginBottom: '6px' }}>
                            {applicationStatus.status === 'denied' ? 'Application Denied' : 'Scheduling Disabled'}
                        </strong>
                        <div style={{ lineHeight: 1.4 }}>
                            {applicationStatus.status === 'denied'
                                ? 'Your application has been denied. Scheduling and Browse & Connect are disabled. Please contact support.'
                                : 'Scheduling and Browse & Connect are disabled until your application is approved by an admin.'}
                        </div>
                    </div>
                )}

                {/* Calendar */}
                <div>
                    {/* Month/Year Navigation */}
                    <div style={calendarHeaderStyle}>
                        <div style={{ 
                            fontSize: '24px', 
                            fontWeight: '700',
                            color: '#1f2937',
                            flex: 1,
                            letterSpacing: '-0.5px',
                            textShadow: '0 1px 2px rgba(0, 0, 0, 0.05)'
                        }}>
                            {monthNames[selectedMonth]} {selectedYear}
                        </div>
                        <div style={navigationButtonsStyle}>
                            <button 
                                style={navButtonStyle}
                                onClick={() => {
                                    const newMonth = selectedMonth === 0 ? 11 : selectedMonth - 1;
                                    const newYear = selectedMonth === 0 ? selectedYear - 1 : selectedYear;
                                    setSelectedMonth(newMonth);
                                    setSelectedYear(newYear);
                                }}
                                onMouseEnter={(e) => {
                                    e.currentTarget.style.background = 'linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%)';
                                }}
                                onMouseLeave={(e) => {
                                    e.currentTarget.style.background = 'linear-gradient(135deg, #a78bfa 0%, #8b5cf6 100%)';
                                }}
                            >
                                ←
                            </button>
                            <button 
                                style={navButtonStyle}
                                onClick={() => {
                                    const newMonth = selectedMonth === 11 ? 0 : selectedMonth + 1;
                                    const newYear = selectedMonth === 11 ? selectedYear + 1 : selectedYear;
                                    setSelectedMonth(newMonth);
                                    setSelectedYear(newYear);
                                }}
                                onMouseEnter={(e) => {
                                    e.currentTarget.style.background = 'linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%)';
                                }}
                                onMouseLeave={(e) => {
                                    e.currentTarget.style.background = 'linear-gradient(135deg, #a78bfa 0%, #8b5cf6 100%)';
                                }}
                            >
                                →
                            </button>
                        </div>
                    </div>

                    {/* Calendar Grid */}
                    <div style={{ 
                        display: 'grid', 
                        gridTemplateColumns: 'repeat(7, 1fr)', 
                        gap: '8px',
                        marginTop: '16px'
                    }}>
                        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                            <div key={day} style={{
                                textAlign: 'center',
                                fontWeight: '600',
                                color: '#6b7280',
                                fontSize: '14px',
                                padding: '8px'
                            }}>
                                {day}
                            </div>
                        ))}
                        
                        {(() => {
                            const calendarDays: JSX.Element[] = [];
                            const firstDay = new Date(selectedYear, selectedMonth, 1);
                            const startingDayOfWeek = firstDay.getDay();
                            const daysInMonth = new Date(selectedYear, selectedMonth + 1, 0).getDate();
                            const today = new Date();
                            today.setHours(0, 0, 0, 0);
                            
                            // Group available slots by date
                            const availableDates = new Set<string>();
                            availableSeniors.forEach(slot => {
                                const dateStr = slot.date.split('T')[0];
                                availableDates.add(dateStr);
                            });
                            
                            // Empty cells
                            for (let i = 0; i < startingDayOfWeek; i++) {
                                calendarDays.push(<div key={`empty-${i}`}></div>);
                            }
                            
                            // Days of month
                            for (let day = 1; day <= daysInMonth; day++) {
                                const dateStr = formatDate(selectedYear, selectedMonth, day);
                                const hasAvailability = availableDates.has(dateStr);
                                const isSelected = volunteerSelectedDate === dateStr;
                                const dateObj = new Date(selectedYear, selectedMonth, day);
                                const isPast = dateObj < today;
                                
                                let bgColor = 'white';
                                let textColor = '#1f2937';
                                let border = '1px solid #e5e7eb';
                                let shadow = 'none';
                                let cursor = 'pointer';
                                
                                if (isSelected) {
                                    bgColor = 'linear-gradient(135deg, #3b82f6 0%, #60a5fa 100%)';
                                    textColor = 'white';
                                    border = '3px solid #2563eb';
                                    shadow = '0 2px 8px rgba(59, 130, 246, 0.35)';
                                } else if (hasAvailability) {
                                    bgColor = 'linear-gradient(135deg, #10b981 0%, #34d399 100%)';
                                    textColor = 'white';
                                    shadow = '0 2px 4px rgba(16, 185, 129, 0.2)';
                                }
                                
                                if (isPast) {
                                    cursor = 'default';
                                }
                                
                                calendarDays.push(
                                    <div
                                        key={day}
                                        style={{
                                            padding: '12px 8px',
                                            textAlign: 'center',
                                            cursor,
                                            background: bgColor,
                                            color: textColor,
                                            border,
                                            borderRadius: '8px',
                                            fontWeight: hasAvailability || isSelected ? '600' : '500',
                                            opacity: isPast ? 0.5 : 1,
                                            transition: 'all 0.2s',
                                            boxShadow: shadow
                                        }}
                                        onClick={() => !isPast && setVolunteerSelectedDate(dateStr)}
                                        onMouseEnter={(e) => {
                                            if (!isPast && !isSelected) {
                                                e.currentTarget.style.transform = 'scale(1.05)';
                                                e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)';
                                            }
                                        }}
                                        onMouseLeave={(e) => {
                                            e.currentTarget.style.transform = 'scale(1)';
                                            e.currentTarget.style.boxShadow = shadow;
                                        }}
                                    >
                                        {day}
                                    </div>
                                );
                            }
                            
                            return calendarDays;
                        })()}
                    </div>

                    {volunteerSelectedDate && (
                        <button 
                            className="btn btn-secondary" 
                            onClick={() => setVolunteerSelectedDate(null)}
                            style={{ marginTop: '16px' }}
                        >
                            Clear Selection - Show All Dates
                        </button>
                    )}
                </div>
            
                {/* Available Time Slots Section */}
                <h3 style={{ marginTop: '40px' }}>Available Time Slots</h3>
                <p style={{ marginBottom: '20px', color: '#666' }}>
                    {volunteerSelectedDate 
                        ? `Showing slots for ${new Date(volunteerSelectedDate).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Singapore' })}`
                        : 'Browse available time slots and request to connect with others. Select a date on the calendar above to filter.'}
                </p>

                {availableSeniors.length === 0 ? (
                    <div style={{ 
                        padding: '40px', 
                        textAlign: 'center', 
                        color: '#999',
                        fontStyle: 'italic'
                    }}>
                        No one has posted availability yet. Check back later!
                    </div>
                ) : (
                    <div>
                        {/* Group slots by date */}
                        {(() => {
                            const slotsByDate = new Map<string, any[]>();
                            availableSeniors.forEach(slot => {
                                const dateStr = slot.date.split('T')[0];
                                if (!slotsByDate.has(dateStr)) {
                                    slotsByDate.set(dateStr, []);
                                }
                                slotsByDate.get(dateStr)!.push(slot);
                            });

                            const sortedDates = Array.from(slotsByDate.keys()).sort();
                            
                            // Filter by selected date if one is selected
                            const datesToShow = volunteerSelectedDate 
                                ? sortedDates.filter(d => d === volunteerSelectedDate)
                                : sortedDates;
                            
                            if (datesToShow.length === 0 && volunteerSelectedDate) {
                                return (
                                    <div style={{ 
                                        padding: '40px', 
                                        textAlign: 'center', 
                                        color: '#999',
                                        fontStyle: 'italic'
                                    }}>
                                        No available slots for this date. Try selecting a different date.
                                    </div>
                                );
                            }

                            return datesToShow.map(dateStr => {
                                const slots = slotsByDate.get(dateStr)!;
                                const date = new Date(dateStr);
                                const dayName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][date.getDay()];
                                const day = date.getDate();
                                const month = date.getMonth() + 1;
                                const year = date.getFullYear();

                                return (
                                    <div key={dateStr} style={{ marginBottom: '24px' }}>
                                        <h4 style={{ 
                                            marginBottom: '12px',
                                            fontSize: '18px',
                                            color: '#1f2937',
                                            borderBottom: '2px solid #e5e7eb',
                                            paddingBottom: '8px'
                                        }}>
                                            {dayName}, {day}-{month}-{year}
                                        </h4>
                                        
                                        <div style={{ display: 'grid', gap: '12px' }}>
                                            {slots.map((slot, idx) => {
                                                const timeStr = slot.time_slot.substring(0, 5);
                                                
                                                // Get match data from API response
                                                const matchPercentage = slot.matchPercentage || 0;
                                                const commonInterests = slot.commonInterests || [];
                                                const commonLanguages = slot.commonLanguages || [];
                                                
                                                // Handle all interests
                                                let allInterests: string[] = [];
                                                if (slot.interests) {
                                                    if (typeof slot.interests === 'string') {
                                                        allInterests = slot.interests.split(',').map((i: string) => i.trim());
                                                    } else if (Array.isArray(slot.interests)) {
                                                        allInterests = slot.interests;
                                                    }
                                                }
                                                
                                                // Determine match color
                                                let matchColor = '#dc3545'; // red
                                                if (matchPercentage >= 60) matchColor = '#28a745'; // green
                                                else if (matchPercentage >= 30) matchColor = '#ffc107'; // yellow/orange
                                                
                                                return (
                                                    <div 
                                                        key={idx}
                                                        style={{
                                                            display: 'flex',
                                                            justifyContent: 'space-between',
                                                            alignItems: 'center',
                                                            background: matchPercentage >= 60 ? '#e8f5e9' : matchPercentage >= 30 ? '#fff8e1' : '#ffebee',
                                                            borderRadius: '12px',
                                                            padding: '18px',
                                                            borderLeft: `5px solid ${matchColor}`,
                                                            boxShadow: '0 2px 4px rgba(0,0,0,.05)',
                                                            transition: 'transform 0.2s, box-shadow 0.2s',
                                                            cursor: 'pointer'
                                                        }}
                                                        onMouseEnter={(e) => {
                                                            e.currentTarget.style.transform = 'translateY(-2px)';
                                                            e.currentTarget.style.boxShadow = '0 4px 8px rgba(0,0,0,.1)';
                                                        }}
                                                        onMouseLeave={(e) => {
                                                            e.currentTarget.style.transform = 'translateY(0)';
                                                            e.currentTarget.style.boxShadow = '0 2px 4px rgba(0,0,0,.05)';
                                                        }}
                                                    >
                                                        <div style={{ flex: 1 }}>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px', flexWrap: 'wrap' }}>
                                                                <strong style={{ fontSize: '16px', color: '#1f2937' }}>
                                                                    {slot.name || slot.email}
                                                                </strong>
                                                                <span style={{
                                                                    background: matchColor,
                                                                    color: '#fff',
                                                                    padding: '4px 12px',
                                                                    borderRadius: '20px',
                                                                    fontSize: '13px',
                                                                    fontWeight: '600',
                                                                    letterSpacing: '0.5px'
                                                                }}>
                                                                    {matchPercentage}% match
                                                                </span>
                                                                <span style={{
                                                                    background: '#3b82f6',
                                                                    color: '#fff',
                                                                    padding: '4px 12px',
                                                                    borderRadius: '20px',
                                                                    fontSize: '13px',
                                                                    fontWeight: '600',
                                                                    letterSpacing: '0.5px'
                                                                }}>
                                                                    🕐 {timeStr}
                                                                </span>
                                                                {commonLanguages.length > 0 && (
                                                                    <span style={{
                                                                        background: '#17a2b8',
                                                                        color: '#fff',
                                                                        padding: '4px 10px',
                                                                        borderRadius: '20px',
                                                                        fontSize: '12px',
                                                                        fontWeight: '600'
                                                                    }}>
                                                                        🌐 {commonLanguages.join(', ')}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            
                                                            {commonInterests.length > 0 && (
                                                                <div style={{
                                                                    fontSize: '14px',
                                                                    color: '#198754',
                                                                    marginBottom: '6px',
                                                                    fontWeight: '500',
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    gap: '6px'
                                                                }}>
                                                                    <span style={{ fontSize: '16px' }}>✓</span>
                                                                    <span>Common interests: {commonInterests.join(', ')}</span>
                                                                </div>
                                                            )}
                                                            
                                                            <div style={{ 
                                                                fontSize: '13px', 
                                                                color: '#6c757d',
                                                                marginTop: '4px'
                                                            }}>
                                                                All interests: {allInterests.join(', ') || 'no interests provided'}
                                                            </div>
                                                        </div>
                                                        
                                                        <button
                                                            className="btn"
                                                            style={{
                                                                background: `linear-gradient(135deg, ${matchColor} 0%, ${matchColor}dd 100%)`,
                                                                color: 'white',
                                                                border: `2px solid ${matchColor}`,
                                                                fontWeight: '600',
                                                                minWidth: '140px',
                                                                boxShadow: `0 4px 12px ${matchColor}40`,
                                                                padding: '10px 20px',
                                                                fontSize: '14px',
                                                                ...(isBlockedByAdmin ? { opacity: 0.5, cursor: 'not-allowed' } : {})
                                                            }}
                                                            onClick={() => handleBookSlot(
                                                                slot.user_id,
                                                                slot.name || slot.email,
                                                                dateStr,
                                                                timeStr
                                                            )}
                                                            disabled={isBlockedByAdmin}
                                                            title={isBlockedByAdmin ? 'Scheduling disabled until your application is approved' : undefined}
                                                            aria-disabled={isBlockedByAdmin}
                                                        >
                                                            Request Meeting →
                                                        </button>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                );
                            });
                        })()}
                    </div>
                )}
            </div>
            )}

            {/* Show All Notifications Modal */}
            {showAllNotificationsModal && (
                <div style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: 'rgba(0,0,0,0.5)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 1000
                }}
                    onClick={() => setShowAllNotificationsModal(false)}
                >
                    <div style={{
                        backgroundColor: 'white',
                        borderRadius: '12px',
                        padding: '24px',
                        maxWidth: '600px',
                        width: '90%',
                        maxHeight: '80vh',
                        display: 'flex',
                        flexDirection: 'column',
                        boxShadow: '0 10px 40px rgba(0,0,0,0.2)'
                    }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                            <h2 style={{ margin: 0, fontSize: '24px', color: '#333' }}>All Notifications</h2>
                            <button 
                                onClick={() => setShowAllNotificationsModal(false)}
                                style={{
                                    background: 'none',
                                    border: 'none',
                                    fontSize: '28px',
                                    cursor: 'pointer',
                                    color: '#666',
                                    padding: '0',
                                    width: '32px',
                                    height: '32px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center'
                                }}
                            >
                                ×
                            </button>
                        </div>
                        
                        <div style={{ 
                            overflowY: 'auto', 
                            display: 'flex', 
                            flexDirection: 'column', 
                            gap: '12px',
                            paddingRight: '8px'
                        }}>
                            {/* Acknowledgment Notifications */}
                            {ackNotifications.slice().reverse().map((notification: any) => {
                                // Fix: accepted should be GREEN, rejected/cancelled should be RED
                                const isAccepted = notification.type === 'accepted' || notification.type === 'meeting_request_accepted';
                                const bgColor = isAccepted ? '#dcfce7' : '#fee2e2';
                                const borderColor = isAccepted ? '#10b981' : '#ef4444';
                                const textColor = isAccepted ? '#065f46' : '#991b1b';
                                const icon = isAccepted ? '✓' : '✕';
                                
                                return (
                                    <div 
                                        key={notification.id}
                                        style={{
                                            padding: '16px',
                                            backgroundColor: bgColor,
                                            borderLeft: `4px solid ${borderColor}`,
                                            borderRadius: '8px',
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            fontSize: '14px',
                                            color: textColor,
                                            fontWeight: '500'
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                            <span style={{ fontSize: '18px' }}>{icon}</span>
                                            <span>{notification.message}</span>
                                        </div>
                                        <button 
                                            onClick={() => dismissNotification(notification.id)}
                                            style={{
                                                background: 'none',
                                                border: 'none',
                                                fontSize: '18px',
                                                cursor: 'pointer',
                                                color: textColor,
                                                padding: '4px 8px',
                                                opacity: 0.6,
                                                transition: 'opacity 0.2s'
                                            }}
                                            onMouseEnter={(e) => e.currentTarget.style.opacity = '1'}
                                            onMouseLeave={(e) => e.currentTarget.style.opacity = '0.6'}
                                        >
                                            ×
                                        </button>
                                    </div>
                                );
                            })}
                            
                            {/* Pending Request Notifications */}
                            {pendingRequests.slice().reverse().map((request: any) => {
                                const { date: dateStr, time: timeStr } = formatDateTime(request.slot_date, request.slot_time);
                                
                                return (
                                    <div 
                                        key={request.id}
                                        style={{
                                            padding: '16px',
                                            backgroundColor: '#ede9fe',
                                            border: '2px solid #8b5cf6',
                                            borderRadius: '8px',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: '12px'
                                        }}
                                    >
                                        <div>
                                            <div style={{ fontWeight: '700', fontSize: '16px', color: '#5b21b6', marginBottom: '4px' }}>
                                                {request.requester_name || 'Someone'} requests a meeting
                                            </div>
                                            <div style={{ fontSize: '14px', color: '#6b21a8' }}>
                                                {dateStr} at {timeStr}
                                            </div>
                                        </div>
                                        <div style={{ display: 'flex', gap: '8px' }}>
                                            <button 
                                                onClick={() => handleRespondToRequest(request.id, 'accept')}
                                                style={{
                                                    flex: 1,
                                                    padding: '8px 16px',
                                                    background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                                                    color: 'white',
                                                    border: 'none',
                                                    borderRadius: '6px',
                                                    cursor: 'pointer',
                                                    fontWeight: '600',
                                                    fontSize: '14px'
                                                }}
                                            >
                                                ✓ Accept
                                            </button>
                                            <button 
                                                onClick={() => handleRespondToRequest(request.id, 'reject')}
                                                style={{
                                                    flex: 1,
                                                    padding: '8px 16px',
                                                    background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                                                    color: 'white',
                                                    border: 'none',
                                                    borderRadius: '6px',
                                                    cursor: 'pointer',
                                                    fontWeight: '600',
                                                    fontSize: '14px'
                                                }}
                                            >
                                                ✕ Decline
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>
            )}
        
        
        </div>

    );
}
