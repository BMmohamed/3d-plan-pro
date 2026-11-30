-- Supabase Schema & Storage Setup for 3D Plan Pro (City Sweed)
-- Run this migration once in Supabase Dashboard -> SQL Editor:
-- https://supabase.com/dashboard/project/okxqwajlopoirlttzjun/sql/new

-- 1. Projects table (stores all 3D OBJ/MTL/HTML architectural plan metadata & apartment units)
create table if not exists public.projects (
  id text primary key,
  name text not null,
  floor text not null default '',
  description text not null default '',
  thumbnail text not null default '',
  viewer_type text not null default 'obj' check (viewer_type in ('obj', 'html')),
  obj_file text,
  mtl_file text,
  texture_files jsonb not null default '{}'::jsonb,
  html_file text,
  apartments jsonb not null default '[]'::jsonb,
  sort_order integer not null default 0,
  visible boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_projects_visible_sort_order
  on public.projects (visible, sort_order asc, created_at asc);

-- Keep updated_at fresh on updates (invoker security, empty search_path)
create or replace function public.set_projects_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_projects_updated_at on public.projects;
create trigger trg_projects_updated_at
  before update on public.projects
  for each row
  execute function public.set_projects_updated_at();

-- Enable RLS & explicit least-privilege Data API grants (Postgres 17 compatible)
alter table public.projects enable row level security;

grant usage on schema public to anon, authenticated;
revoke all on table public.projects from anon, authenticated, public;
grant select on table public.projects to anon, authenticated;
grant all on table public.projects to service_role;

drop policy if exists "Public read visible projects" on public.projects;
create policy "Public read visible projects"
  on public.projects
  for select
  to anon, authenticated
  using (visible = true);

-- 2. App Settings table (stores hashed admin password; locked down from anon/authenticated)
create table if not exists public.app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

revoke all on table public.app_settings from anon, authenticated, public;
grant all on table public.app_settings to service_role;

drop policy if exists "Deny public access to app_settings" on public.app_settings;
create policy "Deny public access to app_settings"
  on public.app_settings
  for all
  to anon, authenticated
  using (false)
  with check (false);

-- 3. Public Storage bucket for 3D models, materials, textures, thumbnails, and standalone HTML plans
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('project-assets', 'project-assets', true, 104857600, null)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public read project-assets" on storage.objects;
create policy "Public read project-assets"
  on storage.objects
  for select
  to public
  using (bucket_id = 'project-assets');
