import { useState } from "react";
import { Import } from "lucide-react";
import { Field, Modal } from "@/components/ui";
import { completedCoursePreview, importError, maxImportLength, maxImportRows } from "@/lib/completed-courses";
import { useHub } from "@/lib/store";

export function CompletedCourseImport({ onClose }: { onClose: () => void }) {
  const { data, t, command, toast } = useHub();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rows = completedCoursePreview(text, data.courses);
  const tooMany = rows.length > maxImportRows;
  const count = rows.filter(row => "course" in row && !row.existing).length;
  const invalid = tooMany || rows.some(row => "error" in row);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || invalid || !count) return;
    setBusy(true);
    setError("");
    try {
      const result = await command<{ imported: number; skipped: number }>("courses/import", { text });
      toast(t(`Imported ${result.imported} course(s), skipped ${result.skipped} existing.`,
        `已导入 ${result.imported} 门课程，跳过 ${result.skipped} 门已有课程。`));
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Import failed. Try again.", "导入失败，请重试。"));
    } finally {
      setBusy(false);
    }
  }

  return <Modal wide title={t("Import completed courses", "导入已修课程")} onClose={() => { if (!busy) onClose(); }}>
    <form className="stack acad-import" onSubmit={submit}>
      <Field label={t("Paste completed courses", "粘贴已修课程")}>
        <textarea autoFocus rows={5} maxLength={maxImportLength} value={text} disabled={busy}
          aria-describedby="course-import-format" onChange={event => { setText(event.target.value); setError(""); }}
          placeholder={"ENG4U,87,1\nCHV2O,92,0.5\nLOCAL1,,1,School course"}/>
      </Field>
      <p className="muted" id="course-import-format">{t(
        "Paste up to 100 rows from a spreadsheet or enter one per line. Use code, grade (%), credits, and a name if the code is outside the catalog. You can leave the grade blank.",
        "最多粘贴 100 行表格数据，也可每行手输一门。依次填写代码、百分制成绩和学分。课程库没有的代码，最后加上课程名。成绩可以留空。")}</p>
      {tooMany ? <p className="acad-warn" role="alert">{t("Import up to 100 courses at a time.", "一次最多导入 100 门课程。")}</p>
        : rows.length > 0 && <section aria-label={t("Import preview", "导入预览")}>
          <ul className="acad-list acad-import-preview">
            {rows.map(row => <li key={row.line}>
              <small className="muted">{t(`Line ${row.line}`, `第 ${row.line} 行`)}</small>
              {"error" in row ? <span className="acad-warn">{importError(row.error, data.profile.locale)}</span>
                : <span><strong>{row.course.code}</strong> {row.course.name}
                  <small className="muted">{row.existing ? t("Already in My Courses · Skipped", "已有此课程 · 将跳过")
                    : [`${row.course.credits} ${t("credits", "学分")}`, row.course.score === null ? "" : `${row.course.score}%`].filter(Boolean).join(" · ")}</small>
                </span>}
            </li>)}
          </ul>
        </section>}
      {error && <p className="acad-warn" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>{t("Cancel", "取消")}</button>
        <button className="btn primary" type="submit" disabled={busy || invalid || !count}>
          <Import size={16}/>{busy ? t("Importing…", "正在导入…") : t(`Import ${count} course(s)`, `导入 ${count} 门课程`)}
        </button>
      </div>
    </form>
  </Modal>;
}
