# birthdaywish.ai

Landing page and order flow for gifting a loved one an animated birthday video.

- `index.html` – the whole site (static, no build step)
- `supabase/migrations/` – schema for the `orders` table and private `photos` bucket (insert-only for the anon key)
- `vercel.json` – static hosting config and security headers

The page saves orders and photos straight to Supabase (project `birthdaywish`) using the public anon key.
Row-level security lets visitors insert only; read orders and photos from the Supabase dashboard.
Never put a `service_role` key in `index.html`.
