/*
 * Ready-made pieces for `handleContact`. Each sender only gets addresses
 * from server config (wrangler vars), never from the request.
 */
import type { ContactSender, RateLimiter } from "./contact.ts";

/** Logs the message instead of sending it. For local development. */
export const consoleSender: ContactSender = async (message) => {
  console.log(`[kontakt] ${message.subject}\n${message.text}`);
};

/** The `send_email` binding of Cloudflare Email Service. */
type EmailBinding = {
  send(message: {
    from: { email: string; name?: string };
    to: string;
    replyTo?: { email: string; name?: string };
    subject: string;
    text: string;
    html: string;
  }): Promise<unknown>;
};

/**
 * Sends through the Cloudflare Email Service binding. `from` and `to` come
 * from wrangler vars (CONTACT_FROM, CONTACT_TO); the binding's
 * `destination_address` pins the recipient a second time.
 */
export function emailBindingSender(
  binding: EmailBinding | undefined,
  config: { from?: string; fromName?: string; to?: string },
): ContactSender {
  return async (message) => {
    if (!binding || !config.from || !config.to)
      throw new Error("EMAIL binding, CONTACT_FROM or CONTACT_TO missing");
    await binding.send({
      from: { email: config.from, name: config.fromName ?? "Website" },
      to: config.to,
      replyTo: { email: message.replyTo },
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  };
}

/**
 * Posts the message as JSON to a webhook (CRM, Zapier, Make, n8n). The URL
 * is a secret (`wrangler secret put CONTACT_WEBHOOK`), not a var.
 */
export function webhookSender(
  url: string | undefined,
  fetcher: typeof fetch = fetch,
): ContactSender {
  return async (message) => {
    if (!url) throw new Error("CONTACT_WEBHOOK missing");
    const res = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        subject: message.subject,
        replyTo: message.replyTo,
        values: message.values,
      }),
    });
    if (!res.ok) throw new Error(`webhook answered ${res.status}`);
  };
}

/** Sends through every sender; fails only if all of them fail. */
export function allSenders(...senders: ContactSender[]): ContactSender {
  return async (message) => {
    const results = await Promise.allSettled(senders.map((s) => s(message)));
    if (results.every((r) => r.status === "rejected"))
      throw new Error("every sender failed");
  };
}

/**
 * Fallback when no Rate Limiting binding is configured: counts per key in
 * the isolate's memory. Each Worker isolate counts on its own, so this is a
 * brake, not a guarantee; prefer the binding in production.
 */
export function memoryRateLimiter(
  limit = 5,
  periodSeconds = 60,
  now: () => number = Date.now,
): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    async limit({ key }) {
      const since = now() - periodSeconds * 1000;
      const recent = (hits.get(key) ?? []).filter((t) => t > since);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return { success: false };
      }
      recent.push(now());
      hits.set(key, recent);
      if (hits.size > 10000) hits.delete(hits.keys().next().value!);
      return { success: true };
    },
  };
}
