// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { canEdit, createEditor } from './editor';
import { focusBesideCodeBlock } from './code-block';
const live: Editor[] = [];
function selectAll(editor: Editor, shortcut: string) {
  editor.view.dom.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'a',
      ctrlKey: shortcut === 'Ctrl-a',
      metaKey: shortcut === 'Meta-a',
      bubbles: true,
      cancelable: true,
    }),
  );
}
function make(content: string, onChange: (body: string, meaningful: boolean) => void = () => {}) {
  const element = document.createElement('div');
  const editor = createEditor(element, onChange);
  editor.commands.setContent(content, { contentType: 'markdown', emitUpdate: false });
  live.push(editor);
  return { editor, element };
}
function menuItem(block: Element, label: string) {
  return [...block.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
    (button) => button.textContent === label,
  )!;
}
function paste(editor: Editor, text: string, html = '') {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) =>
        type === 'text/plain' ? text : type === 'text/html' ? html : '',
    },
  });
  editor.view.dom.dispatchEvent(event);
}
afterEach(() => {
  live.splice(0).forEach((e) => e.destroy());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe('Markdown content boundary', () => {
  it.each([
    {
      name: 'headings, emphasis, links and inline code',
      markdown: '# 灵感\n\n中文 **加粗** 与 *斜体* [链接](https://example.com) 和 `code`',
      check(element: HTMLElement) {
        expect(element.textContent).toBe('灵感中文 加粗 与 斜体 链接 和 code');
        expect(element.querySelectorAll('h1')).toHaveLength(1);
        expect(element.querySelectorAll('p')).toHaveLength(1);
        expect(element.querySelector('h1')?.textContent).toBe('灵感');
        expect(element.querySelector('strong')?.textContent).toBe('加粗');
        expect(element.querySelector('em')?.textContent).toBe('斜体');
        expect(element.querySelector('a')?.textContent).toBe('链接');
        expect(element.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
        expect(element.querySelector('code')?.textContent).toBe('code');
      },
    },
    {
      name: 'unordered and ordered lists',
      markdown: '- first\n- second\n\n1. 中文\n2. other',
      check(element: HTMLElement) {
        expect(element.querySelectorAll('ul')).toHaveLength(1);
        expect(element.querySelectorAll('ol')).toHaveLength(1);
        expect([...element.querySelectorAll('ul > li')].map((li) => li.textContent)).toEqual([
          'first',
          'second',
        ]);
        expect([...element.querySelectorAll('ol > li')].map((li) => li.textContent)).toEqual([
          '中文',
          'other',
        ]);
      },
    },
    {
      name: 'unchecked and checked tasks',
      markdown: '- [ ] 待办\n- [x] 完成',
      check(element: HTMLElement) {
        const tasks = [...element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
        expect(tasks.map((input) => input.checked)).toEqual([false, true]);
        expect(tasks.map((input) => input.closest('li')?.querySelector('p')?.textContent)).toEqual([
          '待办',
          '完成',
        ]);
      },
    },
    {
      name: 'multi-paragraph quotes',
      markdown: '> 引用\n>\n> 下一段',
      check(element: HTMLElement) {
        expect(element.querySelectorAll('blockquote')).toHaveLength(1);
        expect(element.textContent).toBe('引用下一段');
        expect([...element.querySelectorAll('blockquote > p')].map((p) => p.textContent)).toEqual([
          '引用',
          '下一段',
        ]);
      },
    },
    {
      name: 'hard breaks and separate paragraphs',
      markdown: '第一行  \n第二行\n\n下一段',
      check(element: HTMLElement) {
        expect([...element.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
          '第一行第二行',
          '下一段',
        ]);
        const breaks = element.querySelectorAll('br');
        expect(breaks).toHaveLength(1);
        expect(breaks[0].previousSibling?.textContent).toBe('第一行');
        expect(breaks[0].nextSibling?.textContent).toBe('第二行');
      },
    },
    {
      name: 'literal punctuation and escaped formatting',
      markdown: 'literal & \\<tag\\>\n\n\\*普通星号\\*',
      check(element: HTMLElement) {
        expect([...element.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
          'literal & <tag>',
          '*普通星号*',
        ]);
        expect(element.querySelector('tag, em, strong')).toBeNull();
      },
    },
  ])('renders and exports $name', ({ markdown, check }) => {
    const { editor, element } = make(markdown);
    expect(canEdit(editor, markdown)).toBe(true);
    check(element);
    const output = editor.getMarkdown();
    const reopened = make(output);
    expect(canEdit(reopened.editor, output)).toBe(true);
    check(reopened.element);
  });
  it.each([
    ['', '  abc  \n\n'],
    ['js', '  const x = 1;\n\n  // 尾部空格  \n'],
  ])('preserves code block language %s and whitespace', (language, content) => {
    const markdown = `\`\`\`${language}\n${content}\n\`\`\``;
    const { editor, element } = make(markdown);
    expect(canEdit(editor, markdown)).toBe(true);
    expect(element.querySelectorAll('pre')).toHaveLength(1);
    expect(element.querySelector('pre code')?.textContent).toBe(content);
    const output = editor.getMarkdown();
    expect(output).toBe(markdown);
    const reopened = make(output);
    expect(canEdit(reopened.editor, output)).toBe(true);
    expect(reopened.element.querySelector('pre code')?.textContent).toBe(content);
  });
  it('rejects unknown structures and raw HTML before parsing', () => {
    const { editor } = make('');
    for (const md of [
      '<script>alert(1)</script>',
      'literal & <tag>',
      '| a | b |\n| - | - |\n| c | d |',
      '![image](https://example.com/a.png)',
      '[evil](javascript:alert(1))',
      '~~strike~~',
    ])
      expect(canEdit(editor, md)).toBe(false);
    expect(canEdit(editor, '# 支持\n\n- [x] 完成')).toBe(true);
  });
});

describe('paste', () => {
  describe.each([
    ['plain text', ''],
    ['unsupported HTML', '<span>X</span>'],
  ])('%s', (_name, html) => {
    it.each([
      ['middle', 2, 'AXB'],
      ['start', 1, 'XAB'],
      ['end', 3, 'ABX'],
    ])('merges into the %s of a non-empty paragraph', (_position, cursor, expected) => {
      const { editor, element } = make('AB');
      editor.commands.setTextSelection(cursor);
      paste(editor, 'X', html);
      expect(editor.getMarkdown()).toBe(expected);
      expect(element.querySelectorAll('p')).toHaveLength(1);
    });
  });

  it.each([
    ['LF', 'X\nY', ['AX', 'YB']],
    ['CRLF', 'X\r\nY', ['AX', 'YB']],
    ['CR', 'X\rY', ['AX', 'YB']],
    ['mixed newlines', 'X\r\nY\rZ\nW', ['AX', 'Y', 'Z', 'WB']],
    ['blank line', 'X\n\nY', ['AX', '', 'YB']],
    ['leading and trailing newlines', '\nX\n', ['A', 'X', 'B']],
    ['only a newline', '\n', ['A', 'B']],
  ])('preserves %s while merging the first and last lines', (_name, text, expected) => {
    const { editor, element } = make('AB');
    editor.commands.setTextSelection(2);
    paste(editor, text);
    expect([...element.querySelectorAll('p')].map((p) => p.textContent)).toEqual(expected);
  });

  it.each([
    ['within a paragraph', 'AremoveB', { from: 2, to: 8 }, 'X', 'AXB'],
    ['with multiple lines', 'AremoveB', { from: 2, to: 8 }, 'X\nY', 'AX\n\nYB'],
    ['across paragraphs', 'Aremove\n\nremoveB', { from: 2, to: 16 }, 'X', 'AXB'],
  ])('replaces a selection %s', (_name, content, selection, text, expected) => {
    const { editor } = make(content);
    editor.commands.setTextSelection(selection);
    paste(editor, text);
    expect(editor.getMarkdown()).toBe(expected);
  });

  it('pastes into an empty paragraph', () => {
    const { editor } = make('');
    paste(editor, 'X');
    expect(editor.getMarkdown()).toBe('X');
    expect(editor.state.doc.childCount).toBe(1);
  });

  it('preserves whitespace and literal HTML while applying paste formatting', () => {
    const { editor, element } = make('AB');
    editor.commands.setTextSelection(2);
    paste(editor, '  <tag> **literal**  ');
    expect(element.querySelectorAll('p')).toHaveLength(1);
    expect(element.textContent).toBe('A  <tag> literal  B');
    expect(element.querySelector('tag')).toBeNull();
    expect(element.querySelector('strong')?.textContent).toBe('literal');
  });

  it('inherits marks at the cursor across pasted lines', () => {
    const { editor } = make('**AB**');
    editor.commands.setTextSelection(2);
    paste(editor, 'X\nY');
    expect(editor.getMarkdown()).toBe('**AX**\n\n**YB**');
  });

  it('prefers stored marks over the marks at the cursor', () => {
    const { editor } = make('**AB**');
    editor.commands.setTextSelection(2);
    editor.commands.unsetBold();
    editor.commands.setItalic();
    paste(editor, 'X');
    expect(editor.getHTML()).toBe('<p><strong>A</strong><em>X</em><strong>B</strong></p>');
  });

  it('respects explicitly cleared marks', () => {
    const { editor } = make('**AB**');
    editor.commands.setTextSelection(2);
    editor.commands.unsetBold();
    paste(editor, 'X');
    expect(editor.getHTML()).toBe('<p><strong>A</strong>X<strong>B</strong></p>');
  });

  it('keeps supported rich-text formatting', () => {
    const { editor } = make('AB');
    editor.commands.setTextSelection(2);
    paste(editor, 'X', '<p><strong>X</strong></p>');
    expect(editor.getHTML()).toBe('<p>A<strong>X</strong>B</p>');
  });

  it('inserts verbatim text into a code block', () => {
    const { editor } = make('```\nAB\n```');
    editor.commands.setTextSelection(2);
    paste(editor, ' X\nY ', '<p><strong>X</strong></p><p>Y</p>');
    expect(editor.getMarkdown()).toBe('```\nA X\nY B\n```');
    expect(editor.state.doc.childCount).toBe(1);
  });
});

describe('code block interactions', () => {
  it('keeps consecutive newlines inside code and allows an explicit keyboard exit', () => {
    const changed = vi.fn();
    const { editor } = make('before\n\n```js\nabc\n\n\n```\n\nafter', changed);
    const start = editor.state.doc.firstChild!.nodeSize + 1;
    editor.commands.setTextSelection(start + 5);
    editor.commands.keyboardShortcut('Enter');
    editor.commands.keyboardShortcut('Enter');
    expect(editor.state.selection.$from.parent.type.name).toBe('codeBlock');
    expect(changed).toHaveBeenLastCalledWith('before\n\n```js\nabc\n\n\n\n\n```\n\nafter', true);
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }),
    );
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph');
  });

  it('publishes complete Markdown across edits to code and its surrounding blocks', () => {
    const changed = vi.fn();
    const { editor } = make('# Heading\n\n*one*\n\n```js\nabc\n```\n\n- two', changed);
    const codeStart = () =>
      editor.state.doc.child(0).nodeSize + editor.state.doc.child(1).nodeSize + 1;
    editor.commands.setTextSelection({ from: codeStart() + 1, to: codeStart() + 2 });
    editor.commands.keyboardShortcut('Enter');
    expect(editor.state.selection.$from.parent.textContent).toBe('a\nc');
    expect(changed).toHaveBeenLastCalledWith(editor.getMarkdown(), true);
    editor.view.dispatch(editor.state.tr.insertText('new ', 1));
    editor.commands.keyboardShortcut('Enter');
    expect(changed).toHaveBeenLastCalledWith(editor.getMarkdown(), true);
    expect(editor.getMarkdown()).toContain('# new Heading');
    editor.commands.undo();
    expect(changed).toHaveBeenLastCalledWith(editor.getMarkdown(), true);

    editor.commands.setContent('```\n\n```', { contentType: 'markdown', emitUpdate: false });
    editor.commands.setTextSelection(1);
    editor.commands.keyboardShortcut('Enter');
    expect(changed).toHaveBeenLastCalledWith('```\n\n\n```', false);
  });

  it('preserves nested code, adjacent blank paragraphs and surrounding list items', () => {
    const changed = vi.fn();
    const { editor } = make('> ```\n> abc\n> ```\n\n- after', changed);
    const paragraph = { type: 'paragraph' };
    editor.commands.insertContentAt(0, [paragraph, paragraph]);
    let position = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'codeBlock') position = pos + 2;
    });
    editor.commands.setTextSelection(position);
    editor.commands.keyboardShortcut('Enter');
    editor.commands.keyboardShortcut('Enter');
    expect(editor.state.selection.$from.parent.textContent).toBe('a\n\nbc');
    expect(changed).toHaveBeenLastCalledWith(editor.getMarkdown(), true);
  });

  it.each(['Ctrl-a', 'Meta-a'])('selects only the current code block with %s', (shortcut) => {
    const { editor } = make('before\n\n```js\n  first\nsecond  \n```\n\nafter');
    const start = editor.state.doc.firstChild!.nodeSize + 1;
    editor.commands.setTextSelection(start + 3);
    selectAll(editor, shortcut);
    expect(
      editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to),
    ).toBe('  first\nsecond  ');
    selectAll(editor, shortcut);
    editor.commands.insertContent('replacement');
    expect(editor.getMarkdown()).toBe('before\n\n```js\nreplacement\n```\n\nafter');
  });

  it('keeps normal select-all outside code and handles empty code', () => {
    const { editor } = make('before\n\n```\n\n```');
    editor.commands.setTextSelection(1);
    selectAll(editor, 'Ctrl-a');
    expect(editor.state.selection.from).toBe(0);
    expect(editor.state.selection.to).toBe(editor.state.doc.content.size);
    const start = editor.state.doc.firstChild!.nodeSize + 1;
    editor.commands.setTextSelection(start);
    selectAll(editor, 'Ctrl-a');
    expect(editor.state.selection.from).toBe(start);
    expect(editor.state.selection.to).toBe(start);
  });

  it('collapses and expands without changing Markdown or firing a content update', async () => {
    const { editor } = make('```js\n  const x = 1;\n\n```');
    const before = editor.getMarkdown();
    const changed = vi.fn();
    editor.on('update', changed);
    const collapse = editor.view.dom.querySelector<HTMLButtonElement>('button')!;
    collapse.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(collapse.textContent).toBe('展开');
    expect(collapse.getAttribute('aria-expanded')).toBe('false');
    expect(editor.view.dom.querySelector('pre')!.hidden).toBe(true);
    expect(editor.getMarkdown()).toBe(before);
    collapse.click();
    expect(editor.view.dom.querySelector('pre')!.hidden).toBe(false);
    expect(editor.getHTML()).not.toContain('button');
    expect(changed).not.toHaveBeenCalled();
  });

  it('copies current code verbatim even when collapsed and reports clipboard failures', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', {
      platform: navigator.platform,
      userAgent: navigator.userAgent,
      clipboard: { writeText },
    });
    const { editor } = make('```\nold\n```');
    editor.commands.setTextSelection({ from: 1, to: 4 });
    editor.commands.insertContent('  new\nline  ');
    const [collapse, copy] = editor.view.dom.querySelectorAll<HTMLButtonElement>('button');
    collapse.click();
    copy.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('  new\nline  '));
    await vi.waitFor(() =>
      expect(editor.view.dom.querySelector('[role=status]')!.textContent).toBe('已复制'),
    );
    writeText.mockRejectedValueOnce(new Error('Denied'));
    copy.click();
    await vi.waitFor(() =>
      expect(editor.view.dom.querySelector('[role=status]')!.textContent).toBe(
        '复制失败，请重试',
      ),
    );
  });

  it('uses a clipboard fallback without secure-context support and cleans up on failure', async () => {
    vi.stubGlobal('navigator', {
      platform: navigator.platform,
      userAgent: navigator.userAgent,
    });
    const copy = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    const original = Object.getOwnPropertyDescriptor(document, 'execCommand');
    Object.defineProperty(document, 'execCommand', { configurable: true, value: copy });
    try {
      const { editor } = make('```\n\n```');
      const button = editor.view.dom.querySelectorAll<HTMLButtonElement>('button')[1];
      button.click();
      await vi.waitFor(() =>
        expect(editor.view.dom.querySelector('[role=status]')!.textContent).toBe('已复制'),
      );
      button.click();
      await vi.waitFor(() =>
        expect(editor.view.dom.querySelector('[role=status]')!.textContent).toBe(
          '复制失败，请重试',
        ),
      );
      expect(document.querySelector('textarea')).toBeNull();
    } finally {
      if (original) Object.defineProperty(document, 'execCommand', original);
      else Reflect.deleteProperty(document, 'execCommand');
    }
  });

  it('deletes the chosen code block at its current position and restores it on undo', () => {
    const first = '```js\nkeep\n```';
    const second = '```sh\n  move me  \n\n```';
    const { editor, element } = make([first, 'middle', second].join('\n\n'));
    const block = element.querySelectorAll('.code-block')[1];
    editor.commands.insertContentAt(0, {
      type: 'paragraph',
      content: [{ type: 'text', text: 'new' }],
    });
    const before = editor.getMarkdown();
    block.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!.click();
    menuItem(block, '删除').click();
    expect(editor.getMarkdown()).toBe(['new', first, 'middle'].join('\n\n'));
    expect(editor.commands.undo()).toBe(true);
    expect(editor.getMarkdown()).toBe(before);
  });

  it('keeps a paragraph for typing after deleting the only block, and guards read-only notes', () => {
    const { editor, element } = make('```\nonly\n```');
    const handle = element.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
    const menu = element.querySelector<HTMLElement>('[role="menu"]')!;
    const remove = menuItem(menu, '删除');
    editor.setEditable(false);
    handle.click();
    expect(menu.hidden).toBe(true);
    remove.click();
    expect(editor.getMarkdown()).toBe('```\nonly\n```');
    editor.setEditable(true);
    handle.click();
    remove.click();
    expect(editor.state.doc.firstChild?.type.name).toBe('paragraph');
    editor.commands.insertContent('again');
    expect(editor.getMarkdown()).toBe('again');
  });

  it.each(['', 'intro\n\n', '# Title\n\n', '```\nfirst\n```\n\n'])(
    'inserts text before code without changing previous content: %s',
    (prefix) => {
      const code = '```js\n  keep\n\n```';
      const changed = vi.fn();
      const { editor, element } = make(prefix + code, changed);
      const block = element.querySelector('.code-block:last-child')!;
      const insert = () => {
        block.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!.click();
        menuItem(block, '在上方插入段落').click();
      };
      insert();
      insert();
      editor.commands.insertContent('说明');
      expect(editor.getMarkdown()).toBe(prefix + '说明\n\n' + code);
      expect(changed).toHaveBeenLastCalledWith(editor.getMarkdown(), true);
      expect(editor.commands.undo()).toBe(true);
      expect(editor.getMarkdown()).toBe(prefix + code);
    },
  );

  it('lets ArrowUp at the very start enter a paragraph before the first code block', () => {
    const { editor } = make('```\ncode\n```');
    editor.commands.setTextSelection(1);
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
    );
    editor.commands.insertContent('intro');
    expect(editor.getMarkdown()).toBe('intro\n\n```\ncode\n```');
  });

  it.each(['', '\n\nafter', '\n\n```\nnext\n```'])(
    'enters a paragraph after code without changing nearby blocks: %s',
    (suffix) => {
      const { editor } = make(`\`\`\`\ncode\n\`\`\`${suffix}`);
      const first = editor.state.doc.firstChild!;
      expect(focusBesideCodeBlock(editor, 0, 'after')).toBe(true);
      expect(editor.state.selection.$from.parent.type.name).toBe('paragraph');
      editor.commands.insertContent('text');
      expect(editor.state.doc.firstChild).toEqual(first);
      expect(editor.state.doc.child(1).textContent).toBe(
        suffix === '\n\nafter' ? 'textafter' : 'text',
      );
      const count = editor.state.doc.childCount;
      focusBesideCodeBlock(editor, 0, 'after');
      expect(editor.state.doc.childCount).toBe(count);
      if (suffix.includes('next')) expect(editor.state.doc.lastChild!.textContent).toBe('next');
    },
  );

  it('does not insert paragraphs in a read-only editor', () => {
    const { editor } = make('```\ncode\n```');
    editor.setEditable(false);
    expect(focusBesideCodeBlock(editor, 0, 'before')).toBe(false);
    expect(focusBesideCodeBlock(editor, 0, 'after')).toBe(false);
    expect(editor.state.doc.childCount).toBe(1);
  });
});
