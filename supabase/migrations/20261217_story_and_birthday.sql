-- birthdaywish.ai: the customer's own story (anecdote) and the birthday date, from the one-page form.
alter table public.orders
  add column if not exists story         text check (char_length(story) <= 1000),
  add column if not exists birthday_date date;

grant insert (story, birthday_date) on public.orders to anon;
