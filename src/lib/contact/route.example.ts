/*
 * The contact route for a site with the Cloudflare adapter. To use it:
 *
 * 1. npm install @astrojs/cloudflare, add `adapter: cloudflare()` to
 *    astro.config.mjs and `"main": "@astrojs/cloudflare/entrypoints/server"`
 *    to wrangler.jsonc (see README, «Kontaktformular»).
 * 2. Copy this file to src/pages/api/kontakt.ts.
 * 3. In wrangler.jsonc: the `send_email` binding EMAIL, the vars CONTACT_FROM
 *    and CONTACT_TO, and the rate limit binding CONTACT_RATE_LIMIT.
 * 4. npx wrangler secret put TURNSTILE_SECRET_KEY
 * 5. Set `contactForm: true` in src/company.ts (Datenschutz text).
 */
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleContact } from "@/lib/contact/contact.ts";
import {
  consoleSender,
  emailBindingSender,
  memoryRateLimiter,
} from "@/lib/contact/senders.ts";

export const prerender = false;

const fallbackLimiter = memoryRateLimiter(5, 60);

export const POST: APIRoute = ({ request }) => {
  const e = env as Record<string, any>;
  return handleContact(request, {
    fields: {
      name: "Name",
      email: "E-Mail",
      telefon: "Telefon",
      nachricht: "Nachricht",
    },
    required: ["name", "email", "nachricht"],
    turnstileSecret: e.TURNSTILE_SECRET_KEY,
    rateLimiter: e.CONTACT_RATE_LIMIT ?? fallbackLimiter,
    send: e.EMAIL
      ? emailBindingSender(e.EMAIL, {
          from: e.CONTACT_FROM,
          fromName: e.CONTACT_FROM_NAME,
          to: e.CONTACT_TO,
        })
      : consoleSender,
  });
};

export const ALL: APIRoute = () =>
  new Response(JSON.stringify({ ok: false, error: "Nur POST." }), {
    status: 405,
    headers: { "content-type": "application/json" },
  });
