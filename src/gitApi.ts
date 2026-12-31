// The parts of the API of VS Code's built-in Git extension that are used here.
// Source: https://github.com/microsoft/vscode/blob/main/extensions/git/src/api/git.d.ts
import * as vscode from "vscode";

export interface GitChange {
  readonly uri: vscode.Uri;
  readonly originalUri: vscode.Uri;
  readonly renameUri: vscode.Uri | undefined;
  readonly status: number;
}

export interface GitRepository {
  readonly rootUri: vscode.Uri;
  readonly state: {
    readonly HEAD: { readonly name?: string; readonly commit?: string } | undefined;
    readonly mergeChanges: GitChange[];
    readonly indexChanges: GitChange[];
    readonly workingTreeChanges: GitChange[];
    readonly untrackedChanges: GitChange[];
    readonly onDidChange: vscode.Event<void>;
  };
  getObjectDetails(treeish: string, path: string): Promise<{ readonly object: string }>;
  buffer(ref: string, path: string): Promise<Buffer>;
  diffWith(ref: string): Promise<GitChange[]>;
  getMergeBase(ref1: string, ref2: string): Promise<string | undefined>;
  getBranches(query: { remote?: boolean; sort?: "alphabetically" | "committerdate" }): Promise<{ readonly type: number; readonly name?: string }[]>;
  getBranchBase(name: string): Promise<{ readonly name?: string; readonly remote?: string } | undefined>;
}

export interface GitApi {
  readonly git: { readonly path: string };
  readonly state: "uninitialized" | "initialized";
  readonly repositories: GitRepository[];
  readonly onDidChangeState: vscode.Event<string>;
  readonly onDidOpenRepository: vscode.Event<GitRepository>;
  readonly onDidCloseRepository: vscode.Event<GitRepository>;
  toGitUri(uri: vscode.Uri, ref: string): vscode.Uri;
}

export interface GitExtension {
  readonly enabled: boolean;
  readonly onDidChangeEnablement: vscode.Event<boolean>;
  getAPI(version: 1): GitApi;
}
