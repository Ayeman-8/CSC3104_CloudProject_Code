import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, setTokens } from '../api';

interface AuthFormData {
    email: string;
    password: string;
    role: 'senior' | 'volunteer' | 'admin';
    consent: boolean;
    name: string;
}

interface AuthResponse {
    access: string;
    refresh: string;
}

export default function Auth(): JSX.Element {
    // Form state
    const [mode, setMode] = useState<'login' | 'register'>('login');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [role, setRole] = useState<AuthFormData['role']>('senior');
    const [consent, setConsent] = useState(false);
    const [name, setName] = useState('');
    const [error, setError] = useState<string | null>(null);
    const navigate = useNavigate();

    // Form validation
    const canSubmit = email.trim().length > 0 && 
        password.trim().length > 0 && 
        (mode === 'login' || (mode === 'register' ? (role !== 'senior' ? true : consent) : true));

    // Form submission handler
    const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setError(null);
        
        try {
            let response: AuthResponse;
            
            if (mode === 'login') {
                response = await api('/auth/login', {
                    method: 'POST',
                    body: JSON.stringify({ email, password })
                }) as AuthResponse;
            } else {
                const registrationData: AuthFormData = {
                    email,
                    password,
                    role,
                    consent,
                    name
                };
                
                response = await api('/auth/register', {
                    method: 'POST',
                    body: JSON.stringify(registrationData)
                }) as AuthResponse;
            }

            setTokens(response.access, response.refresh);
            navigate('/profile');
        } catch (e) {
            setError(e instanceof Error ? e.message : 'An error occurred');
        }
    };

    // Styles
    const containerStyle = {
        maxWidth: 480,
        margin: '40px auto'
    };

    const actionButtonsStyle = {
        marginTop: 12,
        display: 'flex',
        gap: 8
    };

    const errorStyle = {
        color: '#c0342b'
    };

    return (
        <div className='card' style={containerStyle}>
            <h2>{mode === 'login' ? 'Sign in' : 'Register'}</h2>
            <form onSubmit={handleSubmit}>
                <label>Email</label>
                <input
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    type='email'
                    autoComplete='email'
                    required
                />
                
                <label>Password</label>
                <input
                    type='password'
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    required
                />
                
                {mode === 'register' && (
                    <>
                        <label>Display Name</label>
                        <input
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                        />
                        
                        <label>Role</label>
                        <select 
                            value={role} 
                            onChange={(e) => setRole(e.target.value as AuthFormData['role'])}
                        >
                            <option value='senior'>Senior</option>
                            <option value='volunteer'>Volunteer</option>
                            <option value='admin'>Admin</option>
                        </select>
                        
                        {role === 'senior' && (
                            <label>
                                <input
                                    type='checkbox'
                                    checked={consent}
                                    onChange={(e) => setConsent(e.target.checked)}
                                /> I consent to participate.
                            </label>
                        )}
                    </>
                )}
                
                <div style={actionButtonsStyle}>
                    <button 
                        className='btn' 
                        disabled={!canSubmit}
                    >
                        {mode === 'login' ? 'Login' : 'Create account'}
                    </button>
                    <button
                        type='button'
                        className='btn'
                        onClick={() => setMode(mode === 'login' ? 'register' : 'login')}
                    >
                        {mode === 'login' ? 'Need an account?' : 'Have an account?'}
                    </button>
                </div>
                
                {error && <p style={errorStyle}>{error}</p>}
            </form>
        </div>
    );
}
