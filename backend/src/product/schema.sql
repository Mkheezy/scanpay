CREATE TABLE IF NOT EXISTS product_venues (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS product_users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, venue_id TEXT NOT NULL REFERENCES product_venues(id), created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS product_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES product_users(id), expires_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS product_tables (id TEXT PRIMARY KEY, venue_id TEXT NOT NULL REFERENCES product_venues(id), label TEXT NOT NULL, code TEXT UNIQUE NOT NULL, visit_id TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE, UNIQUE(venue_id,label));
CREATE TABLE IF NOT EXISTS product_guests (token_hash TEXT PRIMARY KEY, table_id TEXT NOT NULL REFERENCES product_tables(id), visit_id TEXT NOT NULL, expires_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS product_menu (id TEXT PRIMARY KEY, venue_id TEXT NOT NULL REFERENCES product_venues(id), name TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL, price_cents INTEGER NOT NULL CHECK(price_cents > 0), image TEXT NOT NULL DEFAULT '', available BOOLEAN NOT NULL DEFAULT TRUE, version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS product_orders (id TEXT PRIMARY KEY, venue_id TEXT NOT NULL REFERENCES product_venues(id), table_id TEXT NOT NULL REFERENCES product_tables(id), visit_id TEXT NOT NULL, guest_hash TEXT NOT NULL REFERENCES product_guests(token_hash), idempotency_key TEXT NOT NULL, request_hash TEXT NOT NULL, lines JSONB NOT NULL, note TEXT NOT NULL, total_cents INTEGER NOT NULL CHECK(total_cents > 0), status TEXT NOT NULL CHECK(status IN ('RECEIVED','PREPARING','READY','SERVED','CANCELLED')), paid_at BIGINT, cancel_reason TEXT, version INTEGER NOT NULL DEFAULT 1, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, UNIQUE(guest_hash,idempotency_key));
CREATE INDEX IF NOT EXISTS product_orders_queue ON product_orders(venue_id,created_at DESC);
CREATE TABLE IF NOT EXISTS product_events (id TEXT PRIMARY KEY, venue_id TEXT NOT NULL REFERENCES product_venues(id), order_id TEXT REFERENCES product_orders(id), actor TEXT NOT NULL, action TEXT NOT NULL, created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS product_rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at BIGINT NOT NULL);
ALTER TABLE product_orders ADD COLUMN IF NOT EXISTS payment_method TEXT;
CREATE TABLE IF NOT EXISTS product_payments (
 id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE REFERENCES product_orders(id), venue_id TEXT NOT NULL REFERENCES product_venues(id), guest_hash TEXT NOT NULL REFERENCES product_guests(token_hash),
 reference TEXT UNIQUE NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('test','live')), subaccount TEXT NOT NULL,
 amount_cents INTEGER NOT NULL CHECK(amount_cents > 0), currency TEXT NOT NULL DEFAULT 'ZAR',
 status TEXT NOT NULL CHECK(status IN ('INITIALIZING','READY','SUCCEEDED','FAILED','REVIEW')), checkout_url TEXT,
 init_locked_until BIGINT NOT NULL DEFAULT 0, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, confirmed_at BIGINT
);
CREATE UNIQUE INDEX IF NOT EXISTS product_payment_open_order ON product_payments(order_id) WHERE status IN ('INITIALIZING','READY','REVIEW');
CREATE INDEX IF NOT EXISTS product_payment_order ON product_payments(order_id,created_at DESC);
