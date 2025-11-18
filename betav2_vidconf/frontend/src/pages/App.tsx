import React from 'react';
import { Routes, Route, Link, useNavigate, useLocation } from 'react-router-dom';
import { jwtDecode } from 'jwt-decode';

// Component imports
import Auth from './Auth';
import Match from './Match';
import Lobby from './Lobby';
import Call from './Call';
import Interview from './Interview';
import Admin from './Admin';
import Moderator from './Moderator';
import Profile from './Profile';
import Schedule from './Schedule';

// Types and interfaces
interface DecodedToken {
    id: number;
    email: string;
    role: 'senior' | 'volunteer' | 'admin' | string;
    exp: number;
}

interface NavStyleProps {
    display: string;
    gap: number;
}

// Helper functions
function getRole(): DecodedToken['role'] | null {
    const token = localStorage.getItem('access');
    if (!token) return null;

    try {
        const decoded = jwtDecode<DecodedToken>(token);
        return decoded.role;
    } catch {
        return null;
    }
}

// Navigation component
function Nav(): JSX.Element {
    const navigate = useNavigate();
    const location = useLocation();
    const role = getRole();
    const isLoggedIn = !!role;
    const isAuthPage = location.pathname === '/auth' || location.pathname === '/';

    const navStyle: NavStyleProps = {
        display: 'flex',
        gap: 12
    };

    const handleLogout = () => {
        localStorage.clear();
        navigate('/auth');
    };

    return (
        <header>
            <div>
                <h1>InterGen Connect+</h1>
            </div>
            <nav style={navStyle}>
                {isLoggedIn && <Link to='/profile'>Profile</Link>}
                {(role === 'senior' || role === 'volunteer') && <Link to='/schedule'>My Schedule</Link>}
                {(role === 'senior' || role === 'volunteer') && <Link to='/match'>Match</Link>}
                {role === 'admin' && <Link to='/admin'>Admin</Link>}
                {!isLoggedIn && !isAuthPage ? (
                    <Link to='/auth'>Login</Link>
                ) : isLoggedIn ? (
                    <a href='#' onClick={handleLogout}>Logout</a>
                ) : null}
            </nav>
        </header>
    );
}

// Main container styles
const containerStyle = {
    margin: '0 auto',
    padding: 16
};

// App component
export default function App(): JSX.Element {
    return (
        <div>
            <Nav />
            <div style={containerStyle}>
                <Routes>
                    <Route path='/' element={<Auth />} />
                    <Route path='/auth' element={<Auth />} />
                    <Route path='/schedule' element={<Schedule />} />
                    <Route path='/profile' element={<Profile />} />
                    <Route path='/match' element={<Match />} />
                    <Route path='/lobby/:id' element={<Lobby />} />
                    <Route path='/call/:id' element={<Call />} />
                    <Route path='/interview/:id' element={<Interview />} />
                    <Route path='/admin' element={<Admin />} />
                    <Route path='/moderator' element={<Moderator />} />
                </Routes>
            </div>
        </div>
    );
}
