import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useRef } from "react";

const allowedStarterKit = StarterKit.configure({
  blockquote: false,
  code: false,
  codeBlock: false,
  hardBreak: false,
  heading: false,
  horizontalRule: false,
  link: false,
  strike: false,
  underline: false,
});

function initialContent(value: string): string | object {
  if (!value.trim()) return "";
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed === "object" && parsed !== null) return parsed;
  } catch {
    // Existing plain text is deliberately loaded as text and becomes valid Tiptap JSON on input.
  }
  return value;
}

export function RichTextField({
  id,
  label,
  value,
  disabled,
  onChange,
}: {
  id: string;
  label?: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  // Values sent to the page that have not come back through `value` yet, oldest first.
  const inFlight = useRef<string[]>([]);
  const editor = useEditor({
    extensions: [allowedStarterKit],
    content: initialContent(value),
    editable: !disabled,
    immediatelyRender: false,
    onUpdate: ({ editor: current }) => {
      const next = JSON.stringify(current.getJSON());
      inFlight.current.push(next);
      onChange(next);
    },
    editorProps: {
      attributes: {
        id,
        class: "doc-rich-editor-content",
        "aria-label": label ?? "Nội dung có định dạng tối thiểu",
      },
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled, false);
  }, [disabled, editor]);

  useEffect(() => {
    if (!editor) return;
    // While the user types fast, `value` can lag behind the editor. Loading our own older value
    // again would undo the newest keystrokes, so only values from outside are loaded.
    const echoed = inFlight.current.lastIndexOf(value);
    if (echoed !== -1) {
      inFlight.current.splice(0, echoed + 1);
      return;
    }
    inFlight.current = [];
    const next = initialContent(value);
    if (JSON.stringify(editor.getJSON()) !== JSON.stringify(next)) {
      editor.commands.setContent(next, { emitUpdate: false });
    }
  }, [editor, value]);

  if (!editor) return <div className="doc-rich-editor-content" aria-busy="true" />;

  return (
    <div className={disabled ? "doc-rich-editor disabled" : "doc-rich-editor"}>
      <div className="doc-rich-toolbar" aria-label="Định dạng tối thiểu">
        <button
          type="button"
          disabled={disabled}
          aria-label="In đậm"
          aria-pressed={editor.isActive("bold")}
          className={editor.isActive("bold") ? "active" : ""}
          onClick={() => editor.chain().focus().toggleBold().run()}
        >
          B
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-label="In nghiêng"
          aria-pressed={editor.isActive("italic")}
          className={editor.isActive("italic") ? "active" : ""}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        >
          I
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-label="Danh sách dấu đầu dòng"
          aria-pressed={editor.isActive("bulletList")}
          className={editor.isActive("bulletList") ? "active" : ""}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        >
          • Danh sách
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-label="Danh sách đánh số"
          aria-pressed={editor.isActive("orderedList")}
          className={editor.isActive("orderedList") ? "active" : ""}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
        >
          1. Danh sách
        </button>
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}
