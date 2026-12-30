-- Smart Classroom schema for Supabase. Run once in the SQL editor (or as a migration).
create table if not exists public.students (
  student_id     text primary key check (student_id ~ '^[A-Za-z0-9_-]{1,24}$'),
  name           text not null check (char_length(name) between 1 and 60),
  servo          int  not null unique check (servo between 1 and 6),
  fingerprint_id int  not null unique check (fingerprint_id between 1 and 127),
  created_at     timestamptz not null default now()
);

create table if not exists public.attendance (
  id             bigint generated always as identity primary key,
  att_date       date not null,
  att_time       time not null,
  student_id     text not null,
  student_name   text not null,
  method         text not null check (method in ('Face','Fingerprint','Manual')),
  fingerprint_id int,
  servo          int,
  status         text not null default 'Present',
  unique (att_date, student_id)          -- one check-in per student per day
);
create index if not exists attendance_date_idx on public.attendance (att_date);

-- Only the server (service-role key) may read or write. No public policies on purpose.
alter table public.students   enable row level security;
alter table public.attendance enable row level security;

-- Private bucket for face crops
insert into storage.buckets (id, name, public) values ('faces', 'faces', false)
on conflict (id) do nothing;

-- ---- v8: anti-cheat sessions, alerts, settings
create table if not exists public.exam_sessions (
  id          text primary key,
  started_at  timestamptz not null,
  ended_at    timestamptz,
  candidate   text,
  strictness  text,
  summary     jsonb
);
create table if not exists public.exam_events (
  id          text primary key,
  session_id  text not null,
  ts          timestamptz not null,
  kind        text not null,
  severity    text not null,
  label       text,
  detail      text,
  evidence    text
);
create index if not exists exam_events_session_idx on public.exam_events (session_id, ts);
create table if not exists public.settings (
  key   text primary key,
  value jsonb not null
);
alter table public.exam_sessions enable row level security;
alter table public.exam_events   enable row level security;
alter table public.settings      enable row level security;
insert into storage.buckets (id, name, public) values ('evidence', 'evidence', false)
on conflict (id) do nothing;
