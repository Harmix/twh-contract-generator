-- TWH, схема базы для пилота (Neon Postgres). Идемпотентна: можно запускать повторно.
-- Общая, без привязки к конкретному заводу: поля под шаблоны завода добавим,
-- когда придут шаблон договора, документы партии и реквизиты.

create table if not exists companies (
  id          uuid primary key default gen_random_uuid(),
  role        text not null check (role in ('supplier', 'buyer')),
  name        text not null,
  country     text,
  reg         text,                -- БИН / регистрационный номер
  details     jsonb not null default '{}',  -- адрес, банк, IBAN, SWIFT, подписант
  created_at  timestamptz not null default now()
);

create table if not exists users (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid references companies(id) on delete set null,
  email       text not null unique,
  name        text,
  role        text not null check (role in ('coordinator', 'lawyer', 'counterparty', 'admin')),
  created_at  timestamptz not null default now()
);

create table if not exists deals (
  id           uuid primary key default gen_random_uuid(),
  number       text unique,         -- TWH-2026-00001
  supplier_id  uuid references companies(id),
  buyer_id     uuid references companies(id),
  status       text not null default 'draft',
  state        jsonb not null default '{}',   -- состояние сделки из deal-engine.js
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists documents (
  id          uuid primary key default gen_random_uuid(),
  deal_id     uuid not null references deals(id) on delete cascade,
  kind        text not null,        -- contract, spec, invoice, packing_list, cmr, upload
  version     int  not null default 1,
  status      text not null default 'draft',  -- draft, in_review, approved, signed
  file_url    text,                 -- файл в хранилище (Vercel Blob)
  data        jsonb not null default '{}',
  created_by  uuid references users(id),
  created_at  timestamptz not null default now()
);

create table if not exists messages (
  id          uuid primary key default gen_random_uuid(),
  deal_id     uuid not null references deals(id) on delete cascade,
  document_id uuid references documents(id) on delete set null,
  author_id   uuid references users(id),
  body        text not null,
  created_at  timestamptz not null default now()
);

create table if not exists events (
  id          bigserial primary key,
  deal_id     uuid references deals(id) on delete cascade,
  actor       text not null,        -- user id, 'system' или 'bank'
  type        text not null,
  text        text,
  at          timestamptz not null default now()
);

create index if not exists documents_deal_idx on documents(deal_id);
create index if not exists messages_deal_idx  on messages(deal_id);
create index if not exists events_deal_idx    on events(deal_id, at);

-- Демо-аккаунты комнаты сделки (deal/). Только новые таблицы с префиксом twh_demo_,
-- пилотные таблицы выше не трогаются. Рабочее пространство демо хранится одним JSON,
-- движки считают в браузере, сервер только хранит и выдаёт версии.
create table if not exists twh_demo_accounts (
  id          uuid primary key default gen_random_uuid(),
  email       text not null unique check (email = lower(email)),
  name        text not null default '',
  company_id  text not null default '',          -- id компании внутри рабочего пространства (co1, co5 ...)
  company     jsonb not null default '{}',       -- данные регистрации, чтобы вернуть компанию после сброса демо
  pass_hash   text,                              -- scrypt, у демо-аккаунтов пароля нет
  is_demo     boolean not null default false,
  created_at  timestamptz not null default now()
);

create table if not exists twh_demo_sessions (
  token_hash  text primary key,                  -- sha256 от случайного токена, сам токен хранит только вкладка
  account_id  uuid not null references twh_demo_accounts(id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '30 days'
);

create index if not exists twh_demo_sessions_account_idx on twh_demo_sessions(account_id);

create table if not exists twh_demo_workspace (
  id          text primary key,                  -- 'main'
  version     int  not null default 1,
  data        jsonb not null,
  updated_at  timestamptz not null default now()
);

-- Команда компании (0.8). member_role: admin ведёт всё и приглашает людей, coordinator ведёт сделки,
-- lawyer читает и проверяет документы. owner_id: кто пригласил, то есть аккаунт, который
-- зарегистрировал компанию; у него самого null.
alter table twh_demo_accounts add column if not exists member_role text not null default 'admin'
  check (member_role in ('admin', 'coordinator', 'lawyer'));
alter table twh_demo_accounts add column if not exists owner_id uuid references twh_demo_accounts(id) on delete cascade;
update twh_demo_accounts set member_role = 'coordinator' where is_demo and member_role = 'admin';

create table if not exists twh_demo_invites (
  token_hash  text primary key,                  -- sha256 от токена из ссылки, сам токен не хранится
  account_id  uuid not null unique references twh_demo_accounts(id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '7 days'
);

-- Отдельные пространства (0.10). 'main' это общее демо. Каждая новая регистрация получает своё
-- пространство ('ws_...'), вторая сторона попадает в него только по приглашению.
-- fail_count, fail_at: неверные пароли подряд.
alter table twh_demo_accounts add column if not exists workspace_id text not null default 'main';
alter table twh_demo_accounts add column if not exists fail_count int not null default 0;
alter table twh_demo_accounts add column if not exists fail_at timestamptz;
create index if not exists twh_demo_accounts_ws_idx on twh_demo_accounts(workspace_id);

create table if not exists twh_company_invites (
  id           uuid primary key default gen_random_uuid(),
  token_hash   text not null unique,             -- sha256 от токена из ссылки, сам токен не хранится
  workspace_id text not null references twh_demo_workspace(id) on delete cascade,
  email        text not null check (email = lower(email)),
  company_name text not null default '',
  role         text not null check (role in ('supplier', 'buyer')),
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '7 days',
  unique (workspace_id, email)
);

-- Копия пространства перед очисткой: случайную очистку можно вернуть вручную.
create table if not exists twh_workspace_archive (
  id           bigserial primary key,
  workspace_id text not null,
  version      int  not null,
  data         jsonb not null,
  archived_at  timestamptz not null default now()
);
