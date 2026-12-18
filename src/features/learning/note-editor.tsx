import { useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { Markdown } from "@tiptap/markdown";
import { Image } from "@tiptap/extension-image";
import StarterKit from "@tiptap/starter-kit";
import { Bold, Heading2, ImagePlus, Italic, List, ListOrdered, Quote, Redo, Undo } from "lucide-react";
import { useHub } from "@/lib/store";
import { IconButton } from "./common";

const LocalImage = Image.extend({
  renderHTML({ HTMLAttributes }) {
    const { src, alt } = HTMLAttributes;
    return /^\/api\/uploads\/[a-f0-9-]{36}$/.test(src)
      ? ["img", { src, alt }] : ["span", {}, String(alt || "")];
  },
});

export default function NoteEditor({ value, onChange, courseId, onBusy }: {
  value: string; onChange: (value: string) => void; courseId: string; onBusy: (busy: boolean) => void;
}) {
  const { t, upload, data, toast } = useHub();
  const [raw, setRaw] = useState(false);
  const [uploading, setUploading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const editor = useEditor({
    extensions: [StarterKit.configure({ link: { openOnClick: false } }), Markdown, LocalImage],
    immediatelyRender: false,
    content: value, contentType: "markdown",
    editorProps: {
      attributes: { "aria-label": t("Note content", "笔记内容"), role: "textbox", "aria-multiline": "true" },
      handleClick(_view, _pos, event) {
        const href = event.target instanceof Element && event.target.closest("a")?.getAttribute("href");
        const target = href && /^\/(api\/uploads\/|notes#)([a-f0-9-]{36})(?:#page=\d+)?$/.exec(href);
        if (!href || !target) return false;
        const sources = target[1] === "notes#" ? data.notes : data.resources;
        if (!sources.some(source => source.id === target[2])) {
          toast(t("Source unavailable", "来源已不可用"));
          return true;
        }
        window.open(href, "_blank", "noopener,noreferrer");
        return true;
      },
    },
    onUpdate({ editor }) { onChange(editor.getMarkdown()); },
  });
  async function insert(file: File) {
    if (!editor || uploading) return;
    onBusy(true);
    setUploading(true);
    try {
      const resource = await upload(file, { courseId, title: file.name.slice(0, 180), category: "Lecture Notes" });
      editor.chain().focus().setImage({ src: `/api/uploads/${resource.id}`, alt: resource.title.replace(/[[\]]/g, "") }).run();
    } catch { /* The upload helper shows the error. */ }
    finally { onBusy(false); setUploading(false); }
  }
  if (!editor) return null;
  return <div className="learn-editor">
    <div className="learn-tools">
      {!raw && <div className="learn-actions">
        <IconButton icon={Bold} label={t("Bold", "加粗")} onClick={() => editor.chain().focus().toggleBold().run()} />
        <IconButton icon={Italic} label={t("Italic", "斜体")} onClick={() => editor.chain().focus().toggleItalic().run()} />
        <IconButton icon={Heading2} label={t("Heading", "标题")} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} />
        <IconButton icon={List} label={t("Bullet list", "项目列表")} onClick={() => editor.chain().focus().toggleBulletList().run()} />
        <IconButton icon={ListOrdered} label={t("Numbered list", "编号列表")} onClick={() => editor.chain().focus().toggleOrderedList().run()} />
        <IconButton icon={Quote} label={t("Quote", "引用")} onClick={() => editor.chain().focus().toggleBlockquote().run()} />
        <IconButton icon={ImagePlus} label={t("Insert image", "插入图片")} disabled={uploading} onClick={() => picker.current?.click()} />
        <IconButton icon={Undo} label={t("Undo", "撤销")} onClick={() => editor.chain().focus().undo().run()} />
        <IconButton icon={Redo} label={t("Redo", "重做")} onClick={() => editor.chain().focus().redo().run()} />
        <input hidden type="file" ref={picker} accept="image/png,image/jpeg,image/webp,image/gif" onChange={e => {
          const file = e.target.files?.[0];
          if (file) void insert(file);
          e.target.value = "";
        }} />
      </div>}
      <button className="btn small" type="button" disabled={uploading} onClick={() => {
        if (raw) editor.commands.setContent(value, { contentType: "markdown", emitUpdate: false });
        setRaw(!raw);
      }}>{raw ? t("Editor", "富文本") : t("Markdown", "Markdown 源码")}</button>
    </div>
    {raw ? <textarea rows={9} aria-label={t("Markdown", "Markdown 源码")} value={value} maxLength={250000} onChange={e => onChange(e.target.value)} /> :
      <EditorContent className="learn-prose" editor={editor} />}
  </div>;
}
