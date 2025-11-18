import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import InfoModal from '../components/InfoModal';
import ConfirmModal from '../components/ConfirmModal';
import { jwtDecode } from 'jwt-decode';
import { api } from '../api';

// Add global style for dropdown options menu
const globalStyles = `
    select {
        box-sizing: border-box;
    }
    
    /* Style the dropdown menu border on Chrome/Edge */
    select::-webkit-scrollbar {
        width: 12px;
    }
    
    /* Firefox dropdown menu */
    @-moz-document url-prefix() {
        select option {
            border: 2px solid #8b5cf6 !important;
        }
    }
    
    /* Attempt to style native dropdown on Chromium browsers */
    select option {
        padding: 8px;
        border: 2px solid #8b5cf6;
        border-radius: 4px;
    }
    
    /* Add purple border to the dropdown popup container (browser-specific) */
    select:focus {
        outline: 2px solid #8b5cf6;
        outline-offset: 2px;
    }
`;

// Types and interfaces
interface TokenPayload {
    email?: string;
    role?: string;
}

interface AvailabilitySlot {
    date: string; // YYYY-MM-DD format
    timeSlots: string[]; // e.g., ["09:00", "10:00", "14:00"]
}

// Helper functions
const getUserFromToken = (): { email: string; role: string } | null => {
    try {
        const token = localStorage.getItem('access') || '';
        const decoded = jwtDecode<TokenPayload>(token);
        return {
            email: decoded.email || '',
            role: decoded.role || ''
        };
    } catch {
        return null;
    }
};

// Main component
export default function Schedule(): JSX.Element {
    const user = getUserFromToken();
    const isSenior = user?.role === 'senior';
    const navigate = useNavigate();

    const [applicationStatus, setApplicationStatus] = useState<{ status: 'approved' | 'pending' | 'denied' | null }>({ status: null });

    // Check application status for seniors (exported to component scope so other handlers can call it)
    const checkApplicationStatus = async () => {
        if (!isSenior) return;
        try {
            const statusData = await api('/auth/application-status');
            setApplicationStatus(statusData);
        } catch (err) {
            console.error('Failed to fetch application status via api():', err);
            // Treat unknown/error as pending so both pages show the same pending banner
            setApplicationStatus({ status: 'pending' });
        }
    };

    useEffect(() => {
        checkApplicationStatus();
    }, [isSenior]);

    // Poll for application status changes as a minimal fallback in case websocket
    // notifications are not emitted for admin approval. Poll only while the user
    // is a senior and not yet approved.
    useEffect(() => {
        if (!isSenior) return;
        if (applicationStatus.status === 'approved') return;

        const iv = setInterval(() => {
            checkApplicationStatus();
        }, 5000);

        return () => clearInterval(iv);
    }, [isSenior, applicationStatus.status]);

    const isBlockedByAdmin = isSenior && applicationStatus.status !== 'approved';

    // Tab state
    const [activeTab, setActiveTab] = useState<'my-availability' | 'upcoming-meetings' | 'pending-requests'>('my-availability');

    // Calendar state - for seniors, lock to current month
    const today = new Date();
    const [currentDate, setCurrentDate] = useState(new Date());
    const [selectedMonth, setSelectedMonth] = useState(today.getMonth());
    const [selectedYear, setSelectedYear] = useState(today.getFullYear());
    const [selectedDateForTime, setSelectedDateForTime] = useState<string | null>(null);
    const [timeSlotsByDate, setTimeSlotsByDate] = useState<Map<string, Set<string>>>(new Map());
    const [savedTimeSlotsByDate, setSavedTimeSlotsByDate] = useState<Map<string, Set<string>>>(new Map());
    const [slotsToDelete, setSlotsToDelete] = useState<Map<string, Set<string>>>(new Map()); // Track slots marked for deletion
    const [bookedSlots, setBookedSlots] = useState<Map<string, Set<string>>>(new Map()); // Purple overlay for booked slots
    const [upcomingMeetings, setUpcomingMeetings] = useState<any[]>([]); // Upcoming scheduled meetings
    const [error, setError] = useState<string | null>(null);
    const [pendingRequests, setPendingRequests] = useState<any[]>([]); // Incoming meeting requests
    const [ackNotifications, setAckNotifications] = useState<any[]>([]); // Acknowledgment notifications (accepted/rejected)
    // Add ack notification only if message isn't already present
    const addAckNotificationUnique = (notif: any) => {
        setAckNotifications(prev => {
            if (prev.some(n => n.message === notif.message)) return prev;
            return [...prev, notif];
        });
    };
    const [infoModal, setInfoModal] = useState<{ title?: string; message?: string } | null>(null);
    const showInfoModalUnique = (modal: { title?: string; message?: string } | null) => {
        setInfoModal(prev => {
            if (!modal) return null;
            if (prev && prev.title === modal.title && prev.message === modal.message) return prev;
            return modal;
        });
    };
    const [cancelConfirm, setCancelConfirm] = useState<number | null>(null);
    const [showAllNotificationsModal, setShowAllNotificationsModal] = useState(false); // Modal for all notifications
    const [userProfile, setUserProfile] = useState<any>(null); // Full user profile with languages and interests
    
    // Custom dropdown state
    const [monthDropdownOpen, setMonthDropdownOpen] = useState(false);
    const [yearDropdownOpen, setYearDropdownOpen] = useState(false);

    const timeSlots = [
        '09:00', '10:00', '11:00', '12:00',
        '13:00', '14:00', '15:00', '16:00',
        '17:00', '18:00', '19:00', '20:00'
    ];

    // Load upcoming meetings and booked slots (defined outside useEffect so it can be reused)
    const loadUpcomingMeetings = async () => {
        try {
            console.log('[Schedule] Loading upcoming meetings...');
            const token = localStorage.getItem('access');
            const response = await fetch('/api/sessions/upcoming', {
                headers: { 'Authorization': `Bearer ${token}` }
            });

            console.log('[Schedule] Response status:', response.status);
            
            if (response.ok) {
                const meetings = await response.json();
                console.log('[Schedule] Loaded meetings:', meetings);
                setUpcomingMeetings(meetings);
                
                // Build map of booked slots (date -> times) for purple overlay
                const bookedMap = new Map<string, Set<string>>();
                meetings.forEach((meeting: any) => {
                    if (meeting.scheduled_at) {
                        // Parse scheduled_at as local time to avoid timezone shifts
                        const scheduledAtStr = meeting.scheduled_at;
                        const [datePart, timePart] = scheduledAtStr.includes('T') 
                            ? scheduledAtStr.split('T') 
                            : scheduledAtStr.split(' ');
                        const dateStr = datePart; // YYYY-MM-DD
                        const timeStr = timePart.slice(0, 5); // HH:MM (remove seconds)
                        
                        if (!bookedMap.has(dateStr)) {
                            bookedMap.set(dateStr, new Set());
                        }
                        bookedMap.get(dateStr)!.add(timeStr);
                    }
                });
                setBookedSlots(bookedMap);
                console.log('[Schedule] Booked slots map:', bookedMap);
            } else {
                const errorText = await response.text();
                console.error('[Schedule] Failed to load meetings:', response.status, errorText);
                setUpcomingMeetings([]); // Set empty array on error
            }
        } catch (err) {
            console.error('[Schedule] Exception loading upcoming meetings:', err);
            setUpcomingMeetings([]); // Set empty array on error
        }
    };

    // Load availability on mount (for My Availability tab)
    useEffect(() => {
        const loadAvailability = async () => {
            try {
                const token = localStorage.getItem('access');
                const response = await fetch('/api/availability/my-slots', {
                    headers: { 'Authorization': `Bearer ${token}` }
                });

                if (response.ok) {
                    const data = await response.json();
                    const loadedSlots = new Map<string, Set<string>>();
                    
                    data.slots.forEach((slot: any) => {
                        const dateStr = slot.date.split('T')[0];
                        const timeStr = slot.time_slot.substring(0, 5);
                        
                        if (!loadedSlots.has(dateStr)) {
                            loadedSlots.set(dateStr, new Set());
                        }
                        loadedSlots.get(dateStr)!.add(timeStr);
                    });

                    // Filter out availability slots that have already passed
                    const filteredSlots = filterOutPastSlots(loadedSlots);
                    setTimeSlotsByDate(filteredSlots);
                    // Deep copy for saved state comparison
                    const savedCopy = new Map<string, Set<string>>();
                    filteredSlots.forEach((slots, date) => {
                        savedCopy.set(date, new Set(slots));
                    });
                    setSavedTimeSlotsByDate(savedCopy);
                    
                    // Default to today's date when visiting the page. If today's date has slots, select it.
                    const filteredDates = Array.from(filteredSlots.keys()).sort();
                    const now = new Date();
                    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

                    // Always default to today's date when visiting My Availability
                    setSelectedDateForTime(todayStr);
                    setSelectedMonth(now.getMonth());
                    setSelectedYear(now.getFullYear());
                }
            } catch (err) {
                console.error('Failed to load availability:', err);
                setError('Failed to load your availability');
            }
        };

        loadAvailability();
    }, []);

    // Load pending meeting requests
    useEffect(() => {
        // Load persistent notifications from database
        const loadUnreadNotifications = async () => {
            try {
                const token = localStorage.getItem('access');
                const response = await fetch('/api/matches/notifications/unread', {
                    headers: { 'Authorization': `Bearer ${token}` }
                });

                if (response.ok) {
                    const data = await response.json();
                    // Convert database notifications to ackNotifications format
                    const dbNotifications = data.notifications.map((n: any) => ({
                        id: n.id,
                        type: n.type,
                        message: n.message,
                        timestamp: n.created_at
                    }));
                    
                    // Merge with localStorage notifications (for backwards compatibility)
                    const savedNotifications = localStorage.getItem('ackNotifications');
                    let localNotifications = [];
                    if (savedNotifications) {
                        try {
                            localNotifications = JSON.parse(savedNotifications);
                        } catch (err) {
                            console.error('Failed to parse saved notifications:', err);
                        }
                    }
                    
                    // Combine and deduplicate
                    const allNotifications = [...dbNotifications, ...localNotifications];
                    setAckNotifications(allNotifications);
                }
            } catch (err) {
                console.error('Failed to load unread notifications:', err);
            }
        };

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
        loadUpcomingMeetings();

        // WebSocket connection for real-time notifications
        const token = localStorage.getItem('access');
        if (token) {
            console.log('[WebSocket] Connecting to matching service...');
            const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const wsHost = window.location.host; // This will use the gateway (localhost or domain)
            const ws = new WebSocket(`${wsProtocol}//${wsHost}/ws/matching?token=${token}`);
            
            ws.onopen = () => {
                console.log('[WebSocket] Connected successfully!');
            };
            
            ws.onerror = (error) => {
                console.error('[WebSocket] Connection error:', error);
            };
            
            ws.onclose = () => {
                console.log('[WebSocket] Connection closed');
            };
            
            ws.onmessage = (event) => {
                console.log('[WebSocket] Message received:', event.data);
                const message = JSON.parse(event.data);
                
                if (message.type === 'meeting_request_received') {
                    console.log('[WebSocket] Meeting request received! Refreshing...');
                    // Refresh pending requests automatically (no alert popup)
                    loadPendingRequests();
                } else if (message.type === 'meeting_request_accepted') {
                    console.log('[WebSocket] Meeting request accepted! Refreshing...');
                    // Add to acknowledgment notifications
                    addAckNotificationUnique({
                        id: Date.now(),
                        type: 'accepted',
                        message: message.message || `${message.owner_name} accepted your meeting request!`,
                        timestamp: new Date()
                    });
                    // Do not show an intrusive popup for accepted like the others; keep only the ack notification
                    // Refresh upcoming meetings and pending requests
                    loadUpcomingMeetings();
                    loadPendingRequests();
                } else if (message.type === 'meeting_request_rejected') {
                    console.log('[WebSocket] Meeting request rejected! Refreshing...');
                    // Add to acknowledgment notifications (dedupe)
                    addAckNotificationUnique({ 
                        id: Date.now(), 
                        type: 'rejected', 
                        message: message.message || `${message.owner_name} declined your meeting request`,
                        timestamp: new Date()
                    });
                    // Do not show an intrusive popup when someone declines a request; we track as ack notification only.
                    // Refresh pending requests
                    loadPendingRequests();
                } else if (message.type === 'meeting_cancelled') {
                    console.log('[WebSocket] Meeting cancelled! Refreshing...');
                    // Add to acknowledgment notifications (dedupe)
                    addAckNotificationUnique({ 
                        id: Date.now(), 
                        type: 'cancelled', 
                        message: message.message || `${message.canceller_name} cancelled your meeting`,
                        timestamp: new Date()
                    });
                    showInfoModalUnique({ title: 'Meeting cancelled', message: `⚠ ${message.message || 'A meeting was cancelled'}` });
                    // Refresh upcoming meetings
                    loadUpcomingMeetings();
                }
                // If backend notifies about application/profile changes, refresh status
                if (message && typeof message.type === 'string') {
                    const appTypes = ['application_approved','application_denied','application_updated','application_status_changed','profile_updated','user_updated'];
                    if (appTypes.includes(message.type)) {
                        console.log('[WebSocket] Application/profile update received — refreshing application status');
                        // Re-check current user's application status
                        try {
                            checkApplicationStatus();
                        } catch (err) {
                            console.error('Failed to recheck application status after WS message:', err);
                        }
                    }
                }
            };

            return () => ws.close();
        }
    }, []);

    // Reload upcoming meetings when switching to the tab
    useEffect(() => {
        if (activeTab === 'upcoming-meetings') {
            loadUpcomingMeetings();
        }
    }, [activeTab]);

    // Update current date when dropdowns change
    useEffect(() => {
        setCurrentDate(new Date(selectedYear, selectedMonth));
    }, [selectedMonth, selectedYear]);

    // Close dropdowns when clicking outside
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            const target = event.target as HTMLElement;
            if (!target.closest('[data-dropdown]')) {
                setMonthDropdownOpen(false);
                setYearDropdownOpen(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Get days in month
    const getDaysInMonth = (date: Date) => {
        const year = date.getFullYear();
        const month = date.getMonth();
        const firstDay = new Date(year, month, 1);
        const lastDay = new Date(year, month + 1, 0);
        const daysInMonth = lastDay.getDate();
        const startingDayOfWeek = firstDay.getDay(); // 0 = Sunday

        return { daysInMonth, startingDayOfWeek, year, month };
    };

    // Format date as YYYY-MM-DD
    const formatDate = (year: number, month: number, day: number): string => {
        return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    };

    // Helper: remove any slots which have a date+time strictly before 'now'
    const filterOutPastSlots = (slotsMap: Map<string, Set<string>>) => {
        const now = new Date().getTime();
        const result = new Map<string, Set<string>>();

        for (const [date, slots] of slotsMap.entries()) {
            // Normalize date key: if date includes time, keep only YYYY-MM-DD
            const dateOnly = date.split('T')[0];
            const kept = new Set<string>();

            for (const time of Array.from(slots)) {
                // time can be 'HH:MM' or 'HH:MM:SS', take HH:MM
                const hhmm = time.length >= 5 ? time.substring(0,5) : time;
                // Create local ISO string for the slot
                const slotIso = `${dateOnly}T${hhmm}:00`;
                const slotDate = new Date(slotIso).getTime();
                if (!isNaN(slotDate) && slotDate >= now) {
                    kept.add(time);
                }
            }

            if (kept.size > 0) {
                result.set(dateOnly, kept);
            }
        }

        return result;
    };

    // Select date (doesn't deselect, just switches view)
    const selectDateForEditing = (dateStr: string) => {
        setSelectedDateForTime(dateStr);
        
        // If date doesn't have any time slots yet, initialize it
        if (!timeSlotsByDate.has(dateStr)) {
            const newTimeSlots = new Map(timeSlotsByDate);
            newTimeSlots.set(dateStr, new Set());
            setTimeSlotsByDate(newTimeSlots);
        }
    };

    // Remove date completely
    const removeDate = (dateStr: string) => {
        const newTimeSlots = new Map(timeSlotsByDate);
        newTimeSlots.delete(dateStr);
        setTimeSlotsByDate(newTimeSlots);
        if (selectedDateForTime === dateStr) {
            // Select the first available date if any
            const remainingDates = Array.from(newTimeSlots.keys());
            setSelectedDateForTime(remainingDates.length > 0 ? remainingDates[0] : null);
        }
    };

    // Toggle time slot for selected date
    const toggleTimeSlot = (time: string) => {
        // Prevent creating/altering time slots that are already in the past
        if (!selectedDateForTime) return;
        if (isPastSlot(selectedDateForTime, time)) return;
        if (!selectedDateForTime) return;

        const currentSlots = timeSlotsByDate.get(selectedDateForTime) || new Set();
        const isCurrentlySelected = currentSlots.has(time);
        const isMarkedForDeletion = slotsToDelete.get(selectedDateForTime)?.has(time) || false;
        
        if (isMarkedForDeletion) {
            // If marked for deletion, unmark it (restore it)
            const newSlotsToDelete = new Map(slotsToDelete);
            const deleteSlots = newSlotsToDelete.get(selectedDateForTime);
            if (deleteSlots) {
                deleteSlots.delete(time);
                if (deleteSlots.size === 0) {
                    newSlotsToDelete.delete(selectedDateForTime);
                }
            }
            setSlotsToDelete(newSlotsToDelete);
        } else if (isCurrentlySelected) {
            // If already selected, mark for deletion instead of removing
            const wasSaved = savedTimeSlotsByDate.get(selectedDateForTime)?.has(time) || false;
            if (wasSaved) {
                // If it was saved, mark for deletion
                const newSlotsToDelete = new Map(slotsToDelete);
                if (!newSlotsToDelete.has(selectedDateForTime)) {
                    newSlotsToDelete.set(selectedDateForTime, new Set());
                }
                newSlotsToDelete.get(selectedDateForTime)!.add(time);
                setSlotsToDelete(newSlotsToDelete);
            } else {
                // If it was never saved (newly added), just remove it
                const newTimeSlots = new Map(timeSlotsByDate);
                const slots = newTimeSlots.get(selectedDateForTime);
                if (slots) {
                    slots.delete(time);
                    if (slots.size === 0) {
                        newTimeSlots.delete(selectedDateForTime);
                    }
                }
                setTimeSlotsByDate(newTimeSlots);
            }
        } else {
            // Not selected, so add it
            const newTimeSlots = new Map(timeSlotsByDate);
            const currentSlots = newTimeSlots.get(selectedDateForTime) || new Set();
            currentSlots.add(time);
            newTimeSlots.set(selectedDateForTime, currentSlots);
            setTimeSlotsByDate(newTimeSlots);
        }
    };

    // Whether a date+time is already in the past (based on user's local time)
    const isPastSlot = (dateStr: string, time: string) => {
        try {
            const dateOnly = dateStr.split('T')[0];
            const [yearStr, monthStr, dayStr] = dateOnly.split('-');
            const [hourStr, minuteStr] = (time || '00:00').substring(0,5).split(':');
            const year = Number(yearStr);
            const month = Number(monthStr) - 1; // JS months are 0-indexed
            const day = Number(dayStr);
            const hour = Number(hourStr);
            const minute = Number(minuteStr);
            if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day) || Number.isNaN(hour) || Number.isNaN(minute)) return false;

            const slotDate = new Date(year, month, day, hour, minute, 0);
            return slotDate.getTime() < new Date().getTime();
        } catch (err) {
            return false;
        }
    };

    // Remove individual time slot - mark for deletion instead of immediate removal
    const removeTimeSlot = (date: string, time: string) => {
        const isMarkedForDeletion = slotsToDelete.get(date)?.has(time) || false;
        
        if (isMarkedForDeletion) {
            // If already marked for deletion, unmark it (restore it)
            const newSlotsToDelete = new Map(slotsToDelete);
            const deleteSlots = newSlotsToDelete.get(date);
            if (deleteSlots) {
                deleteSlots.delete(time);
                if (deleteSlots.size === 0) {
                    newSlotsToDelete.delete(date);
                }
            }
            setSlotsToDelete(newSlotsToDelete);
        } else {
            // Check if this slot was saved before
            const wasSaved = savedTimeSlotsByDate.get(date)?.has(time) || false;
            
            if (wasSaved) {
                // If it was saved, mark for deletion (turn red)
                const newSlotsToDelete = new Map(slotsToDelete);
                if (!newSlotsToDelete.has(date)) {
                    newSlotsToDelete.set(date, new Set());
                }
                newSlotsToDelete.get(date)!.add(time);
                setSlotsToDelete(newSlotsToDelete);
            } else {
                // If it was never saved (newly added), just remove it immediately
                const newTimeSlots = new Map(timeSlotsByDate);
                const slots = newTimeSlots.get(date);
                
                if (slots) {
                    slots.delete(time);
                    if (slots.size === 0) {
                        newTimeSlots.delete(date);
                        // If we're viewing this date and it has no slots left, switch to another date
                        if (selectedDateForTime === date) {
                            const remainingDates = Array.from(newTimeSlots.keys()).sort();
                            setSelectedDateForTime(remainingDates.length > 0 ? remainingDates[0] : null);
                        }
                    } else {
                        newTimeSlots.set(date, slots);
                    }
                    setTimeSlotsByDate(newTimeSlots);
                }
            }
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
                const data = await response.json();
                if (action === 'accept') {
                    // Do not add an ack notification to the acceptor's notification box
                    // Keep the small info modal to confirm accept action
                    showInfoModalUnique({ title: 'Meeting accepted', message: '✓ Meeting request accepted!' });
                }
                
                // Refresh pending requests and availability
                const requestsResponse = await fetch('/api/availability/requests/pending', {
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                if (requestsResponse.ok) {
                    const requestsData = await requestsResponse.json();
                    setPendingRequests(requestsData.requests || []);
                }

                // Reload availability after accepting
                if (action === 'accept') {
                    const avResponse = await fetch('/api/availability/my-slots', {
                        headers: { 'Authorization': `Bearer ${token}` }
                    });
                    if (avResponse.ok) {
                        const avData = await avResponse.json();
                        const newMap = new Map<string, Set<string>>();
                        avData.slots.forEach((slot: any) => {
                            if (!newMap.has(slot.date)) {
                                newMap.set(slot.date, new Set());
                            }
                            newMap.get(slot.date)!.add(slot.time_slot);
                        });
                        const filteredNewMap = filterOutPastSlots(newMap);
                        setTimeSlotsByDate(filteredNewMap);
                        setSavedTimeSlotsByDate(new Map(filteredNewMap));
                    }
                }
            } else {
                const error = await response.json();
                setInfoModal({ title: 'Request failed', message: `Failed: ${error.error || 'Unknown error'}` });
            }
        } catch (err) {
            console.error('Failed to respond to request:', err);
            setInfoModal({ title: 'Request failed', message: 'Failed to respond. Please try again.' });
        }
    };

    const handleCancelMeeting = async (sessionId: number) => {
        // Use our shared ConfirmModal — store id and show modal
        setCancelConfirm(sessionId);
        return;
    };

    const performCancelMeeting = async (sessionId: number) => {

        try {
            const token = localStorage.getItem('access');
            const response = await fetch(`/api/sessions/${sessionId}/cancel`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                }
            });

            if (response.ok) {
                setInfoModal({ title: 'Meeting cancelled', message: '✓ Meeting cancelled successfully' });
                await loadUpcomingMeetings(); // Reload meetings list
            } else {
                const error = await response.json();
                setInfoModal({ title: 'Cancel failed', message: `Failed to cancel meeting: ${error.error || 'Unknown error'}` });
            }
        } catch (err) {
            console.error('Failed to cancel meeting:', err);
            setInfoModal({ title: 'Cancel failed', message: 'Failed to cancel the meeting. Please try again.' });
        }
    };

    const handleRescheduleMeeting = (sessionId: number) => {
        setInfoModal({ title: 'Reschedule', message: 'Reschedule feature:\n\n1. Cancel this meeting\n2. Create a new availability slot\n3. Wait for the other person to book it\n\nFull reschedule feature coming soon!' });
    };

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

    // Check if current state differs from saved state
    const hasUnsavedChanges = (): boolean => {
        // Check if there are any slots marked for deletion
        if (slotsToDelete.size > 0) {
            for (const [date, slots] of slotsToDelete) {
                if (slots.size > 0) return true;
            }
        }
        
        // First, filter out dates with no time slots
        const currentDatesWithSlots = Array.from(timeSlotsByDate.entries()).filter(([_, slots]) => slots.size > 0);
        const savedDatesWithSlots = Array.from(savedTimeSlotsByDate.entries()).filter(([_, slots]) => slots.size > 0);
        
        // Check if maps have different number of dates with actual slots
        if (currentDatesWithSlots.length !== savedDatesWithSlots.length) return true;
        
        // Check each date
        for (const [date, slots] of currentDatesWithSlots) {
            const savedSlots = savedTimeSlotsByDate.get(date);
            if (!savedSlots || slots.size !== savedSlots.size) return true;
            
            // Check each slot
            for (const slot of slots) {
                if (!savedSlots.has(slot)) return true;
            }
        }
        
        // Check for deleted dates
        for (const [date, slots] of savedDatesWithSlots) {
            const currentSlots = timeSlotsByDate.get(date);
            if (!currentSlots || currentSlots.size === 0) return true;
        }
        
        return false;
    };

    // Discard changes and revert to saved state
    const handleDiscard = () => {
        const restoredCopy = new Map<string, Set<string>>();
        savedTimeSlotsByDate.forEach((slots, date) => {
            restoredCopy.set(date, new Set(slots));
        });
        setTimeSlotsByDate(restoredCopy);
        setSlotsToDelete(new Map()); // Clear pending deletions
        
        const dates = Array.from(restoredCopy.keys()).sort();
        if (dates.length > 0 && !dates.includes(selectedDateForTime || '')) {
            setSelectedDateForTime(dates[0]);
        }
    };

    // Save availability
    const handleSave = async () => {
        console.log('[handleSave] Starting save process');
        console.log('[handleSave] Current timeSlotsByDate:', timeSlotsByDate);
        console.log('[handleSave] slotsToDelete:', slotsToDelete);
        
        // First, apply pending deletions
        const finalTimeSlots = new Map<string, Set<string>>();
        timeSlotsByDate.forEach((slots, date) => {
            const deleteSlots = slotsToDelete.get(date);
            if (deleteSlots) {
                const remainingSlots = new Set<string>();
                slots.forEach(slot => {
                    if (!deleteSlots.has(slot)) {
                        remainingSlots.add(slot);
                    }
                });
                if (remainingSlots.size > 0) {
                    finalTimeSlots.set(date, remainingSlots);
                }
            } else {
                finalTimeSlots.set(date, new Set(slots));
            }
        });
        
        const availability: AvailabilitySlot[] = [];
        finalTimeSlots.forEach((slots, date) => {
            if (slots.size > 0) {
                availability.push({
                    date,
                    timeSlots: Array.from(slots)
                });
            }
        });
        
        console.log('[handleSave] Sending to API:', availability);
        
        try {
            const token = localStorage.getItem('access');
            const response = await fetch('/api/availability/save', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ slots: availability })
            });

            console.log('[handleSave] API response status:', response.status);
            
            if (response.ok) {
                const result = await response.json();
                console.log('[handleSave] API response:', result);
                
                // Update both current and saved state to match final state
                const filteredFinal = filterOutPastSlots(finalTimeSlots);
                setTimeSlotsByDate(filteredFinal);
                const savedCopy = new Map<string, Set<string>>();
                filteredFinal.forEach((slots, date) => {
                    savedCopy.set(date, new Set(slots));
                });
                setSavedTimeSlotsByDate(savedCopy);
                setSlotsToDelete(new Map()); // Clear pending deletions
                
                setInfoModal({ title: 'Availability saved', message: `✓ Availability saved! ${availability.length} dates with time slots.` });
            } else {
                const error = await response.json();
                console.error('[handleSave] API error:', error);
                setError(error.error || 'Failed to save availability');
            }
        } catch (err) {
            console.error('[handleSave] Save failed:', err);
            setError('Failed to save availability. Please try again.');
        }
    };

    const { daysInMonth, startingDayOfWeek, year, month } = getDaysInMonth(currentDate);
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'];

    // Generate year options - only current year and next few years
    const currentYear = new Date().getFullYear();
    const yearOptions = Array.from({ length: 3 }, (_, i) => currentYear + i);

    // For seniors, restrict navigation to current and next month only
    const currentMonthYear = new Date();
    currentMonthYear.setDate(1);
    currentMonthYear.setHours(0, 0, 0, 0);
    const selectedMonthYear = new Date(selectedYear, selectedMonth, 1);
    selectedMonthYear.setHours(0, 0, 0, 0);
    
    // Calculate next month date
    const nextMonthYear = new Date(currentMonthYear);
    nextMonthYear.setMonth(nextMonthYear.getMonth() + 1);
    
    // Allow all users to navigate freely through months
    const canGoPrevious = true;
    const canGoNext = true;

    // Styles
    const containerStyle: React.CSSProperties = {
        maxWidth: 1200,
        margin: '0 auto'
    };

    const mainLayoutStyle: React.CSSProperties = {
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gap: '20px',
        marginTop: '20px'
    };

    const calendarHeaderStyle: React.CSSProperties = {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: '20px',
        padding: '10px'
    };

    const navButtonStyle: React.CSSProperties = {
        padding: '8px 16px',
        fontSize: '18px',
        cursor: 'pointer',
        border: 'none',
        borderRadius: '6px',
        backgroundColor: '#6366f1',
        color: '#ffffff',
        transition: 'background-color 0.2s',
        fontWeight: 'bold',
        boxShadow: '0 2px 4px rgba(99, 102, 241, 0.2)'
    };

    const monthYearContainerStyle: React.CSSProperties = {
        display: 'flex',
        alignItems: 'center',
        gap: '8px'
    };

    const navigationButtonsStyle: React.CSSProperties = {
        display: 'flex',
        gap: '6px'
    };

    const selectStyle: React.CSSProperties = {
        padding: '10px 16px',
        fontSize: '16px',
        fontWeight: '600',
        border: '2px solid #8b5cf6',
        borderRadius: '8px',
        cursor: 'pointer',
        minWidth: '140px',
        backgroundColor: '#ffffff',
        transition: 'all 0.2s',
        outline: 'none',
        boxSizing: 'border-box',
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        userSelect: 'none'
    };

    const dropdownMenuStyle: React.CSSProperties = {
        position: 'absolute',
        top: '100%',
        left: 0,
        right: 0,
        marginTop: '4px',
        backgroundColor: '#ffffff',
        border: '2px solid #8b5cf6',
        borderRadius: '8px',
        maxHeight: '300px',
        overflowY: 'auto',
        zIndex: 1000,
        boxShadow: '0 4px 12px rgba(139, 92, 246, 0.2)',
        boxSizing: 'border-box'
    };

    const dropdownOptionStyle = (isSelected: boolean): React.CSSProperties => ({
        padding: '10px 16px',
        cursor: 'pointer',
        backgroundColor: isSelected ? '#ede9fe' : '#ffffff',
        transition: 'background-color 0.15s',
        fontSize: '16px',
        fontWeight: isSelected ? '600' : '500'
    });

    const dropdownContainerStyle: React.CSSProperties = {
        position: 'relative',
        minWidth: '140px'
    };

    const calendarGridStyle: React.CSSProperties = {
        display: 'grid',
        gridTemplateColumns: 'repeat(7, 1fr)',
        gap: '8px'
    };

    const dayHeaderStyle: React.CSSProperties = {
        textAlign: 'center',
        fontWeight: 'bold',
        padding: '8px',
        color: '#666',
        fontSize: '14px'
    };

    const dayCellStyle = (isCurrentMonth: boolean, hasSlots: boolean, isActive: boolean, isPast: boolean, hasUnsavedChanges: boolean): React.CSSProperties => {
        let bgColor = isCurrentMonth ? 'white' : '#fafafa';
        let textColor = isCurrentMonth ? '#1f2937' : '#d1d5db';
        let shadow = 'none';
        
        // Active selection gets border highlight, but no background color
        if (isActive) {
            shadow = '0 2px 12px rgba(16, 185, 129, 0.3)';
        }
        
        return {
            padding: '12px 8px',
            textAlign: 'center',
            cursor: !isPast ? 'pointer' : 'default',
            backgroundColor: bgColor,
            background: bgColor,
            color: textColor,
            border: isActive ? '3px solid #10b981' : '1px solid #e5e7eb',
            borderRadius: '8px',
            fontWeight: hasSlots ? '600' : '500',
            opacity: isPast ? 0.6 : 1,
            position: 'relative',
            transition: 'all 0.2s',
            boxShadow: shadow
        };
    };

    const timeSlotGridStyle: React.CSSProperties = {
        display: 'grid',
        gridTemplateColumns: 'repeat(3, 1fr)',
        gap: '8px'
    };

    const timeSlotButtonStyle = (isSelected: boolean, isUnsaved: boolean, isMarkedForDeletion: boolean = false): React.CSSProperties => {
        let bgGradient = '#f9fafb';
        let borderColor = '#e5e7eb';
        let textColor = '#374151';
        let boxShadow = 'none';
        
        if (isSelected) {
            if (isMarkedForDeletion) {
                // Red for marked deletion
                bgGradient = 'linear-gradient(135deg, #ef4444 0%, #f87171 100%)';
                borderColor = '#ef4444';
                textColor = 'white';
                boxShadow = '0 3px 10px rgba(239, 68, 68, 0.3)';
            } else if (isUnsaved) {
                // Orange/yellow for unsaved
                bgGradient = 'linear-gradient(135deg, #f59e0b 0%, #fbbf24 100%)';
                borderColor = '#f59e0b';
                textColor = 'white';
                boxShadow = '0 3px 10px rgba(245, 158, 11, 0.3)';
            } else {
                // Green for saved
                bgGradient = 'linear-gradient(135deg, #10b981 0%, #34d399 100%)';
                borderColor = '#10b981';
                textColor = 'white';
                boxShadow = '0 3px 10px rgba(16, 185, 129, 0.3)';
            }
        }
        
        return {
            padding: '14px',
            backgroundColor: bgGradient,
            background: bgGradient,
            color: textColor,
            border: `2px solid ${borderColor}`,
            borderRadius: '10px',
            cursor: 'pointer',
            fontWeight: isSelected ? '600' : '500',
            fontSize: '15px',
            transition: 'all 0.2s',
            boxShadow: boxShadow
        };
    };

    const dateListStyle: React.CSSProperties = {
        maxHeight: '200px',
        overflowY: 'auto',
        border: '2px solid #e5e7eb',
        borderRadius: '10px',
        padding: '10px',
        marginBottom: '12px',
        backgroundColor: '#ffffff'
    };

    const dateItemStyle = (isActive: boolean): React.CSSProperties => ({
        padding: '10px 12px',
        marginBottom: '6px',
        backgroundColor: isActive ? '#6366f1' : '#f9fafb',
        color: isActive ? 'white' : '#374151',
        borderRadius: '8px',
        cursor: 'pointer',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        border: isActive ? '2px solid #6366f1' : '2px solid #e5e7eb',
        transition: 'all 0.2s',
        fontWeight: '500'
    });

    // Create calendar grid
    const calendarDays = [];
    const todayForComparison = new Date();
    todayForComparison.setHours(0, 0, 0, 0);

    // Helper to check if a specific date has unsaved changes
    const dateHasUnsavedChanges = (dateStr: string): boolean => {
        // Check if any slots are marked for deletion on this date
        const deleteSlots = slotsToDelete.get(dateStr);
        if (deleteSlots && deleteSlots.size > 0) return true;
        
        const currentSlots = timeSlotsByDate.get(dateStr);
        const savedSlots = savedTimeSlotsByDate.get(dateStr);
        
        // If one exists and other doesn't, it's unsaved
        if ((currentSlots && !savedSlots) || (!currentSlots && savedSlots)) return true;
        if (!currentSlots && !savedSlots) return false;
        
        // Check if slot counts differ
        if (currentSlots!.size !== savedSlots!.size) return true;
        
        // Check if actual slots differ
        for (const slot of currentSlots!) {
            if (!savedSlots!.has(slot)) return true;
        }
        
        return false;
    };

    // Empty cells for days before month starts
    for (let i = 0; i < startingDayOfWeek; i++) {
        calendarDays.push(<div key={`empty-${i}`} style={dayCellStyle(false, false, false, false, false)}></div>);
    }

    // Days of the month
    for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = formatDate(year, month, day);
        const hasBookedSlots = bookedSlots.has(dateStr) && bookedSlots.get(dateStr)!.size > 0;
        
        // Calculate available slots (exclude booked ones)
        const availableCount = (() => {
            const allSlots = timeSlotsByDate.get(dateStr);
            if (!allSlots || allSlots.size === 0) return 0;
            
            const booked = bookedSlots.get(dateStr);
            if (!booked || booked.size === 0) return allSlots.size;
            
            // Count slots that are NOT booked
            let count = 0;
            allSlots.forEach(slot => {
                if (!booked.has(slot)) count++;
            });
            return count;
        })();
        
        const hasAvailableSlots = availableCount > 0;
        const hasSlots = hasAvailableSlots || hasBookedSlots; // For styling purposes
        const isActive = selectedDateForTime === dateStr;
        const dateObj = new Date(year, month, day);
        const isPast = dateObj < todayForComparison;
        const hasUnsaved = dateHasUnsavedChanges(dateStr);

        const cellStyle = dayCellStyle(true, hasSlots, isActive, isPast, hasUnsaved);
        const currentShadow = cellStyle.boxShadow || 'none';
        
        calendarDays.push(
            <div
                key={day}
                style={cellStyle}
                onClick={() => !isPast && selectDateForEditing(dateStr)}
                onMouseEnter={(e) => {
                    if (!isPast && !isActive) {
                        e.currentTarget.style.transform = 'scale(1.05)';
                        e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)';
                    }
                }}
                onMouseLeave={(e) => {
                    e.currentTarget.style.transform = 'scale(1)';
                    e.currentTarget.style.boxShadow = currentShadow as string;
                }}
            >
                {day}
                <div style={{ 
                    display: 'flex', 
                    gap: '6px', 
                    justifyContent: 'center', 
                    marginTop: '6px',
                    alignItems: 'center'
                }}>
                    {hasAvailableSlots && (
                        <div style={{ 
                            fontSize: '20px', 
                            color: '#10b981',
                            fontWeight: '900',
                            lineHeight: '1',
                            display: 'flex',
                            alignItems: 'baseline',
                            gap: '2px',
                            textShadow: '0 1px 2px rgba(0,0,0,0.1)'
                        }}>
                            ●<span style={{ fontSize: '13px', fontWeight: '800' }}>{availableCount}</span>
                        </div>
                    )}
                    {hasAvailableSlots && hasBookedSlots && (
                        <div style={{ 
                            width: '1px', 
                            height: '18px', 
                            backgroundColor: '#9ca3af',
                            alignSelf: 'center',
                            marginBottom: '-2px'
                        }}></div>
                    )}
                    {hasBookedSlots && (
                        <div style={{ 
                            fontSize: '20px', 
                            color: '#8b5cf6',
                            fontWeight: '900',
                            lineHeight: '1',
                            display: 'flex',
                            alignItems: 'baseline',
                            gap: '2px',
                            textShadow: '0 1px 2px rgba(0,0,0,0.1)'
                        }}>
                            ●<span style={{ fontSize: '13px', fontWeight: '800' }}>{bookedSlots.get(dateStr)?.size}</span>
                        </div>
                    )}
                </div>
            </div>
        );
    }

    // Get all selected dates sorted
    const allSelectedDates = Array.from(timeSlotsByDate.keys())
        .filter(date => timeSlotsByDate.get(date)!.size > 0)
        .sort();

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

// Small helpers reused from Match.tsx so upcoming meetings show same date/time formatting
function formatDateDDMM(dateString: string): string {
    if (!dateString) return '';
    try {
        const dt = parseAsiaSingapore(dateString);
        return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Singapore' }).format(dt);
    } catch (err) {
        return dateString;
    }
}

function formatTime12HourSG(dateString: string): string {
    if (!dateString) return '';
    try {
        const dt = parseAsiaSingapore(dateString);
        return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Singapore' }).format(dt);
    } catch (err) {
        return dateString;
    }
}

// Parse local date/time strings that come as "YYYY-MM-DD HH:MM:SS" or "YYYY-MM-DDTHH:MM:SS"
// Parse a date-time string (YYYY-MM-DD HH:MM:SS or YYYY-MM-DDTHH:MM:SS) and treat it as Asia/Singapore local wall time.
// Returns a Date object where Intl with timeZone 'Asia/Singapore' will produce the same wall-clock time.
function parseAsiaSingapore(dateTimeStr: string): Date {
    if (!dateTimeStr) return new Date(NaN);
    try {
        const [datePart, timePartRaw] = dateTimeStr.includes('T') ? dateTimeStr.split('T') : dateTimeStr.split(' ');
        const [year, month, day] = datePart.split('-').map(s => parseInt(s, 10));
        if (!timePartRaw) return new Date(Date.UTC(year, (month || 1) - 1, day || 1));
        const [hourStr, minuteStr] = timePartRaw.split(':');
        const hour = parseInt(hourStr || '0', 10);
        const minute = parseInt(minuteStr || '0', 10);

        // Asia/Singapore is UTC+8. To create a Date object that represents the same wall-time in SG,
        // construct a UTC-based Date that when displayed in Asia/Singapore will show the original hour.
        // This is achieved by subtracting 8 hours from the desired SG time to make a UTC timestamp.
        const sgOffsetHours = 8;
        return new Date(Date.UTC(year, (month || 1) - 1, day || 1, hour - sgOffsetHours, minute, 0));
    } catch (err) {
        return new Date(dateTimeStr);
    }
}

// Keep parseLocalDateTime for compatibility in case other parts depend on local parsing; fallback helper.
function parseLocalDateTime(dateTimeStr: string): Date {
    if (!dateTimeStr) return new Date(NaN);
    try {
        const [datePart, timePartRaw] = dateTimeStr.includes('T') ? dateTimeStr.split('T') : dateTimeStr.split(' ');
        const [year, month, day] = datePart.split('-').map(s => parseInt(s, 10));
        if (!timePartRaw) return new Date(year, (month || 1) - 1, day || 1);
        const [hourStr, minuteStr] = timePartRaw.split(':');
        const hour = parseInt(hourStr || '0', 10);
        const minute = parseInt(minuteStr || '0', 10);
        return new Date(year, (month || 1) - 1, day || 1, hour, minute, 0);
    } catch (err) {
        return new Date(dateTimeStr);
    }
}
// (stray duplicate removed)

    // Debug logging
    console.log('Schedule render - isSenior:', isSenior, 'user:', user);

    return (
        <div className="container" style={containerStyle}>
            {infoModal && (
                <InfoModal visible={true} title={infoModal.title} message={infoModal.message} okLabel={'OK'} onOk={() => setInfoModal(null)} />
            )}

            {cancelConfirm && (
                <ConfirmModal
                    visible={true}
                    title={'Cancel meeting?'}
                    message={'Are you sure you want to cancel this meeting?'}
                    confirmLabel={'Cancel'}
                    cancelLabel={'Back'}
                    confirmColor={'red'}
                    onCancel={() => setCancelConfirm(null)}
                    onConfirm={() => { performCancelMeeting(cancelConfirm); setCancelConfirm(null); }}
                />
            )}
            <style>{globalStyles}</style>
            
            {/* Hero Header */}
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
                    🗓️ My Schedule
                </h2>
                <p style={{ color: '#6c757d', fontSize: '16px', maxWidth: '700px', margin: '0 auto' }}>
                    {isSenior 
                        ? 'Manage your availability and view scheduled meetings with volunteers'
                        : 'View your scheduled meetings and browse senior availability'}
                </p>
            </div>

            {/* Application Status Warning for Seniors */}
            {isBlockedByAdmin && (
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
                marginBottom: '0'
            }}>
                <button
                    onClick={() => setActiveTab('my-availability')}
                    style={{
                        padding: '12px 24px',
                        fontSize: '16px',
                        fontWeight: '600',
                        border: 'none',
                        borderTopLeftRadius: '8px',
                        borderTopRightRadius: '8px',
                        backgroundColor: activeTab === 'my-availability' ? 'white' : '#f8f9fa',
                        color: activeTab === 'my-availability' ? '#667eea' : '#6c757d',
                        cursor: 'pointer',
                        transition: 'all 0.2s',
                        boxShadow: activeTab === 'my-availability' ? '0 -2px 8px rgba(0,0,0,0.05)' : 'none'
                    }}
                >
                    My Availability
                </button>
                <button
                    onClick={() => setActiveTab('upcoming-meetings')}
                    style={{
                        padding: '12px 24px',
                        fontSize: '16px',
                        fontWeight: '600',
                        border: 'none',
                        borderTopLeftRadius: '8px',
                        borderTopRightRadius: '8px',
                        backgroundColor: activeTab === 'upcoming-meetings' ? 'white' : '#f8f9fa',
                        color: activeTab === 'upcoming-meetings' ? '#667eea' : '#6c757d',
                        cursor: 'pointer',
                        transition: 'all 0.2s',
                        boxShadow: activeTab === 'upcoming-meetings' ? '0 -2px 8px rgba(0,0,0,0.05)' : 'none'
                    }}
                >
                    Upcoming Meetings
                </button>
                <button
                    onClick={() => setActiveTab('pending-requests')}
                    style={{
                        padding: '12px 24px',
                        fontSize: '16px',
                        fontWeight: '600',
                        border: 'none',
                        borderTopLeftRadius: '8px',
                        borderTopRightRadius: '8px',
                        backgroundColor: activeTab === 'pending-requests' ? 'white' : '#f8f9fa',
                        color: activeTab === 'pending-requests' ? '#667eea' : '#6c757d',
                        cursor: 'pointer',
                        transition: 'all 0.2s',
                        boxShadow: activeTab === 'pending-requests' ? '0 -2px 8px rgba(0,0,0,0.05)' : 'none'
                    }}
                >
                    Pending Requests {pendingRequests.length > 0 && `(${pendingRequests.length})`}
                </button>
            </div>

            {/* My Availability Tab */}
            {activeTab === 'my-availability' && (
                <div className="card" style={{ 
                    borderTopLeftRadius: '0',
                    marginTop: '0'
                }}>
                    <h3>My Availability</h3>
                    <p style={{ marginBottom: '20px', color: '#666' }}>
                        Select dates on the calendar, then choose specific time slots. You can navigate to any month/year to view or edit past availability.
                    </p>
                    <p>🟢 shows your available slots.</p>
                    <p>🟣 shows your booked slots.</p>

                    {error && <div style={{ color: '#c0342b', marginBottom: '16px' }}>{error}</div>}

                    <div style={mainLayoutStyle}>
                    {/* Left side: Calendar */}
                    <div>
                        {/* Month/Year Selection - simplified for seniors */}
                        <div style={calendarHeaderStyle}>
                            {isSenior ? (
                                // For seniors, show month/year with limited navigation
                                <>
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
                                            style={{
                                                ...navButtonStyle,
                                                opacity: canGoPrevious ? 1 : 0.5,
                                                cursor: canGoPrevious ? 'pointer' : 'not-allowed'
                                            }}
                                            onClick={() => {
                                                if (!canGoPrevious) return;
                                                const newMonth = selectedMonth === 0 ? 11 : selectedMonth - 1;
                                                const newYear = selectedMonth === 0 ? selectedYear - 1 : selectedYear;
                                                setSelectedMonth(newMonth);
                                                setSelectedYear(newYear);
                                            }}
                                            onMouseEnter={(e) => {
                                                if (canGoPrevious) {
                                                    e.currentTarget.style.backgroundColor = '#4f46e5';
                                                }
                                            }}
                                            onMouseLeave={(e) => {
                                                if (canGoPrevious) {
                                                    e.currentTarget.style.backgroundColor = '#6366f1';
                                                }
                                            }}
                                            disabled={!canGoPrevious}
                                        >
                                            ←
                                        </button>
                                        <button 
                                            style={{
                                                ...navButtonStyle,
                                                opacity: canGoNext ? 1 : 0.5,
                                                cursor: canGoNext ? 'pointer' : 'not-allowed'
                                            }}
                                            onClick={() => {
                                                if (!canGoNext) return;
                                                const newMonth = selectedMonth === 11 ? 0 : selectedMonth + 1;
                                                const newYear = selectedMonth === 11 ? selectedYear + 1 : selectedYear;
                                                setSelectedMonth(newMonth);
                                                setSelectedYear(newYear);
                                            }}
                                            onMouseEnter={(e) => {
                                                if (canGoNext) {
                                                    e.currentTarget.style.backgroundColor = '#4f46e5';
                                                }
                                            }}
                                            onMouseLeave={(e) => {
                                                if (canGoNext) {
                                                    e.currentTarget.style.backgroundColor = '#6366f1';
                                                }
                                            }}
                                            disabled={!canGoNext}
                                        >
                                            →
                                        </button>
                                    </div>
                                </>
                            ) : (
                                <>
                                    <div style={monthYearContainerStyle}>
                                        {/* Custom Month Dropdown */}
                                        <div style={dropdownContainerStyle} data-dropdown>
                                            <div 
                                                style={selectStyle}
                                                onClick={() => {
                                                    setMonthDropdownOpen(!monthDropdownOpen);
                                                    setYearDropdownOpen(false);
                                                }}
                                            >
                                                {monthNames[selectedMonth]}
                                                <span style={{ marginLeft: '8px' }}>▼</span>
                                            </div>
                                    {monthDropdownOpen && (
                                        <div style={dropdownMenuStyle}>
                                            {monthNames.map((name, idx) => {
                                                // For seniors, only show months from current month onwards in current year
                                                // or all months in future years
                                                const today = new Date();
                                                const currentMonth = today.getMonth();
                                                const currentYear = today.getFullYear();
                                                const isDisabled = isSenior && selectedYear === currentYear && idx < currentMonth;
                                                
                                                if (isDisabled) return null;
                                                
                                                return (
                                                    <div
                                                        key={idx}
                                                        style={dropdownOptionStyle(idx === selectedMonth)}
                                                        onClick={() => {
                                                            setSelectedMonth(idx);
                                                            setMonthDropdownOpen(false);
                                                        }}
                                                        onMouseEnter={(e) => {
                                                            if (idx !== selectedMonth) {
                                                                e.currentTarget.style.backgroundColor = '#f3f4f6';
                                                            }
                                                        }}
                                                        onMouseLeave={(e) => {
                                                            if (idx !== selectedMonth) {
                                                                e.currentTarget.style.backgroundColor = '#ffffff';
                                                            }
                                                        }}
                                                    >
                                                        {name}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>

                                {/* Custom Year Dropdown */}
                                <div style={dropdownContainerStyle} data-dropdown>
                                    <div 
                                        style={selectStyle}
                                        onClick={() => {
                                            setYearDropdownOpen(!yearDropdownOpen);
                                            setMonthDropdownOpen(false);
                                        }}
                                    >
                                        {selectedYear}
                                        <span style={{ marginLeft: '8px' }}>▼</span>
                                    </div>
                                    {yearDropdownOpen && (
                                        <div style={dropdownMenuStyle}>
                                            {yearOptions.map(y => (
                                                <div
                                                    key={y}
                                                    style={dropdownOptionStyle(y === selectedYear)}
                                                    onClick={() => {
                                                        setSelectedYear(y);
                                                        setYearDropdownOpen(false);
                                                    }}
                                                    onMouseEnter={(e) => {
                                                        if (y !== selectedYear) {
                                                            e.currentTarget.style.backgroundColor = '#f3f4f6';
                                                        }
                                                    }}
                                                    onMouseLeave={(e) => {
                                                        if (y !== selectedYear) {
                                                            e.currentTarget.style.backgroundColor = '#ffffff';
                                                        }
                                                    }}
                                                >
                                                    {y}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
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
                                        e.currentTarget.style.backgroundColor = '#4f46e5';
                                    }}
                                    onMouseLeave={(e) => {
                                        e.currentTarget.style.backgroundColor = '#6366f1';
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
                                        e.currentTarget.style.backgroundColor = '#4f46e5';
                                    }}
                                    onMouseLeave={(e) => {
                                        e.currentTarget.style.backgroundColor = '#6366f1';
                                    }}
                                >
                                    →
                                </button>
                            </div>
                                </>
                            )}
                        </div>

                        {/* Day of week headers */}
                        <div style={calendarGridStyle}>
                            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                                <div key={day} style={dayHeaderStyle}>{day}</div>
                            ))}
                            {calendarDays}
                        </div>
                    </div>

                    {/* Right side: All Time Slots list and Time Slot Editor */}
                    <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                            <h4 style={{ margin: 0 }}>All Time Slots</h4>
                                <button 
                                    onClick={() => {
                                        // Mark all existing saved slots for deletion
                                        const newSlotsToDelete = new Map<string, Set<string>>();
                                        
                                        // Mark all saved slots for deletion
                                        savedTimeSlotsByDate.forEach((slots, date) => {
                                            if (slots.size > 0) {
                                                newSlotsToDelete.set(date, new Set(slots));
                                            }
                                        });
                                        
                                        setSlotsToDelete(newSlotsToDelete);
                                        
                                        // Remove only unsaved slots (newly added ones)
                                        const newTimeSlots = new Map<string, Set<string>>();
                                        timeSlotsByDate.forEach((slots, date) => {
                                            const savedSlots = savedTimeSlotsByDate.get(date);
                                            if (savedSlots && savedSlots.size > 0) {
                                                // Keep saved slots (they're marked for deletion)
                                                newTimeSlots.set(date, new Set(savedSlots));
                                            }
                                        });
                                        
                                        setTimeSlotsByDate(newTimeSlots);
                                        
                                        // Select first remaining date if any
                                        const remainingDates = Array.from(newTimeSlots.keys()).sort();
                                        setSelectedDateForTime(remainingDates.length > 0 ? remainingDates[0] : null);
                                    }}
                                    disabled={allSelectedDates.length === 0}
                                    style={{
                                        background: allSelectedDates.length > 0 ? 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)' : '#e5e7eb',
                                        boxShadow: allSelectedDates.length > 0 ? '0 2px 6px rgba(239, 68, 68, 0.3)' : 'none',
                                        color: 'white',
                                        border: 'none',
                                        padding: '6px 14px',
                                        borderRadius: '6px',
                                        cursor: allSelectedDates.length > 0 ? 'pointer' : 'not-allowed',
                                        fontWeight: '600',
                                        fontSize: '13px',
                                        transition: 'all 0.2s',
                                        opacity: allSelectedDates.length > 0 ? 1 : 0.5
                                    }}
                                    onMouseEnter={(e) => {
                                        if (allSelectedDates.length > 0) {
                                            e.currentTarget.style.background = 'linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)';
                                        }
                                    }}
                                    onMouseLeave={(e) => {
                                        if (allSelectedDates.length > 0) {
                                            e.currentTarget.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';
                                        }
                                    }}
                                >
                                    Clear All
                                </button>
                        </div>
                        
                        <p style={{ fontSize: '13px', color: '#666', marginBottom: '12px' }}>
                            Total: {(() => {
                                    let total = 0;
                                    timeSlotsByDate.forEach((slots, date) => {
                                        // Only count slots that are not booked
                                        slots.forEach(time => {
                                            if (!(bookedSlots.get(date)?.has(time))) {
                                                total += 1;
                                            }
                                        });
                                    });
                                    return total;
                                })()} slots {allSelectedDates.length > 0 ? `across ${allSelectedDates.length} dates` : ''}
                        </p>
                        <div style={{
                            minHeight: '234px', // Height for exactly 5 slots (5 * 46px per slot + padding)
                            maxHeight: '234px',
                            overflowY: 'auto',
                            border: '1px solid #e0e0e0',
                            borderRadius: '6px',
                            padding: '8px',
                            marginBottom: '20px',
                            display: 'flex',
                            flexDirection: 'column'
                        }}>
                            {allSelectedDates.length > 0 ? (
                                allSelectedDates.map(date => {
                                    const slots = Array.from(timeSlotsByDate.get(date) || []).sort();
                                    const hasUnsaved = dateHasUnsavedChanges(date);
                                    
                                    // Filter out slots that are already booked
                                    const availableSlots = slots.filter(t => !(bookedSlots.get(date)?.has(t)));
                                    return availableSlots.map(time => {
                                        const wasSaved = savedTimeSlotsByDate.get(date)?.has(time) || false;
                                        const isMarkedForDeletion = slotsToDelete.get(date)?.has(time) || false;
                                        const isUnsaved = !wasSaved && !isMarkedForDeletion;
                                        
                                        return (
                                            <div 
                                                key={`${date}-${time}`}
                                                style={{
                                                    display: 'flex',
                                                    justifyContent: 'space-between',
                                                    alignItems: 'center',
                                                    padding: '10px 14px',
                                                    marginBottom: '6px',
                                                    background: isMarkedForDeletion
                                                        ? 'linear-gradient(135deg, #fee2e2 0%, #fecaca 100%)'
                                                        : isUnsaved 
                                                            ? 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)'
                                                            : 'linear-gradient(135deg, #d1fae5 0%, #a7f3d0 100%)',
                                                    border: isMarkedForDeletion
                                                        ? '1.5px solid #ef4444'
                                                        : isUnsaved 
                                                            ? '1.5px solid #f59e0b'
                                                            : '1.5px solid #10b981',
                                                    borderRadius: '6px',
                                                    fontSize: '14px',
                                                    flexShrink: 0,
                                                    boxShadow: isMarkedForDeletion
                                                        ? '0 2px 4px rgba(239, 68, 68, 0.2)'
                                                        : isUnsaved 
                                                            ? '0 2px 4px rgba(245, 158, 11, 0.15)'
                                                            : '0 2px 4px rgba(16, 185, 129, 0.15)',
                                                    transition: 'all 0.2s',
                                                    opacity: isMarkedForDeletion ? 0.8 : 1
                                                }}
                                            >
                                                <span style={{ 
                                                    fontWeight: '500', 
                                                    color: isMarkedForDeletion ? '#991b1b' : '#1f2937',
                                                    textDecoration: isMarkedForDeletion ? 'line-through' : 'none'
                                                }}>
                                                    {(() => {
                                                        const d = new Date(date);
                                                        const day = d.getDate();
                                                        const month = d.getMonth() + 1;
                                                        const year = d.getFullYear();
                                                        const dayName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()];
                                                        return `${day}-${month}-${year}, ${dayName} - ${time}`;
                                                    })()}
                                                </span>
                                                    <button
                                                        onClick={() => removeTimeSlot(date, time)}
                                                        style={{ 
                                                            background: 'none', 
                                                            border: 'none', 
                                                            color: '#ef4444',
                                                            cursor: 'pointer',
                                                            fontSize: '18px',
                                                            padding: '0 4px',
                                                            fontWeight: 'bold'
                                                        }}
                                                    >
                                                        ✕
                                                    </button>
                                            </div>
                                        );
                                    });
                                })
                            ) : (
                                <div style={{ 
                                    color: '#999', 
                                    fontStyle: 'italic', 
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    height: '100%'
                                }}>
                                    Click on a date in the calendar to start adding time slots
                                </div>
                            )}
                        </div>

                        {/* Time slot editor */}
                            <div>
                                <h4 style={{ marginBottom: '12px' }}>
                                    {selectedDateForTime ? (
                                        <>
                                            Select Time Slots for: {(() => {
                                                const date = new Date(selectedDateForTime);
                                                const day = date.getDate();
                                                const month = date.getMonth() + 1;
                                                const year = date.getFullYear();
                                                const dayName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][date.getDay()];
                                                return `${day}-${month}-${year}, ${dayName}`;
                                            })()}
                                        </>
                                    ) : (
                                        'Select Time Slots'
                                    )}
                                </h4>
                                {!selectedDateForTime && (
                                    <p style={{ fontSize: '13px', color: '#999', marginBottom: '12px', fontStyle: 'italic' }}>
                                        Click on a date in the calendar to enable time slot selection
                                    </p>
                                )}
                                <div style={timeSlotGridStyle}>
                                    {timeSlots.map(time => {
                                        const isSelected = selectedDateForTime ? (timeSlotsByDate.get(selectedDateForTime)?.has(time) || false) : false;
                                        const wasSaved = selectedDateForTime ? (savedTimeSlotsByDate.get(selectedDateForTime)?.has(time) || false) : false;
                                        const isMarkedForDeletion = selectedDateForTime ? (slotsToDelete.get(selectedDateForTime)?.has(time) || false) : false;
                                        const isUnsaved = isSelected && !wasSaved && !isMarkedForDeletion;
                                        const isBooked = selectedDateForTime ? (bookedSlots.get(selectedDateForTime)?.has(time) || false) : false;
                                        const isPast = selectedDateForTime ? isPastSlot(selectedDateForTime, time) : false;
                                        
                                        return (
                                            <button
                                                key={time}
                                                style={{
                                                    ...(!isBooked && timeSlotButtonStyle(isSelected, isUnsaved, isMarkedForDeletion)),
                                                    ...(isBooked || isPast ? {
                                                        padding: '14px',
                                                        backgroundColor: '#8b5cf6',
                                                        background: '#8b5cf6',
                                                        color: 'white',
                                                        border: '2px solid #7c3aed',
                                                        borderRadius: '10px',
                                                        cursor: 'not-allowed',
                                                        fontWeight: '600',
                                                        fontSize: '15px',
                                                        transition: 'all 0.2s',
                                                        boxShadow: '0 3px 10px rgba(139, 92, 246, 0.3)',
                                                        opacity: 0.8
                                                    } : {}),
                                                    opacity: selectedDateForTime ? (isBooked || isPast ? 0.8 : 1) : 0.5,
                                                    cursor: selectedDateForTime ? (isBooked || isPast ? 'not-allowed' : 'pointer') : 'not-allowed'
                                                }}
                                                onClick={() => selectedDateForTime && !isBooked && !isPast && toggleTimeSlot(time)}
                                                disabled={!selectedDateForTime || isBooked || isPast || isBlockedByAdmin}
                                            >
                                                {time}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                    </div>
                </div>

                        {hasUnsavedChanges() && (
                            <div style={{ 
                                marginTop: '16px', 
                                padding: '12px 16px', 
                                backgroundColor: '#fef3c7', 
                                border: '2px solid #f59e0b',
                                borderRadius: '8px',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                fontSize: '14px',
                                color: '#92400e'
                            }}>
                                <span style={{ fontSize: '16px' }}>●</span>
                                <span style={{ fontWeight: '600' }}>You have unsaved changes</span>
                            </div>
                        )}
                        <div style={{ marginTop: '20px', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                            <button 
                                className="btn" 
                                onClick={handleSave}
                                disabled={isBlockedByAdmin || !hasUnsavedChanges()}
                                style={{
                                    opacity: (!hasUnsavedChanges() || isBlockedByAdmin) ? 0.5 : 1,
                                    cursor: (!hasUnsavedChanges() || isBlockedByAdmin) ? 'not-allowed' : 'pointer'
                                }}
                            >
                                Save Changes
                            </button>
                            <button 
                                className="btn btn-secondary"
                                onClick={handleDiscard}
                                disabled={isBlockedByAdmin || !hasUnsavedChanges()}
                                style={{
                                    opacity: (!hasUnsavedChanges() || isBlockedByAdmin) ? 0.5 : 1,
                                    cursor: (!hasUnsavedChanges() || isBlockedByAdmin) ? 'not-allowed' : 'pointer'
                                }}
                            >
                                Discard Changes
                            </button>
                        </div>
                </div>
            )}

            {/* Pending Requests Tab */}
            {activeTab === 'pending-requests' && (
                <div className="card" style={{ 
                    borderTopLeftRadius: '0',
                    marginTop: '0'
                }}>
                    <h3 style={{ marginBottom: '16px', fontSize: '24px', fontWeight: '700' }}>Pending Requests</h3>
                    <p style={{ marginBottom: '24px', color: '#666', fontSize: '16px' }}>
                        Meeting requests waiting for your response
                    </p>

                    {pendingRequests.length === 0 ? (
                        <div style={{
                            padding: '48px 24px',
                            textAlign: 'center',
                            color: '#9ca3af',
                            fontSize: '16px'
                        }}>
                            <p style={{ fontSize: '48px', marginBottom: '16px' }}>📭</p>
                            <p style={{ fontWeight: '600', marginBottom: '8px' }}>No pending requests</p>
                            <p style={{ fontSize: '14px' }}>You're all caught up!</p>
                        </div>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                            {pendingRequests.map((request: any) => {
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
                                        backgroundColor: '#fffbeb',
                                        borderRadius: '12px',
                                        padding: '20px',
                                        borderLeft: '5px solid #f59e0b',
                                        boxShadow: '0 2px 4px rgba(0,0,0,.05)',
                                        transition: 'transform 0.2s, box-shadow 0.2s'
                                    }}>
                                        <div style={{ marginBottom: '16px' }}>
                                            <p style={{ 
                                                margin: '0 0 8px 0', 
                                                fontSize: '18px', 
                                                fontWeight: '700',
                                                color: '#92400e'
                                            }}>
                                                {request.requester_name}
                                            </p>
                                            
                                            {languageMatch && request.commonLanguages && request.commonLanguages.length > 0 && (
                                                <span style={{
                                                    display: 'inline-block',
                                                    padding: '4px 10px',
                                                    backgroundColor: '#dbeafe',
                                                    color: '#1e40af',
                                                    borderRadius: '6px',
                                                    fontSize: '13px',
                                                    fontWeight: '600',
                                                    marginBottom: '8px'
                                                }}>
                                                    💬 {request.commonLanguages.join(', ')}
                                                </span>
                                            )}
                                            
                                            <p style={{ 
                                                margin: '8px 0 0 0', 
                                                fontSize: '18px', 
                                                fontWeight: '700',
                                                color: '#78350f'
                                            }}>
                                                {date}
                                            </p>
                                            <p style={{ 
                                                margin: '4px 0 0 0', 
                                                fontSize: '18px', 
                                                fontWeight: '700',
                                                color: '#78350f'
                                            }}>
                                                {time}
                                            </p>
                                        </div>

                                        {/* Interests display */}
                                        <div style={{ marginBottom: '16px' }}>
                                            {commonInterests.length > 0 && (
                                                <p style={{ 
                                                    margin: '0 0 6px 0', 
                                                    fontSize: '14px', 
                                                    color: '#059669',
                                                    fontWeight: '500'
                                                }}>
                                                    ✓ Common interests: {commonInterests.join(', ')}
                                                </p>
                                            )}
                                            {requesterInterests.length > 0 && (
                                                <p style={{ 
                                                    margin: '0', 
                                                    fontSize: '13px', 
                                                    color: '#6b7280',
                                                    fontStyle: 'italic'
                                                }}>
                                                    All interests: {requesterInterests.join(', ')}
                                                </p>
                                            )}
                                        </div>

                                        <div style={{ display: 'flex', gap: '12px' }}>
                                            <button
                                                onClick={() => handleRespondToRequest(request.id, 'accept')}
                                                style={{
                                                    flex: 1,
                                                    padding: '12px',
                                                    border: 'none',
                                                    borderRadius: '8px',
                                                    background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                                                    color: 'white',
                                                    fontWeight: '700',
                                                    fontSize: '15px',
                                                    cursor: 'pointer',
                                                    transition: 'all 0.2s',
                                                    boxShadow: '0 4px 8px rgba(16, 185, 129, 0.2)'
                                                }}
                                                onMouseEnter={(e) => {
                                                    e.currentTarget.style.transform = 'translateY(-2px)';
                                                    e.currentTarget.style.boxShadow = '0 6px 16px rgba(16, 185, 129, 0.3)';
                                                }}
                                                onMouseLeave={(e) => {
                                                    e.currentTarget.style.transform = 'translateY(0)';
                                                    e.currentTarget.style.boxShadow = '0 4px 8px rgba(16, 185, 129, 0.2)';
                                                }}
                                            >
                                                ✓ Accept
                                            </button>
                                            <button
                                                onClick={() => handleRespondToRequest(request.id, 'reject')}
                                                style={{
                                                    flex: 1,
                                                    padding: '12px',
                                                    border: 'none',
                                                    borderRadius: '8px',
                                                    background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                                                    color: 'white',
                                                    fontWeight: '700',
                                                    fontSize: '15px',
                                                    cursor: 'pointer',
                                                    transition: 'all 0.2s',
                                                    boxShadow: '0 4px 8px rgba(239, 68, 68, 0.2)'
                                                }}
                                                onMouseEnter={(e) => {
                                                    e.currentTarget.style.transform = 'translateY(-2px)';
                                                    e.currentTarget.style.boxShadow = '0 6px 16px rgba(239, 68, 68, 0.3)';
                                                }}
                                                onMouseLeave={(e) => {
                                                    e.currentTarget.style.transform = 'translateY(0)';
                                                    e.currentTarget.style.boxShadow = '0 4px 8px rgba(239, 68, 68, 0.2)';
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
            )}

            {/* Upcoming Meetings Tab */}
            {activeTab === 'upcoming-meetings' && (
                <div className="card" style={{ 
                    borderTopLeftRadius: '0',
                    marginTop: '0'
                }}>
                    <h3 style={{ marginBottom: '16px', fontSize: '24px', fontWeight: '700' }}>Upcoming Meetings</h3>
                    <p style={{ marginBottom: '24px', color: '#666', fontSize: '16px' }}>
                        Your scheduled video call sessions
                    </p>

                    {upcomingMeetings.length === 0 ? (
                        <div style={{
                            padding: '48px 24px',
                            textAlign: 'center',
                            color: '#9ca3af',
                            fontSize: '16px'
                        }}>
                            <div style={{ fontSize: '64px', marginBottom: '16px' }}>📅</div>
                            <div style={{ fontSize: '18px', fontWeight: '500' }}>No upcoming meetings scheduled</div>
                        </div>
                    ) : (
                        <div style={{ 
                            maxHeight: '650px', 
                            overflowY: 'auto', 
                            paddingRight: '8px',
                            /* Custom scrollbar */
                            scrollbarWidth: 'thin',
                            scrollbarColor: '#667eea #e5e7eb'
                        }}>
                            {upcomingMeetings.map((meeting, index) => {
                                // Parse scheduled_at as Asia/Singapore wall time
                                const scheduledAtStr = meeting.scheduled_at;
                                const scheduledDateSG = parseAsiaSingapore(scheduledAtStr.replace(' ', 'T'));
                                const now = new Date();
                                // Open lobby allowed only within 15 minutes prior to scheduled time
                                // Temporarily disabled for testing — uncomment the original check to restore behavior
                                // const allowOpenLobby = now.getTime() >= (scheduledDateSG.getTime() - 15 * 60 * 1000);
                                const allowOpenLobby = true; // TEST OVERRIDE: always allow opening lobby

                                const otherPerson = user?.role === 'senior'
                                    ? {
                                        interests: meeting.volunteer_interests,
                                        languages: meeting.volunteer_languages
                                    }
                                    : {
                                        interests: meeting.senior_interests,
                                        languages: meeting.senior_languages
                                    };

                                const participantName = user?.role === 'senior'
                                    ? (meeting.volunteer_name || 'Volunteer')
                                    : (meeting.senior_name || 'Senior');

                                // Date divider logic
                                const [datePart, timePart] = scheduledAtStr.includes('T')
                                    ? scheduledAtStr.split('T')
                                    : scheduledAtStr.split(' ');
                                const dateISOStr = datePart;
                                const timeStr = timePart.slice(0, 5);
                                const { date: dateStr } = formatDateTime(dateISOStr, timeStr);
                                const prevMeeting = index > 0 ? upcomingMeetings[index - 1] : null;
                                const prevDateStr = prevMeeting ? (() => {
                                    const prevScheduledAtStr = prevMeeting.scheduled_at;
                                    const [prevDatePart, prevTimePart] = prevScheduledAtStr.includes('T')
                                        ? prevScheduledAtStr.split('T')
                                        : prevScheduledAtStr.split(' ');
                                    return formatDateTime(prevDatePart, prevTimePart.slice(0, 5)).date;
                                })() : null;
                                const showDateDivider = index === 0 || dateStr !== prevDateStr;

                                return (
                                    <div key={meeting.id}>
                                        {/* Date Divider - Show for first item and when date changes */}
                                        {showDateDivider && (
                                            <div style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                margin: index === 0 ? '0 0 20px 0' : '24px 0 20px 0',
                                                gap: '16px'
                                            }}>
                                                <div style={{ flex: 1, height: '2px', background: 'linear-gradient(to right, transparent, #9ca3af, #6b7280)' }}></div>
                                                <div style={{ 
                                                    fontSize: '20px', 
                                                    fontWeight: '800', 
                                                    color: '#1f2937',
                                                    padding: '10px 24px',
                                                    background: 'white',
                                                    border: '2px solid #667eea',
                                                    borderRadius: '25px',
                                                    boxShadow: '0 4px 10px rgba(102, 126, 234, 0.2)'
                                                }}>
                                                    📅 {dateStr}
                                                </div>
                                                <div style={{ flex: 1, height: '2px', background: 'linear-gradient(to left, transparent, #9ca3af, #6b7280)' }}></div>
                                            </div>
                                        )}

                                        <div
                                            style={{
                                                background: 'linear-gradient(135deg, #f8f5ff 0%, #f6f0ff 100%)',
                                                borderRadius: '12px',
                                                padding: '14px 16px',
                                                border: '1px solid #e9d5ff',
                                                boxShadow: '0 2px 6px rgba(0,0,0,0.04)',
                                                transition: 'all 0.2s',
                                                marginBottom: '14px',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '16px'
                                            }}
                                            onMouseEnter={(e) => {
                                                (e.currentTarget as HTMLDivElement).style.transform = 'translateY(-3px)';
                                                (e.currentTarget as HTMLDivElement).style.boxShadow = '0 10px 20px rgba(16,24,40,0.06)';
                                            }}
                                            onMouseLeave={(e) => {
                                                (e.currentTarget as HTMLDivElement).style.transform = 'translateY(0)';
                                                (e.currentTarget as HTMLDivElement).style.boxShadow = '0 2px 6px rgba(0,0,0,0.04)';
                                            }}
                                        >
                                            <div style={{ flex: 1 }}>
                                                <div style={{ marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                    <span style={{ fontSize: '18px', color: '#1f2937', fontWeight: 700 }}>
                                                        📞 Video Call
                                                    </span>
                                                    <span style={{ fontSize: '13px', color: '#6b7280', marginLeft: '6px', marginRight: '6px', fontWeight: 400 }}>
                                                        with
                                                    </span>
                                                    <span style={{ fontSize: '18px', color: '#1f2937', fontWeight: 700 }}>{participantName}</span>
                                                </div>
                                                <div style={{ fontSize: '14px', color: '#6b7280', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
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
                                                            {formatDateDDMM(scheduledAtStr.replace(' ', 'T'))}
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
                                                            {formatTime12HourSG(scheduledAtStr.replace(' ', 'T'))}
                                                        </div>
                                                    </div>
                                                {/* Ensure interests is above languages */}
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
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
                                                            fontWeight: 600,
                                                            marginBottom: '6px'
                                                        }}>
                                                            <span style={{ fontSize: '15px' }}>✨</span>
                                                            <span style={{ lineHeight: 1.2 }}>
                                                                {otherPerson.interests && Array.isArray(otherPerson.interests) && otherPerson.interests.length > 0
                                                                    ? otherPerson.interests.join(', ')
                                                                    : 'No interests provided'}
                                                            </span>
                                                        </div>
                                                    {otherPerson.languages && Array.isArray(otherPerson.languages) && otherPerson.languages.length > 0 && (
                                                        <div style={{
                                                            width: '100%',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: '10px',
                                                            background: '#e6f2ff',
                                                            color: '#0f4c81',
                                                            padding: '6px 12px',
                                                            borderRadius: '9999px',
                                                            fontSize: '13px',
                                                            fontWeight: 600
                                                        }}>
                                                            <span style={{ fontSize: '15px' }}>🌐</span>
                                                            <span style={{ lineHeight: 1.2 }}>{otherPerson.languages.join(', ')}</span>
                                                        </div>
                                                    )}
                                                </div>
                                                
                                                </div>
                                            </div>

                                            {/* Right: Action Buttons */}
                                            <div style={{ display: 'flex', gap: '8px', flexDirection: 'column', alignSelf: 'stretch', justifyContent: 'center' }}>
                                                <button
                                                    style={ allowOpenLobby ? {
                                                        width: '140px',
                                                        height: '64px',
                                                        minHeight: '64px',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                                                        color: 'white',
                                                        border: 'none',
                                                        borderRadius: '8px',
                                                        fontSize: '13px',
                                                        fontWeight: '600',
                                                        cursor: 'pointer',
                                                        transition: 'all 0.2s',
                                                        boxShadow: '0 2px 6px rgba(102, 126, 234, 0.25)'
                                                    } : {
                                                        width: '140px',
                                                        height: '64px',
                                                        minHeight: '64px',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        background: '#e5e7eb',
                                                        color: '#9ca3af',
                                                        border: 'none',
                                                        borderRadius: '8px',
                                                        fontSize: '13px',
                                                        fontWeight: '600',
                                                        cursor: 'not-allowed',
                                                        transition: 'all 0.2s',
                                                        boxShadow: 'none',
                                                        pointerEvents: 'none'
                                                    }}
                                                    onClick={() => { if (allowOpenLobby) navigate(`/lobby/${meeting.id}`); }}
                                                    onMouseEnter={(e) => {
                                                        e.currentTarget.style.transform = 'scale(1.05)';
                                                        e.currentTarget.style.boxShadow = '0 6px 16px rgba(102, 126, 234, 0.4)';
                                                    }}
                                                    onMouseLeave={(e) => {
                                                        e.currentTarget.style.transform = 'scale(1)';
                                                        e.currentTarget.style.boxShadow = '0 2px 6px rgba(102, 126, 234, 0.25)';
                                                    }}
                                                >
                                                    Open Lobby
                                                </button>
                                                <button
                                                    style={{
                                                        width: '140px',
                                                        height: '64px',
                                                        minHeight: '64px',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                                                        color: 'white',
                                                        border: 'none',
                                                        borderRadius: '8px',
                                                        fontSize: '13px',
                                                        fontWeight: '600',
                                                        cursor: 'pointer',
                                                        transition: 'all 0.2s',
                                                        boxShadow: '0 2px 6px rgba(239, 68, 68, 0.25)'
                                                    }}
                                                    onClick={() => handleCancelMeeting(meeting.id)}
                                                    onMouseOver={(e) => {
                                                        e.currentTarget.style.transform = 'scale(1.05)';
                                                        e.currentTarget.style.boxShadow = '0 4px 10px rgba(239, 68, 68, 0.4)';
                                                    }}
                                                    onMouseOut={(e) => {
                                                        e.currentTarget.style.transform = 'scale(1)';
                                                        e.currentTarget.style.boxShadow = '0 2px 6px rgba(239, 68, 68, 0.25)';
                                                    }}
                                                >
                                                    <span style={{ color: 'white', fontSize: '18px', marginRight: '8px' }}>✕</span>
                                                    <span>Cancel</span>
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}
            {/* All Notifications Modal */}
            {showAllNotificationsModal && (
                <div 
                    style={{
                        position: 'fixed',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        backgroundColor: 'rgba(0, 0, 0, 0.5)',
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'center',
                        zIndex: 1000
                    }}
                    onClick={() => setShowAllNotificationsModal(false)}
                >
                    <div 
                        style={{
                            backgroundColor: 'white',
                            borderRadius: '12px',
                            padding: '24px',
                            maxWidth: '700px',
                            width: '90%',
                            maxHeight: '80vh',
                            display: 'flex',
                            flexDirection: 'column',
                            boxShadow: '0 20px 60px rgba(0, 0, 0, 0.3)'
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                            <h2 style={{ margin: 0, color: '#1f2937' }}>
                                All Notifications ({pendingRequests.length + ackNotifications.length})
                            </h2>
                            <button 
                                onClick={() => setShowAllNotificationsModal(false)}
                                style={{
                                    background: 'none',
                                    border: 'none',
                                    fontSize: '28px',
                                    cursor: 'pointer',
                                    color: '#6b7280',
                                    lineHeight: '1',
                                    padding: '0',
                                    width: '32px',
                                    height: '32px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    borderRadius: '6px',
                                    transition: 'all 0.2s'
                                }}
                                onMouseEnter={(e) => {
                                    e.currentTarget.style.backgroundColor = '#f3f4f6';
                                    e.currentTarget.style.color = '#374151';
                                }}
                                onMouseLeave={(e) => {
                                    e.currentTarget.style.backgroundColor = 'transparent';
                                    e.currentTarget.style.color = '#6b7280';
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
                                        <div style={{ 
                                            fontSize: '14px', 
                                            color: '#5b21b6',
                                            fontWeight: '600'
                                        }}>
                                            📨 Meeting request from {request.requester_name}
                                        </div>
                                        <div style={{ fontSize: '13px', color: '#6b21a8' }}>
                                            {dateStr} at {timeStr}
                                        </div>
                                        {request.requester_interests && (
                                            <div style={{ 
                                                fontSize: '13px', 
                                                color: '#6b21a8',
                                                fontStyle: 'italic'
                                            }}>
                                                Interests: {request.requester_interests}
                                            </div>
                                        )}
                                        <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                                            <button
                                                onClick={() => handleRespondToRequest(request.id, 'accept')}
                                                style={{
                                                    flex: 1,
                                                    padding: '8px 16px',
                                                    background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                                                    color: 'white',
                                                    border: '2px solid #10b981',
                                                    borderRadius: '6px',
                                                    cursor: 'pointer',
                                                    fontWeight: '600',
                                                    fontSize: '13px',
                                                    transition: 'all 0.2s'
                                                }}
                                                onMouseEnter={(e) => {
                                                    e.currentTarget.style.background = 'linear-gradient(135deg, #059669 0%, #047857 100%)';
                                                }}
                                                onMouseLeave={(e) => {
                                                    e.currentTarget.style.background = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';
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
                                                    border: '2px solid #ef4444',
                                                    borderRadius: '6px',
                                                    cursor: 'pointer',
                                                    fontWeight: '600',
                                                    fontSize: '13px',
                                                    transition: 'all 0.2s'
                                                }}
                                                onMouseEnter={(e) => {
                                                    e.currentTarget.style.background = 'linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)';
                                                }}
                                                onMouseLeave={(e) => {
                                                    e.currentTarget.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';
                                                }}
                                            >
                                                ✕ Decline
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                            
                            {pendingRequests.length === 0 && ackNotifications.length === 0 && (
                                <div style={{
                                    padding: '40px',
                                    textAlign: 'center',
                                    color: '#9ca3af',
                                    fontSize: '15px'
                                }}>
                                    No notifications
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

