import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

suite('Copy references', () => {
  let fixtureDirectory: string;
  let previousClipboard: string;

  suiteSetup(async () => {
    fixtureDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'code-quick-refer-'));
    previousClipboard = await vscode.env.clipboard.readText();
    await vscode.extensions.getExtension('wikichen.code-quick-refer')!.activate();
  });

  suiteTeardown(async () => {
    await fs.rm(fixtureDirectory, { recursive: true, force: true });
    await vscode.env.clipboard.writeText(previousClipboard);
  });

  async function openFixture(name: string, content: string, selection: vscode.Selection) {
    const uri = vscode.Uri.file(path.join(fixtureDirectory, name));
    await fs.writeFile(uri.fsPath, content);
    const document = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(document);
    editor.selection = selection;
    return document;
  }

  async function assertCopied(command: string, expected: string) {
    await vscode.commands.executeCommand(`code-quick-refer.${command}`);
    assert.strictEqual(await vscode.env.clipboard.readText(), expected);
  }

  test('absolute line numbers retain cursor and reversed selection ranges', async () => {
    const document = await openFixture('lines.txt', 'first\nsecond\nthird\n', new vscode.Selection(1, 2, 1, 2));
    await assertCopied('copyAbsoluteLineNumber', `${document.uri.fsPath}:2`);
    vscode.window.activeTextEditor!.selection = new vscode.Selection(2, 0, 0, 0);
    await assertCopied('copyAbsoluteLineNumber', `${document.uri.fsPath}:1-2`);
    await assertCopied('copyLineNumber', `${vscode.workspace.asRelativePath(document.uri, false)}:1-2`);
  });

  test('both Markdown reference commands extract the supplied task link title', async () => {
    const title = 'younavi-monitor-mac 认证安全控制事件监控';
    const content = `3. [ ] **P1** [${title}](./20260819-01-younavi-monitor-mac认证安全控制事件监控.md)\n   — 在监控机持续发现、记录并告警认证安全控制事件。`;
    const document = await openFixture('tasks.md', content, new vscode.Selection(0, 0, 1, 40));
    await assertCopied('generateReferences', `${vscode.workspace.asRelativePath(document.uri, false)}:1-2 ${title}`);
    await assertCopied('generateAbsoluteReferences', `${document.uri.fsPath}:1-2 ${title}`);
    vscode.window.activeTextEditor!.selection = new vscode.Selection(0, 5, 0, 5);
    await assertCopied('generateAbsoluteReferences', `${document.uri.fsPath}:1 ${title}`);
  });

  test('Markdown labels are ordered, deduplicated, and exclude the next unselected line', async () => {
    const document = await openFixture(
      'multiple.markdown',
      '[甲](./a.md) [乙](https://example.com) [甲](./duplicate.md)\n[不应出现](./other.md)',
      new vscode.Selection(0, 0, 1, 0),
    );
    await assertCopied('generateAbsoluteReferences', `${document.uri.fsPath}:1 甲, 乙`);
  });

  test('Markdown without links falls back and does not scan unrelated lines or images', async () => {
    const document = await openFixture(
      'fallback.md',
      '[其他行](./other.md)\n普通文字 ![图片](./image.png) \\[转义](./escaped.md)',
      new vscode.Selection(1, 0, 1, 0),
    );
    await assertCopied('generateAbsoluteReferences', `${document.uri.fsPath}:2`);
  });

  test('escaped brackets in Markdown labels are unescaped', async () => {
    const document = await openFixture('escaped.MD', '[标题\\[补充\\]](./target.md)', new vscode.Selection(0, 3, 0, 3));
    await assertCopied('generateAbsoluteReferences', `${document.uri.fsPath}:1 标题[补充]`);
  });

  test('non-Markdown text does not acquire link labels', async () => {
    const document = await openFixture('plain.txt', '[普通文字](./target.md)', new vscode.Selection(0, 0, 0, 0));
    await assertCopied('generateAbsoluteReferences', `${document.uri.fsPath}:1`);
  });

  test('absolute object references preserve Python and TypeScript names', async () => {
    const python = await openFixture('sample.py', 'def monitor():\n    pass\n', new vscode.Selection(1, 4, 1, 4));
    await assertCopied('generateAbsoluteReferences', `${python.uri.fsPath}:2 monitor`);
    const typescript = await openFixture('sample.ts', 'function monitor() {}', new vscode.Selection(0, 10, 0, 10));
    await assertCopied('generateAbsoluteReferences', `${typescript.uri.fsPath}:1 monitor`);
    await assertCopied('generateReferences', `${vscode.workspace.asRelativePath(typescript.uri, false)}:1 monitor`);
  });
});
