#!/usr/bin/env node
/**
 * Turns the template into a client site in one step.
 *
 *   npm run setup -- --name "Muster AG" --url https://www.muster.ch \
 *     --email info@muster.ch --phone "071 123 45 67" \
 *     --street "Hauptstrasse 1" --plz 8500 --city Frauenfeld \
 *     --uid CHE-123.456.789 --vertretung "Anna Muster" [--worker muster-ch]
 *
 * Writes src/company.ts (Impressum and Datenschutz), src/consts.ts (name,
 * description, canonical URL, locale de-CH), package.json (name) and
 * wrangler.jsonc (Worker name, custom domain). Run it again to change a
 * value: fields you leave out keep what they had.
 */
import { readFileSync, writeFileSync } from "node:fs";

const KEYS = {
  name: "name",
  url: null,
  description: null,
  worker: null,
  email: "email",
  phone: "phone",
  street: "street",
  plz: "postalCode",
  city: "city",
  uid: "uid",
  vertretung: "representative",
  analytics: "analytics",
  stand: "privacyUpdated",
};

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const m = argv[i].match(/^--([a-z]+)(?:=(.*))?$/);
  if (!m || !(m[1] in KEYS) && m[1] !== "kontakt") {
    console.error(`Unknown argument: ${argv[i]}`);
    process.exit(1);
  }
  if (m[1] === "kontakt") args.kontakt = true;
  else args[m[1]] = m[2] ?? argv[++i] ?? "";
}

if (!args.name || !args.url) {
  console.error(
    'Usage: npm run setup -- --name "Muster AG" --url https://www.muster.ch [--email … --phone … --street … --plz … --city … --uid … --vertretung … --worker … --kontakt]',
  );
  process.exit(1);
}

const url = new URL(args.url);
const domain = url.hostname.replace(/^www\./, "");
const slug = args.worker || domain.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
args.email ||= undefined;
args.stand ||= new Date().toLocaleDateString("de-CH", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

const edit = (file, fn) => {
  const before = readFileSync(file, "utf8");
  const after = fn(before);
  writeFileSync(file, after);
  console.log(`${before === after ? "unchanged" : "updated  "} ${file}`);
};
const q = (v) => JSON.stringify(v);

edit("src/company.ts", (s) => {
  for (const [arg, field] of Object.entries(KEYS)) {
    if (!field || args[arg] === undefined) continue;
    s = s.replace(new RegExp(`(\\n  ${field}: )".*?",`), `$1${q(args[arg])},`);
  }
  if (args.kontakt) s = s.replace(/contactForm: (true|false)/, "contactForm: true");
  return s;
});

edit("src/consts.ts", (s) =>
  s
    .replace(/export const SITE_NAME = .*;/, `export const SITE_NAME = ${q(args.name)};`)
    .replace(
      /export const SITE_DESCRIPTION =\s*\n?\s*.*;/,
      `export const SITE_DESCRIPTION =\n  ${q(args.description || `${args.name}.`)};`,
    )
    .replace(/export const SITE_URL = .*;/, `export const SITE_URL = ${q(url.origin)};`)
    .replace(/export const SITE_LOCALE = .*;/, 'export const SITE_LOCALE = "de-CH";'),
);

edit("package.json", (s) => {
  const pkg = JSON.parse(s);
  pkg.name = slug;
  return `${JSON.stringify(pkg, null, 2)}\n`;
});

edit("wrangler.jsonc", (s) =>
  s
    .replace(/"name": ".*?"/, `"name": ${q(slug)}`)
    .replace(/"pattern": ".*?"/, `"pattern": ${q(url.hostname)}`),
);

console.log(`
Done. Next:
  1. Logo in src/assets/, colors and fonts in src/styles/base.css, favicon in public/.
  2. npm run golive   lists everything still open, «[offen: …]» included.
  3. npm run deploy   builds, checks and deploys to ${url.hostname}.`);
