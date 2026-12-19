"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type FormEvent } from "react";
import {
  Download, FileText, FolderOpen, ImageIcon, NotebookPen, Pencil, Plus,
  Search, Sparkles, Star, Trash2, Upload,
} from "lucide-react";
import { useHub } from "@/lib/store";
import { schemas, type Note, type Resource } from "@/lib/model";
import { formatDate } from "@/lib/dates";
import { Empty, Field, Modal, PageHeader } from "@/components/ui";
import { AssistantDialog, Courses, FormActions, IconButton, Options, useLabel } from "./common";
import "./learning.css";

const NoteEditor = dynamic(() => import("./note-editor"), { ssr: false });
const Tutor = dynamic(() => import("./tutor"));
const ESL = dynamic(() => import("./esl"));
const categories = ["Textbooks", "Lecture Notes", "Course Materials", "Assignments", "Reference Documents", "Other"];

function NewItem({ notes, courseId }: { notes: boolean; courseId: string }) {
  const { t, open } = useHub();
  return <button type="button" className="btn primary" onClick={() => open(notes ? "note" : "resource", { courseId })}>
    {notes ? <><Plus size={16} />{t("New note", "新建笔记")}</> : <><Upload size={16} />{t("Upload file", "上传文件")}</>}
  </button>;
}

function Library({ courseId: fixed, notes }: { courseId?: string; notes: boolean }) {
  const { data, t, open, save, remove } = useHub();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [course, setCourse] = useState("");
  const [assistant, setAssistant] = useState<Note | Resource>();
  const label = useLabel();
  const courseId = fixed || course;
  useEffect(() => {
    if (!notes || fixed) return;
    function openSource() {
      const id = window.location.hash.slice(1);
      if (!data.notes.some(n => n.id === id)) return;
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      open("note", { id });
    }
    openSource();
    window.addEventListener("hashchange", openSource);
    return () => window.removeEventListener("hashchange", openSource);
  }, [data.notes, fixed, notes, open]);
  const items = (notes ? data.notes : data.resources).filter(item => {
    if (courseId && item.courseId !== courseId) return false;
    if (filter && ("favorite" in item ? !item.favorite : item.category !== filter)) return false;
    const fields = [item.title, ...item.tags, ...("content" in item ? [item.content, item.chapter] : [item.category])];
    return fields.join(" ").toLowerCase().includes(query.trim().toLowerCase());
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const add = <NewItem notes={notes} courseId={courseId} />;
  const search = notes ? t("Search notes and tags", "搜索笔记和标签") : t("Search files and tags", "搜索文件和标签");
  return <>
    {!fixed && <PageHeader title={notes ? t("Notes", "笔记") : t("Resources", "学习资料")}>{add}</PageHeader>}
    <section className="panel stack learn-library">
      <div className="learn-tools">
        <label className="learn-search"><Search size={16} />
          <input type="search" aria-label={search} placeholder={search} value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        {!fixed && <Courses value={course} onChange={setCourse} empty={t("All courses", "全部课程")} />}
        {notes ? <button className={`btn${filter ? " learn-active" : ""}`} type="button"
          aria-pressed={!!filter} onClick={() => setFilter(filter ? "" : "favorites")}>
          <Star size={16} fill={filter ? "currentColor" : "none"} />{t("Favorites", "收藏")}
        </button> : <select value={filter} onChange={e => setFilter(e.target.value)} aria-label={t("Category", "分类")}>
          <option value="">{t("All categories", "全部分类")}</option>
          <Options items={categories} />
        </select>}
        {fixed && add}
      </div>
      {!items.length ? <Empty icon={notes ? NotebookPen : FolderOpen}
        title={query || filter ? t("No matches", "未找到匹配项") : notes ? t("No notes yet", "暂无笔记") : t("No files yet", "暂无资料")} /> :
        <div>{items.map(item => {
          const note = "content" in item;
          const Icon = note ? NotebookPen : item.mimeType.startsWith("image/") ? ImageIcon : FileText;
          const href = `/api/uploads/${item.id}`;
          const edit = () => open(note ? "note" : "resource", { id: item.id, courseId: item.courseId });
          const code = data.courses.find(c => c.id === item.courseId)?.code;
          const parent = note && item.parentId && data.notes.find(n => n.id === item.parentId);
          const size = !note && (item.fileSize < 1048576 ? `${Math.ceil(item.fileSize / 1024)} KB` : `${(item.fileSize / 1048576).toFixed(1)} MB`);
          return <article key={item.id} className="learn-item">
            <span className={`learn-file${note ? " note" : ""}`}><Icon size={20} /></span>
            <div className="learn-info">
              {note ? <button className="learn-title" type="button" onClick={edit}>{item.title}</button> :
                <a className="learn-title" href={href} rel="noopener noreferrer" target="_blank">{item.title}</a>}
              <div className="learn-meta">{[!fixed && code, note ? item.chapter : label(item.category), size,
                formatDate(item.updatedAt, data.profile.timezone, data.profile.locale)].filter(Boolean).join(" · ")}</div>
              {parent && <button type="button" className="learn-source" onClick={() => open("note", { id: parent.id })}>
                {t("Original", "原笔记")} · {parent.title}
              </button>}
              {!!item.tags.length && <div className="learn-tags">{item.tags.map(tag =>
                <button key={tag} className="badge" type="button" onClick={() => setQuery(tag)}>#{tag}</button>)}</div>}
            </div>
            <div className="learn-actions">
              {note ? <IconButton icon={Star} active={item.favorite} label={item.favorite ? t("Unfavorite", "取消收藏") : t("Favorite", "收藏")}
                onClick={() => void save("notes", { id: item.id, favorite: !item.favorite }).catch(() => {})} /> :
                <a className="icon-btn" href={`${href}?download=1`} download aria-label={t("Download", "下载")} title={t("Download", "下载")}>
                  <Download size={17} />
                </a>}
              <IconButton icon={Sparkles} label={t("Study with AI", "AI 辅导")} onClick={() => setAssistant(item)} />
              <IconButton icon={Pencil} label={t("Edit", "编辑")} onClick={edit} />
              <IconButton icon={Trash2} label={t("Delete", "删除")} onClick={() => void remove(note ? "notes" : "resources", item.id)} />
            </div>
          </article>;
        })}</div>}
    </section>
    {assistant && <AssistantDialog item={assistant} onClose={() => setAssistant(undefined)} />}
  </>;
}

function ItemDialog({ item }: { item?: Resource | Note }) {
  const { dialog, t, save, upload, close } = useHub();
  const note = dialog?.kind === "note";
  const existing = item && "content" in item ? item : undefined;
  const [file, setFile] = useState<File>();
  const [title, setTitle] = useState(item?.title || "");
  const [content, setContent] = useState(existing?.content || "");
  const [courseId, setCourse] = useState(item?.courseId || dialog?.courseId || "");
  const [progress, setProgress] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || imageBusy) return;
    const fields = new FormData(e.currentTarget);
    const tags = [...new Set(String(fields.get("tags")).split(/[,，]/).map(x => x.trim()).filter(Boolean))];
    const common = { title: title.trim(), tags, courseId };
    const values = note
      ? { ...common, content, chapter: fields.get("chapter"), favorite: fields.has("favorite") }
      : { ...common, category: String(fields.get("category")) };
    const schema = note ? schemas.notes : schemas.resources.omit({ mimeType: true, fileSize: true, filePath: true });
    const result = schema.safeParse(values);
    if (!result.success) {
      const field = result.error.issues[0].path[0];
      setError(field === "title" ? t("Enter a title.", "请输入标题。")
        : field === "tags" ? t("Use up to 40 tags of 60 characters each.", "最多添加 40 个标签，每个标签不超过 60 个字符。")
        : field === "content" ? t("Notes can contain up to 250,000 characters.", "笔记正文不能超过 250,000 个字符。")
        : t("Check the fields and selected course.", "请检查填写的内容和所选课程。"));
      return;
    }
    setError("");
    setBusy(true);
    try {
      if (note || item) await save(note ? "notes" : "resources", { ...values, id: item?.id });
      else if (file) await upload(file, { title, category: String(fields.get("category")), tags: tags.join(","), courseId }, setProgress);
      else return;
      close();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : t("Could not save.", "保存失败。"));
    } finally { setBusy(false); setProgress(undefined); }
  }
  return <Modal wide={note} onClose={close} title={note
    ? item ? t("Edit note", "编辑笔记") : t("New note", "新建笔记")
    : item ? t("Edit resource", "编辑资料") : t("Upload file", "上传文件")}>
    <form className="stack" onSubmit={submit}>
      {!note && !item && <Field label={t("File", "文件")}>
        <span className="learn-picker">
          <span className="btn" aria-hidden="true"><FolderOpen size={16} />{t("Choose file", "选择文件")}</span>
          <span className="learn-wrap muted" aria-hidden="true">{file?.name || t("No file chosen", "尚未选择文件")}</span>
          <input type="file" aria-label={t("File", "文件")} accept=".pdf,.docx,.pptx,.txt,.md,.markdown,image/png,image/jpeg,image/webp,image/gif" required
            onChange={e => {
              const selected = e.target.files?.[0];
              setFile(selected);
              if (!title || title === file?.name) setTitle(selected?.name.slice(0, 180) || "");
            }} />
        </span>
      </Field>}
      <Field label={t("Title", "标题")}>
        <input required autoFocus={note || !!item} value={title} onChange={e => setTitle(e.target.value)} maxLength={180} />
      </Field>
      <div className="form-grid">
        <Field label={t("Course", "课程")}><Courses value={courseId} onChange={setCourse} /></Field>
        {note ? <Field label={t("Chapter", "章节")}><input name="chapter" maxLength={160} defaultValue={existing?.chapter} /></Field> :
          <Field label={t("Category", "分类")}>
            <select name="category" defaultValue={item && "category" in item ? item.category : "Course Materials"}>
              <Options items={categories} />
            </select>
          </Field>}
      </div>
      <Field label={t("Tags", "标签")}>
        <input name="tags" defaultValue={item?.tags.join(", ")} placeholder={t("Comma-separated", "用逗号分隔")} />
      </Field>
      {note && <>
        <NoteEditor value={content} onChange={setContent} courseId={courseId} onBusy={setImageBusy} />
        <label className="row"><input name="favorite" type="checkbox" defaultChecked={existing?.favorite} />
          {t("Favorite", "收藏")}
        </label>
      </>}
      {progress != null && <progress aria-label={t("Upload progress", "上传进度")} className="learn-progress" max="100" value={progress} />}
      {error && <p role="alert" className="learn-error">{error}</p>}
      <FormActions busy={busy || imageBusy}>{!note && !item ? t("Upload", "上传") : t("Save", "保存")}</FormActions>
    </form>
  </Modal>;
}

export function LearningDialogs() {
  const { data, dialog } = useHub();
  if (!dialog || !["resource", "note"].includes(dialog.kind)) return null;
  const pool = dialog.kind === "note" ? data.notes : data.resources;
  return <ItemDialog key={dialog.id || dialog.kind} item={pool.find(x => x.id === dialog.id)} />;
}

export function CourseResources({ courseId }: { courseId: string }) {
  return <Library courseId={courseId} notes={false} />;
}

export function CourseNotes({ courseId }: { courseId: string }) {
  return <Library courseId={courseId} notes />;
}

export function Learning({ page }: { page: string }) {
  if (page === "esl") return <ESL />;
  if (page === "tutor") return <Tutor />;
  if (page === "resources" || page === "notes") return <Library key={page} notes={page === "notes"} />;
  return null;
}
