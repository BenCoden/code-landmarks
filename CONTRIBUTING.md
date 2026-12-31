# Contributing

The first version is still being built. Comments on the [plan](docs/plan.md) and feature requests are welcome. Please comment on an issue before starting on it, because the next features are already being built.

## Code Style

- TypeScript strict mode. `npm run typecheck` must pass.
- Don't add a dependency-injection container.
- Prefer named functions and methods over inline arrow functions.
- Keep note matching and storage free of VS Code API calls so they can be unit tested.
- Use placeholders such as `OwnerA` instead of people's names in code, tests, and docs.

## Reading Comments in Another Language

The map shows comments for C# and XML. To add a language:

1. Write a file such as `src/pythonComments.ts` with a function that takes the text of the file and its symbols, and sets `comment` on each symbol that has one. Read the text once for all symbols, because it runs after every edit. `addXmlComments` in `src/xmlReader.ts` is an example.
2. Add it to `ROW_READERS` in `src/comments.ts` under the VS Code language id.
3. Add unit tests, with code that is still being typed, and add the language to the README.

The row shortens the comment, and the pop-up shows all of it. To show more there than the row has, as C# does, add a function to `READERS` in the same file too.

## Pull Requests

1. Fork the repo and create a branch from `main`.
2. Keep each PR to one change, and reference its issue.
3. Add a line to `CHANGELOG.md` under an "Unreleased" heading.
4. Make sure CI passes.

By contributing, you agree your contributions are licensed under the [MIT License](LICENSE).
