create extension if not exists btree_gist;

create table if not exists conversations (
  jid text primary key,
  name text,
  ignored boolean not null default false,
  paused_until timestamptz,
  waiting_reason text,
  waiting_since timestamptz,
  attempts int not null default 0
);

-- Coluna nova entra assim, para chegar também nos bancos que já existem.
alter table conversations add column if not exists retry_at timestamptz;

create table if not exists messages (
  id bigint generated always as identity primary key,
  wa_id text unique,
  jid text not null references conversations (jid) on delete cascade,
  role text not null check (role in ('cliente', 'ia', 'barbeiro')),
  content text,
  audio_seconds int,
  processed boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists messages_jid_idx on messages (jid, id);
create index if not exists messages_pendentes_idx on messages (jid) where not processed;

create table if not exists appointments (
  id bigint generated always as identity primary key,
  kind text not null default 'agendamento' check (kind in ('agendamento', 'bloqueio')),
  status text not null default 'confirmado' check (status in ('confirmado', 'cancelado')),
  barber_id text not null,
  service_id text,
  price_cents int,
  client_name text,
  jid text references conversations (jid) on delete set null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  reminded_at timestamptz,
  created_at timestamptz not null default now(),
  -- A trava final contra horário duplicado: vale mesmo se a IA ou o app errarem.
  constraint sem_horario_duplicado exclude using gist (
    barber_id with =, tstzrange(starts_at, ends_at) with &&
  ) where (status = 'confirmado')
);
-- Minutos de atraso que o cliente já foi avisado. Vazio = não avisado.
alter table appointments add column if not exists late_min int;
-- Minutos que o cliente disse que vai atrasar.
alter table appointments add column if not exists client_late_min int;
create index if not exists appointments_inicio_idx on appointments (starts_at) where status = 'confirmado';

create table if not exists heartbeat (id int primary key default 1 check (id = 1), worker_at timestamptz not null);
