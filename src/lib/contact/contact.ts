/*
 * Contact form handler for a Cloudflare Worker route. Framework-free: it takes
 * a Request and returns a Response, so it runs in an Astro endpoint, a plain
 * Worker or a test.
 *
 *   return handleContact(request, {
 *     fields: { name: "Name", email: "E-Mail", nachricht: "Nachricht" },
 *     required: ["name", "email", "nachricht"],
 *     turnstileSecret: env.TURNSTILE_SECRET_KEY,
 *     rateLimiter: env.CONTACT_RATE_LIMIT,          // or memoryRateLimiter()
 *     send: emailBindingSender(env.EMAIL, { ... }), // or consoleSender
 *   });
 *
 * Order of checks: method, honeypot, rate limit, Turnstile, fields, send.
 * Nothing in the request decides where mail goes: the sender is configured
 * on the server, and what a visitor types only ever lands in the message.
 */

export type ContactMessage = {
  /** Field values, trimmed and capped, keyed like `fields`. */
  values: Record<string, string>;
  /** `[label, value]` in the order of `fields`. */
  rows: [label: string, value: string][];
  /** The visitor's address, for reply-to. */
  replyTo: string;
  /** A ready subject line. */
  subject: string;
  /** Plain text and HTML bodies with every field. */
  text: string;
  html: string;
};

/** Delivers a message. Throw to answer the visitor with 502. */
export type ContactSender = (message: ContactMessage) => Promise<void>;

/** Same shape as Cloudflare's Rate Limiting binding (`ratelimits` in wrangler). */
export type RateLimiter = {
  limit(options: { key: string }): Promise<{ success: boolean }>;
};

export type ContactOptions = {
  /** Form field name → label in the message. Unknown fields are ignored. */
  fields: Record<string, string>;
  /** Field names that must not be empty. */
  required?: string[];
  /** Field that holds the visitor's address. Default `email`. */
  emailField?: string;
  /** Maximum length per field. Default 200, and 5000 for `nachricht`. */
  limits?: Record<string, number>;
  /** Hidden field that only bots fill in. Default `webseite`. */
  honeypot?: string;
  /** Turnstile secret. Without it the check is skipped and logged. */
  turnstileSecret?: string;
  /** Limits requests per IP. Without it there is no limit. */
  rateLimiter?: RateLimiter;
  /** Builds the subject from the values. */
  subject?: (values: Record<string, string>) => string;
  send: ContactSender;
};

const json = (status: number, body: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ ok: status < 400, ...body }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

export const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const EMAIL = /^[^@\s<>]+@[^@\s.<>]+(\.[^@\s.<>]+)+$/;

export async function verifyTurnstile(
  secret: string | undefined,
  token: string,
  ip: string | null,
  fetcher: typeof fetch = fetch,
) {
  if (!secret) {
    console.warn("[kontakt] no Turnstile secret, check skipped");
    return true;
  }
  if (!token) return false;
  try {
    const answer = await fetcher(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          secret,
          response: token,
          ...(ip ? { remoteip: ip } : {}),
        }),
      },
    );
    const result = (await answer.json()) as {
      success: boolean;
      "error-codes"?: string[];
    };
    if (!result.success)
      console.warn("[kontakt] Turnstile rejected:", result["error-codes"]);
    return result.success;
  } catch (error) {
    /* Turnstile being down must not take the form down with it. */
    console.error("[kontakt] Turnstile unreachable:", error);
    return true;
  }
}

export async function handleContact(
  request: Request,
  options: ContactOptions,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  if (request.method !== "POST") return json(405, { error: "Nur POST." });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json(400, { error: "Kein Formular." });
  }

  /* Answer bots with success, so they don't retry with another tactic. */
  if (String(form.get(options.honeypot ?? "webseite") ?? "").trim())
    return json(200);

  const ip = request.headers.get("CF-Connecting-IP");
  if (options.rateLimiter) {
    const { success } = await options.rateLimiter.limit({
      key: `kontakt:${ip ?? "unknown"}`,
    });
    if (!success)
      return json(429, {
        error: "Zu viele Anfragen. Bitte versuchen Sie es später noch einmal.",
      });
  }

  const token = String(form.get("cf-turnstile-response") ?? "");
  if (!(await verifyTurnstile(options.turnstileSecret, token, ip, fetcher)))
    return json(403, { error: "Prüfung fehlgeschlagen." });

  const emailField = options.emailField ?? "email";
  const required = new Set(options.required ?? []);
  const limits: Record<string, number> = { nachricht: 5000, ...options.limits };
  const values: Record<string, string> = {};
  const missing: string[] = [];
  for (const [field, label] of Object.entries(options.fields)) {
    const value = String(form.get(field) ?? "").trim();
    if (!value && required.has(field)) missing.push(label);
    values[field] = value.slice(0, limits[field] ?? 200);
  }
  if (missing.length)
    return json(422, { error: `Bitte ausfüllen: ${missing.join(", ")}.` });
  const replyTo = values[emailField] ?? "";
  if (!EMAIL.test(replyTo))
    return json(422, { error: "Bitte eine gültige E-Mail-Adresse angeben." });

  const rows = Object.entries(options.fields).map(
    ([field, label]) => [label, values[field] || "–"] as [string, string],
  );
  const subject =
    options.subject?.(values) ??
    `Anfrage von ${values.firma || values.name || [values.vorname, values.nachname].filter(Boolean).join(" ") || replyTo}`;
  const message: ContactMessage = {
    values,
    rows,
    replyTo,
    subject,
    text: rows.map(([label, value]) => `${label}: ${value}`).join("\n"),
    html: `<dl>${rows
      .map(
        ([label, value]) =>
          `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value).replace(/\n/g, "<br>")}</dd>`,
      )
      .join("")}</dl>`,
  };

  try {
    await options.send(message);
  } catch (error) {
    /* The reason goes to the Worker log, not to the visitor. */
    console.error("[kontakt] sending failed:", error);
    return json(502, {
      error: "Versand fehlgeschlagen. Bitte rufen Sie uns an oder schreiben Sie eine E-Mail.",
    });
  }
  return json(200);
}
