-- Run once:  psql "$DATABASE_URL" -f sql/schema.sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  user_id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                        text        NOT NULL,
  email                       text        NOT NULL,
  google_id                   text        NOT NULL UNIQUE,
  registration_date           timestamptz NOT NULL DEFAULT now(),
  subscription_tier           text        NOT NULL DEFAULT 'personal'
                              CHECK (subscription_tier IN ('personal','commercial')),
  subscription_verified_until timestamptz,
  account_status              text        NOT NULL DEFAULT 'active'
                              CHECK (account_status IN ('active','banned')),
  ban_reason                  text,
  role                        text        NOT NULL DEFAULT 'student' CHECK (role IN ('student','teacher','admin')),
  token_version               integer     NOT NULL DEFAULT 0,
  user_progress               jsonb       NOT NULL DEFAULT '{}'::jsonb
                              CHECK (jsonb_typeof(user_progress) = 'object'),
  last_login_at               timestamptz,
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  grade                       smallint CHECK (grade BETWEEN 9 AND 12),
  school                      text CHECK (char_length(school) <= 120),
  stream                      text CHECK (stream IN ('natural','social'))
);
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
UPDATE users SET role = 'student' WHERE role = 'user';
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'student';
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('student','teacher','admin'));
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (lower(email));
CREATE INDEX IF NOT EXISTS users_status_idx ON users (account_status);
CREATE INDEX IF NOT EXISTS users_registered_idx ON users (registration_date DESC);

-- Remove legacy per-student Gemini API credentials. Matric500 does not collect
-- student API keys or invoke Gemini for this youth-directed education service.
DROP TABLE IF EXISTS user_ai_settings;

CREATE TABLE IF NOT EXISTS admin_audit (
  id         bigserial PRIMARY KEY,
  admin_id   uuid NOT NULL REFERENCES users(user_id),
  target_id  uuid NOT NULL REFERENCES users(user_id),
  action     text NOT NULL,
  detail     text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS news_posts (
  id          bigserial PRIMARY KEY,
  title       text    NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  body        text    NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  image_data  bytea,
  image_type  text CHECK (image_type IN ('image/jpeg','image/png','image/webp')),
  published   boolean NOT NULL DEFAULT true,
  author_id   uuid REFERENCES users(user_id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS news_posts_created_idx ON news_posts (id DESC);

CREATE TABLE IF NOT EXISTS schools (
  school_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  name_key text GENERATED ALWAYS AS (regexp_replace(lower(btrim(name)), '[[:space:]]+', ' ', 'g')) STORED UNIQUE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS username text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS bio text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 300);
ALTER TABLE users ADD COLUMN IF NOT EXISTS cover_url text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_visibility text NOT NULL DEFAULT 'public' CHECK (profile_visibility IN ('public','private'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS username_changed_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS username_change_count integer NOT NULL DEFAULT 0 CHECK (username_change_count >= 0);
ALTER TABLE users ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES schools(school_id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS dm_policy text NOT NULL DEFAULT 'everyone' CHECK (dm_policy IN ('everyone','shared'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS muted_until timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mute_reason text;
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (lower(username)) WHERE username IS NOT NULL;
-- Normalize blank legacy handles before generating stable usernames.
UPDATE users SET username = NULL WHERE username IS NOT NULL AND btrim(username) = '';
-- Backfill legacy accounts so existing users are searchable by a stable handle.
-- The stable UUID suffix prevents collisions between users with the same email name.
UPDATE users
   SET username = left(
     coalesce(
       nullif(trim(both '_' from regexp_replace(lower(split_part(coalesce(nullif(email, ''), name), '@', 1)), '[^a-z0-9]+', '_', 'g')), ''),
       'student'
     ), 9
   ) || '_' || substr(replace(user_id::text, '-', ''), 1, 20)
 WHERE username IS NULL;
ALTER TABLE users ALTER COLUMN username SET NOT NULL;
CREATE INDEX IF NOT EXISTS users_school_grade_idx ON users (school_id, grade);

UPDATE users u SET school_id = s.school_id
  FROM schools s
 WHERE u.school_id IS NULL AND u.school IS NOT NULL
   AND regexp_replace(lower(btrim(u.school)), '[[:space:]]+', ' ', 'g') = s.name_key;

CREATE TABLE IF NOT EXISTS school_requests (
  request_id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  school_name text NOT NULL CHECK (char_length(btrim(school_name)) BETWEEN 1 AND 120),
  name_key text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','added','dismissed')),
  resolved_school_id uuid REFERENCES schools(school_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS school_requests_one_open_per_user_idx ON school_requests(user_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS school_requests_status_idx ON school_requests(status, created_at DESC);

CREATE TABLE IF NOT EXISTS conversations (
  conv_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('dm','group','league')),
  name text,
  description text,
  visibility text CHECK (visibility IN ('public','private')),
  subject text,
  owner_id uuid REFERENCES users(user_id) ON DELETE SET NULL,
  dm_key text UNIQUE,
  school_id uuid REFERENCES schools(school_id) ON DELETE CASCADE,
  grade smallint CHECK (grade BETWEEN 9 AND 12),
  invite_code text UNIQUE,
  last_message_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (kind = 'dm' AND dm_key IS NOT NULL AND visibility IS NULL AND school_id IS NULL AND grade IS NULL) OR
    (kind = 'group' AND dm_key IS NULL AND visibility IS NOT NULL AND school_id IS NULL AND grade IS NULL AND owner_id IS NOT NULL) OR
    (kind = 'league' AND dm_key IS NULL AND visibility IS NULL AND school_id IS NOT NULL AND grade IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_league_school_grade_idx ON conversations(school_id, grade) WHERE kind = 'league';
CREATE UNIQUE INDEX IF NOT EXISTS conversations_public_group_name_idx ON conversations(lower(name)) WHERE kind = 'group' AND visibility = 'public';
CREATE INDEX IF NOT EXISTS conversations_discover_idx ON conversations(kind, visibility, lower(name));

CREATE TABLE IF NOT EXISTS conversation_members (
  conv_id uuid NOT NULL REFERENCES conversations(conv_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','moderator','member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  last_read_id bigint,
  PRIMARY KEY (conv_id, user_id)
);
CREATE INDEX IF NOT EXISTS conversation_members_user_idx ON conversation_members(user_id, conv_id);

CREATE TABLE IF NOT EXISTS conversation_bans (
  conv_id uuid NOT NULL REFERENCES conversations(conv_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  until timestamptz NOT NULL,
  PRIMARY KEY (conv_id, user_id)
);

CREATE TABLE IF NOT EXISTS messages (
  message_id bigserial PRIMARY KEY,
  conv_id uuid NOT NULL REFERENCES conversations(conv_id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 2000),
  shared_post_id bigint REFERENCES news_posts(id) ON DELETE SET NULL,
  client_id text,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES users(user_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (char_length(btrim(body)) > 0 OR shared_post_id IS NOT NULL),
  UNIQUE(sender_id, client_id)
);
CREATE INDEX IF NOT EXISTS messages_conversation_page_idx ON messages(conv_id, message_id DESC);
CREATE INDEX IF NOT EXISTS messages_sender_created_idx ON messages(sender_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);


-- Social profile relationships. These tables are deliberately separate from
-- chat membership: following, friendship and Close Friends have different rules.
CREATE TABLE IF NOT EXISTS social_follows (
  follower_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  followed_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'accepted' CHECK (status IN ('pending','accepted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followed_id),
  CHECK (follower_id <> followed_id)
);
CREATE INDEX IF NOT EXISTS social_follows_followed_status_idx
  ON social_follows(followed_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS social_follows_follower_status_idx
  ON social_follows(follower_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS social_friend_requests (
  request_id bigserial PRIMARY KEY,
  requester_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','accepted','declined','cancelled','removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (requester_id <> recipient_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS social_friend_requests_active_pair_idx
  ON social_friend_requests(LEAST(requester_id, recipient_id), GREATEST(requester_id, recipient_id))
  WHERE status IN ('pending','accepted');
CREATE INDEX IF NOT EXISTS social_friend_requests_recipient_status_idx
  ON social_friend_requests(recipient_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS social_friend_requests_requester_status_idx
  ON social_friend_requests(requester_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS social_close_friends (
  owner_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  friend_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, friend_id),
  CHECK (owner_id <> friend_id)
);
CREATE INDEX IF NOT EXISTS social_close_friends_friend_idx
  ON social_close_friends(friend_id, owner_id);

CREATE TABLE IF NOT EXISTS chat_reports (
  report_id bigserial PRIMARY KEY,
  reporter_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (target_type IN ('message','post','comment','user','group')),
  target_id text NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  body_snapshot text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  reviewed_by uuid REFERENCES users(user_id) ON DELETE SET NULL,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS chat_reports_one_open_target_idx ON chat_reports(reporter_id, target_type, target_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS chat_reports_queue_idx ON chat_reports(status, created_at DESC);

CREATE TABLE IF NOT EXISTS banned_words (
  word_id bigserial PRIMARY KEY,
  word text NOT NULL UNIQUE,
  created_by uuid REFERENCES users(user_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS post_reactions (
  post_id bigint NOT NULL REFERENCES news_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  reaction text NOT NULL CHECK (reaction IN ('like','love','helpful','insightful','fire')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(post_id, user_id)
);
CREATE TABLE IF NOT EXISTS post_comments (
  comment_id bigserial PRIMARY KEY,
  post_id bigint NOT NULL REFERENCES news_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS post_comments_page_idx ON post_comments(post_id, comment_id DESC);
ALTER TABLE news_posts ADD COLUMN IF NOT EXISTS pinned boolean NOT NULL DEFAULT false;
ALTER TABLE news_posts ADD COLUMN IF NOT EXISTS announcement boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS news_posts_pinned_idx ON news_posts(pinned DESC, announcement DESC, id DESC) WHERE published;

CREATE TABLE IF NOT EXISTS moderation_audit (
  audit_id bigserial PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES users(user_id),
  target_type text NOT NULL CHECK (target_type IN ('message','comment','user','group','report','school','post')),
  target_id text NOT NULL,
  action text NOT NULL,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);
