import { type FormEvent, useState } from "react";
import { api, type User } from "./api.ts";

const DEMO = [
  { name: "Alice Rivera", email: "alice@demo.test" },
  { name: "Bob Chen", email: "bob@demo.test" },
  { name: "Carol Okafor", email: "carol@demo.test" },
];
const DEMO_PASSWORD = "demo1234";

export function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function signIn(e: string, p: string) {
    setBusy(true);
    setError("");
    try {
      onLogin((await api.login(e, p)).user);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    void signIn(email, password);
  };

  return (
    <main className="login">
      <div className="login-card">
        <h1><span className="logo" aria-hidden /> Docs Lite</h1>
        <p className="muted">Write, import and share documents with your team.</p>
        <form onSubmit={submit}>
          <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
          <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
        <div className="demo">
          <p className="muted">Demo accounts (password <code>{DEMO_PASSWORD}</code>). Use two of them in separate browser profiles to try sharing.</p>
          {DEMO.map((u) => (
            <button key={u.email} disabled={busy} onClick={() => signIn(u.email, DEMO_PASSWORD)}>
              Sign in as {u.name} <span className="muted">{u.email}</span>
            </button>
          ))}
        </div>
      </div>
    </main>
  );
}
