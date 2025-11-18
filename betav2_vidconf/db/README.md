# Database Schema

## Single Source of Truth: `init.sql`

The entire database schema is consolidated in **`init.sql`**, which includes:

### Schema Components

1. **Core User Management**
   - `users` - User accounts (email, password, role)
   - `profiles` - User profiles (name, interests, bio, etc.)

2. **Application System**
   - `applications` - Volunteer application tracking

3. **Availability System**
   - `availability` - Recurring weekly availability patterns
   - `availability_slots` - Specific date-based time slots

4. **Meeting Request System**
   - `meeting_requests` - Request/accept workflow for meetings

5. **Session Management**
   - `sessions` - Video call sessions
   - `session_participants` - Session participation tracking

6. **Messaging**
   - `messages` - In-session text messages

7. **Matching System**
   - `match_requests` - Queue-based matching requests

8. **Security**
   - `refresh_tokens` - JWT refresh token management
   - `audit_logs` - System audit trail

### Seed Data

Test users are included (all use password: `password`):
- `senior@example.com` - Senior role
- `volunteer@example.com` - Volunteer role  
- `admin@example.com` - Admin role

## Usage

The `init.sql` file is automatically executed when the PostgreSQL container is first created via docker-compose:

```yaml
volumes:
  - ./db/init.sql:/docker-entrypoint-initdb.d/init.sql:ro
```

## Rebuilding Database

To reset and rebuild the database from scratch:

```bash
docker compose down -v  # Remove volumes
docker compose up -d    # Recreate with fresh schema
```

## Legacy Migration Files

The `migrations/` folder contains the historical SQL files that were merged into `init.sql`:
- `001_schema.sql` - Original schema
- `002_seed.sql` - Seed data
- `003_availability_slots.sql` - Availability slots table
- `004_meeting_requests.sql` - Meeting requests table

These are kept for reference but are **no longer used** by the system.
