-- My Wealth: current fund holdings
-- Run this once in Supabase SQL Editor. This creates a private per-user
-- starting snapshot; it does not import or reconstruct historical trades.

create table if not exists public.fund_holdings (
  user_id uuid not null references auth.users(id) on delete cascade,
  fund_code text not null check (fund_code in ('400030','022184','000218')),
  shares numeric(24,8) not null check (shares > 0),
  cost_basis numeric(14,2) not null check (cost_basis >= 0),
  as_of_date date not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, fund_code)
);

alter table public.fund_holdings enable row level security;

drop policy if exists "users manage own fund holdings" on public.fund_holdings;
create policy "users manage own fund holdings" on public.fund_holdings
for all to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

grant select, insert, update, delete on table public.fund_holdings to authenticated;
