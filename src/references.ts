import * as path from 'path';
import * as vscode from 'vscode';
import * as ts from 'typescript';

type ReferenceEntry = {
  relativePath: string;
  lineText: string;
  label: string | null;
};

type TsTraversalState = {
  sourceFile: ts.SourceFile;
  selectionStart: number;
  selectionEnd: number;
  focusPos: number;
  entries: ReferenceEntry[];
  enclosingCandidate: ts.Node | null;
  enclosingCandidateWidth: number;
  relativePath: string;
  lineText: string;
};

let currentTsTraversalState: TsTraversalState | null = null;

export async function generateReferencesCommand() {
  await copyReferences(false);
}

export async function generateAbsoluteReferencesCommand() {
  await copyReferences(true);
}

async function copyReferences(absolutePath: boolean) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showInformationMessage('No active editor.');
    return;
  }

  const referencesText = buildReferencesText(editor, absolutePath);
  if (!referencesText) {
    vscode.window.showInformationMessage('No references generated.');
    return;
  }

  await vscode.env.clipboard.writeText(referencesText);
  vscode.window.showInformationMessage('References copied to clipboard.');
}

export async function copyLineNumberCommand() {
  await copyLineNumber(false);
}

export async function copyAbsoluteLineNumberCommand() {
  await copyLineNumber(true);
}

async function copyLineNumber(absolutePath: boolean) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showInformationMessage('No active editor.');
    return;
  }

  const document = editor.document;
  const selection = editor.selection;
  const relativePath = getReferencePath(document, absolutePath);
  const { startLine, endLine } = getSelectionLineRange(selection);
  const lineText = startLine === endLine ? `${startLine + 1}` : `${startLine + 1}-${endLine + 1}`;
  const result = `${relativePath}:${lineText}`;

  await vscode.env.clipboard.writeText(result);
  vscode.window.showInformationMessage('Line number copied to clipboard.');
}

function getReferencePath(document: vscode.TextDocument, absolutePath: boolean): string {
  return absolutePath ? document.uri.fsPath : vscode.workspace.asRelativePath(document.uri, false);
}

function buildReferencesText(editor: vscode.TextEditor, absolutePath: boolean): string | null {
  const document = editor.document;
  const selection = editor.selection;

  const relativePath = getReferencePath(document, absolutePath);
  const { startLine, endLine } = getSelectionLineRange(selection);
  const selectionText = selection.isEmpty ? '' : document.getText(selection);
  const lineText = startLine === endLine ? `${startLine + 1}` : `${startLine + 1}-${endLine + 1}`;

  const fileName = document.fileName;
  const extension = path.extname(fileName).toLowerCase();
  const fullText = document.getText();

  const selectionStart = document.offsetAt(selection.start);
  const selectionEnd = document.offsetAt(selection.end);
  const normalizedSelectionStart = Math.min(selectionStart, selectionEnd);
  const normalizedSelectionEnd = Math.max(selectionStart, selectionEnd);

  const entries: ReferenceEntry[] = [];

  if (extension === '.py') {
    addPythonEntries(entries, relativePath, lineText, fullText, selectionText, startLine, endLine, startLine);
  } else if (extension === '.ts' || extension === '.tsx' || extension === '.js' || extension === '.jsx') {
    addTypeScriptEntries(
      entries,
      relativePath,
      lineText,
      fullText,
      fileName,
      extension,
      normalizedSelectionStart,
      normalizedSelectionEnd,
      normalizedSelectionStart,
    );
  } else if (extension === '.html' || extension === '.htm') {
    addHtmlEntries(entries, relativePath, lineText, fullText, normalizedSelectionStart);
  } else if (document.languageId === 'markdown' || extension === '.md' || extension === '.markdown') {
    const selectedLines = document.getText(
      new vscode.Range(startLine, 0, endLine, document.lineAt(endLine).text.length),
    );
    addMarkdownEntries(entries, relativePath, lineText, selectedLines);
  }

  if (entries.length === 0) {
    entries.push({
      relativePath,
      lineText,
      label: null,
    });
  }

  return formatEntries(entries);
}

function addMarkdownEntries(entries: ReferenceEntry[], relativePath: string, lineText: string, selectedLines: string) {
  // Skip images and escaped opening brackets; allow escaped characters in link labels and destinations.
  const linkPattern = /(?<![!\\])\[((?:\\.|[^\]\\\r\n])+)\]\((?:\\.|[^)\\\r\n])*\)/g;
  for (const match of selectedLines.matchAll(linkPattern)) {
    const label = match[1].replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])/g, '$1').trim();
    if (label) {
      entries.push({ relativePath, lineText, label });
    }
  }
}

function formatEntries(entries: ReferenceEntry[]): string {
  // Group entries by relativePath:lineText
  const groupMap = new Map<string, string[]>();
  const groupOrder: string[] = [];

  for (const entry of entries) {
    const key = `${entry.relativePath}:${entry.lineText}`;
    if (!groupMap.has(key)) {
      groupMap.set(key, []);
      groupOrder.push(key);
    }
    if (entry.label) {
      const labels = groupMap.get(key)!;
      if (!labels.includes(entry.label)) {
        labels.push(entry.label);
      }
    }
  }

  const lines: string[] = [];
  for (const key of groupOrder) {
    const labels = groupMap.get(key)!;
    if (labels.length > 0) {
      lines.push(`${key} ${labels.join(', ')}`);
    } else {
      lines.push(key);
    }
  }

  return lines.join('\n');
}

function getSelectionLineRange(selection: vscode.Selection): { startLine: number; endLine: number } {
  if (selection.isEmpty) {
    return { startLine: selection.active.line, endLine: selection.active.line };
  }

  const startLine = selection.start.line;
  let endLine = selection.end.line;
  if (selection.end.character === 0 && endLine > startLine) {
    endLine -= 1;
  }
  return { startLine, endLine };
}

function addHtmlEntries(
  entries: ReferenceEntry[],
  relativePath: string,
  lineText: string,
  fullText: string,
  focusPos: number,
) {
  const tagName = findEnclosingHtmlTagName(fullText, focusPos);
  entries.push({
    relativePath,
    lineText,
    label: tagName,
  });
}

function findEnclosingHtmlTagName(fullText: string, focusPos: number): string | null {
  if (focusPos <= 0) {
    return null;
  }

  let index = Math.min(focusPos, fullText.length);
  while (index >= 0) {
    const ltIndex = fullText.lastIndexOf('<', index);
    if (ltIndex === -1) {
      return null;
    }

    const snippet = fullText.slice(ltIndex, Math.min(ltIndex + 200, fullText.length));
    if (snippet.startsWith('</') || snippet.startsWith('<!') || snippet.startsWith('<?')) {
      index = ltIndex - 1;
      continue;
    }

    const match = /^<\s*([A-Za-z][\w:-]*)/.exec(snippet);
    if (match && match[1]) {
      return match[1];
    }

    index = ltIndex - 1;
  }

  return null;
}

type PythonBlock = {
  type: 'class' | 'def';
  name: string;
  label: string;
  indent: number;
  startLine: number;
  endLine: number;
};

function addPythonEntries(
  entries: ReferenceEntry[],
  relativePath: string,
  lineText: string,
  fullText: string,
  selectionText: string,
  selectionStartLine: number,
  selectionEndLine: number,
  cursorLine: number,
) {
  const blocks = parsePythonBlocks(fullText);
  for (const block of blocks) {
    if (block.type !== 'class') {
      continue;
    }
    if (block.startLine >= selectionStartLine && block.startLine <= selectionEndLine) {
      entries.push({
        relativePath,
        lineText,
        label: block.label,
      });
    }
  }

  for (const block of blocks) {
    if (block.type !== 'def') {
      continue;
    }
    if (block.startLine >= selectionStartLine && block.startLine <= selectionEndLine) {
      entries.push({
        relativePath,
        lineText,
        label: block.label,
      });
    }
  }

  if (entries.length > 0) {
    return;
  }

  const selectionLabel = findPythonSelectionLabel(selectionText);
  if (selectionLabel) {
    entries.push({
      relativePath,
      lineText,
      label: selectionLabel,
    });
    return;
  }

  const enclosing = findEnclosingPythonDef(blocks, cursorLine);
  if (!enclosing) {
    const enclosingClass = findEnclosingPythonClass(blocks, cursorLine);
    entries.push({
      relativePath,
      lineText,
      label: enclosingClass ? enclosingClass.label : null,
    });
    return;
  }

  entries.push({
    relativePath,
    lineText,
    label: enclosing ? enclosing.label : null,
  });
}

function parsePythonBlocks(fullText: string): PythonBlock[] {
  const lines = fullText.split(/\r?\n/);
  const blocks: PythonBlock[] = [];
  const stack: PythonBlock[] = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }

    const indent = getPythonIndent(line);
    while (stack.length > 0 && indent <= stack[stack.length - 1].indent) {
      const completed = stack.pop();
      if (completed) {
        completed.endLine = lineIndex - 1;
      }
    }

    const classMatch = /^class\s+([A-Za-z_]\w*)\b/.exec(trimmed);
    if (classMatch && classMatch[1]) {
      const className = classMatch[1];
      const block: PythonBlock = {
        type: 'class',
        name: className,
        label: className,
        indent,
        startLine: lineIndex,
        endLine: lines.length - 1,
      };
      blocks.push(block);
      stack.push(block);
      continue;
    }

    const defMatch = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(trimmed);
    if (defMatch && defMatch[1]) {
      const defName = defMatch[1];
      const parentClass = findNearestPythonClass(stack);
      const label = parentClass ? `${parentClass}.${defName}` : defName;
      const block: PythonBlock = {
        type: 'def',
        name: defName,
        label,
        indent,
        startLine: lineIndex,
        endLine: lines.length - 1,
      };
      blocks.push(block);
      stack.push(block);
    }
  }

  while (stack.length > 0) {
    const completed = stack.pop();
    if (completed) {
      completed.endLine = lines.length - 1;
    }
  }

  return blocks;
}

function getPythonIndent(line: string): number {
  let indent = 0;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === ' ') {
      indent += 1;
      continue;
    }
    if (char === '\t') {
      indent += 4;
      continue;
    }
    break;
  }
  return indent;
}

function findNearestPythonClass(stack: PythonBlock[]): string | null {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if (stack[i].type === 'class') {
      return stack[i].name;
    }
  }
  return null;
}

function findEnclosingPythonDef(blocks: PythonBlock[], cursorLine: number): PythonBlock | null {
  let best: PythonBlock | null = null;
  let bestWidth = Number.POSITIVE_INFINITY;

  for (const block of blocks) {
    if (block.type !== 'def') {
      continue;
    }
    if (cursorLine < block.startLine || cursorLine > block.endLine) {
      continue;
    }
    const width = block.endLine - block.startLine;
    if (width < bestWidth) {
      best = block;
      bestWidth = width;
    }
  }

  return best;
}

function findPythonSelectionLabel(selectionText: string): string | null {
  const trimmed = selectionText.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const normalized = normalizePythonSelectionText(trimmed);

  const dottedMatch = /^([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)$/.exec(normalized);
  if (dottedMatch && dottedMatch[1]) {
    return dottedMatch[1];
  }

  const classMatch = /^class\s+([A-Za-z_]\w*)\b/.exec(normalized);
  if (classMatch && classMatch[1]) {
    return classMatch[1];
  }

  const identifierMatch = /^([A-Za-z_]\w*)$/.exec(normalized);
  if (!identifierMatch || !identifierMatch[1]) {
    return null;
  }
  return identifierMatch[1];
}

function normalizePythonSelectionText(selectionText: string): string {
  return selectionText
    .replace(/\\\s*\r?\n\s*/g, '')
    .replace(/\s*\.\s*/g, '.')
    .trim();
}

function findEnclosingPythonClass(blocks: PythonBlock[], cursorLine: number): PythonBlock | null {
  let best: PythonBlock | null = null;
  let bestWidth = Number.POSITIVE_INFINITY;

  for (const block of blocks) {
    if (block.type !== 'class') {
      continue;
    }
    if (cursorLine < block.startLine || cursorLine > block.endLine) {
      continue;
    }
    const width = block.endLine - block.startLine;
    if (width < bestWidth) {
      best = block;
      bestWidth = width;
    }
  }

  return best;
}

function addTypeScriptEntries(
  entries: ReferenceEntry[],
  relativePath: string,
  lineText: string,
  fullText: string,
  fileName: string,
  extension: string,
  selectionStart: number,
  selectionEnd: number,
  focusPos: number,
) {
  const scriptKind = getTypeScriptScriptKind(extension);
  const sourceFile = ts.createSourceFile(fileName, fullText, ts.ScriptTarget.Latest, true, scriptKind);

  const state: TsTraversalState = {
    sourceFile,
    selectionStart,
    selectionEnd,
    focusPos,
    entries: [],
    enclosingCandidate: null,
    enclosingCandidateWidth: Number.POSITIVE_INFINITY,
    relativePath,
    lineText,
  };

  currentTsTraversalState = state;
  visitTsNode(sourceFile, state);
  currentTsTraversalState = null;

  for (const entry of state.entries) {
    entries.push(entry);
  }

  if (entries.length > 0) {
    return;
  }

  if (state.enclosingCandidate) {
    const label = findEnclosingTypeScriptLabel(state.enclosingCandidate, state);
    entries.push({
      relativePath,
      lineText,
      label,
    });
  }
}

function getTypeScriptScriptKind(extension: string): ts.ScriptKind {
  if (extension === '.tsx') {
    return ts.ScriptKind.TSX;
  }
  if (extension === '.jsx') {
    return ts.ScriptKind.JSX;
  }
  if (extension === '.js') {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

function visitTsNode(node: ts.Node, state: TsTraversalState) {
  const nodeStart = node.getStart(state.sourceFile);
  const nodeEnd = node.getEnd();

  if (state.focusPos >= nodeStart && state.focusPos <= nodeEnd) {
    const width = nodeEnd - nodeStart;
    if (width < state.enclosingCandidateWidth) {
      state.enclosingCandidate = node;
      state.enclosingCandidateWidth = width;
    }
  }

  if (rangesIntersect(nodeStart, nodeEnd, state.selectionStart, state.selectionEnd)) {
    const entry = getTypeScriptEntryFromNode(node, state);
    if (entry) {
      addUniqueEntry(state.entries, entry);
    }
  }

  ts.forEachChild(node, tsForEachChildCallback);
}

function tsForEachChildCallback(child: ts.Node) {
  if (!currentTsTraversalState) {
    return;
  }
  visitTsNode(child, currentTsTraversalState);
}

function rangesIntersect(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

function getTypeScriptEntryFromNode(node: ts.Node, state: TsTraversalState): ReferenceEntry | null {
  if (ts.isFunctionDeclaration(node) && node.name) {
    return {
      relativePath: state.relativePath,
      lineText: state.lineText,
      label: node.name.text,
    };
  }

  if (ts.isClassDeclaration(node) && node.name) {
    return {
      relativePath: state.relativePath,
      lineText: state.lineText,
      label: node.name.text,
    };
  }

  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
    if (node.initializer) {
      if (
        ts.isArrowFunction(node.initializer) ||
        ts.isFunctionExpression(node.initializer) ||
        ts.isObjectLiteralExpression(node.initializer) ||
        ts.isClassExpression(node.initializer)
      ) {
        return {
          relativePath: state.relativePath,
          lineText: state.lineText,
          label: node.name.text,
        };
      }
    }
    return {
      relativePath: state.relativePath,
      lineText: state.lineText,
      label: node.name.text,
    };
  }

  if (ts.isMethodDeclaration(node)) {
    const label = getTypeScriptMemberLabel(node, state);
    if (!label) {
      return null;
    }
    return {
      relativePath: state.relativePath,
      lineText: state.lineText,
      label,
    };
  }

  if (ts.isPropertyDeclaration(node)) {
    const label = getTypeScriptMemberLabel(node, state);
    if (!label) {
      return null;
    }
    return {
      relativePath: state.relativePath,
      lineText: state.lineText,
      label,
    };
  }

  if (ts.isPropertyAssignment(node)) {
    const label = getTypeScriptPropertyAssignmentLabel(node, state);
    if (!label) {
      return null;
    }
    return {
      relativePath: state.relativePath,
      lineText: state.lineText,
      label,
    };
  }

  if (ts.isMethodSignature(node) || ts.isPropertySignature(node)) {
    const label = getTypeScriptInterfaceMemberLabel(node, state);
    if (label) {
      return {
        relativePath: state.relativePath,
        lineText: state.lineText,
        label,
      };
    }
  }

  if (ts.isInterfaceDeclaration(node) && node.name) {
    return {
      relativePath: state.relativePath,
      lineText: state.lineText,
      label: node.name.text,
    };
  }

  if (ts.isTypeAliasDeclaration(node) && node.name) {
    return {
      relativePath: state.relativePath,
      lineText: state.lineText,
      label: node.name.text,
    };
  }

  if (ts.isEnumDeclaration(node) && node.name) {
    return {
      relativePath: state.relativePath,
      lineText: state.lineText,
      label: node.name.text,
    };
  }

  if (ts.isEnumMember(node)) {
    const label = getTypeScriptEnumMemberLabel(node, state);
    if (label) {
      return {
        relativePath: state.relativePath,
        lineText: state.lineText,
        label,
      };
    }
  }

  if (ts.isGetAccessor(node) || ts.isSetAccessor(node)) {
    const label = getTypeScriptMemberLabel(node, state);
    if (label) {
      return {
        relativePath: state.relativePath,
        lineText: state.lineText,
        label,
      };
    }
  }

  if (ts.isConstructorDeclaration(node)) {
    const parent = node.parent;
    if (ts.isClassLike(parent) && parent.name) {
      return {
        relativePath: state.relativePath,
        lineText: state.lineText,
        label: `${parent.name.text}.constructor`,
      };
    }
  }

  return null;
}

function getTypeScriptPropertyAssignmentLabel(node: ts.PropertyAssignment, state: TsTraversalState): string | null {
  const propertyName = getTypeScriptPropertyNameText(node.name, state.sourceFile);
  if (!propertyName) {
    return null;
  }

  const parent = node.parent;
  if (!ts.isObjectLiteralExpression(parent)) {
    return propertyName;
  }

  const ownerName = getTypeScriptObjectLiteralOwnerName(parent, state.sourceFile);
  if (ownerName) {
    return `${ownerName}.${propertyName}`;
  }
  return propertyName;
}

function getTypeScriptMemberLabel(
  node: ts.MethodDeclaration | ts.PropertyDeclaration | ts.GetAccessorDeclaration | ts.SetAccessorDeclaration,
  state: TsTraversalState,
): string | null {
  if (!node.name) {
    return null;
  }
  const memberName = getTypeScriptPropertyNameText(node.name, state.sourceFile);
  if (!memberName) {
    return null;
  }

  const parent = node.parent;
  if (ts.isClassLike(parent)) {
    const className = parent.name ? parent.name.text : null;
    if (className) {
      return `${className}.${memberName}`;
    }
    return memberName;
  }

  if (ts.isObjectLiteralExpression(parent)) {
    const ownerName = getTypeScriptObjectLiteralOwnerName(parent, state.sourceFile);
    if (ownerName) {
      return `${ownerName}.${memberName}`;
    }
    return memberName;
  }

  return memberName;
}

function getTypeScriptInterfaceMemberLabel(
  node: ts.MethodSignature | ts.PropertySignature,
  state: TsTraversalState,
): string | null {
  if (!node.name) {
    return null;
  }
  const memberName = getTypeScriptPropertyNameText(node.name, state.sourceFile);
  if (!memberName) {
    return null;
  }

  const parent = node.parent;
  if (ts.isInterfaceDeclaration(parent) && parent.name) {
    return `${parent.name.text}.${memberName}`;
  }
  if (ts.isTypeLiteralNode(parent)) {
    const typeParent = parent.parent;
    if (ts.isTypeAliasDeclaration(typeParent) && typeParent.name) {
      return `${typeParent.name.text}.${memberName}`;
    }
  }

  return memberName;
}

function getTypeScriptEnumMemberLabel(node: ts.EnumMember, state: TsTraversalState): string | null {
  if (!node.name) {
    return null;
  }
  const memberName = getTypeScriptPropertyNameText(node.name, state.sourceFile);
  if (!memberName) {
    return null;
  }

  const parent = node.parent;
  if (ts.isEnumDeclaration(parent) && parent.name) {
    return `${parent.name.text}.${memberName}`;
  }

  return memberName;
}

function getTypeScriptPropertyNameText(name: ts.PropertyName, sourceFile: ts.SourceFile): string | null {
  if (ts.isIdentifier(name)) {
    return name.text;
  }
  if (ts.isStringLiteral(name)) {
    return name.text;
  }
  if (ts.isNumericLiteral(name)) {
    return name.text;
  }
  if (ts.isComputedPropertyName(name)) {
    return name.expression.getText(sourceFile);
  }
  return null;
}

function getTypeScriptObjectLiteralOwnerName(
  node: ts.ObjectLiteralExpression,
  sourceFile: ts.SourceFile,
): string | null {
  const parent = node.parent;
  if (!parent) {
    return null;
  }

  if (ts.isVariableDeclaration(parent) && parent.initializer === node && ts.isIdentifier(parent.name)) {
    return parent.name.text;
  }

  if (ts.isBinaryExpression(parent) && parent.right === node) {
    if (ts.isIdentifier(parent.left)) {
      return parent.left.text;
    }
    if (ts.isPropertyAccessExpression(parent.left)) {
      return parent.left.getText(sourceFile);
    }
  }

  return null;
}

function addUniqueEntry(entries: ReferenceEntry[], entry: ReferenceEntry) {
  const key = `${entry.relativePath}:${entry.lineText}:${entry.label ?? ''}`;
  for (const existing of entries) {
    const existingKey = `${existing.relativePath}:${existing.lineText}:${existing.label ?? ''}`;
    if (existingKey === key) {
      return;
    }
  }
  entries.push(entry);
}

function findEnclosingTypeScriptLabel(node: ts.Node, state: TsTraversalState): string | null {
  let current: ts.Node | undefined = node;
  while (current) {
    if (ts.isPropertyAccessExpression(current)) {
      return current.getText(state.sourceFile);
    }

    const entry = getTypeScriptEntryFromNode(current, state);
    if (entry && entry.label) {
      return entry.label;
    }
    current = current.parent;
  }
  return null;
}
