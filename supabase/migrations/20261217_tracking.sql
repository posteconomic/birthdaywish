-- birthdaywish.ai: ad attribution and Meta event bookkeeping.
-- Visitors (anon) may insert the attribution fields the page captures. They can NOT set the
-- capi_* timestamps or currency, which only the server (service role) writes.

alter table public.orders
  add column if not exists fbc          text check (char_length(fbc) <= 200),
  add column if not exists fbp          text check (char_length(fbp) <= 200),
  add column if not exists client_ua    text check (char_length(client_ua) <= 400),
  add column if not exists utm_source   text check (char_length(utm_source) <= 200),
  add column if not exists utm_medium   text check (char_length(utm_medium) <= 200),
  add column if not exists utm_campaign text check (char_length(utm_campaign) <= 200),
  add column if not exists utm_content  text check (char_length(utm_content) <= 200),
  add column if not exists utm_term     text check (char_length(utm_term) <= 200),
  add column if not exists ad_id        text check (char_length(ad_id) <= 40),
  add column if not exists adset_id     text check (char_length(adset_id) <= 40),
  add column if not exists campaign_id  text check (char_length(campaign_id) <= 40),
  -- true only when the visitor's browser was allowed to run the Meta pixel (no EU/GPC/DNT).
  -- Server-side events are sent ONLY for these orders.
  add column if not exists tracking_ok  boolean not null default false,
  add column if not exists currency     text,
  add column if not exists capi_lead_at     timestamptz,
  add column if not exists capi_purchase_at timestamptz;

grant insert (fbc, fbp, client_ua, utm_source, utm_medium, utm_campaign, utm_content, utm_term,
              ad_id, adset_id, campaign_id, tracking_ok)
  on public.orders to anon;

-- Worker lookups for events still to be sent.
create index if not exists orders_capi_lead_idx     on public.orders (created_at) where tracking_ok and capi_lead_at is null;
create index if not exists orders_capi_purchase_idx on public.orders (paid_at)    where tracking_ok and capi_purchase_at is null and paid_at is not null;
