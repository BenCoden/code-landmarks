# Plan

Status: the map, colors, highlights, and notes are released. Next is 1.0.

## Goal

Make a long source file easy to find your way around, and keep what you learned about it.

- See the structure of the file at a glance.
- Jump to any member with one click.
- Pin a note where it belongs, instead of losing it in a separate document.
- Mark the members that matter with a color.

C# is tested first. Other languages work when their VS Code extension reports document symbols.

## The Panel

The extension gets one icon in the activity bar, labeled Code Notes. The panel has three sections.

![Mockup of the panel](mockup.png)

- **Map** (top): classes, methods, properties, and fields in the open file, nested the way the code is. C# members are grouped by region, and XML elements show their attributes.
- **Notes** (middle): sticky notes for the member under the cursor, the open file, and the project.
- **Changes** (bottom): files changed in Git, to go through and mark as reviewed, by file or by line. The mockup is from before this was added.

Each section can be resized or collapsed. The panel can be dragged to the right side of the window.

## Features

### Map

- Rows show the member's icon, name, and parameters.
- Clicking a row moves the cursor to that member.
- The row for the member under the cursor is selected as you move. This can be turned off.
- Sort by position in the file, name, or kind.
- Filter by typing part of a name.
- The map shows what the language extension reports. For C#, that leaves out functions in a file with top-level statements.

### Sticky Notes

- A note belongs to one of three places: a **member or line**, a **file**, or the **project**.
- Notes are colored cards you can edit in the panel. Changes save as you type.
- A member or line with a note gets a small marker in the editor margin and on its map row. Hovering over the line shows the note.
- A list shows every note in the project, with search.
- Notes never change your source files.

### Colors and Highlights

- Give a member a color. It shows on the map icon, behind the member in the editor, and in the scroll bar.
- Highlight any selected code in yellow, green, cyan, pink, or purple.
- Both are still there when you reopen the file.

## How It Works

| Part | Approach |
|---|---|
| Map data | VS Code's document symbol provider, so no language parser is bundled |
| Map section | Native tree view |
| Notes section | Webview, because tree rows can't show multi-line colored cards |
| Changes section | The API of the Git extension that comes with VS Code, and its diff editor |
| Editor colors, margin icons | Text editor decorations |
| Export and import | One JSON file with paths relative to the repository |
| Storage | VS Code's own storage for the workspace, on your machine |

### Keeping Notes in Place

Each note on a member or line stores the member's full name, the line number, and the text of the line and its neighbors.

1. While the file is open, note positions move with your edits.
2. When a file is reopened, the note is matched by line text and its neighbors, and by member name when no other member has the same name.
3. If neither matches, the note is kept and listed as **Unattached**. It can be attached again or deleted.

A note is never deleted or moved to a different member by a guess.

### Privacy

No account, no network calls, and no telemetry.

## Limits in VS Code

- Map rows can have a colored icon, but not a colored background.
- Files in the Explorer can have colored text and a badge, but not a colored background.
- Extensions can't color document tabs or change the font size of individual comments.

## Out of Scope

- License keys, accounts, or paid features.
- Cloud sync.
- Comment styling, spell checking, snippets, and clipboard history. VS Code or other extensions already cover these.

## Decisions to Confirm

| Question | Planned answer |
|---|---|
| Where are notes stored? | On your machine only. Sharing them through a file in the repository comes later. |
| Which notes show first? | Notes for the current member, then the file, then the project. |
| When is each part released? | Each part is published as a pre-release when it is done: the map, then colors and highlights, then notes. |

## Releases

See the [roadmap](../ROADMAP.md). Each release is a pre-release until 1.0.
