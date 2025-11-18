INSERT INTO users (email, password_hash, role) 
VALUES (
    'senior@example.com',
    '$2b$10$0tIz1LRCqTJ8mPQt4hB3Ue7A8PLbCxl.9H3GZ0QzU2kTZBfU3YkJ2',
    'senior'
) ON CONFLICT (email) DO NOTHING;

INSERT INTO users (email, password_hash, role) 
VALUES (
    'volunteer@example.com',
    '$2b$10$0tIz1LRCqTJ8mPQt4hB3Ue7A8PLbCxl.9H3GZ0QzU2kTZBfU3YkJ2',
    'volunteer'
) ON CONFLICT (email) DO NOTHING;

INSERT INTO users (email, password_hash, role) 
VALUES (
    'admin@example.com',
    '$2b$10$0tIz1LRCqTJ8mPQt4hB3Ue7A8PLbCxl.9H3GZ0QzU2kTZBfU3YkJ2',
    'admin'
) ON CONFLICT (email) DO NOTHING;
INSERT INTO profiles (user_id, name, locale, languages, interests, consent_given)
SELECT 
    id,
    'Senior User',
    'en-SG',
    ARRAY['en'],
    ARRAY['stories', 'gardening'],
    true 
FROM users 
WHERE email = 'senior@example.com'
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO profiles (user_id, name, locale, languages, interests, consent_given)
SELECT 
    id,
    'Volunteer User',
    'en-SG',
    ARRAY['en'],
    ARRAY['reading', 'music'],
    true 
FROM users 
WHERE email = 'volunteer@example.com'
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO availability (user_id, weekday, start_minute, end_minute)
SELECT 
    id,
    1,
    540,
    720 
FROM users 
WHERE email = 'senior@example.com';

INSERT INTO availability (user_id, weekday, start_minute, end_minute)
SELECT 
    id,
    1,
    540,
    720 
FROM users 
WHERE email = 'volunteer@example.com';
