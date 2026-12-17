// Public settings. Swap the Stripe links for LIVE ones before launch.
export const SITE_URL = () => (process.env.SITE_URL || "https://birthdaywish-ayprojects-pro.vercel.app").replace(/\/$/, "");
export const SCENE_SECONDS = 15;
export const META_PIXEL_ID = () => process.env.META_PIXEL_ID || "2396417097774494"; // dataset "birthdaywish.ai" (not a secret)
export const CURRENCY = "USD";
export const PLANS = {
  "60s":  { seconds: 60,  label: "60 seconds", price: "$29.90", url: "https://buy.stripe.com/test_4gMcN4dFKcX169jgCPf3a00" },
  "90s":  { seconds: 90,  label: "90 seconds", price: "$39.90", url: "https://buy.stripe.com/test_7sY4gy3166yDdBLgCPf3a01" },
  "2min": { seconds: 120, label: "2 minutes",  price: "$49.90", url: "https://buy.stripe.com/test_7sYcN4bxCe15btD4U7f3a02" }
};
export const MAX_PREVIEWS_PER_DAY = () => Number(process.env.MAX_PREVIEWS_PER_DAY || 50);
export const MAX_PREVIEWS_PER_EMAIL_PER_DAY = () => Number(process.env.MAX_PREVIEWS_PER_EMAIL_PER_DAY || 3);
