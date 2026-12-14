-- My Wealth: current fund holdings and personal performance baseline
-- Run once in Supabase SQL Editor. Re-running is safe.

create table if not exists public.fund_holdings (
  user_id uuid not null references auth.users(id) on delete cascade,
  fund_code text not null check (fund_code in ('400030','022184','000218')),
  shares numeric(24,8) not null check (shares > 0),
  cost_basis numeric(14,2), -- legacy nullable column; no longer used by the holdings tracker
  baseline_nav numeric(14,6),
  baseline_value numeric(18,2),
  as_of_date date not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, fund_code)
);

-- Migration compatibility if the earlier cost_basis version was already created.
alter table public.fund_holdings
  add column if not exists baseline_nav numeric(14,6);
alter table public.fund_holdings
  add column if not exists baseline_value numeric(18,2);
alter table public.fund_holdings
  alter column cost_basis drop not null;

alter table public.fund_holdings enable row level security;

drop policy if exists "users manage own fund holdings" on public.fund_holdings;
create policy "users manage own fund holdings" on public.fund_holdings
for all to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

grant select, insert, update, delete on table public.fund_holdings to authenticated;
