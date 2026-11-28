import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { type Editor, EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { Placeholder } from "@tiptap/extensions";
import StarterKit from "@tiptap/starter-kit";
import TurndownService from "turndown";
import { api, ApiError, type Doc, ROLE_LABEL, type Share, timeAgo, type User } from "./api.ts";
import { ShareDialog } from "./ShareDialog.tsx";

type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";
const AUTOSAVE_MS = 800;
const POLL_MS = 5000;

export function EditorPage({ user, onSignedOut }: { user: User; onSignedOut: () => void }) {
  const { id = "" } = useParams();
  const [doc, setDoc] = useState<Doc | null>(null);
  const [shares, setShares] = useState<Share[]>([]);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    setDoc(null);
    setLoadError("");
    api.get(id).then(
      (r) => { setDoc(r.document); setShares(r.shares ?? []); },
      (e: ApiError) => (e.status === 401 ? onSignedOut() : setLoadError(e.status === 404
        ? "This document does not exist, or it has not been shared with you."
        : e.message)),
    );
  }, [id, onSignedOut]);

  if (loadError) {
    return <div className="center-note"><p>{loadError}</p><Link to="/">Back to documents</Link></div>;
  }
  if (!doc) return <div className="center-note">Loading…</div>;
  // key: a fresh editor instance per document
  return <DocEditor key={doc.id} initial={doc} user={user} shares={shares} setShares={setShares} onSignedOut={onSignedOut} />;
}

interface EditorProps {
  initial: Doc;
  user: User;
  shares: Share[];
  setShares: (s: Share[]) => void;
  onSignedOut: () => void;
}

function DocEditor({ initial, shares, setShares, onSignedOut }: EditorProps) {
  const [doc, setDoc] = useState(initial);
  const [title, setTitle] = useState(initial.title);
  const [state, setState] = useState<SaveState>("saved");
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState<Doc | null>(null);
  const [lostAccess, setLostAccess] = useState(false);
  const [sharing, setSharing] = useState(false);

  // Refs hold what the async save loop needs without re-creating callbacks.
  const version = useRef(initial.version);
  const stateRef = useRef<SaveState>("saved");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const inFlight = useRef(false);
  const editorRef = useRef<Editor | null>(null);
  const savedHtml = useRef(""); // what the server has, as the editor serialises it
  const setSave = (s: SaveState) => { stateRef.current = s; setState(s); };

  const canEdit = doc.role !== "viewer" && !lostAccess;

  const save = useCallback(async (force = false) => {
    const editor = editorRef.current;
    if (!editor || inFlight.current || !editor.isEditable) return;
    if (stateRef.current === "conflict" && !force) return;
    clearTimeout(timer.current);
    inFlight.current = true;
    setSave("saving");
    const html = editor.getHTML();
    try {
      const { document } = await api.save(initial.id, html, version.current);
      version.current = document.version;
      savedHtml.current = html;
      setDoc(document);
      setMessage("");
      // The user may have typed while the request was in flight.
      if (editor.getHTML() === html) setSave("saved");
      else { setSave("dirty"); timer.current = setTimeout(() => void save(), AUTOSAVE_MS); }
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 409) {
        setConflict(err.body.current as Doc);
        setSave("conflict");
      } else if (err.status === 401) {
        onSignedOut();
      } else {
        if (err.status === 404) setLostAccess(true);
        setMessage(err.status === 403 ? "Your access changed to view-only, so your latest changes were not saved." : err.message);
        setSave("error");
      }
    } finally {
      inFlight.current = false;
    }
  }, [initial.id, onSignedOut]);

  const editor = useEditor({
    extensions: [
      // trailingNode off: it edits the document on load, which would autosave just from opening it.
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false }, trailingNode: false }),
      Placeholder.configure({ placeholder: "Start writing…" }),
    ],
    content: initial.content,
    editable: initial.role !== "viewer",
    editorProps: { attributes: { class: "page", "aria-label": "Document content", spellcheck: "true" } },
    onUpdate: ({ editor: e }) => {
      if (!e.isEditable || stateRef.current === "conflict") return;
      clearTimeout(timer.current);
      // Nothing actually different from the saved copy (e.g. typed then undone): no save.
      if (e.getHTML() === savedHtml.current && !inFlight.current) return setSave("saved");
      setSave("dirty");
      timer.current = setTimeout(() => void save(), AUTOSAVE_MS);
    },
  });
  editorRef.current = editor;
  // Baseline taken once, before any input, from the editor's own serialisation of the loaded content.
  if (editor && !savedHtml.current) savedHtml.current = editor.getHTML();

  useEffect(() => { document.title = `${title || "Untitled"} – Docs Lite`; }, [title]);
  // Second argument false: changing editability is not a content change and must not trigger a save.
  useEffect(() => { editor?.setEditable(canEdit, false); }, [editor, canEdit]);

  // Ctrl/Cmd+S saves now; warn before leaving with unsaved work.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (stateRef.current === "dirty" || stateRef.current === "error") void save();
      }
    };
    const onLeave = (e: BeforeUnloadEvent) => {
      if (stateRef.current !== "saved") e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onLeave);
      clearTimeout(timer.current);
    };
  }, [save]);

  // Light polling instead of real-time sync: when this tab has no unsaved work,
  // pick up other people's saves, permission changes and renames.
  useEffect(() => {
    const tick = async () => {
      if (document.hidden || inFlight.current) return;
      try {
        const { document: fresh, shares: freshShares } = await api.get(initial.id);
        setLostAccess(false);
        if (freshShares) setShares(freshShares);
        if (stateRef.current !== "saved") {
          // Unsaved local work: never replace it, but do pick up a permission change.
          return setDoc((d) => ({ ...d, role: fresh.role }));
        }
        const ed = editorRef.current;
        if (ed && fresh.version !== version.current) {
          version.current = fresh.version;
          ed.commands.setContent(fresh.content, { emitUpdate: false });
          savedHtml.current = ed.getHTML();
        }
        setDoc(fresh);
        if (document.activeElement?.id !== "doc-title") setTitle(fresh.title);
      } catch (e) {
        const status = (e as ApiError).status;
        if (status === 404) setLostAccess(true);
        if (status === 401) onSignedOut();
      }
    };
    const interval = setInterval(tick, POLL_MS);
    return () => clearInterval(interval);
  }, [initial.id, onSignedOut, setShares]);

  async function commitTitle() {
    const next = title.trim();
    if (!next) return setTitle(doc.title); // empty title: revert
    if (next === doc.title) return setTitle(next);
    try {
      setDoc((await api.rename(doc.id, next)).document);
      setTitle(next);
      setMessage("");
    } catch (e) {
      setMessage(`Could not rename: ${(e as Error).message}`);
      setTitle(doc.title);
    }
  }

  function resolveConflict(keepMine: boolean) {
    if (!conflict || !editor) return;
    version.current = conflict.version;
    setDoc(conflict);
    setConflict(null);
    if (keepMine) {
      void save(true);
    } else {
      editor.commands.setContent(conflict.content, { emitUpdate: false });
      savedHtml.current = editor.getHTML();
      setSave("saved");
    }
  }

  function exportMarkdown() {
    if (!editor) return;
    const md = new TurndownService({ headingStyle: "atx", bulletListMarker: "-", codeBlockStyle: "fenced" }).turndown(editor.getHTML());
    const url = URL.createObjectURL(new Blob([`# ${title}\n\n${md}\n`], { type: "text/markdown" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${title.replace(/[^\w\- ]+/g, "").trim() || "document"}.md` });
    a.click();
    URL.revokeObjectURL(url);
  }

  const status: Record<SaveState, string> = {
    saved: `Saved · edited ${timeAgo(doc.updatedAt)}${doc.updatedBy ? ` by ${doc.updatedBy}` : ""}`,
    dirty: "Unsaved changes…",
    saving: "Saving…",
    error: "Not saved",
    conflict: "Not saved: conflict",
  };

  return (
    <>
      <header className="topbar editor-bar">
        <Link to="/" className="brand" title="Back to documents"><span className="logo" aria-hidden /></Link>
        <input
          id="doc-title" className="title-input" value={title} maxLength={200} disabled={!canEdit}
          aria-label="Document title" placeholder="Untitled document"
          onChange={(e) => setTitle(e.target.value)} onBlur={commitTitle}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setTitle(doc.title); } }}
        />
        <span className={`save-state ${state}`} role="status">{canEdit ? status[state] : `Edited ${timeAgo(doc.updatedAt)}`}</span>
        <span className="spacer" />
        {doc.role === "owner" ? (
          <button className="primary" onClick={() => setSharing(true)}>
            Share{shares.length > 0 ? ` · ${shares.length}` : ""}
          </button>
        ) : (
          <span className={`badge ${doc.role}`} title={`Owned by ${doc.owner.name}`}>
            {ROLE_LABEL[doc.role]} · shared by {doc.owner.name}
          </span>
        )}
        <button onClick={exportMarkdown} title="Download as Markdown">Export .md</button>
      </header>

      {editor && canEdit && <Toolbar editor={editor} />}

      {lostAccess && <p className="banner error" role="alert">You no longer have access to this document. <Link to="/">Back to documents</Link></p>}
      {!lostAccess && doc.role === "viewer" && <p className="banner info">You have view-only access. Ask {doc.owner.name} for edit access to make changes.</p>}
      {state === "error" && !lostAccess && (
        <p className="banner error" role="alert">{message || "Could not save."} <button onClick={() => save()}>Retry</button></p>
      )}
      {state !== "error" && message && <p className="banner error" role="alert">{message}</p>}
      {conflict && (
        <p className="banner error" role="alert">
          {conflict.updatedBy ?? "Someone"} saved a newer version while you were editing.{" "}
          <button onClick={() => resolveConflict(false)}>Load their version</button>{" "}
          <button onClick={() => resolveConflict(true)}>Keep mine (overwrite)</button>
        </p>
      )}

      <main className="canvas" onClick={(e) => e.target === e.currentTarget && editor?.commands.focus("end")}>
        <EditorContent editor={editor} />
      </main>

      {sharing && <ShareDialog doc={doc} shares={shares} onChange={setShares} onClose={() => setSharing(false)} />}
    </>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  // Re-render the toolbar only when one of these values changes.
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      block: e.isActive("heading", { level: 1 }) ? "1" : e.isActive("heading", { level: 2 }) ? "2" : e.isActive("heading", { level: 3 }) ? "3" : "p",
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();
  const Btn = (p: { label: string; title: string; active?: boolean; disabled?: boolean; onClick: () => void; style?: React.CSSProperties }) => (
    <button
      type="button" title={p.title} aria-label={p.title} aria-pressed={p.active} disabled={p.disabled}
      className={p.active ? "active" : ""} style={p.style}
      onMouseDown={(e) => e.preventDefault() /* keep the selection in the editor */} onClick={p.onClick}
    >{p.label}</button>
  );
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <Btn label="↶" title="Undo (Ctrl+Z)" disabled={!s.canUndo} onClick={() => chain().undo().run()} />
      <Btn label="↷" title="Redo (Ctrl+Shift+Z)" disabled={!s.canRedo} onClick={() => chain().redo().run()} />
      <span className="sep" />
      <select
        aria-label="Text style" value={s.block}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "p") chain().setParagraph().run();
          else chain().setHeading({ level: Number(v) as 1 | 2 | 3 }).run();
        }}
      >
        <option value="p">Normal text</option>
        <option value="1">Heading 1</option>
        <option value="2">Heading 2</option>
        <option value="3">Heading 3</option>
      </select>
      <span className="sep" />
      <Btn label="B" title="Bold (Ctrl+B)" active={s.bold} style={{ fontWeight: 700 }} onClick={() => chain().toggleBold().run()} />
      <Btn label="I" title="Italic (Ctrl+I)" active={s.italic} style={{ fontStyle: "italic" }} onClick={() => chain().toggleItalic().run()} />
      <Btn label="U" title="Underline (Ctrl+U)" active={s.underline} style={{ textDecoration: "underline" }} onClick={() => chain().toggleUnderline().run()} />
      <Btn label="S" title="Strikethrough" active={s.strike} style={{ textDecoration: "line-through" }} onClick={() => chain().toggleStrike().run()} />
      <span className="sep" />
      <Btn label="• List" title="Bulleted list" active={s.bullet} onClick={() => chain().toggleBulletList().run()} />
      <Btn label="1. List" title="Numbered list" active={s.ordered} onClick={() => chain().toggleOrderedList().run()} />
      <Btn label="❝ Quote" title="Quote" active={s.quote} onClick={() => chain().toggleBlockquote().run()} />
    </div>
  );
}
