import type { Editor } from '@tiptap/core';
import CodeBlock from '@tiptap/extension-code-block';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

const CODE_GROUP_SIZE = 4096;

function groupCodeLines(doc: ProseMirrorNode) {
  const groups: Decoration[] = [];
  doc.descendants((node, position) => {
    if (node.type.name !== 'codeBlock') return !node.isTextblock;
    if (node.content.size < 2 * CODE_GROUP_SIZE) return false;
    const text = node.textContent;
    let from = 0;
    // Break only after real newlines so layout can reuse the unaffected groups.
    while (from < text.length) {
      const newline = text.indexOf('\n', from + CODE_GROUP_SIZE);
      if (newline < 0 || newline + 1 === text.length) break;
      const to = newline + 1;
      groups.push(
        Decoration.inline(position + 1 + from, position + 1 + to, { class: 'code-lines' }),
      );
      from = to;
    }
    return false;
  });
  return DecorationSet.create(doc, groups);
}

export function focusBesideCodeBlock(editor: Editor, position: number, side: 'before' | 'after') {
  if (!editor.isEditable) return false;
  const { state, view } = editor;
  const node = state.doc.nodeAt(position);
  if (node?.type.name !== 'codeBlock') return false;
  const before = side === 'before';
  const boundary = state.doc.resolve(before ? position : position + node.nodeSize);
  const adjacent = before ? boundary.nodeBefore : boundary.nodeAfter;
  const reuse = adjacent?.type.name === 'paragraph' && (!before || adjacent.content.size === 0);
  const tr = state.tr;
  if (!reuse) closeHistory(tr).insert(boundary.pos, state.schema.nodes.paragraph.create());
  const cursor = before && reuse ? boundary.pos - 1 : boundary.pos + 1;
  tr.setSelection(TextSelection.create(tr.doc, cursor));
  view.dispatch(tr);
  view.focus();
  return true;
}

async function copyCode(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const active = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  try {
    field.select();
    if (!document.execCommand('copy')) throw new Error('Copy rejected');
  } finally {
    field.remove();
    if (active instanceof HTMLElement) active.focus();
  }
}

function codeBlockActions(editor: Editor, getPos: () => number | undefined, onCopy: () => void) {
  const dom = document.createElement('div');
  dom.className = 'code-block-actions';
  dom.contentEditable = 'false';
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'code-block-handle';
  handle.draggable = true;
  handle.title = '拖动代码块，或点击打开菜单';
  handle.setAttribute('aria-label', '代码块操作');
  handle.setAttribute('aria-haspopup', 'menu');
  handle.setAttribute('aria-expanded', 'false');
  const menu = document.createElement('div');
  menu.className = 'code-block-menu';
  menu.hidden = true;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', '代码块操作');
  const item = (label: string) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.tabIndex = -1;
    button.textContent = label;
    button.setAttribute('role', 'menuitem');
    menu.append(button);
    return button;
  };
  const copy = item('复制');
  const insert = item('在上方插入段落');
  const remove = item('删除');
  const items = [copy, insert, remove];
  dom.append(handle, menu);

  const dismiss = (event: Event) => {
    if (event.target instanceof Node && !dom.contains(event.target)) close();
  };
  const close = () => {
    menu.hidden = true;
    handle.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', dismiss, true);
  };
  handle.onclick = () => {
    if (!editor.isEditable || !menu.hidden) return close();
    menu.hidden = false;
    handle.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', dismiss, true);
    copy.focus();
  };
  menu.onkeydown = (event) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      close();
      handle.focus();
      if (event.key === 'Tab') return;
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const index = items.findIndex((button) => button === document.activeElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(index + step + items.length) % items.length].focus();
    } else return;
    event.preventDefault();
  };
  copy.onclick = () => {
    close();
    handle.focus();
    onCopy();
  };
  insert.onclick = () => {
    close();
    const pos = getPos();
    if (pos !== undefined) focusBesideCodeBlock(editor, pos, 'before');
  };
  remove.onclick = () => {
    close();
    const pos = getPos();
    if (!editor.isEditable || pos === undefined) return;
    const node = editor.state.doc.nodeAt(pos);
    if (node?.type.name !== 'codeBlock') return;
    editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize));
    editor.view.focus();
  };
  handle.ondragstart = (event) => {
    close();
    const pos = getPos();
    if (!editor.isEditable || pos === undefined) return event.preventDefault();
    const { state, view } = editor;
    view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, pos)));
  };
  return { dom, destroy: close };
}

export const NoteCodeBlock = CodeBlock.extend({
  addKeyboardShortcuts() {
    const selectCode = () => {
      const { $from, $to } = this.editor.state.selection;
      if ($from.parent.type.name !== this.name || !$from.sameParent($to)) return false;
      return this.editor.commands.setTextSelection({ from: $from.start(), to: $from.end() });
    };
    return { ...this.parent?.(), 'Meta-a': selectCode, 'Ctrl-a': selectCode };
  },
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin<DecorationSet>({
        state: {
          init: (_, state) => groupCodeLines(state.doc),
          apply: (tr, groups) => (tr.docChanged ? groupCodeLines(tr.doc) : groups),
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
          handleClick: (view, _position, event) => {
            const last = view.state.doc.lastChild;
            if (event.target !== view.dom || last?.type.name !== this.name) return false;
            const position = view.state.doc.content.size - last.nodeSize;
            const dom = view.nodeDOM(position);
            if (
              !(dom instanceof HTMLElement) ||
              event.clientY < dom.getBoundingClientRect().bottom
            )
              return false;
            return focusBesideCodeBlock(this.editor, position, 'after');
          },
        },
      }),
    ];
  },
  addNodeView() {
    return ({ editor, node, getPos }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.className = 'code-block';
      const frame = document.createElement('div');
      frame.className = 'code-block-frame';
      const controls = document.createElement('div');
      controls.className = 'code-block-controls';
      controls.contentEditable = 'false';
      const collapse = document.createElement('button');
      collapse.type = 'button';
      collapse.textContent = '收起';
      collapse.setAttribute('aria-expanded', 'true');
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = '复制代码';
      const status = document.createElement('span');
      status.setAttribute('role', 'status');
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      const updateLanguage = () => {
        code.className = current.attrs.language ? `language-${current.attrs.language}` : '';
      };
      updateLanguage();
      pre.append(code);
      controls.append(collapse, status, copy);
      frame.append(controls, pre);
      dom.append(frame);
      collapse.onclick = () => {
        collapse.focus();
        pre.hidden = !pre.hidden;
        collapse.textContent = pre.hidden ? '展开' : '收起';
        collapse.setAttribute('aria-expanded', String(!pre.hidden));
      };
      const copyCurrentCode = async () => {
        status.textContent = '';
        try {
          await copyCode(current.textContent);
          status.textContent = '已复制';
        } catch {
          status.textContent = '复制失败，请重试';
        }
      };
      copy.onclick = copyCurrentCode;
      const actions = codeBlockActions(editor, getPos, copyCurrentCode);
      dom.append(actions.dom);
      dom.onmousedown = (event) => {
        if (event.target !== dom || event.button !== 0) return;
        const position = getPos();
        const side = event.clientY < frame.getBoundingClientRect().top ? 'before' : 'after';
        if (position !== undefined && focusBesideCodeBlock(editor, position, side))
          event.preventDefault();
      };
      return {
        dom,
        contentDOM: code,
        update(next) {
          if (next.type !== current.type) return false;
          const languageChanged = next.attrs.language !== current.attrs.language;
          current = next;
          if (languageChanged) updateLanguage();
          return true;
        },
        destroy: actions.destroy,
        stopEvent: (event) =>
          event.target instanceof Node &&
          (controls.contains(event.target) || actions.dom.contains(event.target)) &&
          !event.type.startsWith('drag') &&
          event.type !== 'drop',
        ignoreMutation: (mutation) =>
          mutation.type !== 'selection' &&
          (!code.contains(mutation.target) ||
            (mutation.type === 'attributes' && mutation.target === code)),
      };
    };
  },
});
