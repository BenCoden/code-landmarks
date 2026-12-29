import * as vscode from "vscode";

export type ColorName = "yellow" | "green" | "cyan" | "pink" | "purple";

interface Shade {
  label: string;
  dark: string;
  light: string;
}

// The solid colors are also listed in package.json, so themes and users can change them there.
const SHADES: Record<ColorName, Shade> = {
  yellow: { label: "Yellow", dark: "255, 211, 77", light: "214, 158, 0" },
  green: { label: "Green", dark: "95, 211, 120", light: "46, 145, 67" },
  cyan: { label: "Cyan", dark: "77, 208, 225", light: "0, 137, 157" },
  pink: { label: "Pink", dark: "255, 138, 180", light: "204, 51, 112" },
  purple: { label: "Purple", dark: "187, 154, 247", light: "124, 77, 200" }
};

export const COLOR_NAMES = Object.keys(SHADES) as ColorName[];

export function isColorName(value: unknown): value is ColorName {
  return COLOR_NAMES.includes(value as ColorName);
}

export function themeColor(color: ColorName): vscode.ThemeColor {
  return new vscode.ThemeColor("codeNotesMap." + color);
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

export function highlightDecoration(color: ColorName): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    borderRadius: "2px",
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    overviewRulerColor: themeColor(color),
    overviewRulerLane: vscode.OverviewRulerLane.Center,
    dark: { backgroundColor: background(SHADES[color].dark, 0.34) },
    light: { backgroundColor: background(SHADES[color].light, 0.32) }
  });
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
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="6" fill="rgb(${SHADES[color].dark})"/></svg>`;
  return { label: SHADES[color].label, color: color, iconPath: vscode.Uri.parse("data:image/svg+xml;utf8," + encodeURIComponent(svg)) };
}
