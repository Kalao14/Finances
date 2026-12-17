-- Tirelire · schéma serveur (Supabase, projet « tirelire »). Déjà appliqué ; gardé ici pour référence.
-- Toutes les données sont dans le schéma privé « tirelire » : pas d'accès par l'API publique,
-- RLS activé sans politique ; seule la fonction Edge « tirelire » y accède (connexion Postgres directe).

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create schema if not exists tirelire;
revoke all on schema tirelire from public, anon, authenticated;

create table tirelire.config (k text primary key, v text not null);   -- cron_key, vapid (générées sur le serveur)
create table tirelire.rates (id bigint generated always as identity primary key, day date not null,  -- FCFA pour 1 unité, venant de l'API de change
  src text not null check (length(src) between 1 and 60), usd numeric not null check (usd > 0), eur numeric not null check (eur > 0),
  rub numeric check (rub > 0), fetched_at timestamptz not null default now(), unique (day, src));
create table tirelire.vaults (id text primary key check (id ~ '^[0-9a-f]{64}$'),
  auth_hash text not null check (auth_hash ~ '^[0-9a-f]{64}$'), ver integer not null default 1 check (ver > 0),
  iv text not null check (length(iv) <= 64), data text not null check (length(data) <= 3000000),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());  -- texte chiffré uniquement
create table tirelire.push_devices (id text primary key check (id ~ '^[0-9a-f]{32}$'),
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  endpoint text not null check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) <= 200), auth text not null check (length(auth) <= 100),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table tirelire.push_items (id bigint generated always as identity primary key,
  device_id text not null references tirelire.push_devices (id) on delete cascade, at timestamptz not null,
  title text not null check (length(title) <= 120), body text not null check (length(body) <= 400),
  tag text check (length(tag) <= 80), view text check (length(view) <= 20));
create index push_items_at_idx on tirelire.push_items (at);
create index push_items_device_idx on tirelire.push_items (device_id);
-- (+ RLS activé sur chaque table, droits retirés à public/anon/authenticated)

-- Envoi des alarmes : chaque minute, seulement s'il y a une alarme échue.
select cron.schedule('tirelire-push', '* * * * *', $$
  select net.http_post(
    url := 'https://xbttbpwzsjdyjfuqmpxz.supabase.co/functions/v1/tirelire',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select v from tirelire.config where k = 'cron_key')),
    body := '{"op":"cron"}'::jsonb, timeout_milliseconds := 25000)
  where exists (select 1 from tirelire.push_items where at <= now());
$$);
