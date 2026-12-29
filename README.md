# Code Notes & Map

A code map with sticky notes for VS Code. See the classes and methods in a file, jump to them, color the important ones, and pin notes to your code.

**Status: in development.** The code map works; colors, highlights, and notes come next. There is nothing to install from the Marketplace yet. The design is in [docs/plan.md](https://github.com/BenCoden/code-notes-map/blob/main/docs/plan.md).

## Planned Features

- **Map**: a side panel with the classes, methods, and properties in the open file. Click one to jump to it.
- **Sticky notes**: pin a note to a member, a line, a file, or the whole project. Notes sit under the map and never change your source files.
- **Colors**: give a member a color and see it on the map and in the editor.
- **Highlights**: mark code in yellow, green, or cyan, and find it still marked when you reopen the file.

Everything stays on your machine. There are no accounts, license keys, or telemetry.

## Settings

| Setting | Default | Purpose |
|---|---|---|
| `codeNotesMap.sortBy` | `position` | Order of the map: `position`, `name`, or `kind` |
| `codeNotesMap.followCursor` | `true` | Select the member under the cursor in the map |

## Roadmap

See [ROADMAP.md](https://github.com/BenCoden/code-notes-map/blob/main/ROADMAP.md) for what comes in each release.

## Development

Requires Node 22 and VS Code 1.95 or later.

```
npm install
npm run typecheck
npm run test:unit
npm run test:integration
npm run build
npm run package
```

See [docs/publishing.md](https://github.com/BenCoden/code-notes-map/blob/main/docs/publishing.md) for releases.

## Support

Code Notes & Map is free and open source. If you'd like to support it, you can [buy me a coffee](https://buymeacoffee.com/bencoden) or [sponsor me on GitHub](https://github.com/sponsors/BenCoden).

## License

MIT
