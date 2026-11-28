import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { api, type User } from "./api.ts";
import { Dashboard } from "./Dashboard.tsx";
import { EditorPage } from "./EditorPage.tsx";
import { Login } from "./Login.tsx";
import "./styles.css";

function App() {
  // undefined = still checking the session; null = signed out
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [bootError, setBootError] = useState("");

  useEffect(() => {
    api.me().then((r) => setUser(r.user), (e) => setBootError(e.message));
  }, []);

  if (bootError) return <div className="center-note">{bootError} <button onClick={() => location.reload()}>Retry</button></div>;
  if (user === undefined) return <div className="center-note">Loading…</div>;
  if (user === null) return <Login onLogin={setUser} />;

  const signOut = async () => {
    await api.logout().catch(() => {});
    setUser(null);
  };
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/d/:id" element={<EditorPage user={user} onSignedOut={() => setUser(null)} />} />
        <Route path="*" element={<Dashboard user={user} onSignOut={signOut} />} />
      </Routes>
    </BrowserRouter>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
