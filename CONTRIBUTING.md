# Contributing

The first version is still being built. Comments on the [plan](docs/plan.md) and feature requests are welcome. Please comment on an issue before starting on it, because the next features are already being built.

## Code Style

- TypeScript strict mode. `npm run typecheck` must pass.
- Don't add a dependency-injection container.
- Prefer named functions and methods over inline arrow functions.
- Keep note matching and storage free of VS Code API calls so they can be unit tested.
- Use placeholders such as `OwnerA` instead of people's names in code, tests, and docs.

## Pull Requests

1. Fork the repo and create a branch from `main`.
2. Keep each PR to one change, and reference its issue.
3. Add a line to `CHANGELOG.md` under an "Unreleased" heading.
4. Make sure CI passes.

By contributing, you agree your contributions are licensed under the [MIT License](LICENSE).
