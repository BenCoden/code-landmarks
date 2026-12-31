# Changelog

## 0.25.1
- **Choose Branch to Compare With...** is in the right-click menu of every row in Changes and in the **...** menu of the section. It has no button at the top anymore. With several repositories, right-clicking a row uses the repository of that row.

## 0.25.0
- **Choose Branch to Compare With...** in the Changes section: compare with any local or remote branch instead of the main branch that is found automatically. Choose **Only for** the branch you are on, or **Always in this repository**.
- The section shows the branch and whether it is for always. **Automatic** goes back to the default. When the chosen branch is gone, the next choice or the automatic one is used, and the section says so.
- With several repositories, each one has its own choice. The choices are kept by VS Code on your computer, not in the repository.

## 0.24.0
- Link from a comment in C# to another place in the code. Type `[[` to get suggestions, and Ctrl+click the link to go there.
  - `[[Total]]` or `[[OrderService.Total]]` goes to a member in the same file, and `[[#Pricing]]` to a `// # Pricing` heading.
  - `[[OrderService.cs]]` goes to a file in the workspace, and `[[OrderService.cs#Total]]` to a member or heading in it.
  - When more than one place fits, you choose from a list.
- New setting `codeNotesMap.commentLinks` to turn links off.

## 0.23.0
- Marks in `//` comments of C# make them easier to read. Put a space after the slashes:
  - `// # Pricing` is a heading. It is bold, and it is on the map, where a click goes to it.
  - `// ---` draws a line across the editor.
  - `// !` makes a comment red, `// ?` blue, and `// *` green.
  - `**bold**`, `*italic*`, and `~~strikethrough~~` look that way.
- Each part has its own setting: `codeNotesMap.commentHeadings`, `commentSeparators`, `commentColors`, and `commentEmphasis`. The colors can be changed with `workbench.colorCustomizations`.

## 0.22.0
- When other files in the folder share the name of the open file, such as `Order.xsd` and `Order.Designer.cs` for `Order.cs`, **Same Name** at the top of the map lists them. Click one to open it. The list changes as files are added, renamed, or deleted.

## 0.21.0
- Comments in the code show on the map, after the name of the member. In C# this is the `<summary>`. In XML files, such as `.xsd`, `.csproj`, `.slnx`, and `.xml`, it is the `<!-- -->` comment above an element or after it on the same line, and the `xs:documentation` text. Long comments are shortened. Hover over the row for the whole comment.
- New setting `codeNotesMap.showCommentsOnRows` to leave them out.
- The map works for XML files without an XML extension. If you have one, the map still uses it.

## 0.20.0
- The closing brace of a long C# block shows what it belongs to, such as `class Orders`, `Submit`, or `if (order is null)`. It is only shown in the editor and isn't added to the file. Blocks with more than 20 lines get a label. Change that number with the setting `codeNotesMap.labelBlocksLongerThan`; 0 turns labels off.

## 0.19.0
- C# attributes such as `[HttpGet]` are dimmed in the editor, so the member they belong to is easier to spot. Turn it off with the setting `codeNotesMap.dimAttributes`.

## 0.18.1
- The README has new pictures and answers to common questions. Nothing changed in the extension itself.

## 0.18.0
- **Hide Deleted Files** and **Show Only Deleted Files** in the **...** menu of Changes. While one is on, a button at the top turns it off, and the line above the list says what isn't shown. Your choice is remembered for each workspace.
- Reverting or checking a folder or group leaves files that aren't shown alone. The count of reviewed files still includes them.
- The list in Changes is sorted by file name across all folders, and then by folder. Before, it was sorted by folder first. Folders keep their order.

## 0.17.0
- Hover over a C# member in the map to read its comments: the `///` documentation as readable text, and below it the `//` and `/* */` comments inside the member with their line numbers. A type shows only its own comments, not those of its members.
- New setting `codeNotesMap.showInlineComments` to leave out the `//` and `/* */` comments.

## 0.16.3
- The revert button says what it does. On a new file it is **Remove**, with a trash can, and on a deleted file it is **Recreate**. The question and the message after it use the same word.

## 0.16.2
- New and deleted files no longer have the **Open Diff** button, because there is nothing to compare. Clicking a deleted file still shows its old content.

## 0.16.1
- The revert button only says **Revert**. The question before reverting files still says what they go back to.

## 0.16.0
- Revert changes from the Changes section, with the button on a row or its right-click menu: a file, a group, a folder, several selected rows, or one section of changed lines.
- Changes go back to what the list compares with, the last commit or the main branch. The question before it says which one, and what happens to each file. New files move to the recycle bin.
- One section goes back right away, and Ctrl+Z brings it back. After reverting files, **Undo** in the message or **Undo Last Revert** in the Command Palette brings everything back, including unsaved edits and staged changes.
- **Open Diff** is on each section of changed lines too, and opens the diff at that section.

## 0.15.0
- A button at the top of the Changes section opens everything: folders, groups, and the changed lines under each file. Click it again to close everything.
- A group of files with the same name has a line through its name when all of them are deleted. There is no line while a hidden or unchanged file with that name is left in the folder.

## 0.14.0
- Color files and folders. Right-click one or more of them in the Explorer or in the Changes section and choose **Color File or Folder**. The color shows on the name in the Explorer, on the editor tab, and in Changes.
- A changed file with a color shows your color in place of the one from Git. The letter from Git, such as M, stays.
- A folder's color is for the folder only, not for what is in it. Colors follow files and folders you rename or move in VS Code, and are part of Export and Import.

## 0.13.0
- Deleted files have a line through their name in the Changes section.

## 0.12.2
- Added screenshots to the README, in a dark and a light theme.

## 0.12.1
- Fixed the line of a highlight hiding underscores, as in `_store`. The line is now above the text.

## 0.12.0
- Faster on very large files. Moving the cursor and typing in files of 5,000 lines and more take a fraction of the work they did.
- Code under a highlight is easier to read, above all in dark themes. The fill is lighter, with a line in the full color under the text.
- The Notes section works fully with the keyboard: arrow keys switch between Here and All, Escape closes the colors, and deleting a note moves to the next one.
- Screen readers now say the kind, line, color, and number of notes of a map row, and which note you are on.
- Notes keep their color with Windows contrast themes.

## 0.11.0
- Export notes, colors, and highlights to a file, and import them on another machine. Both are in the **...** menu of the Notes section. An import adds to what you have, and asks before it replaces anything.
- Fixed colors and notes moving to another item with the same name, such as an XML element, when theirs was deleted or when the file changed while it was closed. If their item can't be found, a color is hidden and a note is listed as Unattached.

## 0.10.0
- Review a file part by part. Open a file in the Changes section to see its changed lines, each with a checkbox. Click them to go to the code.
- Select changed lines in the editor or in a diff, right-click, and choose **Mark Lines as Reviewed** or **Mark Lines as Not Reviewed**. Reviewed lines have a check in the margin.
- When a reviewed file changes again, only the changed lines lose their mark. The file shows how far along it is, such as "2 of 5".
- Files you already marked as reviewed keep their mark.

## 0.9.0
- The map shows the attributes of XML elements next to their names, with `name`, `id`, and `key` first. Hover over a row to see all of them. The filter finds attribute names and values too.
- Fixed colors and notes moving to another member with the same name, such as an XML element, when one was added or removed above it in an open file.

## 0.8.0
- The map groups C# members by the `#region` they are in, including nested regions. Click a region to go to it, or collapse it. A button at the top of the map turns this off and on.
- Sorting works inside each region, and the filter finds regions by name too.

## 0.7.0
- Review your code in the Changes section: check a file, a folder, or a group to mark it as reviewed. If the file changes again, the mark is removed. The top of the section shows how many files are reviewed.
- Hide files and folders you don't need to review. They stay hidden when they change again, until you show them with the eye button.
- A button shows only the files not reviewed yet.
- Deleted files are listed too, so a review doesn't miss them. Click one to see what was removed.

## 0.6.0
- The Changes section groups files in the same folder that share a name, such as `Order.cs`, `Order.xsd`, and `Order.Designer.cs`.

## 0.5.0
- The Changes section can show files in their folders. A button at the top switches between folders and a list.

## 0.4.0
- Added a Changes section that lists the files changed in Git that still exist. Click a file to open it, or use the button on its row to see the diff.
- Switch between changes since the last commit and everything on your branch compared with the main branch.

## 0.3.0
- Added sticky notes. Pin a note to a class, method, or other member, to a line, to a file, or to the whole project.
- Notes show under the map, starting with those for the code at the cursor. The All tab lists every note, with search.
- Lines with notes have a marker in the editor margin, and their members have one on the map. Hover over the line to read the note.
- Notes follow their code through edits, renames, and moves. If the code is deleted, the note is kept as Unattached.

## 0.2.0
- Give a class, method, or other member a color. It shows on the map, behind the code, and in the scroll bar.
- Highlight selected code in yellow, green, cyan, pink, or purple.
- Colors and highlights stay with their code as you edit, and are still there when you reopen the file.
- The map now selects a member when the cursor is in the indentation before it.
- Fixed the map sometimes selecting the wrong member after quick cursor moves.

## 0.1.0
- Added the code map: a side panel that lists the types and members in the open file.
- Click a member to jump to it. The map selects the member under the cursor as you move.
- Sort the map by position, name, or kind, and filter it by name.
