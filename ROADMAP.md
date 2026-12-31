# Roadmap

Each version below has a [GitHub milestone](https://github.com/BenCoden/code-notes-map/milestones) with one issue per item. The order can change. The full design is in [docs/plan.md](docs/plan.md). To suggest something, [open a feature request](https://github.com/BenCoden/code-notes-map/issues/new/choose).

## Done

### 0.1: Code map

See the structure of the open file and jump around it.

- Show the members of the open file in a side panel ([#1](https://github.com/BenCoden/code-notes-map/issues/1))
- Jump to a member by clicking it ([#2](https://github.com/BenCoden/code-notes-map/issues/2))
- Follow the cursor in the map ([#3](https://github.com/BenCoden/code-notes-map/issues/3))
- Sort and filter the map ([#4](https://github.com/BenCoden/code-notes-map/issues/4))
- Check the map against real C# files ([#5](https://github.com/BenCoden/code-notes-map/issues/5))

### 0.2: Colors and highlights

Make the important code stand out.

- Give a member a color ([#12](https://github.com/BenCoden/code-notes-map/issues/12))
- Highlight selected code ([#13](https://github.com/BenCoden/code-notes-map/issues/13))
- Keep colors and highlights after reopening ([#14](https://github.com/BenCoden/code-notes-map/issues/14))

### 0.3: Sticky notes

Pin notes to code and read them under the map.

- Add a note to a member or line ([#6](https://github.com/BenCoden/code-notes-map/issues/6))
- Add notes to a file or the whole project ([#7](https://github.com/BenCoden/code-notes-map/issues/7))
- Show and edit notes under the map ([#8](https://github.com/BenCoden/code-notes-map/issues/8))
- Keep notes attached as code changes ([#9](https://github.com/BenCoden/code-notes-map/issues/9))
- Mark notes in the editor and on the map ([#10](https://github.com/BenCoden/code-notes-map/issues/10))
- Find any note in the project ([#11](https://github.com/BenCoden/code-notes-map/issues/11))

### 0.4: Git changes

Move through a change without leaving the panel.

- Show changed files from Git in the panel ([#31](https://github.com/BenCoden/code-notes-map/issues/31))

### 0.7: Code review

Go through changed files and keep track of what is reviewed.

- Review changed files: hide files and mark them as reviewed ([#36](https://github.com/BenCoden/code-notes-map/issues/36))

### 0.8: Regions

See a long C# file the way its author divided it.

- Group the map by C# region ([#39](https://github.com/BenCoden/code-notes-map/issues/39))

### 0.9: XML attributes

Tell XML elements with the same name apart.

- Show XML attributes on the map ([#43](https://github.com/BenCoden/code-notes-map/issues/43))

### 0.10: Review by line

Review a long change one part at a time.

- Review changes by line as well as by file and folder ([#45](https://github.com/BenCoden/code-notes-map/issues/45))

### 0.11: Export and import

Keep notes and colors safe, and take them along.

- Export and import notes, colors, and highlights ([#15](https://github.com/BenCoden/code-notes-map/issues/15))
- Keep colors and notes on the right item when names repeat ([#48](https://github.com/BenCoden/code-notes-map/issues/48))

### 0.12: Speed and readability

Stay quick and readable everywhere.

- Stay fast on very large files ([#16](https://github.com/BenCoden/code-notes-map/issues/16))
- Work with light, dark, and high contrast themes ([#17](https://github.com/BenCoden/code-notes-map/issues/17))
- Add screenshots to the README ([#18](https://github.com/BenCoden/code-notes-map/issues/18))

### 0.13: Deleted files

See at a glance what is gone.

- Show deleted files with a line through their name ([#56](https://github.com/BenCoden/code-notes-map/issues/56))

### 0.14: File colors

Find the files that matter in a long list.

- Color files and folders in the Explorer ([#59](https://github.com/BenCoden/code-notes-map/issues/59))

### 0.15: Changes at a glance

Open or close everything at once, and see which sets of files are gone.

- Show a line through a group's name when all its files are deleted ([#63](https://github.com/BenCoden/code-notes-map/issues/63))
- Expand or collapse everything in the Changes section ([#64](https://github.com/BenCoden/code-notes-map/issues/64))

### 0.16: Revert changes

Undo a change you don't want where you see it.

- Revert a whole file or one changed section from the Changes section ([#67](https://github.com/BenCoden/code-notes-map/issues/67))

### 0.19 and 0.20: Easier to read

Spot the code that matters in a long file.

- Dim C# attributes ([#22](https://github.com/BenCoden/code-notes-map/issues/22))
- Show what a closing brace belongs to ([#21](https://github.com/BenCoden/code-notes-map/issues/21))

### 0.21: Comments on the map

Read what a member is for without opening it.

- Show XML comments on the map ([#28](https://github.com/BenCoden/code-notes-map/issues/28))

### 0.22: Same-name files

Get from a class to its other files.

- Group files with the same name on the map ([#29](https://github.com/BenCoden/code-notes-map/issues/29))

### 0.23: Comment marks

Make comments easier to read, and find your way by their headings.

- Style comments, and show their headings on the map ([#58](https://github.com/BenCoden/code-notes-map/issues/58))

### 0.24: Links in comments

Go from a comment to the code it is about.

- Link from one place in the code to another ([#20](https://github.com/BenCoden/code-notes-map/issues/20))

### 0.25: Choose the branch to compare with

Compare your changes with any branch, once or every time.

- Choose which branch the Changes section compares with ([#87](https://github.com/BenCoden/code-notes-map/issues/87))

## Next

### 1.0: Full release

Move from pre-release to a full release, after these tasks and a final check.

- Color files and folders in the Explorer ([#59](https://github.com/BenCoden/code-notes-map/issues/59))
- Show the comments of a member when hovering over it on the map ([#74](https://github.com/BenCoden/code-notes-map/issues/74))
- Hide deleted files in the Changes section, or show only those ([#76](https://github.com/BenCoden/code-notes-map/issues/76))
- Sort the list of changes by file name ([#78](https://github.com/BenCoden/code-notes-map/issues/78))

### Later

Ideas without a planned version.

- Share notes with a team through a file in the repository ([#19](https://github.com/BenCoden/code-notes-map/issues/19))
