import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type OwnedItem, ROLE_LABEL, type SharedItem, timeAgo, type User } from "./api.ts";

const ACCEPT = ".txt,.md,.docx";
const MAX_BYTES = 2 * 1024 * 1024;

export function Dashboard({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [owned, setOwned] = useState<OwnedItem[] | null>(null);
  const [shared, setShared] = useState<SharedItem[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = () =>
    api.list().then(
      (r) => { setOwned(r.owned); setShared(r.shared); },
      (e) => setError(e.message),
    );
  useEffect(() => { document.title = "Docs Lite"; void load(); }, []);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError("");
    try { await fn(); } catch (e) { setError((e as Error).message); }
    setBusy("");
  }

  const create = () => run("create", async () => navigate(`/d/${(await api.create()).document.id}`));

  const importFile = (file: File | undefined) => {
    if (!file) return;
    // Same checks as the server, done first here so the user gets instant feedback.
    if (!ACCEPT.split(",").some((ext) => file.name.toLowerCase().endsWith(ext))) {
      return setError(`"${file.name}" is not supported. Import a .txt, .md or .docx file.`);
    }
    if (file.size > MAX_BYTES) return setError("That file is larger than 2 MB.");
    void run("import", async () => navigate(`/d/${(await api.importFile(file)).document.id}`));
  };

  const remove = (doc: OwnedItem) => {
    if (!confirm(`Delete "${doc.title}"? This also removes it for everyone it is shared with.`)) return;
    void run("delete", async () => { await api.remove(doc.id); await load(); });
  };

  return (
    <>
      <header className="topbar">
        <Link to="/" className="brand"><span className="logo" aria-hidden /> Docs Lite</Link>
        <span className="spacer" />
        <span className="muted who">{user.name}</span>
        <button onClick={onSignOut}>Sign out</button>
      </header>
      <main className="dashboard">
        <div className="actions">
          <button className="primary" onClick={create} disabled={!!busy}>+ New document</button>
          <button onClick={() => fileInput.current?.click()} disabled={!!busy}>
            {busy === "import" ? "Importing…" : "Import file"}
          </button>
          <span className="muted hint">Import turns a .txt, .md or .docx file (max 2 MB) into a new editable document.</span>
          <input
            ref={fileInput} type="file" accept={ACCEPT} hidden aria-label="Import file"
            onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ""; }}
          />
        </div>
        {error && <p className="error banner" role="alert">{error}</p>}

        <h2>My documents</h2>
        {owned === null ? <p className="muted">Loading…</p> : owned.length === 0 ? (
          <p className="empty">You have no documents yet. Create one or import a file to get started.</p>
        ) : (
          <ul className="doc-list">
            {owned.map((d) => (
              <li key={d.id}>
                <Link to={`/d/${d.id}`} className="doc-title">{d.title}</Link>
                <span className="badge owner">Owner</span>
                {d.sharedWith > 0 && <span className="badge">Shared with {d.sharedWith}</span>}
                <span className="spacer" />
                <span className="muted">Edited {timeAgo(d.updatedAt)}</span>
                <button className="link danger" onClick={() => remove(d)} aria-label={`Delete ${d.title}`}>Delete</button>
              </li>
            ))}
          </ul>
        )}

        <h2>Shared with me</h2>
        {shared.length === 0 ? (
          <p className="empty">Documents other people share with you will appear here.</p>
        ) : (
          <ul className="doc-list">
            {shared.map((d) => (
              <li key={d.id}>
                <Link to={`/d/${d.id}`} className="doc-title">{d.title}</Link>
                <span className={`badge ${d.role}`}>{ROLE_LABEL[d.role]}</span>
                <span className="muted">from {d.ownerName}</span>
                <span className="spacer" />
                <span className="muted">Edited {timeAgo(d.updatedAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
