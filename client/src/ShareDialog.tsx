import { type FormEvent, useEffect, useState } from "react";
import { api, type Doc, type Share, type User } from "./api.ts";

interface Props {
  doc: Doc;
  shares: Share[];
  onChange: (shares: Share[]) => void;
  onClose: () => void;
}

export function ShareDialog({ doc, shares, onChange, onClose }: Props) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"viewer" | "editor">("editor");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [directory, setDirectory] = useState<User[]>([]);

  useEffect(() => {
    api.users().then((r) => setDirectory(r.users), () => {});
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function run(fn: () => Promise<{ shares: Share[] }>) {
    setBusy(true);
    setError("");
    try {
      onChange((await fn()).shares);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const add = async (ev: FormEvent) => {
    ev.preventDefault();
    if (await run(() => api.share(doc.id, email, role))) setEmail("");
  };

  const suggestions = directory.filter((u) => !shares.some((s) => s.userId === u.id));

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <h2 id="share-title">Share “{doc.title}”</h2>
        <form className="share-add" onSubmit={add}>
          <input
            type="email" required autoFocus placeholder="Email address" list="people" aria-label="Email address"
            value={email} onChange={(e) => setEmail(e.target.value)}
          />
          <datalist id="people">
            {suggestions.map((u) => <option key={u.id} value={u.email}>{u.name}</option>)}
          </datalist>
          <select value={role} onChange={(e) => setRole(e.target.value as "viewer" | "editor")} aria-label="Permission">
            <option value="editor">Can edit</option>
            <option value="viewer">View only</option>
          </select>
          <button className="primary" disabled={busy}>Share</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}

        <h3>People with access</h3>
        <ul className="people">
          <li>
            <span><strong>{doc.owner.name}</strong> (you)<br /><span className="muted">{doc.owner.email}</span></span>
            <span className="badge owner">Owner</span>
          </li>
          {shares.map((s) => (
            <li key={s.userId}>
              <span><strong>{s.name}</strong><br /><span className="muted">{s.email}</span></span>
              <span className="row">
                <select
                  value={s.role} disabled={busy} aria-label={`Permission for ${s.name}`}
                  onChange={(e) => run(() => api.share(doc.id, s.email, e.target.value as "viewer" | "editor"))}
                >
                  <option value="editor">Can edit</option>
                  <option value="viewer">View only</option>
                </select>
                <button className="link danger" disabled={busy} onClick={() => run(() => api.unshare(doc.id, s.userId))}>Remove</button>
              </span>
            </li>
          ))}
        </ul>
        {shares.length === 0 && <p className="muted">Only you can open this document.</p>}
        <div className="dialog-foot"><button onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}
