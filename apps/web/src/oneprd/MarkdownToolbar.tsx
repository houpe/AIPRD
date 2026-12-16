import { useRef, type ReactNode, type RefObject } from 'react';
import {
  Bold,
  Code,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  SquareCode,
  Strikethrough,
  Table2,
  Workflow,
} from 'lucide-react';
import { useI18n } from '../i18n';

export type MarkdownFormat =
  | 'bold' | 'italic' | 'strike' | 'h2' | 'h3' | 'quote'
  | 'ul' | 'ol' | 'code' | 'codeblock' | 'link' | 'table' | 'mermaid' | 'hr';

export type MarkdownEdit = { value: string; selectionStart: number; selectionEnd: number };

function wrapSelection(value: string, start: number, end: number, before: string, after: string, placeholder: string): MarkdownEdit {
  const inner = value.slice(start, end) || placeholder;
  return {
    value: value.slice(0, start) + before + inner + after + value.slice(end),
    selectionStart: start + before.length,
    selectionEnd: start + before.length + inner.length,
  };
}

function transformLines(
  value: string,
  start: number,
  end: number,
  transform: (lines: string[]) => string[],
  placeholder = '',
): MarkdownEdit {
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const nextBreak = value.indexOf('\n', end);
  const lineEnd = nextBreak === -1 ? value.length : nextBreak;
  const lines = value.slice(lineStart, lineEnd).split('\n');
  const filled = lines.map((line) => (line.trim().length ? line : placeholder));
  const next = transform(filled).join('\n');
  return {
    value: value.slice(0, lineStart) + next + value.slice(lineEnd),
    selectionStart: lineStart,
    selectionEnd: lineStart + next.length,
  };
}

function togglePrefix(value: string, start: number, end: number, prefix: string, placeholder: string): MarkdownEdit {
  return transformLines(value, start, end, (lines) => {
    const nonEmpty = lines.filter((line) => line.trim().length > 0);
    const allPrefixed = nonEmpty.length > 0 && nonEmpty.every((line) => line.startsWith(prefix));
    return lines.map((line) => (allPrefixed ? line.slice(prefix.length) : prefix + line));
  }, prefix + placeholder);
}

function insertBlock(value: string, start: number, end: number, block: string): MarkdownEdit {
  const before = value.slice(0, start);
  const after = value.slice(end);
  const leading = before.length === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trailing = after.length === 0 ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const text = leading + block + trailing;
  const cursor = start + leading.length + block.length;
  return { value: before + text + after, selectionStart: cursor, selectionEnd: cursor };
}

/** Pure Markdown editing helper shared by the toolbar and tests. */
export function applyMarkdownFormat(
  value: string,
  start: number,
  end: number,
  format: MarkdownFormat,
  zh = true,
): MarkdownEdit {
  const clampStart = Math.max(0, Math.min(start, value.length));
  const clampEnd = Math.max(clampStart, Math.min(end, value.length));
  const s = clampStart;
  const e = clampEnd;
  switch (format) {
    case 'bold':
      return wrapSelection(value, s, e, '**', '**', zh ? '加粗文本' : 'bold text');
    case 'italic':
      return wrapSelection(value, s, e, '*', '*', zh ? '斜体文本' : 'italic text');
    case 'strike':
      return wrapSelection(value, s, e, '~~', '~~', zh ? '删除文本' : 'struck text');
    case 'code':
      return wrapSelection(value, s, e, '`', '`', zh ? '代码' : 'code');
    case 'h2':
      return togglePrefix(value, s, e, '## ', zh ? '一级标题' : 'Heading 2');
    case 'h3':
      return togglePrefix(value, s, e, '### ', zh ? '二级标题' : 'Heading 3');
    case 'quote':
      return togglePrefix(value, s, e, '> ', zh ? '引用内容' : 'Quote');
    case 'ul':
      return togglePrefix(value, s, e, '- ', zh ? '列表项' : 'List item');
    case 'ol':
      return transformLines(value, s, e, (lines) => {
        const allNumbered = lines.filter((line) => line.trim().length > 0).every((line) => /^\d+\.\s/.test(line));
        return lines.map((line, index) => {
          if (allNumbered) return line.replace(/^\d+\.\s/, '');
          const bare = line.replace(/^\d+\.\s/, '');
          return `${index + 1}. ${bare}`;
        });
      }, `1. ${zh ? '列表项' : 'List item'}`);
    case 'codeblock':
      return insertBlock(
        value, s, e,
        `\`\`\`\n${value.slice(s, e) || (zh ? '代码' : 'code')}\n\`\`\``,
      );
    case 'mermaid':
      return insertBlock(
        value, s, e,
        `\`\`\`mermaid\nflowchart LR\n  A[${zh ? '开始' : 'Start'}] --> B[${zh ? '结束' : 'End'}]\n\`\`\``,
      );
    case 'table':
      return insertBlock(
        value, s, e,
        zh
          ? '| 字段 | 说明 |\n| --- | --- |\n| 示例 | 填写内容 |'
          : '| Field | Description |\n| --- | --- |\n| Example | Details |',
      );
    case 'link': {
      const label = value.slice(s, e) || (zh ? '链接文本' : 'link text');
      const result = wrapSelection(value, s, e, '[', '](https://)', label);
      const urlStart = s + 1 + label.length + 2;
      return { ...result, selectionStart: urlStart, selectionEnd: urlStart + 8 };
    }
    case 'hr':
      return insertBlock(value, s, e, '---');
    default:
      return { value, selectionStart: s, selectionEnd: e };
  }
}

export function insertMarkdownText(value: string, start: number, end: number, insert: string): MarkdownEdit {
  const cursor = start + insert.length;
  return {
    value: value.slice(0, start) + insert + value.slice(end),
    selectionStart: cursor,
    selectionEnd: cursor,
  };
}

export function MarkdownToolbar({
  textareaRef,
  value,
  onChange,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (next: string) => void;
}) {
  const { locale } = useI18n();
  const zh = locale.startsWith('zh');
  const fileRef = useRef<HTMLInputElement>(null);

  const apply = (edit: MarkdownEdit) => {
    onChange(edit.value);
    const restore = () => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(edit.selectionStart, edit.selectionEnd);
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(restore);
    } else {
      window.setTimeout(restore, 0);
    }
  };

  const run = (format: MarkdownFormat) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    apply(applyMarkdownFormat(value, start, end, format, zh));
  };

  const pickImage = (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    if (file.size > 4 * 1024 * 1024) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const el = textareaRef.current;
      const start = el?.selectionStart ?? value.length;
      const end = el?.selectionEnd ?? value.length;
      const alt = file.name.replace(/\.[a-z0-9]+$/i, '') || 'image';
      apply(insertMarkdownText(value, start, end, `![${alt}](${reader.result})`));
    };
    reader.readAsDataURL(file);
  };

  const items: Array<{ key: MarkdownFormat; label: string; icon: ReactNode } | 'sep'> = [
    { key: 'h2', label: zh ? '一级标题' : 'Heading 2', icon: <Heading2 size={14} /> },
    { key: 'h3', label: zh ? '二级标题' : 'Heading 3', icon: <Heading3 size={14} /> },
    'sep',
    { key: 'bold', label: zh ? '加粗' : 'Bold', icon: <Bold size={14} /> },
    { key: 'italic', label: zh ? '斜体' : 'Italic', icon: <Italic size={14} /> },
    { key: 'strike', label: zh ? '删除线' : 'Strikethrough', icon: <Strikethrough size={14} /> },
    'sep',
    { key: 'quote', label: zh ? '引用' : 'Quote', icon: <Quote size={14} /> },
    { key: 'ul', label: zh ? '无序列表' : 'Bullet list', icon: <List size={14} /> },
    { key: 'ol', label: zh ? '有序列表' : 'Numbered list', icon: <ListOrdered size={14} /> },
    'sep',
    { key: 'code', label: zh ? '行内代码' : 'Inline code', icon: <Code size={14} /> },
    { key: 'codeblock', label: zh ? '代码块' : 'Code block', icon: <SquareCode size={14} /> },
    { key: 'link', label: zh ? '链接' : 'Link', icon: <Link2 size={14} /> },
    { key: 'table', label: zh ? '表格' : 'Table', icon: <Table2 size={14} /> },
    { key: 'mermaid', label: zh ? 'Mermaid 流程图' : 'Mermaid diagram', icon: <Workflow size={14} /> },
    { key: 'hr', label: zh ? '分隔线' : 'Divider', icon: <Minus size={14} /> },
  ];

  return (
    <div className="oneprd-md-toolbar" role="toolbar" aria-label={zh ? 'Markdown 格式' : 'Markdown formatting'}>
      {items.map((item, index) => (
        item === 'sep' ? (
          <span key={`sep-${index}`} className="oneprd-md-sep" aria-hidden="true" />
        ) : (
          <button
            key={item.key}
            type="button"
            className="oneprd-md-btn"
            aria-label={item.label}
            title={item.label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => run(item.key)}
          >
            {item.icon}
          </button>
        )
      ))}
      <span className="oneprd-md-sep" aria-hidden="true" />
      <button
        type="button"
        className="oneprd-md-btn"
        aria-label={zh ? '插入图片' : 'Insert image'}
        title={zh ? '插入图片（≤4MB）' : 'Insert image (≤4MB)'}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => fileRef.current?.click()}
      >
        <ImageIcon size={14} />
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          pickImage(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
    </div>
  );
}
