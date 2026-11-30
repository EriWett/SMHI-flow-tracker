# SMHI Flow Tracker Deployment

This project is prepared for Cloudflare Workers with static assets:

- `public/index.html` is the browser app.
- `worker.mjs` handles `/api/search` and `/api/station/:id`.
- Favorites are stored in each visitor's browser with `localStorage`.
- SMHI responses are lightly cached in the Worker Cache API.
- `server.mjs` remains as a local fallback dev server.

## Local Cloudflare Preview

```sh
npm install
npm run dev
```

Wrangler will serve the static app and run the Worker locally.

## Deploy

```sh
npm run deploy
```

By default, `wrangler.toml` deploys to a `workers.dev` URL with:

```toml
[assets]
directory = "./public"
binding = "ASSETS"
run_worker_first = ["/api/*"]
```

Static asset requests are served directly by Cloudflare, while `/api/*`
requests run through the Worker proxy/cache layer.
## Local checks and preferred flow

Run `npm run check` and `npm test` (Node.js 24). The test suite uses synthetic station data without calling SMHI or writing favorites.

Preferred limits are inclusive. An empty field leaves that side unbounded and zero is a valid limit and flow. A reversed range needs correction before it can classify flow. Status uses a nearby observation up to 48 hours old, then the Hydronu forecast point closest to the current time on the browser's local day, then model history. An older fallback is shown with its source and timestamp and cannot receive an in-range badge. The favorites and station cards identify the SMHI gauge and show its straight-line distance from the selected Hydronu point. The distance is shown for context at every distance and does not affect the selection.

## Proposed Content Security Policy

Stage a `Content-Security-Policy-Report-Only` response header on the static asset routes using Cloudflare Workers' `public/_headers` support. Test the public HTML, station search, graph, favorites and the external SMHI link before enforcing. The public HTML returned HTTP 200 without a CSP or Report-Only header when checked on 30 November 2026. A local Edge smoke test exercised the policy below with synthetic station and search data.

The policy can use the following directives:

```text
default-src 'none'; script-src 'sha256-<redirect-script>' 'sha256-<app-script>'; style-src 'sha256-<stylesheet>'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
```

Generate each of the three hashes from the corresponding inline block in the release HTML. Hash the exact text between the tags as UTF-8 after HTML newline normalization (CRLF and CR become LF). Recompute after changing a block. Scripts and styles need no broad inline permission. Chart colors and tooltip positions use individual DOM style properties. The page uses same-origin `/api/*`; the Worker makes the Hydronu and hydroobs requests server-side, so their hosts are not needed in `connect-src`. The external SMHI link opens as a navigation.
