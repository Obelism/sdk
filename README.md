# Obelism SDKs

**Content, Improve and Numbers in your own site, for React, Vue, Next.js and Nuxt.**

[Website](https://www.obelism.studio/open-source) ·
[Content docs](https://content.obelism.studio/docs) ·
[Improve docs](https://improve.obelism.studio/docs) ·
[Numbers](https://numbers.obelism.studio)

<table>
<tr>
<td width="33%" valign="top"><a href="https://content.obelism.studio"><img src=".github/images/content.webp" alt="A shop page open in the visual editor of Content, with its blocks beside it."></a><br><b><a href="https://content.obelism.studio">Content</a></b><br>Pages and blocks from the CMS, editable on your own site.</td>
<td width="33%" valign="top"><a href="https://improve.obelism.studio"><img src=".github/images/improve.webp" alt="The result of an A/B test on a subscribe button in Improve."></a><br><b><a href="https://improve.obelism.studio">Improve</a></b><br>A/B tests and feature flags, on the server and in the browser.</td>
<td width="33%" valign="top"><a href="https://numbers.obelism.studio"><img src=".github/images/numbers.webp" alt="The visitors of a shop over 30 days in Numbers."></a><br><b><a href="https://numbers.obelism.studio">Numbers</a></b><br>Page views, events and clicks, as a module or one script tag.</td>
</tr>
</table>

```sh
npm install @obelism/content        # the CMS
npm install @obelism/improve-sdk    # A/B tests and feature flags
npm install @obelism/numbers-sdk    # page views and events
```

These are the official SDKs of [Obelism](https://www.obelism.studio). They share
one repository, so a change that crosses SDKs ships together.

## Packages

| Folder                   | npm                          |                                                                                                                                          |
| ------------------------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/numbers`       | `@obelism/numbers-sdk`       | Page views, events and clicks on tagged elements, as a module or one script tag                                                          |
| `packages/improve`       | `@obelism/improve-sdk`       | improve's server and client SDK; sends its events through the numbers SDK                                                                |
| `packages/improve-react` | `@obelism/improve-sdk-react` | improve's React provider and hooks                                                                                                       |
| `packages/improve-vue`   | `@obelism/improve-sdk-vue`   | improve's Vue and Nuxt provider and composables                                                                                          |
| `packages/improve-next`  | `@obelism/improve-sdk-next`  | improve's Next.js middleware                                                                                                             |
| `packages/improve-nuxt`  | `@obelism/improve-sdk-nuxt`  | improve's Nuxt server middleware                                                                                                         |
| `packages/content`       | `@obelism/content`           | The delivery API client, the visual editor bridge, rich text and image helpers, webhooks, the improve block helper and the `content` CLI |
| `packages/content-react` | `@obelism/content-react`     | Live preview hooks for the visual editor and `<RichText>`                                                                                |
| `packages/content-vue`   | `@obelism/content-vue`       | The same for Vue 3 and Nuxt: live preview composables and `<RichText>`                                                                   |

## Claude plugin

`plugin/` is the Obelism plugin for Claude: Content, improve and numbers as
MCP servers, with skills to import a Claude Design page into Content, connect
a site and A/B test a block. See [its README](plugin/README.md).

```
/plugin marketplace add Obelism/sdk
/plugin install obelism@obelism
```

## Examples

- `improve-html`: a static site with the improve JS SDK; [preview](https://html.improve.obelism.studio)
- `improve-hono`: a Hono app with the improve server SDK; [preview](https://hono.improve.obelism.studio)
- `improve-react`: a React app with the improve React SDK; [preview](https://react.improve.obelism.studio)
- `improve-nextjs`: a Next.js app with the improve Next.js and React SDK; [preview](https://nextjs.improve.obelism.studio)
- `improve-nextjs-rsc`: resolving the variant in a React Server Component; [preview](https://nextjs-rsc.improve.obelism.studio)
- `content-nextjs`: a Next.js site with the Content SDKs and live preview in the visual editor

## Development

```bash
npm install
npm run build
npm run lint
npm run test:ci
npm run changeset   # describe a change for the next release
```

## Releases

[Changesets](https://github.com/changesets/changesets). Every package has its
own version. A pull request that changes a package adds a changeset; on
`main` a "Version Packages" pull request collects them, and merging it
publishes to npm. A package that depends on another one here (improve on
numbers, improve-react on improve) gets a new version with it.
