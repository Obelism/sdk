# Obelism SDKs

The official SDKs of [Obelism](https://www.obelism.studio): improve (A/B tests
and feature flags), Content (the headless CMS) and numbers (the events every
product shares). One repository, so a change that crosses SDKs ships together.

## Packages

| Folder                    | npm                          |                                                                                                                                          |
| ------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/numbers`        | `@obelism/numbers-sdk`       | Page views, events and clicks on tagged elements, as a module or one script tag                                                          |
| `packages/improve`        | `@obelism/improve-sdk`       | improve's server and client SDK; sends its events through the numbers SDK                                                                |
| `packages/improve-react`  | `@obelism/improve-sdk-react` | improve's React provider and hooks                                                                                                       |
| `packages/improve-vue`    | `@obelism/improve-sdk-vue`   | improve's Vue and Nuxt provider and composables                                                                                          |
| `packages/improve-next`   | `@obelism/improve-sdk-next`  | improve's Next.js middleware                                                                                                             |
| `packages/improve-nuxt`   | `@obelism/improve-sdk-nuxt`  | improve's Nuxt server middleware                                                                                                         |
| `packages/content`        | `@obelism/content`           | The delivery API client, the visual editor bridge, rich text and image helpers, webhooks, the improve block helper and the `content` CLI |
| `packages/content-react`  | `@obelism/content-react`     | Live preview hooks for the visual editor and `<RichText>`                                                                                |
| `packages/content-vue`    | `@obelism/content-vue`       | The same for Vue 3 and Nuxt: live preview composables and `<RichText>`                                                                   |
| `packages/content-plugin` | `@obelism/content-plugin`    | Content plugins: a field's input or a dashboard page in a frame, and verifying their context tokens                                      |

## Claude plugin

`plugin/` is the Obelism plugin for Claude: Content, improve, numbers and
media through one MCP server, with skills to import a Claude Design page into
Content, connect a site and A/B test a block. See [its README](plugin/README.md).

```
/plugin marketplace add Obelism/sdk
/plugin install obelism@obelism
```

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
numbers, improve-react on improve) gets a new version with it only when the new
one falls outside the version range it asks for.

## Quick links

- [improve docs](https://improve.obelism.studio/docs)
- [Content docs](https://content.obelism.studio/docs)
- [numbers](https://numbers.obelism.studio)
