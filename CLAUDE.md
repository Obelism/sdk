# CLAUDE.md

Obelism's public SDKs in one repository (`Obelism/sdk`): improve, Content and
numbers. It replaced `Obelism/improve-sdk`, `Obelism/content-sdk` and
`Obelism/numbers-sdk`, whose histories it holds (`git log --follow` works
across the move). The products are in `../obelism` (`apps/improve`,
`apps/content`, `apps/numbers`); their APIs are what these packages call.

## Commands

```bash
npm install            # at the root only: one package-lock.json
npm run build          # turbo, every package
npm run lint           # oxlint + tsc --noEmit
npm run test:ci        # vitest, once
npm run size           # the script-tag build's size budget
npm run format         # Prettier
npm run changeset      # before a release

npx turbo run build lint test:ci --filter=@obelism/improve-sdk...   # one package and what depends on it
```

## Layout

- `packages/numbers` → `@obelism/numbers-sdk`
- `packages/improve` → `@obelism/improve-sdk`, `packages/improve-react` →
  `@obelism/improve-sdk-react`, `packages/improve-vue` →
  `@obelism/improve-sdk-vue`, `packages/improve-next` →
  `@obelism/improve-sdk-next`, `packages/improve-nuxt` →
  `@obelism/improve-sdk-nuxt`
- `packages/content` → `@obelism/content`, `packages/content-react` →
  `@obelism/content-react`, `packages/content-vue` → `@obelism/content-vue`,
  `packages/content-plugin` → `@obelism/content-plugin`
- `plugin/` → the Obelism Claude plugin (www's docs/adr/0011 in
  `../obelism`): one MCP server, `obelism`, with every product's tools
  (`plugin/.mcp.json`), and skills for the jobs that span them
  (`plugin/skills/*/SKILL.md`). Listed by `.claude-plugin/marketplace.json`
  at the root, so `/plugin marketplace add Obelism/sdk` installs it. Not an
  npm package and not in changesets: bump `version` in
  `plugin/.claude-plugin/plugin.json` and the marketplace entry together
  (`claude plugin validate .` checks both), and name only tools the server
  has.
- `packages/typescript-config` (private): `base.json` and
  `react-library.json`, strict (`noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`), for every package. Public option
  types say `| undefined` on optional fields, so callers on
  `exactOptionalPropertyTypes` can pass one through
- Examples live in their own repository, `Obelism/examples` (`../examples`):
  `oxygen-store`. They install the published packages, so a change here reaches
  an example after a release.

Packages depend on each other through the workspace: improve on numbers,
improve-react, improve-vue, improve-next and improve-nuxt on improve,
content-react, content-vue and content-plugin on Content. Never pin one to a
version that isn't in the repository; changesets updates the ranges when it
versions.

## numbers (`packages/numbers`)

The browser client of Obelism numbers (`../obelism/apps/numbers`, whose
`POST /api/log` is the contract, `src/server/ingest.ts` there).

- `createNumbers()` (`client.ts`): `track`, `pageView`, `expose` (improve's
  test and flag assignments), `autoTrack` (page views on history changes,
  `click` events for `data-numbers-id`), `visitor`, `setDevice`,
  `setEndpoint`. Safe to create on the server: outside the browser every call
  returns `null`.
- The visitor (`visitor.ts`) is the `obelism_visitor_id` cookie, which improve
  takes from here (with its id format). The old `visitorId` cookie is still
  read as a fallback, and written too, for a deprecation window.
- Link rules (`links.ts`): `classifyLink`, `isOutbound`, `isDownload`, the
  `outbound_click` / `file_download` decisions `autoTrack` makes, exported for
  sites that send events from their own pipeline
- Device categories (`device.ts`) are improve's audience values, worked out
  without a parser; improve passes its ua-parser-js result instead.
- Limits (`constants.ts`) follow numbers' `ingest.ts`: 256-character fields,
  8-character currency, 1024-character paths, 8 KB bodies.
- Also built as one script tag, `dist/script.global.js` (`src/scriptEntry.ts`
  → `script.ts`, `rollup.script.config.mjs`): numbers serves it as its
  `public/script.js` (`npm run script:update` there after a release).

## improve (`packages/improve`, `improve-react`, `improve-vue`, `improve-next`, `improve-nuxt`)

### SDK Design Pattern

- `BaseImproveSDK` is the shared base class (config fetching, environment handling)
- `ImproveServerSDK` and `ImproveClientSDK` extend it for their respective runtimes
- React SDK uses a factory function (`generateImproveProvider`) that creates a Context + hooks bundle
- Vue SDK uses the same factory: a provider component plus composables (computed refs), with an injection key per call
- Next.js SDK generates middleware that handles bot detection, route matching, cookie management, and URL rewriting
- Nuxt SDK generates a Nitro server middleware (h3 v1, what Nuxt 3 and 4 run) with the same bot detection, route matching and cookies, but no rewrite: Nuxt hydrates the browser's route, so the variant goes on `event.context.improve` and the page renders it. `matchesRoute` and `extendedBotCheck` are copies of improve-next's; change both

### Host tokens (`./oidc`)

`token` in `ImproveServerSDK` (and Content's `ContentClient`) is a
`TokenSource` (`src/tokenSource.ts`): a string or a function giving one per
request. `./oidc` has `vercelOidc()` (`@vercel/oidc`, an optional peer
dependency, so only that entry imports it) and `githubOidc()` (the Actions
token endpoint), for a deployment a space trusts (Obelism's www
docs/adr/0014). Each package has its own copy with its own default
audience; keep them in step. The main entries must never import `./oidc`.

### Backend API (https://improve.obelism.studio)

The SDK uses two endpoints (see `packages/improve/src/config/urls.ts`):

- **Datafile/Config** `GET /config` — fetches the organization's configuration (tests, flags, audiences) for an environment. Server SDK authenticates with a `token`; client SDK uses `organizationId` + `environment`.
- **Analytics** — events (e.g. page_view, conversion) and exposures go to Obelism numbers (`POST https://numbers.obelism.studio/api/log`) through the numbers SDK; only a custom `baseUrl` sends them to its own `/api/log`. The client SDK's `postAnalytic()` sends them; `setAnalyticsUrls()` can redirect to a proxy to avoid ad blockers.

### Domain Concepts

- **Tests** — A/B or multi-variant experiments with an allocation % (traffic exposed), split ratios per variant, audience targeting, and linked analytic events (start/metrics/conversion).
- **Feature Flags** — on/off or multi-value toggles with audience-based splits. Unlike tests, flags are for gradual rollouts with instant rollback.
- **Audiences** — visitor segments based on device, OS, browser, or pointer type. The SDK matches visitors via user-agent parsing.
- **Visitors** — identified by a generated ID stored in a cookie. Server SDK caches assignments in memory; client SDK caches in cookies (1-month TTL).
- **Analytics/Events** — conversion tracking events posted to the API, tied to test slugs. Conversion rate = visitors reaching the goal / total visitors.
- **Environments** — `develop`, `staging`, `production`. Each has its own config from the API.

## Content (`packages/content`, `content-react`, `content-vue`)

- `packages/content` → `@obelism/content`
  - `.`: `ContentClient` (delivery API `/api/delivery/v1`; after the API's
    308 it asks the token's scoped path, `/{space}/{environment}/…`, for
    everything but drafts, which is what Content's Delivery API requests
    meter counts), `readPreviewParams`
    (the visual editor's parameters, `cms_token` among them: the token sites
    read drafts with, never `cms_preview` alone),
    `editable`, rich text and image helpers, types
  - `./bridge`: `getContentBridge()`, plus prompt editing
    (`bridge.prompt()`, and the prompt box in `bridge/promptBox.ts`, plain
    DOM in a shadow root, exported as `mountPromptBox`). Also built as one
    script tag, `dist/bridge.global.js` (`src/bridgeScript.ts` →
    `bridge/script.ts`, `rollup.bridge.config.mjs`): the CMS serves it as its
    `public/bridge.js` (`npm run bridge:update` there after a release). The
    postMessage protocol must stay in step with
    `src/scopes/visualEditor/VisualEditor.tsx` in the CMS; the prompt
    itself runs in the CMS (`src/server/content/promptEdit.ts`,
    docs/adr/0008 there). The click-rate labels (`bridge/statsOverlay.ts`,
    also plain DOM in a shadow root) show the editor's `stats` message —
    rates from Obelism numbers per block uid and per part of one
    (`{uid}:{part}`, a block's buttons), and its "Show click rates"
    switch (`visible`) — and are in the state as `stats` / `statsVisible`
  - `./site`: `createSiteEditing` (the `/cms/*` handler: login, callback,
    logout and the bridge's `/cms/api/…`, forwarded with the site token in
    an httpOnly cookie) and `readSiteToken`; editing on the site outside the
    visual editor (the CMS's content/docs/guides/site-editing.mdx, docs/adr/0010). The
    browser half is `bridge/siteBridge.ts`, which `getContentBridge` starts
    when the editing cookie is set; the prompt box's Form mode is the CMS's
    entry form in an iframe (`bridge.openForm`, `bridge/formFrame.ts`, a
    one-time URL from `/cms/api/form`; its postMessage protocol must stay in
    step with the CMS's `/site/form` page). The variant tab opened in the
    form shows on the page while it is open (`bridge/variants.ts`), never
    saved
  - `./prompt`: `createPromptHandler` / `verifyPromptRequest`, for a
    customer's own model behind the space's prompt endpoint
  - `./webhooks`: `verifyWebhook` / `createWebhookHandler` and the
    `WebhookEvent` union, typed after the CMS's `payloadFor` callers
    (`src/server/content/webhooks.ts` there). The Standard Webhooks check is
    shared with `./prompt` (`standardWebhooks.ts`)
  - bin `content`: `content init` (`cli/init.ts`: pulls the model, writes
    an example per content type from it, `cli/examples.ts`, plus the
    improve block while the organization has improve on, from the
    management API's `/improve`; installs the SDK; `.env.example`) and
    `content model pull|plan|apply` (management API), moved from the CMS's
    `cli/`, and `content types` (`cli/typegen.ts`: content-types.ts, a type
    per content type, from the model). The CMS's `getProjectSetup` MCP tool tells agents to run `init`
  - On a site signed in to edit, `getContentBridge` mounts the on-site
    editor (`bridge/siteEditor.ts`, `mountSiteEditor`) instead of the prompt
    box: a panel docked beside the site (Edit fields = the form frame; Ask,
    answers previewed until kept, only without the form; a Click rates toggle
    in the head, `showAllStats`, for every rate on the page rather than the
    selected blocks'), block names drawn on the page, a launcher.
    The prompt box stays for the visual editor and Content's canvas. What
    both share is in `bridge/labels.ts` (`SharedLabels`, then
    `PromptLabels` / `SiteEditorLabels`), `dom.ts` (icons, marks),
    `pagesPicker.ts`, `formSlot.ts` and `siteActions.ts`: fix it there
  - On the site the bridge also edits JSON (`bridge.view()` /
    `applyJson()`, the CMS's `/api/site/v1/entries/{id}/view|apply`) and
    lists the pages (`bridge.pages()` / `openPage()`, `GET pages`)
  - `pickImproveVariant` / `isImproveBlock` (`improve.ts`): the built-in
    `_improve` block (the CMS's docs/adr/0012)
- `packages/content-react` → `@obelism/content-react`: `ContentBridge`,
  `useLiveEntry`, `useContentBridge`, `useContentBridgeEvent`,
  `useContentPrompt` (the only
  `'use client'` module) and `RichText` (server-safe)
- `packages/content-vue` → `@obelism/content-vue`: the same for Vue 3 and
  Nuxt, as composables returning computed refs and render-function
  components (no SFCs, so bunchee builds it). Keep it in step with
  content-react: a feature added to one goes to both

## Build

bunchee 7 (dual ESM/CJS + .d.ts). TypeScript 7 has no JS compiler API, so
bunchee uses `@typescript/typescript6` for declarations. Shared code between
entries lands in a hashed chunk; a type that crosses entries needs a public
name (improve's `BaseImproveSDK` is exported from `./types` for that).
numbers and Content also build one script tag each with Rollup.

## Code Style

Prettier: single quotes, tabs, no semicolons, trailing commas. oxlint. Strict
TypeScript everywhere.

## Versioning & Publishing

Changesets, one version per package. Push to `main` opens or updates the
"Version Packages" pull request; merging it publishes to npm with trusted
publishing (`.github/workflows/publish-npm.yml`, no token): every package
lists `Obelism/sdk` and that workflow as its trusted publisher on npmjs.com.
