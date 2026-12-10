#!/usr/bin/env node
/**
 * Go-live check. Reads the built site and lists what must not go live.
 *
 *   npm run golive                      build, then check dist/
 *   node scripts/golive-check.mjs       check what is already built
 *   node scripts/golive-check.mjs --live https://www.kunde.ch
 *                                       also request every external link and
 *                                       ask PageSpeed (mobile) about the URL
 *
 * Errors (exit code 1):
 * - placeholders in visible text, alt or title: «[», «[offen», Lorem ipsum,
 *   TODO, example.com
 * - links with an empty href, «#», «javascript:», an internal target that
 *   was not built, or an anchor that does not exist on the target page
 * - images without an alt attribute (alt="" for decoration is fine)
 * - a footer without a link to the Impressum and to the Datenschutz page
 * - tel: links that are not «tel:+41…» digits, mailto: links without a
 *   valid address
 * - noindex that does not fit the target: the target is read from the active
 *   routes in wrangler.jsonc (or --live, --preview, --production). A preview
 *   host (*.workers.dev, *.pages.dev, *.webroids.com, vorschau.…) needs
 *   noindex on every page; production must not have noindex everywhere,
 *   noindex pages in the sitemap, «X-Robots-Tag: noindex» in _headers or
 *   «Disallow: /» in robots.txt
 * - not exactly one h1 per page
 * - with --live: external links answering 4xx/5xx or not at all, a preview
 *   URL without noindex, PageSpeed performance under 50
 *
 * Warnings (shown, exit code stays 0): tel: numbers without a country code,
 * external links that block robots (403, 429, 999), PageSpeed 50 to 89.
 *
 * Settings, all optional, in package.json under "golive":
 *   { "dir": "dist/client", "ignore": ["/styleguide/"],
 *     "previewHosts": ["vorschau.webroids.ch"], "dynamic": ["/api/kontakt"] }
 * An element with the attribute data-golive-ignore is skipped with
 * everything inside it (for code samples that show brackets on purpose).
 *
 * No dependencies: copy this one file into any site.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

/* ---------- settings ---------- */

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : (argv[i + 1] ?? "");
};
const has = (name) => argv.includes(name);

if (has("--help") || has("-h")) {
  console.log(
    "Usage: node scripts/golive-check.mjs [--dir dist] [--live https://www.kunde.ch] [--preview | --production]",
  );
  process.exit(0);
}

let pkg = {};
try {
  pkg = JSON.parse(readFileSync("package.json", "utf8"));
} catch {}
const config = pkg.golive ?? {};

const ROOT =
  flag("--dir") ??
  config.dir ??
  (existsSync("dist/client") ? "dist/client" : "dist");
const LIVE = flag("--live");
const IGNORE = [...(config.ignore ?? [])];
const DYNAMIC = new Set(
  (config.dynamic ?? ["/api/kontakt"]).map((p) => p.replace(/\/+$/, "")),
);
const PREVIEW_HOSTS = [
  /\.workers\.dev$/,
  /\.webroids\.com$/,
  /\.pages\.dev$/,
  /\.vercel\.app$/,
  /\.netlify\.app$/,
  /^localhost$/,
  /^127\.0\.0\.1$/,
  /(^|[.-])(vorschau|preview|staging|dev|test)[.-]/,
  ...(config.previewHosts ?? []).map(
    (h) => new RegExp(`(^|\\.)${h.replace(/\./g, "\\.")}$`),
  ),
];
const isPreviewHost = (host) => PREVIEW_HOSTS.some((re) => re.test(host));

if (!existsSync(ROOT)) {
  console.error(`No ${ROOT}/. Run \`npm run build\` first.`);
  process.exit(1);
}

/* ---------- a small HTML reader, enough for built Astro pages ---------- */

const VOID = new Set(
  "area base br col embed hr img input link meta param source track wbr".split(
    " ",
  ),
);
const RAW = new Set(["script", "style", "textarea", "title"]);

const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  shy: "",
};
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#")
      return String.fromCodePoint(
        e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1),
      );
    return ENTITIES[e.toLowerCase()] ?? m;
  });

function parseAttrs(source) {
  const attrs = {};
  const re = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m;
  while ((m = re.exec(source)))
    attrs[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? "");
  return attrs;
}

/** Returns a tree of { tag, attrs, children, parent } with text nodes as strings. */
function parseHtml(html) {
  html = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<!doctype[^>]*>/i, "");
  const root = { tag: "#root", attrs: {}, children: [], parent: null };
  let node = root;
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let last = 0;
  let m;
  while ((m = re.exec(html))) {
    if (m.index > last) node.children.push(decode(html.slice(last, m.index)));
    last = re.lastIndex;
    const [, closing, rawTag, rest] = m;
    const tag = rawTag.toLowerCase();
    if (closing) {
      let n = node;
      while (n && n.tag !== tag) n = n.parent;
      if (n) node = n.parent ?? root;
      continue;
    }
    const el = { tag, attrs: parseAttrs(rest), children: [], parent: node };
    node.children.push(el);
    if (RAW.has(tag)) {
      const end = html.toLowerCase().indexOf(`</${tag}`, last);
      const stop = end === -1 ? html.length : end;
      el.children.push(tag === "title" ? decode(html.slice(last, stop)) : "");
      el.raw = html.slice(last, stop);
      re.lastIndex = last = html.indexOf(">", stop) + 1 || html.length;
      continue;
    }
    if (!VOID.has(tag) && !/\/\s*$/.test(rest)) node = el;
  }
  if (last < html.length) node.children.push(decode(html.slice(last)));
  return root;
}

function* walk(node) {
  for (const child of node.children) {
    if (typeof child === "string") continue;
    if ("data-golive-ignore" in child.attrs) continue;
    yield child;
    yield* walk(child);
  }
}
const all = (root, test) => [...walk(root)].filter(test);
const textOf = (node) =>
  node.children
    .map((c) =>
      typeof c === "string"
        ? c
        : "data-golive-ignore" in c.attrs ||
            ["script", "style", "template"].includes(c.tag)
          ? ""
          : ` ${textOf(c)} `,
    )
    .join("");
const clean = (s) => s.replace(/\s+/g, " ").trim();

/* ---------- read the build ---------- */

const files = [];
(function collect(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) collect(path);
    else if (name.endsWith(".html")) files.push(path);
  }
})(ROOT);

const routeOf = (file) =>
  "/" +
  relative(ROOT, file)
    .split(sep)
    .join("/")
    .replace(/(^|\/)index\.html$/, "$1")
    .replace(/\.html$/, "");

const pages = new Map();
for (const file of files.sort()) {
  const route = routeOf(file);
  const root = parseHtml(readFileSync(file, "utf8"));
  const ids = new Set(
    [...walk(root)].flatMap((el) =>
      [el.attrs.id, el.tag === "a" ? el.attrs.name : undefined].filter(Boolean),
    ),
  );
  pages.set(route, { file, root, ids });
}

const sitemapRoutes = new Set();
for (const name of readdirSync(ROOT).filter((n) => /^sitemap.*\.xml$/.test(n)))
  for (const [, loc] of readFileSync(join(ROOT, name), "utf8").matchAll(
    /<loc>([^<]+)<\/loc>/g,
  )) {
    try {
      sitemapRoutes.add(new URL(loc).pathname);
    } catch {}
  }

function findPage(path) {
  path = decodeURI(path);
  const bare = path.replace(/\/+$/, "") || "/";
  for (const key of [path, bare, `${bare}/`, `${bare}.html`])
    if (pages.has(key)) return pages.get(key);
  return null;
}
function targetExists(path) {
  if (findPage(path)) return true;
  const bare = decodeURI(path).replace(/\/+$/, "");
  if (DYNAMIC.has(bare)) return true;
  return /\.[a-z0-9]+$/i.test(bare) && existsSync(join(ROOT, bare));
}

/* ---------- checks per page ---------- */

const PLACEHOLDER = [
  [/\[offen/i, "«[offen» placeholder"],
  [/\[/, "«[» in text"],
  [/\blorem\b|\bipsum dolor\b/i, "Lorem ipsum"],
  [/\b(TODO|FIXME|TBD)\b/, "TODO marker"],
  [/\bexample\.(com|org|net)\b/i, "example.com"],
  [/\{\{|\}\}/, "unrendered {{ }}"],
];
const placeholderIn = (text) =>
  PLACEHOLDER.find(([re]) => re.test(text))?.[1] ?? null;

const errors = new Map();
const warnings = new Map();
const external = new Map(); // url -> Set(route)
/* The production host, from the first canonical link, so absolute links to
 * the site itself are checked like internal ones. */
let canonicalHost = null;
for (const { root } of pages.values()) {
  const href = all(root, (el) => el.tag === "link" && el.attrs.rel === "canonical")[0]?.attrs.href;
  try {
    if (href) {
      canonicalHost = new URL(href).hostname;
      break;
    }
  } catch {}
}

/* Where this build goes: the active routes in wrangler.jsonc, else the
 * Worker's workers.dev host, else the canonical host. A preview target
 * needs noindex everywhere; a production target must not hide itself. */
function deployHosts() {
  if (LIVE) return [new URL(LIVE).hostname];
  for (const file of ["wrangler.jsonc", "wrangler.json", "wrangler.toml"]) {
    if (!existsSync(file)) continue;
    const src = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => !/^\s*(\/\/|#)/.test(line))
      .join("\n");
    const hosts = [...src.matchAll(/pattern"?\s*[:=]\s*"([^"/*]+)/g)].map((m) => m[1]);
    if (hosts.length) return hosts;
    if (/workers_dev"?\s*[:=]\s*false/.test(src)) break;
    return ["workers.dev"];
  }
  return canonicalHost ? [canonicalHost] : [];
}
const targets = deployHosts();
const PREVIEW = has("--production")
  ? false
  : has("--preview") ||
    (targets.length > 0 && targets.every((h) => h === "workers.dev" || isPreviewHost(h)));
const targetLabel = `${targets.join(", ") || "unknown host"} (${PREVIEW ? "preview" : "production"})`;
let noindexPages = 0;

const add = (map, route, message) => {
  if (!map.has(route)) map.set(route, []);
  if (!map.get(route).includes(message)) map.get(route).push(message);
};

const ignored = (route) =>
  IGNORE.some((p) => route === p.replace(/\/+$/, "") || route.startsWith(p));

for (const [route, { root, ids }] of pages) {
  if (ignored(route)) continue;
  const error = (m) => add(errors, route, m);
  const warn = (m) => add(warnings, route, m);
  const isRedirect = all(
    root,
    (el) =>
      el.tag === "meta" && el.attrs["http-equiv"]?.toLowerCase() === "refresh",
  ).length;
  if (isRedirect) continue;

  /* placeholders in visible text */
  const body = all(root, (el) => el.tag === "body")[0] ?? root;
  const text = clean(textOf(body));
  let open = false;
  for (const [re, label] of PLACEHOLDER) {
    const m = text.match(re);
    if (!m || (open && label === "«[» in text")) continue;
    if (label.startsWith("«[offen")) {
      open = true;
      const items = [...text.matchAll(/\[offen:?\s*([^\]]*)\]/gi)].map((x) => x[1] || "?");
      error(`${items.length}× «[offen»: ${[...new Set(items)].join(", ")}`);
      continue;
    }
    const at = Math.max(0, m.index - 30);
    error(`${label}: «…${text.slice(at, m.index + 40).trim()}…»`);
  }
  const head = [
    ...all(root, (el) => el.tag === "title").map((el) => textOf(el)),
    ...all(
      root,
      (el) =>
        el.tag === "meta" &&
        /^(description|og:title|og:description)$/.test(
          el.attrs.name ?? el.attrs.property ?? "",
        ),
    ).map((el) => el.attrs.content ?? ""),
  ];
  for (const value of head) {
    const label = placeholderIn(value);
    if (label) error(`${label} in title or description: «${clean(value)}»`);
  }

  /* images */
  for (const img of all(root, (el) => el.tag === "img")) {
    const src = (img.attrs.src ?? img.attrs["data-src"] ?? "").slice(0, 70);
    if (!("alt" in img.attrs)) error(`image without alt: ${src}`);
    else {
      const label = placeholderIn(img.attrs.alt);
      if (label) error(`${label} in alt: «${img.attrs.alt}»`);
    }
  }
  for (const el of all(root, (el) => el.attrs.title || el.attrs["aria-label"]))
    for (const value of [el.attrs.title, el.attrs["aria-label"]]) {
      const label = value && placeholderIn(value);
      if (label) error(`${label} in title/aria-label: «${value}»`);
    }

  /* headings */
  const h1 = all(root, (el) => el.tag === "h1").length;
  if (h1 !== 1) error(`${h1} h1 elements (exactly one expected)`);

  /* links */
  for (const a of all(root, (el) => el.tag === "a")) {
    const name = clean(textOf(a)).slice(0, 40) || a.attrs["aria-label"] || "";
    const label = name ? `«${name}»` : "(no text)";
    if (!("href" in a.attrs)) {
      error(`link without href: ${label}`);
      continue;
    }
    const href = a.attrs.href.trim();
    if (href === "" || href === "#") {
      error(`link to «${href || "nothing"}»: ${label}`);
      continue;
    }
    if (/^javascript:/i.test(href)) {
      error(`javascript: link: ${label}`);
      continue;
    }
    if (/^tel:/i.test(href)) {
      const number = decodeURIComponent(href.slice(4));
      if (!/^\+?\d{6,15}$/.test(number))
        error(`tel: link with «${number}» (digits only, like tel:+41711234567)`);
      else if (!number.startsWith("+"))
        warn(`tel: link without country code: ${number}`);
      continue;
    }
    if (/^mailto:/i.test(href)) {
      const to = decodeURIComponent(href.slice(7).split("?")[0]);
      const bad = to
        .split(",")
        .map((s) => s.trim())
        .filter((s) => !/^[^@\s<>()]+@[^@\s.<>()]+(\.[^@\s.<>()]+)+$/.test(s));
      if (!to || bad.length)
        error(`mailto: link with an invalid address: «${to}»`);
      else if (placeholderIn(to)) error(`mailto: placeholder address: ${to}`);
      continue;
    }
    if (href.startsWith("#")) {
      const id = decodeURIComponent(href.slice(1));
      if (id !== "top" && !ids.has(id)) error(`anchor without target: ${href}`);
      continue;
    }
    if (/^https?:\/\//i.test(href) || href.startsWith("//")) {
      let url;
      try {
        url = new URL(href, "https://x");
      } catch {
        error(`link that is not a URL: ${href}`);
        continue;
      }
      if (canonicalHost && url.hostname === canonicalHost) {
        if (!targetExists(url.pathname))
          error(`link to a page that was not built: ${href}`);
        continue;
      }
      if (!external.has(url.href)) external.set(url.href, new Set());
      external.get(url.href).add(route);
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue; // sms:, whatsapp:, …
    const url = new URL(href, `https://site.invalid${route}`);
    if (!targetExists(url.pathname)) {
      error(`link to a page that was not built: ${href}`);
      continue;
    }
    if (url.hash) {
      const target = findPage(url.pathname);
      const id = decodeURIComponent(url.hash.slice(1));
      if (target && !target.ids.has(id))
        error(`link to a missing anchor: ${href}`);
    }
  }

  /* footer: Impressum and Datenschutz */
  const footers = all(root, (el) => el.tag === "footer");
  const footerLinks = footers.flatMap((f) =>
    all(f, (el) => el.tag === "a").map(
      (a) => `${a.attrs.href ?? ""} ${clean(textOf(a))}`,
    ),
  );
  if (!footers.length) error("no <footer>");
  else {
    if (!footerLinks.some((l) => /impressum/i.test(l)))
      error("footer without a link to the Impressum");
    if (!footerLinks.some((l) => /datenschutz|privacy/i.test(l)))
      error("footer without a link to the Datenschutz page");
  }

  /* noindex */
  const robots = all(
    root,
    (el) => el.tag === "meta" && el.attrs.name?.toLowerCase() === "robots",
  )
    .map((el) => el.attrs.content ?? "")
    .join(",");
  const noindex = /noindex/i.test(robots);
  const canonical = all(
    root,
    (el) => el.tag === "link" && el.attrs.rel === "canonical",
  )[0]?.attrs.href;
  let host = null;
  try {
    host = canonical ? new URL(canonical).hostname : null;
  } catch {}
  if (!canonical && route !== "/404") warn("no canonical link");
  if (noindex) noindexPages++;
  if (PREVIEW && !noindex) error(`preview target without noindex`);
  if (!PREVIEW && noindex && sitemapRoutes.has(route))
    error("noindex, but listed in the sitemap");
}

const checkedRoutes = [...pages.keys()].filter((r) => !ignored(r));
if (!PREVIEW && checkedRoutes.length > 1 && noindexPages >= checkedRoutes.length - 1)
  add(errors, "noindex", `every page has noindex, but the target is production: preview mode still on?`);
for (const file of [join(ROOT, "_headers"), "public/_headers"]) {
  if (PREVIEW || !existsSync(file)) continue;
  if (/x-robots-tag:\s*[^\n]*noindex/i.test(readFileSync(file, "utf8")))
    add(errors, "noindex", `${file} sends «X-Robots-Tag: noindex» to a production target`);
  break;
}

/* ---------- robots.txt ---------- */

const robotsFile = join(ROOT, "robots.txt");
if (existsSync(robotsFile) && !PREVIEW) {
  const lines = readFileSync(robotsFile, "utf8").split("\n").map(clean);
  let star = false;
  for (const line of lines) {
    if (/^user-agent:\s*\*/i.test(line)) star = true;
    else if (/^user-agent:/i.test(line)) star = false;
    else if (star && /^disallow:\s*\/\s*$/i.test(line))
      add(errors, "/robots.txt", "production site with «Disallow: /»");
  }
}

/* ---------- --live ---------- */

async function request(url, method) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      method,
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "user-agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
        accept: "text/html,*/*;q=0.8",
      },
    });
    res.body?.cancel?.();
    return res.status;
  } catch (e) {
    return e.name === "AbortError" ? "timeout" : e.cause?.code || e.message;
  } finally {
    clearTimeout(timer);
  }
}

async function checkExternal() {
  const urls = [...external.keys()];
  const results = new Map();
  let next = 0;
  async function worker() {
    while (next < urls.length) {
      const url = urls[next++];
      let status = await request(url, "HEAD");
      if (typeof status !== "number" || status >= 400)
        status = await request(url, "GET");
      results.set(url, status);
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  for (const [url, status] of results) {
    const where = [...external.get(url)].slice(0, 3).join(", ");
    if (typeof status === "number" && status < 400) continue;
    if ([401, 403, 429, 999].includes(status))
      add(warnings, "external links", `${status} (blocks robots?) ${url}  ← ${where}`);
    else add(errors, "external links", `${status} ${url}  ← ${where}`);
  }
  return urls.length;
}

async function checkLiveUrl(url) {
  const res = await fetch(url, { redirect: "follow" }).catch((e) => e);
  if (res instanceof Error) {
    add(errors, "--live", `${url} not reachable: ${res.cause?.code || res.message}`);
    return;
  }
  const html = await res.text();
  if (res.status >= 400) add(errors, "--live", `${url} answers ${res.status}`);
  const host = new URL(res.url).hostname;
  const noindex =
    /noindex/i.test(res.headers.get("x-robots-tag") ?? "") ||
    /<meta[^>]+name=["']robots["'][^>]+noindex/i.test(html);
  if (isPreviewHost(host) && !noindex)
    add(errors, "--live", `preview domain ${host} without noindex`);
  if (!isPreviewHost(host) && noindex)
    add(errors, "--live", `production domain ${host} answers with noindex`);
}

async function pagespeed(url) {
  const api = new URL(
    "https://www.googleapis.com/pagespeedonline/v5/runPagespeed",
  );
  api.searchParams.set("url", url);
  api.searchParams.set("strategy", "mobile");
  for (const c of ["performance", "accessibility", "best-practices", "seo"])
    api.searchParams.append("category", c);
  if (process.env.PSI_KEY) api.searchParams.set("key", process.env.PSI_KEY);
  try {
    const res = await fetch(api, { signal: AbortSignal.timeout(90000) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message ?? res.status);
    const cats = data.lighthouseResult.categories;
    const audits = data.lighthouseResult.audits;
    const score = (k) => Math.round((cats[k]?.score ?? 0) * 100);
    const line = `performance ${score("performance")}, accessibility ${score("accessibility")}, best practices ${score("best-practices")}, SEO ${score("seo")}; LCP ${audits["largest-contentful-paint"]?.displayValue}, CLS ${audits["cumulative-layout-shift"]?.displayValue}, TBT ${audits["total-blocking-time"]?.displayValue}`;
    const perf = score("performance");
    if (perf < 50) add(errors, "PageSpeed mobile", line);
    else if (perf < 90 || score("accessibility") < 90 || score("seo") < 90)
      add(warnings, "PageSpeed mobile", line);
    return line;
  } catch (e) {
    add(warnings, "PageSpeed mobile", `no answer: ${e.message}`);
    return null;
  }
}

let liveSummary = "";
if (LIVE !== undefined) {
  if (!/^https?:\/\//.test(LIVE)) {
    console.error("--live needs a URL, like --live https://www.kunde.ch");
    process.exit(2);
  }
  process.stdout.write(
    `Checking ${external.size} external links and PageSpeed for ${LIVE} …\n`,
  );
  const [count, psi] = await Promise.all([
    checkExternal(),
    pagespeed(LIVE),
    checkLiveUrl(LIVE),
  ]);
  liveSummary = `\n${count} external links requested.${psi ? `\nPageSpeed mobile: ${psi}` : ""}`;
}

/* ---------- report ---------- */

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
const count = (map) => [...map.values()].reduce((n, list) => n + list.length, 0);

const routes = [...new Set([...errors.keys(), ...warnings.keys()])];
for (const route of routes) {
  console.log(`\n${paint("1", route)}`);
  for (const m of errors.get(route) ?? []) console.log(`  ${paint("31", "✗")} ${m}`);
  for (const m of warnings.get(route) ?? []) console.log(`  ${paint("33", "!")} ${m}`);
}

const checked = checkedRoutes.length;
const nErr = count(errors);
const nWarn = count(warnings);
console.log(liveSummary);
console.log(`Target: ${targetLabel}. Override with --preview or --production.`);
console.log(
  nErr
    ? paint("31", `✗ Not ready: ${nErr} error${nErr === 1 ? "" : "s"}${nWarn ? `, ${nWarn} warning${nWarn === 1 ? "" : "s"}` : ""} in ${checked} pages (${ROOT}).`)
    : paint("32", `✓ Ready to go live: ${checked} pages${nWarn ? `, ${nWarn} warning${nWarn === 1 ? "" : "s"}` : ", nothing found"} (${ROOT}).`),
);
if (LIVE === undefined && nErr === 0)
  console.log("  Next: node scripts/golive-check.mjs --live <url> for external links and PageSpeed.");
process.exit(nErr ? 1 : 0);
