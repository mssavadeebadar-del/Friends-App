-- Friends Connect Platform — Production PostgreSQL + PostGIS Schema
-- Enables ACID bookings/payments and geo-radius event discovery.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "postgis";

-- ============================================================
-- 1. USERS & ROLES
-- ============================================================
CREATE TABLE users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone           VARCHAR(20) NOT NULL UNIQUE,
    display_name    VARCHAR(100) NOT NULL DEFAULT 'Friend',
    is_verified     BOOLEAN NOT NULL DEFAULT FALSE,
    status          VARCHAR(20) NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active', 'blocked', 'restricted', 'deleted')),
    restriction_reason TEXT,
    is_premium      BOOLEAN NOT NULL DEFAULT FALSE,
    premium_until   TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE user_roles (
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role            VARCHAR(20) NOT NULL
                    CHECK (role IN ('normal', 'organization', 'celebrity', 'support', 'super_admin')),
    assigned_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, role)
);

CREATE TABLE otp_verifications (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone           VARCHAR(20) NOT NULL,
    otp_hash        TEXT NOT NULL,
    expires_at      TIMESTAMPTZ NOT NULL,
    consumed_at     TIMESTAMPTZ,
    attempts        INT NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 2. ORGANIZATIONS, EVENTS & TICKETS
-- ============================================================
CREATE TABLE organizations (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    company_name        VARCHAR(160) NOT NULL,
    description         TEXT,
    verification_status VARCHAR(20) NOT NULL DEFAULT 'pending'
                        CHECK (verification_status IN ('pending', 'approved', 'rejected')),
    docs_url            TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE events (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    title           VARCHAR(180) NOT NULL,
    description     TEXT,
    category        VARCHAR(60),
    venue           VARCHAR(200) NOT NULL,
    city            VARCHAR(100) NOT NULL,
    location_point  GEOGRAPHY(POINT, 4326) NOT NULL,
    start_time      TIMESTAMPTZ NOT NULL,
    end_time        TIMESTAMPTZ,
    poster_url      TEXT,
    status          VARCHAR(20) NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'published', 'cancelled', 'completed')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_events_location ON events USING GIST (location_point);
CREATE INDEX idx_events_status_time ON events (status, start_time);

CREATE TABLE ticket_tiers (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id        UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    name            VARCHAR(80) NOT NULL,
    price_inr       NUMERIC(10, 2) NOT NULL CHECK (price_inr >= 0),
    total_qty       INT NOT NULL CHECK (total_qty >= 0),
    sold_qty        INT NOT NULL DEFAULT 0 CHECK (sold_qty >= 0 AND sold_qty <= total_qty)
);

CREATE TABLE ticket_bookings (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id        UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    tier_id         UUID NOT NULL REFERENCES ticket_tiers(id) ON DELETE RESTRICT,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    qty             INT NOT NULL CHECK (qty > 0),
    total_amount    NUMERIC(10, 2) NOT NULL,
    payment_status  VARCHAR(20) NOT NULL DEFAULT 'pending'
                    CHECK (payment_status IN ('pending', 'paid', 'refunded', 'failed')),
    qr_code         VARCHAR(120) UNIQUE NOT NULL,
    checked_in_at   TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 3. CELEBRITIES, MEDIA, SERIAL QUEUE & PREMIUM PLANS
-- ============================================================
CREATE TABLE celebrities (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    display_name        VARCHAR(140) NOT NULL,
    category            VARCHAR(80),
    bio                 TEXT,
    avatar_url          TEXT,
    is_online           BOOLEAN NOT NULL DEFAULT FALSE,
    verification_status VARCHAR(20) NOT NULL DEFAULT 'pending'
                        CHECK (verification_status IN ('pending', 'approved', 'rejected')),
    accepts_audio       BOOLEAN NOT NULL DEFAULT TRUE,
    accepts_video       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE celebrity_media (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    celebrity_id    UUID NOT NULL REFERENCES celebrities(id) ON DELETE CASCADE,
    media_type      VARCHAR(10) NOT NULL CHECK (media_type IN ('photo', 'video')),
    url             TEXT NOT NULL,
    thumbnail_url   TEXT,
    caption         TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE call_serials (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    celebrity_id    UUID NOT NULL REFERENCES celebrities(id) ON DELETE CASCADE,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    call_type       VARCHAR(10) NOT NULL CHECK (call_type IN ('audio', 'video')),
    serial_number   INT NOT NULL,
    scheduled_slot  TIMESTAMPTZ,
    status          VARCHAR(20) NOT NULL DEFAULT 'waiting'
                    CHECK (status IN ('waiting', 'active', 'completed', 'missed', 'cancelled')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE subscriptions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_code       VARCHAR(50) NOT NULL,
    amount_inr      NUMERIC(10, 2) NOT NULL,
    provider        VARCHAR(30) NOT NULL
                    CHECK (provider IN ('razorpay', 'stripe', 'apple_iap', 'google_play')),
    status          VARCHAR(20) NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active', 'expired', 'cancelled')),
    starts_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ends_at         TIMESTAMPTZ NOT NULL
);

-- ============================================================
-- 4. CALL LOGS (Enforcing Audio vs Video Rules)
-- ============================================================
CREATE TABLE call_logs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    call_scope      VARCHAR(20) NOT NULL
                    CHECK (call_scope IN ('random_friend', 'celebrity', 'support')),
    media_mode      VARCHAR(10) NOT NULL
                    CHECK (media_mode IN ('audio', 'video')),
    caller_id       UUID NOT NULL REFERENCES users(id),
    callee_id       UUID REFERENCES users(id),
    started_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at        TIMESTAMPTZ,
    duration_sec    INT,
    -- Enforce: ONLY celebrity calls may use video.
    CONSTRAINT chk_video_only_celebrity
        CHECK (media_mode = 'audio' OR call_scope = 'celebrity')
);

-- ============================================================
-- 5. CUSTOMER SUPPORT (Text Chat + Audio Call, No Video)
-- ============================================================
CREATE TABLE support_tickets (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    requester_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    requester_role  VARCHAR(20) NOT NULL
                    CHECK (requester_role IN ('normal', 'organization', 'celebrity')),
    agent_id        UUID REFERENCES users(id),
    subject         VARCHAR(180) NOT NULL,
    channel         VARCHAR(10) NOT NULL DEFAULT 'chat'
                    CHECK (channel IN ('chat', 'audio')),
    status          VARCHAR(20) NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'in_progress', 'escalated', 'resolved')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE support_messages (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id       UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    sender_id       UUID NOT NULL REFERENCES users(id),
    body            TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 6. MODERATION, REPORTS & BLOCKS
-- ============================================================
CREATE TABLE moderation_reports (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id     UUID NOT NULL REFERENCES users(id),
    target_user_id  UUID NOT NULL REFERENCES users(id),
    reason          VARCHAR(200) NOT NULL,
    details         TEXT,
    action_taken    TEXT,
    status          VARCHAR(20) NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'resolved', 'dismissed')),
    resolved_by     UUID REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE user_blocks (
    blocker_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blocked_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (blocker_id, blocked_id)
);
