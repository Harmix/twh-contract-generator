-- TWH · схема базы для пилота (Neon Postgres). Идемпотентна: можно запускать повторно.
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
