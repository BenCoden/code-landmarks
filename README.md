# Code Notes & Map

Code Notes & Map is a VS Code extension that pins sticky notes to your code, shows the classes and methods in the open file as a map, and helps you review what changed in Git. You can also mark what matters with colors and highlights. It is all still there when you reopen the file, and none of it is stored in your source files.

![The side panel with the map, two sticky notes, and the changed files, next to code with colored methods and highlights](docs/images/overview-dark.png)

The same file in a light theme:

![The map, notes, and colored code in a light theme](docs/images/overview-light.png)

[Install from the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=bencoden.code-notes-map)

## Features

Click the Code Notes icon in the activity bar to open the map and your notes.

- **Map**: the types and members in the open file, nested the way the code is, with their parameters and types.
- **Regions**: in C#, members are grouped by the `#region` they are in. The button at the top of the map turns this off and on. Regions inside a method are not shown.
- **Comments**: in C#, hover over a member in the map to read its `///` documentation, and the first ten `//` and `/* */` comments inside it with their line numbers. A type shows only its own comments.
- **XML attributes**: in XML, each element shows its attributes, with `name`, `id`, and `key` first. Hover over a row to see all of them.
- **Comments on the map**: the comment of a member is on its row. In C# this is the `<summary>`. In XML it is the comment above an element or after it on the same line, and the `xs:documentation` text. Hover over a row to read all of it.
- **Jump**: click a member or a region to go to it.
- **Same name**: other files in the folder that share the name of the open file, such as `Order.xsd` and `Order.Designer.cs` for `Order.cs`, are listed at the top of the map. Click one to open it.
- **Follow the cursor**: the map selects the member you are in as you move.
- **Sort and filter**: sort by position, name, or kind from the **...** menu, or filter by part of a name or an XML attribute.
- **Colors**: right-click a member in the map, or in the editor, to give it a color. It shows on the map, behind the code, and in the scroll bar.
- **File and folder colors**: right-click one or more files or folders in the Explorer, or in Changes, and choose **Color File or Folder**. The color shows on the name in the Explorer, on the editor tab, and in Changes, also when the file has changes in Git. A folder's color is for the folder only. Colors follow files you rename or move in VS Code, but not ones moved outside it.
- **Highlights**: select code, right-click, and pick a color. To change or remove a highlight, right-click inside it.
- **Dimmed attributes**: in C#, attributes such as `[HttpGet]` are less prominent in the editor, so the member below them stands out. High contrast themes keep them as they are.
- **Brace labels**: in C#, the closing brace of a block with more than 20 lines shows what it ends, such as `class Orders` or `if (order is null)`. The label is not part of the file.
- **Comment marks**: in C#, `// # Pricing` is a heading that also shows on the map, and `// ---` draws a line across the editor. A comment that starts with `// !` is red, with `// ?` blue, and with `// *` green. `**bold**`, `*italic*`, and `~~strikethrough~~` work in `//` comments too.
- **Links in comments**: in C#, `[[Total]]` in a comment goes to that member with Ctrl+click (Cmd+click on a Mac). `[[#Pricing]]` goes to a heading, `[[OrderService.cs]]` to a file in the workspace, and `[[OrderService.cs#Total]]` to a member or heading in it. Suggestions come up after `[[`. Renaming a member doesn't change the links to it.
- **Sticky notes**: right-click in the editor and choose **Add Note**, or right-click a member in the map. A note can belong to a member, a line, a file, or the whole project.
- **Find notes**: **Here** shows the notes for the code at the cursor first. **All** lists every note, with search. Click a note's title to go to its code.
- **Changes**: the files changed in Git. Click one to open it, or click the diff button on its row to see what changed. The same button on a section of changed lines opens the diff there. New and deleted files have no diff button, because there is nothing to compare. A deleted file has a line through its name, and clicking it shows its old content. The branch button at the top switches between changes since the last commit and everything on your branch compared with the main branch. The button after that chooses another branch, see below. The next one switches between a list, sorted by file name, and folders. Files in the same folder that share a name, such as `Order.cs` and `Order.xsd`, are grouped. When nothing with that name is left in the folder, the group has a line through its name too. The last button opens folders, groups, and the changed lines under each file. Click it again to close them all.
- **Compare with another branch**: click **Choose Branch to Compare With...** at the top of Changes and pick a local or remote branch. The one with the newest commit is first. Then choose **Only for** the branch you are on, or **Always in this repository**. A choice for one branch comes before the one for always, and both come before the setting `codeNotesMap.mainBranch`. **Automatic** goes back to the default. When the branch is gone, the next choice or the automatic one is used, and Changes says so. With several repositories, each one has its own choice.
- **Revert changes**: click the arrow button on a file, group, folder, or section of changed lines in Changes. It goes back to what the list compares with. On a new file the button is **Remove**, which moves the file to the recycle bin, and on a deleted file it is **Recreate**. For files you are asked first. **Undo** in the message, or **Undo Last Revert** in the Command Palette, brings your changes back, also after a restart. Going back to the last commit takes back staged changes of these files too. Going back to a branch leaves commits and staged changes alone. Files with a merge conflict are left as they are. The last 10 reverts are kept in VS Code's storage on your machine.
- **Review changes**: check a file, or a folder, to mark it as reviewed. Open a file to review its changes one by one, or select changed lines in the editor or a diff, right-click, and choose **Mark Lines as Reviewed**. If the code changes again, only the changed lines lose their mark. Committing it keeps the marks. The filter button shows only what is not reviewed yet.
- **Deleted files**: **Hide Deleted Files** and **Show Only Deleted Files** are in the **...** menu of Changes. The button that appears at the top shows all of them again. The count of reviewed files still includes the ones not shown, and reverting or checking a folder leaves those alone.
- **Hide files**: hide files or folders you don't need to review with the button on their row. They stay hidden on every branch, even when they change again. The eye button at the top shows them again.

Changes, sorted by file name, with a new file, a deleted file, and one that is reviewed:

![The Changes section with checkboxes: Tax.cs is checked, OldTotals.cs is deleted and has a line through its name, and OrderService.cs is open with four changes of which one is reviewed](docs/images/changes.png)

Notes, colors, and highlights stay with their code as you edit. If the code of a note is deleted, the note is kept as Unattached, and **Attach Here** moves it to the cursor.

Notes, marks, hidden files, and the branches you chose are kept on your machine by VS Code, separately for each folder or workspace you open, and not in your source files. If you move or rename the folder itself, VS Code treats it as a new one and they don't come along.

To back up your notes, colors (of code, files, and folders), and highlights or move them to another machine, use **Export** and **Import** in the **...** menu of the Notes section. The file has no paths from your machine, only paths inside the repository. It does contain the text of your notes and the lines of code they belong to. What you reviewed and hid in Changes is not part of it.

The map uses the language extension you have installed for the file, such as [C#](https://marketplace.visualstudio.com/items?itemName=ms-dotnettools.csharp) for `.cs` files. XML files, such as `.xml`, `.xsd`, `.csproj`, and `.slnx`, need no extension. C# files with only top-level statements have no map, because the C# extension reports nothing for them.

There are no accounts, license keys, or telemetry.

## Questions

**How do I add notes to code without changing the file?**
Right-click in the editor and choose **Add Note**. The note is kept by VS Code on your computer, not in the file, and it stays with the code as you edit.

**How is the map different from the built-in Outline?**
The map also shows colors, notes, C# regions, and comments when you hover, and it is in one panel with your notes and Git changes.

**Which languages does the map support?**
XML, and any language with a VS Code extension that reports its symbols, such as C#. Comments are read in C# and XML. Regions, comment marks, links in comments, dimmed attributes, and brace labels are for C# only.

**Can I share my notes with someone else?**
Not automatically. You can export them to a file, and import that file on another computer.

**Is it free, and does it send my code anywhere?**
It is free and open source. It makes no network requests, and there is no account and no telemetry.

## Settings

| Setting | Default | Purpose |
|---|---|---|
| `codeNotesMap.sortBy` | `position` | Order of the map: `position`, `name`, or `kind` |
| `codeNotesMap.groupByRegion` | `true` | Group members by their `#region` (C# only) |
| `codeNotesMap.showCommentsOnRows` | `true` | Show the comment of a member after its name in the map (C# and XML) |
| `codeNotesMap.showInlineComments` | `true` | Show the `//` and `/* */` comments of a member when you hover over it in the map (C# only) |
| `codeNotesMap.dimAttributes` | `true` | Make attributes less prominent in the editor (C# only) |
| `codeNotesMap.labelBlocksLongerThan` | `20` | Show what a closing brace belongs to when there are more lines than this between the braces (C# only). `0` shows no labels |
| `codeNotesMap.commentHeadings` | `true` | Show `// # Pricing` in bold, and on the map (C# only) |
| `codeNotesMap.commentSeparators` | `true` | Draw a line across the editor at `// ---` (C# only) |
| `codeNotesMap.commentColors` | `true` | Color comments that start with `// !`, `// ?`, or `// *` (C# only) |
| `codeNotesMap.commentEmphasis` | `true` | Show bold, italic, and strikethrough text in `//` comments (C# only) |
| `codeNotesMap.commentLinks` | `true` | Make links such as `[[Total]]` in comments work (C# only) |
| `codeNotesMap.followCursor` | `true` | Select the member under the cursor in the map |
| `codeNotesMap.compareWith` | `lastCommit` | What the Changes section compares with: `lastCommit` or `mainBranch` |
| `codeNotesMap.changesLayout` | `list` | How the Changes section shows files: `list` or `folders` |
| `codeNotesMap.mainBranch` | empty | The branch to compare with, such as `origin/develop`. When empty, it is found automatically |

To change a color, set it under `workbench.colorCustomizations`, for example `"codeNotesMap.yellow": "#ffcc00"`. The others are `codeNotesMap.green`, `codeNotesMap.cyan`, `codeNotesMap.pink`, `codeNotesMap.purple`, and for comment marks `codeNotesMap.comment.heading`, `codeNotesMap.comment.separator`, `codeNotesMap.comment.red`, `codeNotesMap.comment.blue`, and `codeNotesMap.comment.green`.

To use a color without the menu, pass its name in a keyboard shortcut. `none` removes it.

```json
{ "key": "ctrl+alt+h", "command": "codeNotesMap.highlight", "args": "yellow" },
{ "key": "ctrl+alt+c", "command": "codeNotesMap.colorMemberAtCursor", "args": "green" }
```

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
