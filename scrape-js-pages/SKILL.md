---
name: scrape-js-pages
description: Scrape JavaScript-rendered single-page application (SPA) pages that require login/authentication. Use when user provides a URL to a JS-heavy page (React/Vue/Angular) behind a login wall that normal tools like web_search or web_fetch cannot access. Detection triggers: user shares a URL to a logged-in web app, or web_fetch returns login page content.
---

# Scrape JS-Rendered Pages

Use Playwright + user-provided Cookie to access authenticated SPA pages. This skill supersedes web_fetch when the target page requires login.

## Workflow

1. **Request cookies** if not provided: ask user to run `JSON.stringify(document.cookie.split('; ').map(c => { const [k,...v] = c.split('='); return {name:k, value:v.join('=')}; }))` in browser console (F12) and share the result.

2. **Parse cookies** into Playwright format:

```
[
  { name: 'cookie_name', value: 'cookie_value', domain: '.example.com', path: '/' },
  ...
]
```

Use `.tapnow.ai` style domain for subdomains. For `app.tapnow.ai`, try both `app.tapnow.ai` and `.tapnow.ai` as domain.

3. **Extract page content**:

```bash
node -e "
const { chromium } = require('/opt/homebrew/lib/node_modules/playwright');
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  await context.addCookies(COOKIES_ARRAY);
  const page = await context.newPage();
  await page.goto('TARGET_URL', { timeout: 20000 });
  await page.waitForTimeout(5000);
  const text = await page.evaluate(() => document.querySelector('#root')?.innerText || document.body.innerText);
  console.log('LEN:', text.length);
  console.log(text.substring(0, 8000));
  await browser.close();
})().catch(e => console.error('ERROR:', e.message));
"
```

4. **If result is login page** (text contains "登录" or "Log in"), cookies did not carry auth. Try setting localStorage token if user provides Bearer JWT:

```js
await page.goto('https://example.com', { waitUntil: 'domcontentloaded' });
await page.evaluate((token) => {
  localStorage.setItem('token', token);
  sessionStorage.setItem('token', token);
}, USER_TOKEN);
await page.goto('TARGET_URL', { timeout: 20000 });
await page.waitForTimeout(5000);
```

5. **If SPA renders nothing** (empty text), page may need additional navigation or wait conditions:

```js
await page.goto('TARGET_URL', { waitUntil: 'networkidle', timeout: 20000 });
// Also try waiting for specific selectors
await page.waitForSelector('.main-content', { timeout: 10000 });
```

## Common Pitfalls

| Attempt | Problem | Solution |
|---------|---------|----------|
| web_search/web_fetch | JS-rendered, returns login page | Use Playwright + Cookie |
| Bearer Token in Header | Frontend reads Cookie/localStorage, not Header | Set localStorage first, then navigate |
| GA/Analytics cookies | `_ga`, `_fbp`, `_gcl_au` - tracking only, not auth | Need real session cookie |
| Cookie domain mismatch | `.example.com` vs `app.example.com` | Try both |

## Key Principles

- **Cookie = login state**. Send the full cookie JSON from browser console.
- **Bearer Token in Header often does NOT work** - most SPAs don't read Authorization header from page requests.
- **localStorage must be set BEFORE navigation** for many SPAs, or navigation will re-initialize and clear it.
- **Browser autocomplete cookies** work best via Playwright's `context.addCookies()`.

## Related

- See `references/js-sites.md` for site-specific patterns (if accumulated).
