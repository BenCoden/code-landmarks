# Code Notes & Map

See the classes and methods in the open file in a side panel, and jump to any of them. Sticky notes, colors, and highlights are coming next.

[Install from the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=bencoden.code-notes-map)

## Features

Click the Code Notes icon in the activity bar to open the map.

- **Map**: the types and members in the open file, nested the way the code is, with their parameters and types.
- **Jump**: click a member to go to it.
- **Follow the cursor**: the map selects the member you are in as you move.
- **Sort and filter**: sort by position, name, or kind from the **...** menu, or filter by part of a name.

The map uses the language extension you have installed for the file, such as [C#](https://marketplace.visualstudio.com/items?itemName=ms-dotnettools.csharp) for `.cs` files. C# files with only top-level statements have no map, because the C# extension reports nothing for them.

## Coming Next

- **Colors**: give a member a color and see it on the map and in the editor.
- **Highlights**: mark code in yellow, green, or cyan, and find it still marked when you reopen the file.
- **Sticky notes**: pin a note to a member, a line, a file, or the whole project, without changing your source files.

There are no accounts, license keys, or telemetry.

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
