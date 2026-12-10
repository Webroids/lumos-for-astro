/*
 * The client's legal details. `npm run setup` writes this file; edit it by
 * hand after that. The Impressum and the Datenschutz page read only from
 * here, so a field left empty shows as «[offen: …]» on the page and
 * `npm run golive` refuses to pass until it is filled in.
 */

export const COMPANY = {
  /** Registered name, with the legal form: «Muster AG». */
  name: "",
  street: "",
  postalCode: "",
  city: "",
  country: "Schweiz",
  /** As shown on the page: «071 123 45 67». The tel: link is derived. */
  phone: "",
  email: "",
  /** UID from the commercial register: «CHE-123.456.789». Empty: none. */
  uid: "",
  /** Person or persons authorised to represent the company. */
  representative: "",
  /** Contact form on the site: mentioned in the Datenschutz page. */
  contactForm: false,
  /** Web analytics in use, by name («Cloudflare Web Analytics»). Empty: none. */
  analytics: "",
  /** Date the Datenschutz text was last reviewed: «10. Dezember 2026». */
  privacyUpdated: "",
};

/** Who built the site, credited in the Impressum. */
export const CREDIT = { name: "Webroids", url: "https://www.webroids.com" };

/** Where the site is hosted. Named in the Datenschutz page. */
export const HOSTING =
  "Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, USA";

/** Turns a displayed Swiss number into a tel: href: «071 123 45 67» → «tel:+41711234567». */
export function telHref(phone: string) {
  const digits = phone.replace(/[^\d+]/g, "").replace(/^00/, "+");
  return `tel:${digits.startsWith("+") ? digits : `+41${digits.replace(/^0/, "")}`}`;
}
