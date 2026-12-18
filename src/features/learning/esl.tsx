import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, Layers, Pencil, Plus, RotateCcw, Search, Sparkles, Star, Trash2 } from "lucide-react";
import { Empty, Field, Modal, PageHeader } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { schemas, type Word } from "@/lib/model";
import { useHub } from "@/lib/store";
import type { Mode } from "@/lib/tutor";
import { AccessNotice, AiStatus, Courses, IconButton, Options, Prose, useAssistant, useLabel } from "./common";

function WordEditor({ item, onClose }: { item?: Word; onClose: () => void }) {
  const { t, save, aiAvailable, data: { profile } } = useHub();
  const [word, setWord] = useState(item?.word || "");
  const [definition, setDefinition] = useState(item?.definition || "");
  const [courseId, setCourse] = useState(item?.courseId || "");
  const [suggestion, setSuggestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ai = useAssistant();
  async function lookUp() {
    const result = await ai.ask({ prompt: word, mode: "Vocabulary", courseId, persist: false });
    if (result) setSuggestion(result.content.slice(0, 16000));
  }
  return <Modal title={item ? t("Edit word", "编辑单词") : t("Add word", "添加单词")} onClose={onClose}>
    <form className="stack" onSubmit={async e => {
      e.preventDefault();
      const fields = new FormData(e.currentTarget);
      const parsed = schemas.words.safeParse({
        ...item, word, definition, courseId, example: fields.get("example"), level: Number(fields.get("level")),
      });
      if (!parsed.success) {
        const field = parsed.error.issues[0].path[0];
        setError(field === "word" ? t("Enter a word or phrase.", "请输入单词或短语。")
          : field === "level" ? t("Choose a whole number from 0 to 10.", "熟练度必须为 0 到 10 之间的整数。")
          : t("Check the definition, example and selected course.", "请检查释义、例句和所选课程。"));
        return;
      }
      setError("");
      setBusy(true);
      try {
        await save("words", { ...parsed.data, id: item?.id });
        onClose();
      } catch { setBusy(false); }
    }}>
      <Field label={t("Word or phrase", "单词或短语")}>
        <input autoFocus required maxLength={180} disabled={ai.busy} value={word} onChange={e => {
          setWord(e.target.value);
          setSuggestion("");
        }} />
      </Field>
      <div className="form-grid">
        <Field label={t("Course", "课程")}><Courses value={courseId} onChange={setCourse} /></Field>
        <Field label={t("Proficiency", "熟练度")}>
          <input name="level" type="number" min="0" max="10" required defaultValue={item?.level ?? 0} />
        </Field>
      </div>
      <Field label={t("Definition", "释义")}>
        <textarea rows={4} maxLength={16000} value={definition} onChange={e => setDefinition(e.target.value)} />
      </Field>
      {aiAvailable && profile.aiEnabled ? <div className="learn-tools">
        <button className="btn small" type="button" disabled={ai.busy || !word.trim()} onClick={lookUp}>
          <Sparkles size={15} />{t("Look up", "查询释义")}
        </button>
        {suggestion && <button className="btn small" type="button" onClick={() => { setDefinition(suggestion); setSuggestion(""); }}>
          <Check size={15} />{t("Use definition", "采用释义")}
        </button>}
      </div> : <AccessNotice />}
      <AiStatus ai={ai} />
      {suggestion && <Prose>{suggestion}</Prose>}
      <Field label={t("Example sentence", "例句")}>
        <textarea rows={2} name="example" maxLength={16000} defaultValue={item?.example} />
      </Field>
      {error && <p role="alert" className="learn-error">{error}</p>}
      <div className="actions end">
        <button className="btn" type="button" onClick={onClose}>{t("Cancel", "取消")}</button>
        <button className="btn primary" type="submit" disabled={busy || ai.busy}>{t("Save", "保存")}</button>
      </div>
    </form>
  </Modal>;
}

function Vocabulary({ edit }: { edit: (word: Word) => void }) {
  const { t, data, save, remove } = useHub();
  const [search, setSearch] = useState("");
  const [course, setCourse] = useState("");
  const [favorites, setFavorites] = useState(false);
  const words = data.words.filter(w => (!course || w.courseId === course) && (!favorites || w.favorite) &&
    [w.word, w.definition, w.example].join(" ").toLowerCase().includes(search.toLowerCase().trim()));
  return <section className="panel stack">
    <div className="learn-tools">
      <label className="learn-search"><Search size={16} />
        <input type="search" aria-label={t("Search words", "搜索单词")} placeholder={t("Search words", "搜索单词")}
          value={search} onChange={e => setSearch(e.target.value)} />
      </label>
      <Courses value={course} onChange={setCourse} empty={t("All courses", "全部课程")} />
      <button className={`btn${favorites ? " learn-active" : ""}`} type="button" aria-pressed={favorites} onClick={() => setFavorites(!favorites)}>
        <Star size={15} fill={favorites ? "currentColor" : "none"} />{t("Favorites", "收藏")}
      </button>
    </div>
    {!words.length ? <Empty icon={BookOpen} title={data.words.length ? t("No matches", "未找到匹配项") : t("No words yet", "暂无单词")} /> :
      <div>{words.map(w => <article className="learn-item" key={w.id}>
        <div className="learn-info">
          <button className="learn-title" type="button" onClick={() => edit(w)}>{w.word}</button>
          <div className="learn-meta">{t("Level", "熟练度")} {w.level}/10 · {t("Next review", "下次复习")} {w.nextReview ?
            formatDate(w.nextReview, data.profile.timezone, data.profile.locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
            : t("Now", "现在")}</div>
          <Prose>{w.definition}</Prose>
          {w.example && <em className="muted">{w.example}</em>}
        </div>
        <div className="learn-actions">
          <IconButton icon={Star} active={w.favorite} label={w.favorite ? t("Unfavorite", "取消收藏") : t("Favorite", "收藏")}
            onClick={() => void save("words", { id: w.id, favorite: !w.favorite }).catch(() => {})} />
          <IconButton icon={Pencil} label={t("Edit", "编辑")} onClick={() => edit(w)} />
          <IconButton icon={Trash2} label={t("Delete", "删除")} onClick={() => void remove("words", w.id)} />
        </div>
      </article>)}</div>}
  </section>;
}

function Flashcards({ due, reviewId }: { due: Word[]; reviewId: string }) {
  const { t, data, remove, save } = useHub();
  const [revealed, setRevealed] = useState("");
  const [busy, setBusy] = useState(false);
  const [courseId, setCourse] = useState("");
  const selected = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = selected.current;
    if (!row) return;
    const history = row.closest("details");
    if (history) history.open = true;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "center" });
  }, [reviewId]);
  const queue = due.filter(w => !courseId || w.courseId === courseId);
  const current = queue[0];
  const reviews = data.reviews.filter(r => !courseId || r.courseId === courseId);
  async function review(success: boolean) {
    if (!current || busy) return;
    setBusy(true);
    try {
      await save("reviews", { title: current.word, wordId: current.id, courseId: current.courseId, success });
      setRevealed("");
    } catch { /* Save errors are shown by the workspace. */ }
    finally { setBusy(false); }
  }
  return <section className="panel stack">
    <div className="learn-tools">
      <Courses value={courseId} onChange={setCourse} empty={t("All courses", "全部课程")} />
      <span className="muted">{t(`${queue.length} due`, `待复习 ${queue.length} 张`)}</span>
    </div>
    {!current ? <Empty icon={Layers} title={data.words.length ? t("All caught up", "复习完成") : t("No words yet", "暂无单词")} /> :
      <div className="learn-card stack">
        <h2>{current.word}</h2>
        {revealed !== current.id ?
          <button type="button" className="btn" onClick={() => setRevealed(current.id)}>{t("Reveal", "查看释义")}</button> : <>
            <Prose>{current.definition}</Prose><em className="muted">{current.example}</em>
            <div className="learn-tools">
              <button type="button" className="btn" disabled={busy} onClick={() => review(false)}>
                <RotateCcw size={16} />{t("Again", "再练习")}
              </button>
              <button type="button" className="btn primary" disabled={busy} onClick={() => review(true)}>
                <Check size={16} />{t("Got it", "已掌握")}
              </button>
            </div>
          </>}
      </div>}
    {!!reviews.length && <details className="learn-history">
      <summary>{t("Review history", "复习历史")} ({reviews.length})</summary>
      {reviews.map(r => <div className={`between${r.id === reviewId ? " current" : ""}`} key={r.id}
        id={r.id} ref={r.id === reviewId ? selected : undefined} tabIndex={-1}>
        <span className="learn-wrap">{r.title} · {r.success ? t("Got it", "已掌握") : t("Again", "再练习")} · {" "}
          {formatDate(r.createdAt, data.profile.timezone, data.profile.locale, { dateStyle: "medium", timeStyle: "short" })}</span>
        <IconButton icon={Trash2} label={t("Delete review", "删除复习记录")} onClick={() => void remove("reviews", r.id)} />
      </div>)}
    </details>}
  </section>;
}

const activities = {
  Reading: ["Reading", "Explain", "Vocabulary", "Quiz"],
  Writing: ["Writing feedback", "Grammar correction", "Vocabulary suggestions", "Sentence structure"],
  Grammar: ["Grammar correction", "Sentence structure"],
} as const;
type PracticeKind = keyof typeof activities;

function Practice({ kind }: { kind: PracticeKind }) {
  const { t, data, save, remove, toast, aiAvailable } = useHub();
  const [mode, setMode] = useState<Mode>(activities[kind][0]);
  const [original, setOriginal] = useState("");
  const [revision, setRevision] = useState("");
  const [courseId, setCourse] = useState("");
  const [busy, setBusy] = useState(false);
  const label = useLabel();
  const ai = useAssistant();
  const history = data.writing.filter(draft => draft.mode.startsWith(`${kind}:`) && (!courseId || draft.courseId === courseId));
  async function generate() {
    const result = await ai.ask({ mode, courseId, prompt: original, persist: false });
    if (result) {
      if (result.content.length > 16000) toast(t("Response shortened to 16,000 characters", "回答已缩短至 16,000 字符"));
      setRevision(result.content.slice(0, 16000));
    }
  }
  async function saveDraft() {
    const record = schemas.writing.safeParse({
      title: original.trim().split("\n")[0].slice(0, 80), original, revision, courseId, mode: `${kind}:${mode}`,
    });
    if (!record.success) { toast(t("Check the text and selected course.", "请检查输入的内容和所选课程。")); return; }
    setBusy(true);
    try {
      await save("writing", record.data);
      setOriginal("");
      setRevision("");
      toast(t("Version saved", "已保存新版本"));
    } catch { /* Save errors are shown by the workspace. */ }
    finally { setBusy(false); }
  }
  return <section className="panel stack">
    <div className="learn-tools">
      <select aria-label={t("Activity", "学习活动")} value={mode} disabled={ai.busy} onChange={e => setMode(e.target.value as Mode)}>
        <Options items={activities[kind]} />
      </select>
      <Courses value={courseId} onChange={setCourse} disabled={ai.busy} />
    </div>
    <div className="form-grid">
      <Field label={kind === "Reading" ? t("Passage", "阅读材料") : t("Original", "原文")}>
        <textarea rows={10} maxLength={16000} value={original} disabled={busy || ai.busy} onChange={e => setOriginal(e.target.value)} />
      </Field>
      <Field label={kind === "Reading" ? t("Reading notes", "阅读笔记") : t("Revision and feedback", "修改稿与反馈")}>
        <textarea rows={10} maxLength={16000} value={revision} disabled={busy || ai.busy} onChange={e => setRevision(e.target.value)} />
      </Field>
    </div>
    <AiStatus ai={ai} />
    <div className="learn-tools">
      {aiAvailable && data.profile.aiEnabled ? <button className="btn" type="button" disabled={busy || ai.busy || !original.trim()} onClick={generate}>
        <Sparkles size={16} />{label(mode)}
      </button> : <AccessNotice />}
      <button className="btn primary" type="button" disabled={busy || ai.busy || !original.trim()} onClick={saveDraft}>
        {t("Save version", "保存版本")}
      </button>
    </div>
    {!!history.length && <div>
      <h3>{t("Saved versions", "历史版本")}</h3>
      {history.map(draft => <details className="learn-draft" key={draft.id}>
        <summary className="learn-wrap">{draft.title} · {formatDate(draft.createdAt, data.profile.timezone, data.profile.locale)}</summary>
        <div className="form-grid">
          <div className="learn-original">{draft.original}</div>
          <Prose>{draft.revision}</Prose>
        </div>
        <div className="learn-tools">
          <button className="btn small" type="button" disabled={busy || ai.busy} onClick={() => {
            setOriginal(draft.original);
            setRevision(draft.revision);
            setCourse(draft.courseId);
            setMode(draft.mode.slice(kind.length + 1) as Mode);
          }}>{t("Open copy", "打开副本")}</button>
          <IconButton icon={Trash2} label={t("Delete", "删除")} onClick={() => void remove("writing", draft.id)} />
        </div>
      </details>)}
    </div>}
  </section>;
}

export default function ESL() {
  const { t, data } = useHub();
  const tabs = { Vocabulary: t("Vocabulary", "词汇"), Reading: t("Reading", "阅读"), Writing: t("Writing", "写作"),
    Grammar: t("Grammar", "语法"), Flashcards: t("Flashcards", "复习卡片") };
  const [tab, setTab] = useState<keyof typeof tabs>("Vocabulary");
  const [hash, setHash] = useState("");
  const reviewId = data.reviews.some(r => r.id === hash) ? hash : "";
  useEffect(() => {
    function followLink() { setHash(window.location.hash.slice(1)); }
    followLink();
    window.addEventListener("hashchange", followLink);
    return () => window.removeEventListener("hashchange", followLink);
  }, []);
  useEffect(() => {
    if (reviewId) setTab("Flashcards");
  }, [reviewId]);
  const [editor, setEditor] = useState<Word | "new">();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const due = data.words.filter(w => !w.nextReview || Date.parse(w.nextReview) <= now)
    .sort((a, b) => (a.nextReview || "").localeCompare(b.nextReview || ""));
  return <>
    <PageHeader title={t("ESL Center", "英语学习中心")}>
      <button className="btn primary" type="button" onClick={() => setEditor("new")}>
        <Plus size={16} />{t("Add word", "添加单词")}
      </button>
    </PageHeader>
    <div className="stack learn-esl">
      <div className="tabs learn-tabs">{(Object.keys(tabs) as (keyof typeof tabs)[]).map(key =>
        <button type="button" key={key} className={tab === key ? "active" : ""} aria-pressed={tab === key}
          onClick={() => {
            if (hash && key !== "Flashcards") {
              window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
              setHash("");
            }
            setTab(key);
          }}>{tabs[key]}{key === "Flashcards" && due.length ? ` (${due.length})` : ""}</button>)}</div>
      {tab === "Vocabulary" ? <Vocabulary edit={setEditor} /> :
        tab === "Flashcards" ? <Flashcards key={reviewId} reviewId={reviewId} due={due} /> : <Practice kind={tab} key={tab} />}
    </div>
    {editor && <WordEditor item={editor === "new" ? undefined : editor} onClose={() => setEditor(undefined)} />}
  </>;
}
