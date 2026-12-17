# birthdaywish.ai

Landing page, order flow and automatic movie pipeline.

## How it works

1. **Order** – the page saves the brief and photos straight to Supabase (anon key, insert-only).
2. **Preview** – `/api/worker` (Vercel Cron, every minute) picks up new orders, Claude writes a story outline, the image provider turns the photo into the animated character, and the customer gets an email with `/p/<token>`.
3. **Pay** – the preview page links to Stripe Payment Links. `/api/stripe-webhook` marks the order paid and queues the movie jobs.
4. **Movie** – one script job, one video job per 15 seconds, then a stitch job (ffmpeg). The customer gets an email with the movie.

Order status: `new → previewing → preview_ready → paid → generating → ready` (or `held` / `failed`).

## Files

- `index.html`, `preview.html` – the site and the customer preview/status page
- `api/` – `stripe-webhook.js`, `worker.js`, `order.js`
- `lib/` – pipeline state machine (`pipeline.js`), database (`db.js`), script writer (`llm.js`), email (`mail.js`), stitching (`stitch.js`), providers (`providers/`)
- `supabase/migrations/` – schema (run in order)
- `test/run.mjs` – `npm test` (in-memory database, mock provider, real ffmpeg)

## Environment variables (Vercel → Settings → Environment Variables)

| Name | What for |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | server-side database and storage access. Never put it in the page. |
| `STRIPE_WEBHOOK_SECRET` | verifies Stripe webhook calls |
| `CRON_SECRET` | protects `/api/worker` (Vercel Cron sends it automatically) |
| `ANTHROPIC_API_KEY` | writes the story outline and script |
| `RESEND_API_KEY`, `MAIL_FROM` | sends the emails (domain must be verified in Resend) |
| `PROVIDER` | image and video provider. `mock` is for tests only. A real one still has to be added in `lib/providers/`. |
| `STRIPE_SECRET_KEY` (optional) | read-only key, lets the webhook record which add-ons were bought |
| `ADMIN_EMAIL` (optional) | gets an email when an order fails |
| `SITE_URL` (optional) | base URL used in emails, default is the vercel.app address |
| `MAX_PREVIEWS_PER_DAY`, `MAX_PREVIEWS_PER_EMAIL_PER_DAY` (optional) | spend caps, defaults 50 and 3 |

A step whose key is missing just waits and retries every 5 minutes, so orders are not lost.

## Operating it

- Failed order: fix the cause, then in the Supabase SQL editor run `update jobs set status='queued', attempts=0, polls=0, run_after=now() where order_id='<id>' and status='failed'; update orders set status='paid', error=null where id='<id>';`
- Stripe links are TEST mode. Put the live links in `lib/config.js` before launch.
- Add-ons (song, card PDF, letter) are recorded on the order (`addons`) but not produced automatically yet.
