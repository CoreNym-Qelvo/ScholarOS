import { useEffect, useRef, useState } from "react";
import {
  BookOpen, Download, ExternalLink, Eye, FileText, Files, ImageIcon, LoaderCircle, Pencil, RefreshCw,
  Search, Sparkles, Trash2, Upload, X,
} from "lucide-react";
import { Empty, Field, Modal, Tip } from "@/components/ui";
import type { Material, Source } from "@/lib/assistant";
import { formatDate } from "@/lib/dates";
import type { Resource } from "@/lib/model";
import { useHub } from "@/lib/store";
import { IconButton, useLabel } from "../learning/common";
import { locationText, PassageReader, useAIEnabled, useCourseRequest, type CourseScope } from "./shared";

export type ReadTarget = Pick<Source, "resourceId" | "index">;
export type PreviewTarget = ReadTarget & Partial<Source>;
type UploadItem = { id: string; file: File; progress?: number; error?: string };
const processing = (item?: Material) => item?.status === "extracting" || item?.status === "analyzing";

const scanMessages: Record<string, string> = {
  "OCR unavailable. Enable image recognition to extract text.": "请开启图片识别以提取文字。",
  "OCR unavailable. Scanned text could not be extracted.": "未启用文字识别，未能提取扫描内容。",
  "OCR limit reached. Split scans into files of 30 pages or fewer.": "已达到识别上限，请将扫描件拆成每份不超过 30 页的文件。",
  "OCR found no readable text.": "未识别到可读文字。",
  "could not read the entire page. Check the original PDF.": "页面提取不完整，请检查 PDF 原件。",
  "no readable text.": "没有可读文字。",
  "The document contains no readable text.": "资料中没有可读文字。",
  "This file format is not supported for text extraction.": "不支持从该格式提取文字。",
};

function Warnings({ items }: { items: string[] }) {
  const { t, data: { profile } } = useHub();
  const rows = items.map((item, i) => {
    const [, prefix = "", message] = /^(?:(.+?:) )?(.+)$/s.exec(item) || ["", "", item];
    const translated = Object.hasOwn(scanMessages, message) ? scanMessages[message] : message;
    return <p key={i} className="assistant-warning">
      {t(item, `${locationText(prefix, profile.locale)}${translated}`)}
    </p>;
  });
  if (rows.length <= 1) return rows;
  return <details className="assistant-warning">
    <summary>{t(`${rows.length} processing notes`, `${rows.length} 条处理提示`)}</summary>
    {rows}
  </details>;
}

function Rename({ file, onClose, onUpdate }: {
  file: Resource; onClose: () => void; onUpdate: CourseScope["onUpdate"];
}) {
  const { t, save } = useHub();
  const [value, setValue] = useState(file.title);
  const [busy, setBusy] = useState(false);
  return <Modal title={t("Rename file", "重命名文件")} onClose={onClose}>
    <form onSubmit={async e => {
      e.preventDefault();
      if (busy || !value.trim()) return;
      setBusy(true);
      try {
        await save("resources", { id: file.id, title: value.trim() });
        onClose();
        await onUpdate();
      } catch { setBusy(false); }
    }}>
      <Field label={t("File name", "文件名称")}>
        <input autoFocus required maxLength={180} value={value} onChange={e => setValue(e.target.value)} />
      </Field>
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>{t("Cancel", "取消")}</button>
        <button type="submit" className="btn primary" disabled={busy || !value.trim()}>{t("Save", "保存")}</button>
      </div>
    </form>
  </Modal>;
}

export function Preview({ target, file, material, onClose, onRead }: {
  target: PreviewTarget; file: Resource; material?: Material; onClose: () => void; onRead: (target: ReadTarget) => void;
}) {
  const { t } = useHub();
  const href = `/api/uploads/${file.id}`;
  const office = file.mimeType.includes("officedocument");
  function sourceLink(source = "") {
    const page = file.mimeType === "application/pdf" && source.match(/\bPage (\d+)/)?.[1];
    return <a className="btn small" target="_blank" rel="noopener noreferrer"
      href={`${href}${office ? "?download=1" : page ? `#page=${page}` : ""}`}>
      {office ? <><Download size={15} />{t("Download original", "下载原件")}</> :
        <><ExternalLink size={15} />{t("Open original", "打开原件")}</>}
    </a>;
  }
  return <Modal title={file.title} wide onClose={onClose}>
    <div className="stack assistant-preview">
      {target.chapter && <strong>{target.chapter}</strong>}
      {file.mimeType.startsWith("image/") && <img src={href} alt={file.title} />}
      {material?.count ? <PassageReader courseId={file.courseId} resourceId={file.id} initial={target.index}>
        {({ source, text }, index) => {
          const quote = index === target.index ? target.quote || "" : "";
          const at = quote ? text.indexOf(quote) : -1;
          return <>
            <p key={index} className="learn-original assistant-passage">
              {at < 0 ? text : <>{text.slice(0, at)}<mark>{quote}</mark>{text.slice(at + quote.length)}</>}
            </p>
            <div className="actions">
              {sourceLink(source)}
              <button type="button" className="btn small" onClick={() => onRead({ resourceId: file.id, index })}>
                <BookOpen size={15} />{t("Beginner mode", "初学者模式")}
              </button>
            </div>
          </>;
        }}
      </PassageReader> : <>
        {!file.mimeType.startsWith("image/") && <p className="muted">
          {t("No extracted text yet.", "尚未提取到原文。")}
        </p>}
        <div className="actions">{sourceLink(target.location)}</div>
      </>}
    </div>
  </Modal>;
}

export function Materials({ courseId, files, materials, onUpdate, onPreview }: {
  courseId: string; files: Resource[]; materials: Material[]; onUpdate: CourseScope["onUpdate"];
  onPreview: (target: PreviewTarget) => void;
}) {
  const { data: { profile }, t, upload, remove } = useHub();
  const enabled = useAIEnabled();
  const request = useCourseRequest(courseId);
  const label = useLabel();
  const picker = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [renaming, setRenaming] = useState<Resource>();
  const [query, setQuery] = useState("");
  const byId = new Map(materials.map(item => [item.resourceId, item]));
  const active = pending.length > 0 || materials.some(processing);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    async function poll() {
      await onUpdate();
      if (!stopped) timer = setTimeout(poll, 2000);
    }
    let timer = setTimeout(poll, 2000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [active, onUpdate]);

  async function analyze(resourceId: string) {
    setPending(prev => [...prev, resourceId]);
    setErrors(prev => ({ ...prev, [resourceId]: "" }));
    try {
      await request("process", { resourceId });
    } catch (error) {
      if (error instanceof Error) setErrors(prev => ({ ...prev, [resourceId]: error.message }));
    } finally {
      await onUpdate();
      setPending(prev => prev.filter(id => id !== resourceId));
    }
  }

  function dismiss(id: string) {
    setUploads(prev => prev.filter(item => item.id !== id));
  }
  async function addFiles(chosen: File[]) {
    const queue = chosen.map(file => ({ file, id: crypto.randomUUID() }));
    setQuery("");
    setUploads(prev => [...prev, ...queue]);
    // Bound concurrent extraction and OCR for large multi-file selections.
    async function worker() {
      while (queue.length) {
        const { id, file } = queue.shift()!;
        const update = (fields: Partial<UploadItem>) => setUploads(prev =>
          prev.map(item => item.id === id ? { ...item, ...fields } : item));
        try {
          update({ progress: 0 });
          const result = await upload(file, {
            courseId, title: file.name.slice(0, 180), category: "Course Materials", tags: "",
          }, progress => update({ progress }));
          dismiss(id);
          await analyze(result.id);
        } catch (e) {
          update({ error: e instanceof Error ? e.message : t("Upload failed.", "上传失败。") });
        }
      }
    }
    await Promise.all([worker(), worker()]);
  }
  async function deleteFile(file: Resource) {
    const deleted = await remove("resources", file.id, t(
      `Delete "${file.title}", its extracted text, search index and concepts? Past scores and saved mistake records will remain.`,
      `删除“${file.title}”及其提取的原文、检索索引和知识点吗？过往成绩和错题快照将保留。`,
    ));
    if (deleted) await onUpdate();
  }
  const shown = files.filter(file => file.title.toLowerCase().includes(query.trim().toLowerCase()));
  const uploadButton = <button className="btn primary" type="button" onClick={() => picker.current?.click()}>
    <Upload size={16} />{t("Upload files", "上传文件")}
  </button>;
  return <section className="panel stack assistant-files">
    <input hidden type="file" multiple ref={picker} aria-label={t("Course files", "课程文件")}
      accept=".pdf,.docx,.pptx,.txt,.md,.markdown,.jpg,.jpeg,.png" onChange={e => {
        const chosen = Array.from(e.target.files || []);
        e.target.value = "";
        if (chosen.length) void addFiles(chosen);
      }} />
    {files.length || uploads.length ? <div className="learn-tools">
      <label className="learn-search"><Search size={16} />
        <input type="search" aria-label={t("Search files", "搜索文件")} placeholder={t("Search files", "搜索文件")}
          value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      {uploadButton}
    </div> : <Empty icon={Files} title={t("No course materials yet", "这门课还没有资料")}
      description="PDF · DOCX · PPTX · TXT · Markdown · JPG · PNG">{uploadButton}</Empty>}
    {uploads.map(({ id, file, error, progress }) => <div key={id} className="row assistant-upload">
      <div className="learn-info">
        <strong>{file.name}</strong>
        {error ? <p className="learn-error" role="alert">{error}</p> : <>
          <div className="learn-meta">{progress == null ? t("Queued", "等待上传") : `${t("Uploading", "上传中")} · ${progress}%`}</div>
          <progress className="learn-progress" value={progress ?? 0} max="100" aria-label={file.name} />
        </>}
      </div>
      {error && <>
        <IconButton label={t("Retry upload", "重新上传")} icon={RefreshCw}
          onClick={() => { dismiss(id); void addFiles([file]); }} />
        <IconButton label={t("Dismiss", "关闭")} icon={X} onClick={() => dismiss(id)} />
      </>}
    </div>)}
    {!shown.length && !!files.length && <Empty title={t("No matching files", "未找到匹配文件")} />}
    {!!shown.length && <div>{shown.map(file => {
      const item = byId.get(file.id);
      const busy = pending.includes(file.id) || processing(item);
      const error = item?.error || errors[file.id];
      const status = busy ? item?.status === "analyzing" ? t("Analyzing", "分析中") : t("Extracting", "提取中") :
        error || item?.status === "failed" ? t("Failed", "处理失败") :
          item?.status === "ready" ? t("Analyzed", "分析完成") :
            item?.status === "extracted" ? t("Text extracted", "已提取原文") : t("Unprocessed", "待处理");
      const size = file.fileSize < 1048576 ? `${Math.ceil(file.fileSize / 1024)} KB` : `${(file.fileSize / 1048576).toFixed(1)} MB`;
      const preview = () => onPreview({ resourceId: file.id, index: 0 });
      const retry = error || item?.status === "failed";
      const action = retry ? t("Retry", "重新处理") : item?.status === "ready" ? t("Reanalyze", "重新分析") :
        enabled ? t("Analyze", "分析资料") : t("Extract text", "提取原文");
      const progress = processing(item) ? item!.progress : 0;
      return <article key={file.id} className="learn-item">
        <span className="learn-file">{file.mimeType.startsWith("image/") ? <ImageIcon size={20} /> : <FileText size={20} />}</span>
        <div className="learn-info">
          <button className="learn-title" type="button" onClick={preview}>{file.title}</button>
          <div className="learn-meta">
            {size} · {formatDate(file.createdAt, profile.timezone, profile.locale, { dateStyle: "medium", timeStyle: "short" })}
          </div>
          <div className="assistant-file-status" data-status={busy ? "busy" : item?.status}>
            {busy && <LoaderCircle size={13} className="learn-spin" />}{status}
            {busy && <> · {progress}%<progress className="learn-progress" value={progress} max="100" aria-label={status} /></>}
          </div>
          {!busy && error && <p className="learn-error" role="alert">{label(error)}</p>}
          {!busy && !!item?.warnings.length && <Warnings items={item.warnings} />}
        </div>
        <div className="learn-actions">
          {!busy && (enabled || !item?.count || retry) && <button className="btn small" type="button" onClick={() => void analyze(file.id)}>
            {retry || item?.count ? <RefreshCw size={14} /> : <Sparkles size={14} />}{action}
          </button>}
          <IconButton label={t("Preview", "预览")} icon={Eye} onClick={preview} />
          <Tip label={t("Download", "下载")}>
            <a className="icon-btn" href={`/api/uploads/${file.id}?download=1`} download aria-label={t("Download", "下载")}>
              <Download size={17} />
            </a>
          </Tip>
          <IconButton label={t("Rename", "重命名")} icon={Pencil} onClick={() => setRenaming(file)} />
          <IconButton label={t("Delete", "删除")} icon={Trash2} onClick={() => void deleteFile(file)} />
        </div>
      </article>;
    })}</div>}
    {renaming && <Rename file={renaming} onClose={() => setRenaming(undefined)} onUpdate={onUpdate} />}
  </section>;
}
