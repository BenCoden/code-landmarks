import * as vscode from "vscode";
import { ChangesView } from "./changesView";
import { findEditor } from "./documents";
import { MapNode } from "./mapModel";
import { MapView, rowDecorations } from "./mapView";
import { Marks } from "./marks";
import { MarkStore } from "./markStore";
import { Note } from "./noteModel";
import { Notes } from "./notes";
import { NoteStore } from "./noteStore";
import { NotesView } from "./notesView";
import { ReviewEditor } from "./reviewEditor";
import { ReviewStore } from "./reviewStore";
import { Sharing } from "./sharing";
import { SymbolSource } from "./symbolSource";

let map: MapView;
let marks: Marks;
let notes: Notes;
let notesView: NotesView;
let changes: ChangesView;

interface Parts {
  map: MapView;
  marks: Marks;
  notes: Notes;
  notesView: NotesView;
  changes: ChangesView;
}

export function activate(context: vscode.ExtensionContext): Parts {
  const memory = vscode.workspace.workspaceFolders ? context.workspaceState : context.globalState;
  const source = new SymbolSource();
  const markStore = new MarkStore(memory);
  marks = new Marks(markStore, source);
  notes = new Notes(new NoteStore(memory), source);
  map = new MapView(source, marks, notes);
  notesView = new NotesView(context.extensionUri, notes, map, source);
  changes = new ChangesView(new ReviewStore(memory));
  const sharing = new Sharing(notes, marks, markStore);
  const reviewEditor = new ReviewEditor(changes);
  context.subscriptions.push(
    source,
    marks,
    notes,
    map,
    notesView,
    changes,
    reviewEditor,
    vscode.window.registerFileDecorationProvider(rowDecorations),
    vscode.commands.registerCommand("codeNotesMap.colorMember", colorMember),
    vscode.commands.registerCommand("codeNotesMap.colorMemberAtCursor", marks.colorMemberAtCursor, marks),
    vscode.commands.registerCommand("codeNotesMap.highlight", marks.highlight, marks),
    vscode.commands.registerCommand("codeNotesMap.clearFile", marks.clearFile, marks),
    vscode.commands.registerCommand("codeNotesMap.addNote", addNote),
    vscode.commands.registerCommand("codeNotesMap.addNoteToRow", addNoteToRow),
    vscode.commands.registerCommand("codeNotesMap.addNoteToMember", addNoteToMember),
    vscode.commands.registerCommand("codeNotesMap.addNoteToLine", addNoteToLine),
    vscode.commands.registerCommand("codeNotesMap.addNoteToFile", addNoteToFile),
    vscode.commands.registerCommand("codeNotesMap.addNoteToProject", addNoteToProject),
    vscode.commands.registerCommand("codeNotesMap.export", sharing.exportAll, sharing),
    vscode.commands.registerCommand("codeNotesMap.import", sharing.importAll, sharing),
    vscode.commands.registerCommand("codeNotesMap.openDiff", changes.openDiff, changes),
    vscode.commands.registerCommand("codeNotesMap.refreshChanges", refreshChanges),
    vscode.commands.registerCommand("codeNotesMap.hideFile", changes.hide, changes),
    vscode.commands.registerCommand("codeNotesMap.showHiddenFiles", changes.askUnhide, changes),
    vscode.commands.registerCommand("codeNotesMap.showAllHiddenFiles", changes.unhideAll, changes),
    vscode.commands.registerCommand("codeNotesMap.showOnlyUnreviewed", changes.showOnlyUnreviewed.bind(changes, true)),
    vscode.commands.registerCommand("codeNotesMap.showReviewed", changes.showOnlyUnreviewed.bind(changes, false)),
    vscode.commands.registerCommand("codeNotesMap.goToChange", changes.goToBlock, changes),
    vscode.commands.registerCommand("codeNotesMap.markLinesReviewed", reviewEditor.markReviewed, reviewEditor),
    vscode.commands.registerCommand("codeNotesMap.markLinesNotReviewed", reviewEditor.markNotReviewed, reviewEditor),
    vscode.commands.registerCommand("codeNotesMap.compareWithLastCommit", compareWithLastCommit),
    vscode.commands.registerCommand("codeNotesMap.compareWithMainBranch", compareWithMainBranch),
    vscode.commands.registerCommand("codeNotesMap.showChangesAsList", showChangesAsList),
    vscode.commands.registerCommand("codeNotesMap.showChangesAsFolders", showChangesAsFolders),
    vscode.commands.registerCommand("codeNotesMap.goTo", map.goTo, map),
    vscode.commands.registerCommand("codeNotesMap.refresh", map.refresh, map),
    vscode.commands.registerCommand("codeNotesMap.filter", showFilter),
    vscode.commands.registerCommand("codeNotesMap.clearFilter", clearFilter),
    vscode.commands.registerCommand("codeNotesMap.groupByRegion", groupByRegion),
    vscode.commands.registerCommand("codeNotesMap.ungroupRegions", ungroupRegions),
    vscode.commands.registerCommand("codeNotesMap.sortByPosition", sortByPosition),
    vscode.commands.registerCommand("codeNotesMap.sortByName", sortByName),
    vscode.commands.registerCommand("codeNotesMap.sortByKind", sortByKind)
  );
  return { map: map, marks: marks, notes: notes, notesView: notesView, changes: changes };
}

async function colorMember(node: MapNode, color?: unknown): Promise<void> {
  const document = map.currentDocument();
  if (document) {
    await marks.askMemberColor(document, node, color);
  }
}

async function addNote(): Promise<void> {
  const items = [
    { label: "This Member", command: "codeNotesMap.addNoteToMember" },
    { label: "This Line", command: "codeNotesMap.addNoteToLine" },
    { label: "This File", command: "codeNotesMap.addNoteToFile" },
    { label: "Project", command: "codeNotesMap.addNoteToProject" }
  ];
  const picked = await vscode.window.showQuickPick(items, { title: "Add Note", placeHolder: "What is the note about?" });
  if (picked) {
    await vscode.commands.executeCommand(picked.command);
  }
}

async function addNoteToRow(node: MapNode): Promise<void> {
  const document = map.currentDocument();
  await editNew(document && notes.addToMember(document, node));
}

async function addNoteToMember(): Promise<void> {
  const editor = currentEditor();
  const node = editor && await notes.memberAtCursor(editor);
  await editNew(node && notes.addToMember(editor.document, node));
}

async function addNoteToLine(): Promise<void> {
  const editor = currentEditor();
  await editNew(editor && notes.addToLine(editor.document, editor.selection.active.line));
}

async function addNoteToFile(): Promise<void> {
  const editor = currentEditor();
  await editNew(editor && notes.addToFile(editor.document));
}

async function addNoteToProject(): Promise<void> {
  await editNew(notes.addToProject());
}

function currentEditor(): vscode.TextEditor | undefined {
  const document = map.currentDocument();
  const editor = document && findEditor(document);
  if (!editor) {
    void vscode.window.showInformationMessage("Open a file first.");
  }
  return editor;
}

async function editNew(note: Note | undefined): Promise<void> {
  if (note) {
    await notesView.edit(note.id);
  }
}

function showFilter(): void {
  const before = map.currentFilter();
  const input = vscode.window.createInputBox();
  input.title = "Filter Map";
  input.placeholder = "Part of a name or an XML attribute";
  input.value = before;
  let accepted = false;
  function onAccept(): void {
    accepted = true;
    input.hide();
  }
  function onHide(): void {
    if (!accepted) {
      map.setFilter(before);
    }
    input.dispose();
  }
  input.onDidChangeValue(map.setFilter, map);
  input.onDidAccept(onAccept);
  input.onDidHide(onHide);
  input.show();
}

function clearFilter(): void {
  map.setFilter("");
}

function sortByPosition(): Thenable<void> { return setOption("sortBy", "position"); }
function sortByName(): Thenable<void> { return setOption("sortBy", "name"); }
function sortByKind(): Thenable<void> { return setOption("sortBy", "kind"); }

function groupByRegion(): Thenable<void> { return setOption("groupByRegion", true); }
function ungroupRegions(): Thenable<void> { return setOption("groupByRegion", false); }

function refreshChanges(): Promise<void> { return changes.refresh(); }
function compareWithLastCommit(): Thenable<void> { return setOption("compareWith", "lastCommit"); }
function compareWithMainBranch(): Thenable<void> { return setOption("compareWith", "mainBranch"); }

function showChangesAsList(): Thenable<void> { return setOption("changesLayout", "list"); }
function showChangesAsFolders(): Thenable<void> { return setOption("changesLayout", "folders"); }

function setOption(name: string, value: string | boolean): Thenable<void> {
  return vscode.workspace.getConfiguration("codeNotesMap").update(name, value, vscode.ConfigurationTarget.Global);
}
