/* node --test src/lib/contact/ (Node 23.6+ runs TypeScript directly) */
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleContact, type ContactMessage } from "./contact.ts";
import { memoryRateLimiter } from "./senders.ts";

const fields = { name: "Name", email: "E-Mail", nachricht: "Nachricht" };
const post = (data: Record<string, string>, ip = "1.2.3.4") => {
  const body = new FormData();
  for (const [k, v] of Object.entries(data)) body.set(k, v);
  return new Request("https://site.test/api/kontakt", {
    method: "POST",
    body,
    headers: { "CF-Connecting-IP": ip },
  });
};
const valid = { name: "Anna", email: "anna@kunde.ch", nachricht: "Hallo <b>" };

test("sends a valid message, escaped, with reply-to", async () => {
  const sent: ContactMessage[] = [];
  const res = await handleContact(post(valid), {
    fields,
    required: ["name", "email"],
    send: async (m) => void sent.push(m),
  });
  assert.equal(res.status, 200);
  assert.equal(sent[0].replyTo, "anna@kunde.ch");
  assert.equal(sent[0].subject, "Anfrage von Anna");
  assert.match(sent[0].html, /Hallo &lt;b&gt;/);
});

test("rejects GET, missing fields and bad addresses", async () => {
  const send = async () => assert.fail("must not send");
  const o = { fields, required: ["name", "email"], send };
  assert.equal((await handleContact(new Request("https://s.test"), o)).status, 405);
  assert.equal((await handleContact(post({ email: "a@b.ch" }), o)).status, 422);
  assert.equal((await handleContact(post({ ...valid, email: "nope" }), o)).status, 422);
});

test("honeypot answers 200 without sending", async () => {
  const res = await handleContact(post({ ...valid, webseite: "x" }), {
    fields,
    send: async () => assert.fail("must not send"),
  });
  assert.equal(res.status, 200);
});

test("rate limit answers 429 after the limit, per IP", async () => {
  const rateLimiter = memoryRateLimiter(2, 60);
  const o = { fields, rateLimiter, send: async () => {} };
  assert.equal((await handleContact(post(valid), o)).status, 200);
  assert.equal((await handleContact(post(valid), o)).status, 200);
  assert.equal((await handleContact(post(valid), o)).status, 429);
  assert.equal((await handleContact(post(valid, "5.6.7.8"), o)).status, 200);
});

test("Turnstile: no token fails, rejected token fails, accepted passes", async () => {
  const fake = (success: boolean) =>
    (async () => new Response(JSON.stringify({ success }))) as typeof fetch;
  const o = { fields, turnstileSecret: "s", send: async () => {} };
  assert.equal((await handleContact(post(valid), o, fake(true))).status, 403);
  const withToken = { ...valid, "cf-turnstile-response": "t" };
  assert.equal((await handleContact(post(withToken), o, fake(false))).status, 403);
  assert.equal((await handleContact(post(withToken), o, fake(true))).status, 200);
});

test("a failing sender answers 502", async () => {
  const res = await handleContact(post(valid), {
    fields,
    send: async () => {
      throw new Error("down");
    },
  });
  assert.equal(res.status, 502);
});
