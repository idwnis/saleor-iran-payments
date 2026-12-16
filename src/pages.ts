import type { Context } from "hono";
import { html } from "hono/html";
import type { Config } from "./config.ts";
import { decrypt, encrypt } from "./crypto.ts";
import type { EntryForm } from "./gateways/types.ts";

/** One empty page for every dashboard address; public/dashboard.js fills it. Only the dashboard may frame it. */
export function dashboardPage(c: Context, { dashboardOrigin }: Config) {
  c.header(
    "Content-Security-Policy",
    `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors ${dashboardOrigin}`,
  );
  return c.html(html`<!doctype html>
<html lang="fa" dir="rtl" data-dashboard="${dashboardOrigin}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>درگاه‌های پرداخت</title>
<link rel="stylesheet" href="/static/dashboard.css">
<script type="module" src="/static/dashboard.js"></script>
</head>
<body><main id="page"></main></body>
</html>`);
}

const HOUR = 60 * 60 * 1000;

/** The form travels encrypted in the address, so nobody can make this page send a shopper somewhere else. */
export const entryAddress = ({ appUrl, secretKey }: Config, form: EntryForm) =>
  `${appUrl}/enter?to=${encodeURIComponent(encrypt(JSON.stringify({ ...form, until: Date.now() + HOUR }), secretKey))}`;

/** Sends the shopper on to a bank that can only be entered with a form. */
export function entryPage(c: Context, { secretKey }: Config) {
  let form: (EntryForm & { until: number }) | null = null;
  try {
    form = JSON.parse(decrypt(c.req.query("to") ?? "", secretKey));
  } catch {
    /* changed or made up */
  }
  c.header("Cache-Control", "no-store");
  c.header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; frame-ancestors 'none'");
  if (!form || form.until < Date.now()) {
    return c.html(layout(html`<p>این نشانی دیگر معتبر نیست. به فروشگاه برگردید و دوباره پرداخت را شروع کنید.</p>`), 400);
  }
  return c.html(
    layout(html`<form method="post" action="${form.action}" data-send>
${Object.entries(form.fields).map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`)}
<p>در حال رفتن به صفحه پرداخت بانک…</p>
<button class="btn primary">ادامه</button>
</form>
<script src="/static/enter.js"></script>`),
  );
}

const layout = (content: unknown) => html`<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>پرداخت</title>
<link rel="stylesheet" href="/static/dashboard.css">
</head>
<body><main class="page">${content}</main></body>
</html>`;
