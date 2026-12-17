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
| `PROVIDER` | image and video provider. Set to `higgsfield` for production. `mock` is for tests only. |
| `HF_API_KEY_ID`, `HF_API_KEY_SECRET` | Higgsfield API credentials (sent as `Authorization: Key id:secret`) |
| `HF_VIDEO_RESOLUTION` | optional, `480p`, `720p` (default) or `1080p` for the Seedance 2.5 scenes |
| `HF_IMAGE_RESOLUTION`, `HF_IMAGE_ASPECT` | optional, character image size (defaults `1k`, `4:3`) |
| `HF_VIDEO_AUDIO` | optional, set `false` to render scenes without generated audio |
| `HF_IMAGE_PATH`, `HF_IMAGE_NOPHOTO_PATH`, `HF_VIDEO_PATH` | optional model endpoint overrides (defaults: `/alibaba/qwen-image-3/edit`, `/alibaba/qwen-image-3/text-to-image`, `/bytedance/seedance-2.5/reference-to-video`) |
| `HF_BASE_URL` | optional, default `https://api.higgsfield.ai` |
| `STRIPE_SECRET_KEY` (optional) | read-only key, lets the webhook record which add-ons were bought |
| `ADMIN_EMAIL` (optional) | gets an email when an order fails |
| `META_CAPI_TOKEN` (optional) | Meta Conversions API token (Events Manager → dataset "birthdaywish.ai" → Settings). Without it, no server events are sent |
| `META_TEST_EVENT_CODE` (optional) | while testing, paste the code from Events Manager → Test Events; remove it for production |
| `META_PIXEL_ID`, `META_GRAPH_VERSION` (optional) | default to the birthdaywish.ai dataset and `v26.0` |
| `SITE_URL` (optional) | base URL used in emails, default is the vercel.app address |
| `MAX_PREVIEWS_PER_DAY`, `MAX_PREVIEWS_PER_EMAIL_PER_DAY` (optional) | spend caps, defaults 50 and 3 |

A step whose key is missing just waits and retries every 5 minutes, so orders are not lost.

## Operating it

- Failed order: fix the cause, then in the Supabase SQL editor run `update jobs set status='queued', attempts=0, polls=0, run_after=now() where order_id='<id>' and status='failed'; update orders set status='paid', error=null where id='<id>';`
- Stripe links are TEST mode. Put the live links in `lib/config.js` before launch.
- Add-ons (song, card PDF, letter) are recorded on the order (`addons`) but not produced automatically yet.

## Ad tracking (Meta)

- `track.js` loads the Meta pixel (dataset `2396417097774494`) and stores the ad parameters (`utm_*`, `ad_id`, `adset_id`, `campaign_id`, `fbclid`) for 30 days. It does NOT load for visitors with a Europe time zone, Do Not Track or Global Privacy Control. Add a consent banner before running ads in the EU, UK or Switzerland.
- Browser events: `PageView`, `ViewContent` (order flow opens), `Lead` (brief saved, `event_id = lead-<order id>`), `InitiateCheckout` (a plan is clicked on the preview page).
- Server events (`lib/meta.js`, sent from the worker once a minute): `Lead` with the same id as the browser, and `Purchase` (`event_id = purchase-<order id>`, value from Stripe). Only for orders saved with `tracking_ok = true`. Email is SHA-256 hashed; `fbc`, `fbp` and the user agent are sent as-is. Failed sends retry for up to 6 days.
- Ads should use this URL tag: `utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&ad_id={{ad.id}}&adset_id={{adset.id}}&campaign_id={{campaign.id}}`
- No client IP is sent: orders are saved straight from the browser to Supabase, so the server never sees it.

## Likeness test (run on your own computer)

Before taking real orders, check that the photo-to-character step keeps a likeness. With your Higgsfield keys in your shell (never paste them into a chat):

```
HF_API_KEY_ID=... HF_API_KEY_SECRET=... node scripts/likeness.mjs child.jpg adult.jpg pet.jpg
```

It uploads each photo, runs the same prompt and model the pipeline uses, and saves the results to `likeness-out/`. Each photo costs one image generation. If the likeness is weak, change `HF_IMAGE_PATH` to another image-edit model, but check that model's request body first, because the field names differ per model.
