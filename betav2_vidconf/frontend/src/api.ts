/**
 * Get the authentication token from localStorage
 */
export function getToken(): string {
    return localStorage.getItem('access') || '';
}

/**
 * Get the refresh token from localStorage
 */
export function getRefreshToken(): string {
    return localStorage.getItem('refresh') || '';
}

/**
 * Store access and refresh tokens in localStorage
 */
export function setTokens(accessToken: string, refreshToken: string): void {
    localStorage.setItem('access', accessToken);
    localStorage.setItem('refresh', refreshToken);
}

/**
 * Clear all tokens from localStorage (logout)
 */
export function clearTokens(): void {
    localStorage.removeItem('access');
    localStorage.removeItem('refresh');
}

/**
 * Get the API base URL from window or environment variables
 * Defaults to '/api' for gateway routing
 */
function base(): string {
    const w = window as any;
    // Default to '/api' so calls like '/auth/login' become '/api/auth/login' through the gateway
    const baseUrl = w.__API_BASE__ || import.meta.env.VITE_API_BASE || '/api';
    return String(baseUrl).replace(/\/$/, '');
}

// Flag to prevent multiple simultaneous refresh attempts
let isRefreshing = false;
let refreshPromise: Promise<any> | null = null;

/**
 * Refresh the access token using the refresh token
 * @returns New access and refresh tokens
 */
async function refreshAccessToken(): Promise<{ access: string; refresh: string }> {
    const refreshToken = getRefreshToken();
    
    if (!refreshToken) {
        throw new Error('No refresh token available');
    }
    
    const url = base() + '/auth/refresh';
    const res = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refresh_token: refreshToken })
    });
    
    const text = await res.text();
    let data: any = null;
    
    try {
        data = text ? JSON.parse(text) : null;
    } catch {
        throw new Error('Failed to parse refresh response');
    }
    
    if (!res.ok) {
        throw new Error(data?.error || 'Token refresh failed');
    }
    
    // Store new tokens
    if (data.access && data.refresh) {
        setTokens(data.access, data.refresh);
    }
    
    return data;
}

/**
 * Main API function for making authenticated HTTP requests with automatic token refresh
 * @param path - API endpoint path (e.g., '/auth/login')
 * @param opts - Fetch options (method, body, headers, etc.)
 * @returns Parsed JSON response
 */
export async function api(path: string, opts: any = {}): Promise<any> {
    // Ensure exactly one leading slash after base and no accidental '//' joins
    const url = base() + '/' + String(path || '').replace(/^\/+/, '');
    
    const headers: any = { 
        'Accept': 'application/json', 
        ...(opts.headers || {}) 
    };
    
    // Don't set Content-Type for FormData (browser sets it with boundary)
    if (!(opts.body instanceof FormData)) {
        headers['Content-Type'] = 'application/json';
    }
    
    // Add authorization token if available
    const token = getToken();
    if (token) {
        headers['Authorization'] = `Bearer ${token}`;
    }
    
    // Make the request
    let res = await fetch(url, { ...opts, headers });
    
    // If we get a 401 and we're not already on the refresh endpoint, try to refresh
    if (res.status === 401 && !path.includes('/auth/refresh') && !path.includes('/auth/login')) {
        try {
            // If already refreshing, wait for that to complete
            if (isRefreshing && refreshPromise) {
                await refreshPromise;
            } else {
                // Start a new refresh
                isRefreshing = true;
                refreshPromise = refreshAccessToken();
                await refreshPromise;
                isRefreshing = false;
                refreshPromise = null;
            }
            
            // Retry the original request with new token
            const newToken = getToken();
            if (newToken) {
                headers['Authorization'] = `Bearer ${newToken}`;
                res = await fetch(url, { ...opts, headers });
            }
        } catch (refreshError) {
            // Refresh failed, clear tokens and redirect to login
            isRefreshing = false;
            refreshPromise = null;
            clearTokens();
            window.location.href = '/auth';
            throw new Error('Session expired, please log in again');
        }
    }
    
    const text = await res.text();
    
    // Parse response
    let data: any = null;
    try {
        data = text ? JSON.parse(text) : null;
    } catch {
        throw new Error(`Bad response (status ${res.status}) at ${url}: ${text.slice(0, 120)}`);
    }
    
    // Check for errors
    if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
    }
    
    return data;
}
