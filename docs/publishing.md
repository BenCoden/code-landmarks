# Publishing to the VS Code Marketplace

Status: not published yet. The first release will be 0.1.0. Its address will be https://marketplace.visualstudio.com/items?itemName=bencoden.code-notes-map.

An extension name can't be changed or reused after it is published and removed, so confirm the name before 0.1.0.

## 1. Test Locally

1. Download the `code-notes-map-vsix` artifact from the latest CI run and unzip it.
2. Run `code --install-extension code-notes-map.vsix`.
3. Check each feature listed in the changelog for the release.

## 2. Trusted Publishing Policy

On the `bencoden` publisher, open Trusted Publishing, expand Create, and enter:

| Field | Value |
|---|---|
| Policy name | `Code Notes & Map publish` |
| Repository owner | `BenCoden` |
| Repository | `code-notes-map` |
| Workflow | `publish.yml` |
| Environment | leave empty |

The policy is tied to the repository's ID. If the repository is ever deleted and recreated, create the policy again.

## 3. Publish

1. Set the version in `package.json` and update `CHANGELOG.md`.
2. Go to GitHub > Actions > Publish > Run workflow. Leave "Publish as a pre-release" checked until 1.0.

The workflow refuses to publish version 0.0.x, which is the empty scaffold.

Reference: https://code.visualstudio.com/api/working-with-extensions/publishing-extension
