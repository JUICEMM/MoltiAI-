-- V2-M0 fix (independent QA finding): signing out must end the session on the server, not only clear
-- the browser cookie. Sessions are stateless signed tokens, so sign-out records a cut-off time and every
-- session of that account issued at or before it is rejected.
-- Keyed by SHA-256 of the normalized email: no plain email or other personal data is stored.

CREATE TABLE IF NOT EXISTS auth_session_cutoff (
  subject_hash text PRIMARY KEY CHECK (char_length(subject_hash) = 64),
  not_before_epoch bigint NOT NULL CHECK (not_before_epoch > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
