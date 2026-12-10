# Lumos For Astro

A component and styling framework for building Astro sites, designed around
efficiency, scalability and accessibility.

> **Beta.** `v0.0.1` is the first tagged release. The component API is still
> settling, so expect prop names to move before `v0.1.0`.

## Getting started

```sh
npm install
npm run dev
```

| Script            | What it does                      |
| ----------------- | --------------------------------- |
| `npm run dev`     | Starts the dev server             |
| `npm run build`   | Builds the site to `dist/`        |
| `npm run preview` | Serves the built site             |
| `npm run check`   | Type-checks every `.astro` file   |
| `npm run format`  | Formats the project with Prettier |

Node 22.12 or newer is required.

## Neue Kundensite in 10 Minuten

Der Weg von dieser Vorlage zu einer Kundensite, die live gehen darf.

**1. Kopie anlegen (1 Minute)**

```sh
git clone --depth 1 https://github.com/Webroids/lumos-for-astro.git kunde-ch
cd kunde-ch && rm -rf .git && git init && npm install
gh repo create Webroids/kunde-ch --private --source . --remote origin
```

**2. Firmendaten eintragen (2 Minuten)**

```sh
npm run setup -- --name "Muster AG" --url https://www.muster.ch \
  --email info@muster.ch --phone "071 123 45 67" \
  --street "Hauptstrasse 1" --plz 8500 --city Frauenfeld \
  --uid CHE-123.456.789 --vertretung "Anna Muster"
```

Das schreibt `src/company.ts` (Impressum und Datenschutz), `src/consts.ts`
(Name, Beschreibung, Adresse, Sprache de-CH), `package.json` und
`wrangler.jsonc` (Worker-Name, eigene Domain). Nochmals ausführen ändert nur
die angegebenen Felder. `--kontakt` erwähnt das Kontaktformular in der
Datenschutzerklärung.

**3. Marke einsetzen (5 Minuten)**

Logo in `src/assets/`, Farben und Schriften in
[`src/styles/base.css`](src/styles/base.css), Favicon in `public/`. Danach
Seiten bauen wie gewohnt.

**4. Prüfen (1 Minute)**

```sh
npm run golive
```

Baut die Site und liest jede Seite in `dist/`. Er meldet und bricht mit
Exit-Code 1 ab bei:

- Platzhaltern im Text, Alt-Text oder Titel: `[`, `[offen: …]`, Lorem ipsum,
  TODO, example.com
- leeren oder `#`-Links, `javascript:`, internen Links auf Seiten oder Anker,
  die es nicht gibt
- Bildern ohne `alt` (`alt=""` für Dekoration ist erlaubt)
- einem Footer ohne Link auf Impressum und Datenschutz
- `tel:`-Links, die nicht nur aus Ziffern bestehen, und ungültigen
  `mailto:`-Adressen
- Seiten auf einer Vorschau-Domain (`*.workers.dev`, `*.pages.dev`,
  `vorschau.…`) ohne `noindex`, und Produktionsseiten mit `noindex`, die in
  der Sitemap stehen
- mehr oder weniger als einem `h1` pro Seite

Leere Pflichtfelder in `src/company.ts` erscheinen als `[offen: …]`, also
fällt die Prüfung durch, bis alles ausgefüllt ist. Ist die Site erreichbar,
prüft

```sh
npm run golive -- --live https://www.muster.ch
```

zusätzlich jeden externen Link (HEAD, sonst GET) und fragt PageSpeed (mobil)
ab. Mit `PSI_KEY` in der Umgebung gilt das höhere Kontingent von Google.

Einstellungen in `package.json` unter `"golive"`: `ignore` (Pfade, die nicht
geprüft werden, etwa der Styleguide), `previewHosts` (weitere
Vorschau-Domains), `dynamic` (Routen des Workers, etwa `/api/kontakt`), `dir`
(Build-Ordner). Ob das Ziel eine Vorschau oder die Produktion ist, liest der
Prüfer aus den aktiven `routes` in `wrangler.jsonc` (`*.webroids.com`,
`*.workers.dev` und `vorschau.…` gelten als Vorschau); `--preview` oder
`--production` übersteuern das. Eine Vorschau braucht überall `noindex`, die
Produktion darf sich nicht verstecken (`noindex` überall, `X-Robots-Tag` in
`_headers`, `Disallow: /`). Ein Element mit `data-golive-ignore` wird samt Inhalt
übersprungen. Das Skript hat keine Abhängigkeiten und läuft auch in älteren
Kundensites: `scripts/golive-check.mjs` kopieren.

**5. Veröffentlichen (1 Minute)**

```sh
npm run deploy
```

Baut, prüft und deployt nur, wenn die Prüfung grün ist.

### Kontaktformular

Das Modul in [`src/lib/contact/`](src/lib/contact/) nimmt einen Request und
gibt eine Response zurück: Honeypot, Rate-Limit pro IP, Turnstile,
Pflichtfelder, dann ein Versand-Hook. Wohin die Nachricht geht, bestimmt nur
die Server-Konfiguration, nie die Anfrage.

- `ContactSender` ist die Schnittstelle für den Versand. Mitgeliefert:
  `emailBindingSender` (Cloudflare Email Service), `webhookSender` (CRM,
  Make, n8n), `consoleSender` (lokal), `allSenders` (mehrere zugleich).
- `RateLimiter` hat dieselbe Form wie das Rate-Limiting-Binding von
  Cloudflare; ohne Binding greift `memoryRateLimiter` als Bremse.
- Ohne `TURNSTILE_SECRET_KEY` wird Turnstile übersprungen und geloggt.

Einschalten: `@astrojs/cloudflare` installieren und als Adapter eintragen,
[`route.example.ts`](src/lib/contact/route.example.ts) nach
`src/pages/api/kontakt.ts` kopieren, in `wrangler.jsonc` `main`, das
`send_email`-Binding `EMAIL`, die Variablen `CONTACT_FROM` und `CONTACT_TO`
und das Binding `CONTACT_RATE_LIMIT` ergänzen, dann
`npx wrangler secret put TURNSTILE_SECRET_KEY`. Die Adressen gehören in die
Kundensite, nie in diese Vorlage. Tests: `npm test`.

### Befehle für Kundensites

| Befehl           | Was er tut                                          |
| ---------------- | --------------------------------------------------- |
| `npm run setup`  | Firmendaten, Domain und Worker-Name eintragen       |
| `npm run golive` | Bauen und alles melden, was nicht live gehen darf   |
| `npm run deploy` | Bauen, prüfen und nur bei grüner Prüfung deployen   |
| `npm test`       | Tests des Kontaktformular-Moduls                    |

## How it is put together

### The cascade

Styles are split across four cascade layers, declared in
[`global.css`](src/styles/global.css) in this order:

| Layer        | File                                      | Holds                                               |
| ------------ | ----------------------------------------- | --------------------------------------------------- |
| `base`       | [base.css](src/styles/base.css)           | Design tokens, color themes, the reset, text styles |
| `patterns`   | [patterns.css](src/styles/patterns.css)   | Multi-property patterns shared across components    |
| `components` | Each component's own `<style>` block      | The component itself                                |
| `utilities`  | [utilities.css](src/styles/utilities.css) | Single-property classes                             |

A later layer beats an earlier one whatever the selectors say, so components
override patterns and utilities override components.

### Theming

Four theme classes — `theme-light`, `theme-dark`, `theme-brand` and
`theme-invert` — each redeclare the same set of custom properties, so anything
inside them picks up the right colors without knowing where it sits. `Section`,
`BaseLayout` and `Card` all take a `theme` prop that applies one.

### Components

Layout: `Section`, `ContentWrapper`, `Grid`, `ButtonWrapper`
Content: `Heading`, `Paragraph`, `RichText`, `Eyebrow`, `Card`, `Button`
Media: `Img`, `Video`, `Icon`, `Overlay`
Chrome: `Nav`, `Footer`, `SkipLink`, `BaseHead`, `FormattedDate`

Every component takes a `render` prop; pass `false` to skip it and its children.
Components that would render nothing skip themselves.

See [example-components](src/pages/example-components.astro) for each one in
context.

### Site configuration

Site name, description, canonical origin, locale and the routes kept out of
search live in [`src/consts.ts`](src/consts.ts).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) first — a pull request needs the
[CLA](CLA.md) signed before it can be merged.

## License

[MIT](LICENSE)
