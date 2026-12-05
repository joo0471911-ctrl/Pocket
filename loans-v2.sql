-- Loan v2: phone number, lent-on date and repayment history. Run once in the Supabase SQL editor (after schema.sql).
alter table public.loans add column if not exists phone text not null default '' check (length(phone) <= 32);
alter table public.loans add column if not exists lent_on date not null default current_date;
alter table public.loans add column if not exists history jsonb not null default '[]'::jsonb check (jsonb_typeof(history) = 'array');
