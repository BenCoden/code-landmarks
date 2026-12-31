import * as vscode from "vscode";
import { CommentColor, Emphasis } from "./commentMarks";

export type ColorName = "yellow" | "green" | "cyan" | "pink" | "purple";

interface Shade {
  label: string;
  note: string;
  dark: string;
  light: string;
}

// The solid colors are also listed in package.json, so themes and users can change them there.
const SHADES: Record<ColorName, Shade> = {
  yellow: { label: "Yellow", note: "#ffe48a", dark: "255, 211, 77", light: "214, 158, 0" },
  green: { label: "Green", note: "#b9e6c3", dark: "95, 211, 120", light: "46, 145, 67" },
  cyan: { label: "Cyan", note: "#b7e4ee", dark: "77, 208, 225", light: "0, 137, 157" },
  pink: { label: "Pink", note: "#fac8da", dark: "255, 138, 180", light: "204, 51, 112" },
  purple: { label: "Purple", note: "#dacbf6", dark: "187, 154, 247", light: "124, 77, 200" }
};

export const COLOR_NAMES = Object.keys(SHADES) as ColorName[];

export function isColorName(value: unknown): value is ColorName {
  return COLOR_NAMES.includes(value as ColorName);
}

export function themeColor(color: ColorName): vscode.ThemeColor {
  return new vscode.ThemeColor("codeNotesMap." + color);
}

export function colorLabel(color: ColorName): string {
  return SHADES[color].label;
}

/** The background of a note. The same in every theme, with dark text on it. */
export function noteColor(color: ColorName): string {
  return SHADES[color].note;
}

export function memberDecoration(color: ColorName): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    borderColor: themeColor(color),
    borderStyle: "solid",
    borderWidth: "0 0 0 3px",
    overviewRulerColor: themeColor(color),
    overviewRulerLane: vscode.OverviewRulerLane.Left,
    dark: { backgroundColor: background(SHADES[color].dark, 0.09) },
    light: { backgroundColor: background(SHADES[color].light, 0.1) }
  });
}

/** A line above the text carries the color, so the fill can stay light enough to read code on. Below, it would hide underscores. */
export function highlightDecoration(color: ColorName): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    borderColor: themeColor(color),
    borderStyle: "solid",
    borderWidth: "2px 0 0 0",
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    overviewRulerColor: themeColor(color),
    overviewRulerLane: vscode.OverviewRulerLane.Center,
    dark: { backgroundColor: background(SHADES[color].dark, 0.16) },
    light: { backgroundColor: background(SHADES[color].light, 0.16) }
  });
}

/** Marks a line that has a note, in the editor margin and the scroll bar. */
export function noteDecoration(color: ColorName): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    gutterIconPath: svgUri(`<path d="M2.5 2.5h11v7l-4 4h-7z" fill="${SHADES[color].note}" stroke="#6b6b6b"/><path d="M13.5 9.5h-4v4" fill="none" stroke="#6b6b6b"/>`),
    gutterIconSize: "80%",
    overviewRulerColor: themeColor(color),
    overviewRulerLane: vscode.OverviewRulerLane.Right
  });
}

/** Marks a reviewed line in the editor margin. */
export function reviewedDecoration(): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    gutterIconPath: svgUri('<path d="M3.5 8.5l3 3 6-7" fill="none" stroke="#3fa35b" stroke-width="2"/>'),
    gutterIconSize: "80%"
  });
}

/** Makes code less prominent. */
export function dimmedDecoration(): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({ opacity: "0.55", rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed });
}

/** Shows a text at the end of a line, as other hints in the editor. */
export function labelDecoration(): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    after: { color: new vscode.ThemeColor("editorCodeLens.foreground"), fontStyle: "italic", margin: "0 0 0 1.5em" },
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed
  });
}

/** The color of a comment with a mark, such as // ! */
export function commentDecoration(color: CommentColor): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    color: new vscode.ThemeColor("codeNotesMap.comment." + color),
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed
  });
}

export function headingDecoration(): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    color: new vscode.ThemeColor("codeNotesMap.comment.heading"),
    fontWeight: "bold",
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed
  });
}

/** A line across the editor, below the comment. */
export function separatorDecoration(): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    borderColor: new vscode.ThemeColor("codeNotesMap.comment.separator"),
    borderStyle: "solid",
    borderWidth: "0 0 1px 0"
  });
}

export function emphasisDecoration(emphasis: Emphasis): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    fontWeight: emphasis === "bold" ? "bold" : undefined,
    fontStyle: emphasis === "italic" ? "italic" : undefined,
    textDecoration: emphasis === "strikethrough" ? "line-through" : undefined,
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed
  });
}

function svgUri(shapes: string): vscode.Uri {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16">${shapes}</svg>`;
  return vscode.Uri.parse("data:image/svg+xml;utf8," + encodeURIComponent(svg));
}

function background(rgb: string, opacity: number): string {
  return `rgba(${rgb}, ${opacity})`;
}

interface ColorItem extends vscode.QuickPickItem {
  color: ColorName | "none";
}

/** Asks for a color. Returns "none" to remove the color, or undefined when canceled. */
export async function pickColor(title: string, removeLabel: string): Promise<ColorName | "none" | undefined> {
  const items: ColorItem[] = COLOR_NAMES.map(colorItem);
  items.push({ label: removeLabel, color: "none", iconPath: new vscode.ThemeIcon("circle-slash") });
  const picked = await vscode.window.showQuickPick(items, { title: title, placeHolder: "Choose a color" });
  return picked?.color;
}

function colorItem(color: ColorName): ColorItem {
  const icon = svgUri(`<circle cx="8" cy="8" r="6" fill="rgb(${SHADES[color].dark})"/>`);
  return { label: SHADES[color].label, color: color, iconPath: icon };
}
