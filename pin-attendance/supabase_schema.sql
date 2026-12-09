-- 1. Profiles table (Admins and Teachers)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null,
  role text not null check (role in ('admin', 'teacher')),
  created_at timestamptz not null default now()
);

-- 2. Classes table
create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  class_name text not null,
  pin text not null,
  lat double precision not null,
  lng double precision not null,
  radius_meters integer not null default 100,
  is_active boolean not null default true,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_classes_pin_active
  on public.classes (pin, is_active);

-- 3. Attendance table (with per-device anti-proxy unique constraint)
create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  student_name text not null,
  device_token text not null,
  student_lat double precision not null,
  student_lng double precision not null,
  distance_meters integer not null,
  marked_at timestamptz not null default now(),
  constraint unique_device_per_class unique (class_id, device_token)
);

create index if not exists idx_attendance_class_id
  on public.attendance (class_id);

-- 4. Helper function to check admin role without RLS recursion
create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'admin'
  );
$$;

-- 5. Enable Row Level Security (RLS)
alter table public.profiles enable row level security;
alter table public.classes enable row level security;
alter table public.attendance enable row level security;

-- Profiles policies
create policy "Users can view own profile"
  on public.profiles for select
  using (auth.uid() = id);

create policy "Admins can view all profiles"
  on public.profiles for select
  using (public.is_admin());

-- Classes policies
create policy "Teachers can manage own classes"
  on public.classes for all
  using (auth.uid() = teacher_id)
  with check (auth.uid() = teacher_id);

create policy "Admins can view all classes"
  on public.classes for select
  using (public.is_admin());

create policy "Admins can update all classes"
  on public.classes for update
  using (public.is_admin());

create policy "Admins can delete all classes"
  on public.classes for delete
  using (public.is_admin());

-- Attendance policies
-- (Student inserts happen via server API route using the Service Role key)
create policy "Teachers can view attendance for own classes"
  on public.attendance for select
  using (
    exists (
      select 1 from public.classes
      where classes.id = attendance.class_id
        and classes.teacher_id = auth.uid()
    )
  );

create policy "Admins can view all attendance"
  on public.attendance for select
  using (public.is_admin());