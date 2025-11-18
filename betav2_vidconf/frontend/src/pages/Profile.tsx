import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { jwtDecode } from 'jwt-decode';
import { api } from '../api';

// Types and interfaces
interface DecodedToken {
    id: number;
    email: string;
    role: string;
}

interface UserProfile {
    user_id: number;
    name: string;
    dob: string | null;
    locale: string | null;
    languages: string[];
    interests: string[];
    bio: string | null;
    consent_given: boolean;
}

interface ProfileResponse {
    email: string;
    role: string;
    profile: UserProfile;
}

// Available options
const AVAILABLE_LANGUAGES = [
    'English',
    'Chinese (Mandarin)',
    'Chinese (Cantonese)',
    'Malay',
    'Tamil',
    'Spanish',
    'French',
    'Japanese',
    'Korean'
];

const AVAILABLE_INTERESTS = [
    'Arts & Crafts',
    'Music',
    'Reading',
    'Gardening',
    'Cooking',
    'Technology',
    'Games',
    'History',
    'Travel',
    'Sports',
    'Photography',
    'Movies & TV',
    'Nature',
    'Puzzles',
    'Dancing'
];

// Helper function to calculate age
function calculateAge(dob: string | null): number | null {
    if (!dob) return null;
    const birthDate = new Date(dob);
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
        age--;
    }
    return age;
}

// Helper function to get current user
function getCurrentUser(): DecodedToken | null {
    const token = localStorage.getItem('access');
    if (!token) return null;
    try {
        return jwtDecode<DecodedToken>(token);
    } catch {
        return null;
    }
}

export default function Profile(): JSX.Element {
    const navigate = useNavigate();
    const user = getCurrentUser();

    // State
    const [profile, setProfile] = useState<ProfileResponse | null>(null);
    const [isEditing, setIsEditing] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);

    // Form state
    const [name, setName] = useState('');
    const [dob, setDob] = useState('');
    const [languages, setLanguages] = useState<string[]>([]);
    const [interests, setInterests] = useState<string[]>([]);
    const [bio, setBio] = useState('');

    // Load profile data
    useEffect(() => {
        loadProfile();
    }, []);

    const loadProfile = async () => {
        try {
            setLoading(true);
            setError(null);
            const data = await api(`/profile/me`) as ProfileResponse;
            setProfile(data);
            
            // Initialize form state
            setName(data.profile.name || '');
            setDob(data.profile.dob || '');
            setLanguages(data.profile.languages || []);
            setInterests(data.profile.interests || []);
            setBio(data.profile.bio || '');
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to load profile');
        } finally {
            setLoading(false);
        }
    };

    // Toggle handlers
    const toggleLanguage = (lang: string) => {
        setLanguages(prev =>
            prev.includes(lang)
                ? prev.filter(l => l !== lang)
                : [...prev, lang]
        );
    };

    const toggleInterest = (interest: string) => {
        setInterests(prev =>
            prev.includes(interest)
                ? prev.filter(i => i !== interest)
                : [...prev, interest]
        );
    };

    // Save profile
    const handleSave = async () => {
        try {
            setError(null);
            setSuccess(null);

            await api(`/profile/${user?.id}`, {
                method: 'PUT',
                body: JSON.stringify({
                    name,
                    dob: dob || null,
                    languages,
                    interests,
                    bio
                })
            });

            setSuccess('Profile updated successfully!');
            setIsEditing(false);
            await loadProfile();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to update profile');
        }
    };

    const handleCancel = () => {
        // Reset to original values
        if (profile) {
            setName(profile.profile.name || '');
            setDob(profile.profile.dob || '');
            setLanguages(profile.profile.languages || []);
            setInterests(profile.profile.interests || []);
            setBio(profile.profile.bio || '');
        }
        setIsEditing(false);
        setError(null);
    };

    // Styles
    const containerStyle = {
        maxWidth: 800,
        margin: '40px auto'
    };

    const headerStyle = {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: '20px'
    };

    const sectionStyle = {
        marginBottom: '24px'
    };

    const labelStyle = {
        fontWeight: 'bold',
        display: 'block',
        marginBottom: '8px',
        color: '#333'
    };

    const valueStyle = {
        color: '#666',
        marginBottom: '16px'
    };

    const tagContainerStyle = {
        display: 'flex',
        flexWrap: 'wrap' as const,
        gap: '8px',
        marginTop: '8px'
    };

    const tagStyle = {
        backgroundColor: '#e3f2fd',
        color: '#1976d2',
        padding: '6px 12px',
        borderRadius: '16px',
        fontSize: '14px'
    };

    const checkboxGroupStyle = {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
        gap: '12px',
        marginTop: '12px'
    };

    const checkboxLabelStyle = (checked: boolean) => ({
        display: 'flex',
        alignItems: 'center',
        cursor: 'pointer',
        padding: '10px 14px',
        borderRadius: '10px',
        background: checked 
            ? 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)'
            : '#f8f9fa',
        border: checked ? '2px solid transparent' : '2px solid #e9ecef',
        color: checked ? '#ffffff' : '#212529',
        transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
        fontWeight: checked ? '600' : '500',
        fontSize: '14px',
        boxShadow: checked 
            ? '0 4px 12px rgba(102, 126, 234, 0.3)'
            : '0 2px 4px rgba(0,0,0,.05)',
        transform: checked ? 'scale(1.02)' : 'scale(1)',
        userSelect: 'none' as const
    });

    const checkboxInputStyle = (checked: boolean) => ({
        appearance: 'none' as const,
        width: '20px',
        height: '20px',
        borderRadius: '6px',
        border: checked ? '2px solid #ffffff' : '2px solid #495057',
        marginRight: '10px',
        cursor: 'pointer',
        position: 'relative' as const,
        backgroundColor: checked ? 'rgba(255, 255, 255, 0.2)' : 'rgba(255, 255, 255, 0.5)',
        transition: 'all 0.2s ease',
        flexShrink: 0
    });

    const buttonGroupStyle = {
        display: 'flex',
        gap: '8px',
        marginTop: '20px'
    };

    if (loading) {
        return (
            <div className='card' style={containerStyle}>
                <p>Loading profile...</p>
            </div>
        );
    }

    if (!profile) {
        return (
            <div className='card' style={containerStyle}>
                <p>Profile not found</p>
                <button className='btn' onClick={() => navigate('/schedule')}>
                    To My Schedule
                </button>
            </div>
        );
    }

    const age = calculateAge(profile.profile.dob);

    return (
        <div className='card' style={containerStyle}>
            <div style={headerStyle}>
                <h2>My Profile</h2>
                {!isEditing && (
                    <button className='btn' onClick={() => setIsEditing(true)}>
                        Edit Profile
                    </button>
                )}
            </div>

            {error && <p style={{ color: '#c0342b', marginBottom: '16px' }}>{error}</p>}
            {success && <p style={{ color: '#2e7d32', marginBottom: '16px' }}>{success}</p>}

            {!isEditing ? (
                // View Mode
                <>
                    <div style={sectionStyle}>
                        <span style={labelStyle}>Email</span>
                        <span style={valueStyle}>{profile.email}</span>
                    </div>

                    <div style={sectionStyle}>
                        <span style={labelStyle}>Name</span>
                        <span style={valueStyle}>{profile.profile.name || 'Not set'}</span>
                    </div>

                    <div style={sectionStyle}>
                        <span style={labelStyle}>Role</span>
                        <span style={valueStyle}>{profile.role}</span>
                    </div>

                    <div style={sectionStyle}>
                        <span style={labelStyle}>Date of Birth</span>
                        <span style={valueStyle}>
                            {profile.profile.dob 
                                ? `${new Date(profile.profile.dob).toLocaleDateString()} (Age: ${age})` 
                                : 'Not set'}
                        </span>
                    </div>

                    <div style={sectionStyle}>
                        <span style={labelStyle}>Languages</span>
                        <div style={tagContainerStyle}>
                            {profile.profile.languages && profile.profile.languages.length > 0 ? (
                                profile.profile.languages.map(lang => (
                                    <span key={lang} style={tagStyle}>{lang}</span>
                                ))
                            ) : (
                                <span style={valueStyle}>No languages selected</span>
                            )}
                        </div>
                    </div>

                    <div style={sectionStyle}>
                        <span style={labelStyle}>Interests</span>
                        <div style={tagContainerStyle}>
                            {profile.profile.interests && profile.profile.interests.length > 0 ? (
                                profile.profile.interests.map(interest => (
                                    <span key={interest} style={tagStyle}>{interest}</span>
                                ))
                            ) : (
                                <span style={valueStyle}>No interests selected</span>
                            )}
                        </div>
                    </div>

                    <div style={sectionStyle}>
                        <span style={labelStyle}>Bio</span>
                        <p style={valueStyle}>
                            {profile.profile.bio || 'No bio added yet'}
                        </p>
                    </div>

                    <button className='btn' onClick={() => navigate('/schedule')}>
                        To My Schedule
                    </button>
                </>
            ) : (
                // Edit Mode
                <>
                    <div style={sectionStyle}>
                        <label style={labelStyle}>Email (read-only)</label>
                        <input value={profile.email} disabled />
                    </div>

                    <div style={sectionStyle}>
                        <label style={labelStyle}>Name</label>
                        <input
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder='Enter your name'
                        />
                    </div>

                    <div style={sectionStyle}>
                        <label style={labelStyle}>Date of Birth</label>
                        <input
                            type='date'
                            value={dob}
                            onChange={(e) => setDob(e.target.value)}
                        />
                        {dob && (
                            <p style={{ ...valueStyle, marginTop: '8px' }}>
                                Age: {calculateAge(dob)}
                            </p>
                        )}
                    </div>

                    <div style={sectionStyle}>
                        <label style={labelStyle}>Languages</label>
                        <div style={checkboxGroupStyle}>
                            {AVAILABLE_LANGUAGES.map(lang => (
                                <label 
                                    key={lang} 
                                    style={checkboxLabelStyle(languages.includes(lang))}
                                    onMouseEnter={(e) => {
                                        if (!languages.includes(lang)) {
                                            e.currentTarget.style.borderColor = '#667eea';
                                            e.currentTarget.style.transform = 'scale(1.02)';
                                        }
                                    }}
                                    onMouseLeave={(e) => {
                                        if (!languages.includes(lang)) {
                                            e.currentTarget.style.borderColor = '#e9ecef';
                                            e.currentTarget.style.transform = 'scale(1)';
                                        }
                                    }}
                                >
                                    <input
                                        type='checkbox'
                                        checked={languages.includes(lang)}
                                        onChange={() => toggleLanguage(lang)}
                                        style={checkboxInputStyle(languages.includes(lang))}
                                    />
                                    <span>{lang}</span>
                                </label>
                            ))}
                        </div>
                    </div>

                    <div style={sectionStyle}>
                        <label style={labelStyle}>Interests</label>
                        <div style={checkboxGroupStyle}>
                            {AVAILABLE_INTERESTS.map(interest => (
                                <label 
                                    key={interest} 
                                    style={checkboxLabelStyle(interests.includes(interest))}
                                    onMouseEnter={(e) => {
                                        if (!interests.includes(interest)) {
                                            e.currentTarget.style.borderColor = '#667eea';
                                            e.currentTarget.style.transform = 'scale(1.02)';
                                        }
                                    }}
                                    onMouseLeave={(e) => {
                                        if (!interests.includes(interest)) {
                                            e.currentTarget.style.borderColor = '#e9ecef';
                                            e.currentTarget.style.transform = 'scale(1)';
                                        }
                                    }}
                                >
                                    <input
                                        type='checkbox'
                                        checked={interests.includes(interest)}
                                        onChange={() => toggleInterest(interest)}
                                        style={checkboxInputStyle(interests.includes(interest))}
                                    />
                                    <span>{interest}</span>
                                </label>
                            ))}
                        </div>
                    </div>

                    <div style={sectionStyle}>
                        <label style={labelStyle}>Bio</label>
                        <textarea
                            value={bio}
                            onChange={(e) => setBio(e.target.value)}
                            placeholder='Tell us about yourself...'
                            rows={5}
                            style={{ 
                                width: '100%', 
                                padding: '8px', 
                                borderRadius: '4px', 
                                border: '1px solid #ccc',
                                fontFamily: 'inherit',
                                fontSize: 'inherit'
                            }}
                        />
                    </div>

                    <div style={buttonGroupStyle}>
                        <button className='btn' onClick={handleSave}>
                            Save Changes
                        </button>
                        <button className='btn' onClick={handleCancel}>
                            Cancel
                        </button>
                    </div>
                </>
            )}
        </div>
    );
}
