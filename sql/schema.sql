-- ============================================================================
-- Credit Union Department (State of Texas) - Live MySQL 8.0+ Schema
-- Character Set: utf8mb4 / Collation: utf8mb4_unicode_ci
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- 1. Staff accounts (PBKDF2-HMAC-SHA256, 310,000 iterations)
CREATE TABLE IF NOT EXISTS staff_users (
    username VARCHAR(64) NOT NULL,
    full_name VARCHAR(160) NOT NULL,
    password_salt CHAR(32) NOT NULL,
    password_hash CHAR(64) NOT NULL,
    role VARCHAR(40) NOT NULL DEFAULT 'admin',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Server-side staff sessions (shared across workers, idle + absolute expiry)
CREATE TABLE IF NOT EXISTS staff_sessions (
    token_hash CHAR(64) NOT NULL,
    username VARCHAR(64) NOT NULL,
    idle_expires_at BIGINT NOT NULL,
    abs_expires_at BIGINT NOT NULL,
    ip_address VARCHAR(64) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (token_hash),
    KEY idx_staff_sessions_user (username),
    KEY idx_staff_sessions_exp (abs_expires_at),
    CONSTRAINT fk_staff_sessions_user
        FOREIGN KEY (username) REFERENCES staff_users (username)
        ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Brute-force sign-in rate limiting
CREATE TABLE IF NOT EXISTS login_attempts (
    ip_address VARCHAR(64) NOT NULL,
    fail_count INT NOT NULL DEFAULT 0,
    first_failed_at BIGINT NOT NULL,
    PRIMARY KEY (ip_address)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Singleton & structured CMS sections (notice, home, complaint, public_info, contact, _meta)
CREATE TABLE IF NOT EXISTS site_sections (
    section_key VARCHAR(40) NOT NULL,
    data_json LONGTEXT NOT NULL,
    version_num INT NOT NULL DEFAULT 1,
    updated_by VARCHAR(64) DEFAULT NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (section_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Texas Credit Union Directory (State CUD & Federal NCUA lookup)
CREATE TABLE IF NOT EXISTS credit_unions (
    id VARCHAR(32) NOT NULL,
    name VARCHAR(200) NOT NULL,
    city VARCHAR(120) NOT NULL,
    charter_type ENUM('State', 'Federal') NOT NULL DEFAULT 'State',
    assets_millions DECIMAL(12,2) NOT NULL DEFAULT 0,
    members_count INT NOT NULL DEFAULT 0,
    sort_order INT NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_cu_name (name),
    KEY idx_cu_city (city),
    KEY idx_cu_charter (charter_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Commission Meetings Hub & Archives (Packet, Minutes, YouTube Recording)
CREATE TABLE IF NOT EXISTS commission_meetings (
    id VARCHAR(32) NOT NULL,
    title VARCHAR(255) NOT NULL,
    title_es VARCHAR(255) DEFAULT NULL,
    meeting_date DATE NOT NULL,
    start_time VARCHAR(40) NOT NULL DEFAULT '09:00',
    time_note VARCHAR(160) NOT NULL DEFAULT '',
    time_note_es VARCHAR(160) DEFAULT NULL,
    committee VARCHAR(80) NOT NULL DEFAULT 'Commission',
    meeting_type VARCHAR(40) NOT NULL DEFAULT 'Open',
    location VARCHAR(255) NOT NULL DEFAULT '914 E. Anderson Lane, Austin, TX 78752',
    location_es VARCHAR(255) DEFAULT NULL,
    packet_url VARCHAR(500) NOT NULL DEFAULT '',
    minutes_url VARCHAR(500) NOT NULL DEFAULT '',
    youtube_url VARCHAR(500) NOT NULL DEFAULT '',
    archive_status VARCHAR(20) NOT NULL DEFAULT 'Auto',
    sort_order INT NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_meetings_date (meeting_date),
    KEY idx_meetings_committee (committee)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. General Calendar Events (Outreach, Webinars, Office Closures)
CREATE TABLE IF NOT EXISTS calendar_events (
    id VARCHAR(32) NOT NULL,
    title VARCHAR(255) NOT NULL,
    title_es VARCHAR(255) DEFAULT NULL,
    event_date DATE NOT NULL,
    start_time VARCHAR(20) NOT NULL DEFAULT '',
    category VARCHAR(40) NOT NULL DEFAULT 'Commission',
    location VARCHAR(255) NOT NULL DEFAULT '',
    location_es VARCHAR(255) DEFAULT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_events_date (event_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Forms, Reports, Bulletins & Publications
CREATE TABLE IF NOT EXISTS documents (
    id VARCHAR(32) NOT NULL,
    title VARCHAR(255) NOT NULL,
    title_es VARCHAR(255) DEFAULT NULL,
    category VARCHAR(64) NOT NULL,
    audience VARCHAR(40) NOT NULL DEFAULT 'Public',
    file_format VARCHAR(32) NOT NULL DEFAULT 'PDF',
    size_label VARCHAR(40) NOT NULL DEFAULT '',
    updated_date DATE NOT NULL,
    file_url VARCHAR(500) NOT NULL DEFAULT '',
    s508_status VARCHAR(32) NOT NULL DEFAULT 'Passes',
    s508_issue VARCHAR(255) NOT NULL DEFAULT '',
    sort_order INT NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_docs_category (category),
    KEY idx_docs_updated (updated_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Proposed Rules & Public Comment Periods
CREATE TABLE IF NOT EXISTS proposed_rules (
    id VARCHAR(32) NOT NULL,
    citation VARCHAR(80) NOT NULL,
    title VARCHAR(255) NOT NULL,
    title_es VARCHAR(255) DEFAULT NULL,
    summary TEXT NOT NULL,
    summary_es TEXT DEFAULT NULL,
    open_date DATE NOT NULL,
    close_date DATE NOT NULL,
    comments_count INT NOT NULL DEFAULT 0,
    proposal_url VARCHAR(500) NOT NULL DEFAULT '',
    sort_order INT NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_rules_close (close_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Submitted Public Comments on Proposed Rules
CREATE TABLE IF NOT EXISTS rule_comments (
    id BIGINT NOT NULL AUTO_INCREMENT,
    rule_id VARCHAR(32) NOT NULL,
    citation VARCHAR(80) NOT NULL,
    commenter_name VARCHAR(160) NOT NULL,
    organization VARCHAR(200) NOT NULL DEFAULT '',
    comment_text TEXT NOT NULL,
    ip_hash CHAR(64) NOT NULL DEFAULT '',
    submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_rule_comments_rule (rule_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. News & Announcements
CREATE TABLE IF NOT EXISTS news_posts (
    id VARCHAR(32) NOT NULL,
    category VARCHAR(64) NOT NULL DEFAULT 'Press release',
    category_es VARCHAR(64) DEFAULT NULL,
    headline VARCHAR(255) NOT NULL,
    headline_es VARCHAR(255) DEFAULT NULL,
    summary TEXT NOT NULL,
    summary_es TEXT DEFAULT NULL,
    published_date DATE NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_news_date (published_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. Frequently Asked Questions (General Help & Complaint Process FAQs)
CREATE TABLE IF NOT EXISTS faqs (
    id VARCHAR(32) NOT NULL,
    scope ENUM('general', 'complaint') NOT NULL DEFAULT 'general',
    question VARCHAR(500) NOT NULL,
    question_es VARCHAR(500) DEFAULT NULL,
    answer TEXT NOT NULL,
    answer_es TEXT DEFAULT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_faqs_scope_order (scope, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 13. Consumer Complaints (Online submissions + Staff Portal case management)
CREATE TABLE IF NOT EXISTS complaints (
    tracking_number VARCHAR(24) NOT NULL,
    credit_union_name VARCHAR(200) NOT NULL,
    contacted_cu VARCHAR(16) NOT NULL DEFAULT 'Yes',
    topic VARCHAR(120) NOT NULL,
    description TEXT NOT NULL,
    incident_date DATE DEFAULT NULL,
    amount_involved VARCHAR(64) NOT NULL DEFAULT '',
    desired_outcome VARCHAR(500) NOT NULL DEFAULT '',
    complainant_name VARCHAR(160) NOT NULL,
    complainant_email VARCHAR(200) NOT NULL,
    complainant_phone VARCHAR(48) NOT NULL DEFAULT '',
    complainant_address VARCHAR(300) NOT NULL DEFAULT '',
    preferred_language VARCHAR(80) NOT NULL DEFAULT 'English',
    status VARCHAR(40) NOT NULL DEFAULT 'New',
    stage TINYINT NOT NULL DEFAULT 0,
    priority VARCHAR(16) NOT NULL DEFAULT 'Medium',
    assigned_to VARCHAR(120) NOT NULL DEFAULT 'Unassigned',
    filed_date DATE NOT NULL,
    due_date DATE NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (tracking_number),
    KEY idx_complaints_status (status),
    KEY idx_complaints_due (due_date),
    KEY idx_complaints_cu (credit_union_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 14. Consumer Complaint Timeline & Staff Activity Events
CREATE TABLE IF NOT EXISTS complaint_events (
    id BIGINT NOT NULL AUTO_INCREMENT,
    tracking_number VARCHAR(24) NOT NULL,
    event_type VARCHAR(16) NOT NULL DEFAULT 'ev',
    actor VARCHAR(120) NOT NULL,
    event_date DATE NOT NULL,
    message TEXT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_complaint_events_track (tracking_number),
    CONSTRAINT fk_complaint_events_case
        FOREIGN KEY (tracking_number) REFERENCES complaints (tracking_number)
        ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 15. Public Email Alert Subscriptions
CREATE TABLE IF NOT EXISTS email_subscriptions (
    id BIGINT NOT NULL AUTO_INCREMENT,
    email VARCHAR(200) NOT NULL,
    topics_json VARCHAR(500) NOT NULL DEFAULT '["rules","bulletins"]',
    frequency VARCHAR(40) NOT NULL DEFAULT 'As soon as posted',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_subscriptions_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 16. Website Revision Snapshots (1-click rollback in Staff Portal)
CREATE TABLE IF NOT EXISTS content_revisions (
    id VARCHAR(40) NOT NULL,
    saved_at DATETIME NOT NULL,
    username VARCHAR(64) NOT NULL,
    note VARCHAR(255) NOT NULL,
    content_json LONGTEXT NOT NULL,
    PRIMARY KEY (id),
    KEY idx_revisions_saved (saved_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 17. Spanish Translation Memory Cache
CREATE TABLE IF NOT EXISTS translation_memory (
    source_hash CHAR(64) NOT NULL,
    en_text TEXT NOT NULL,
    es_text TEXT NOT NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (source_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 18. Immutable Agency Audit Log
CREATE TABLE IF NOT EXISTS audit_log (
    id BIGINT NOT NULL AUTO_INCREMENT,
    occurred_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    username VARCHAR(64) NOT NULL,
    action VARCHAR(160) NOT NULL,
    item VARCHAR(255) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_audit_occurred (occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
