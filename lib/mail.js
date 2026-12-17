import { need } from "./errors.js";
import { SITE_URL } from "./config.js";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export async function sendMail({ to, subject, html }) {
  const key = need("RESEND_API_KEY");
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.MAIL_FROM || "birthdaywish <hello@birthdaywish.ai>", to: [to], subject, html })
  });
  if (!r.ok) throw new Error("Email failed: " + r.status + " " + (await r.text()).slice(0, 160));
}

const wrap = (body) => `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1c1640">${body}<p style="color:#777;font-size:12px;margin-top:28px">birthdaywish.ai</p></div>`;
const button = (href, label) => `<p><a href="${esc(href)}" style="display:inline-block;background:#d92b2b;color:#fff;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:12px">${esc(label)}</a></p>`;

export const mail = {
  link: (order) => `${SITE_URL()}/p/${order.access_token}`,
  async previewReady(order) {
    await sendMail({ to: order.email, subject: `${order.recipient_name}'s birthday movie preview is ready`,
      html: wrap(`<h2>Meet ${esc(order.recipient_name)} the animated star</h2><p>Your free preview is ready: the character and the story outline.</p>${button(this.link(order), "See the preview")}<p>Love it? Pick a length on that page to get the full narrated movie.</p>`) });
  },
  async movieReady(order) {
    await sendMail({ to: order.email, subject: `${order.recipient_name}'s birthday movie is ready`,
      html: wrap(`<h2>The movie is ready</h2><p>${esc(order.recipient_name)}'s birthday movie is finished. Watch it or download it here:</p>${button(this.link(order), "Watch the movie")}<p>The link works for 30 days. Keep a copy of the file.</p>`) });
  },
  async admin(subject, text) {
    if (!process.env.ADMIN_EMAIL) return;
    try { await sendMail({ to: process.env.ADMIN_EMAIL, subject, html: wrap(`<p>${esc(text)}</p>`) }); } catch {}
  }
};
