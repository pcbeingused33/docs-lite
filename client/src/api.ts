export type Role = "owner" | "editor" | "viewer";
export interface User { id: number; name: string; email: string }
export interface Doc {
  id: string;
  title: string;
  content: string;
  version: number;
  updatedAt: string;
  updatedBy: string | null;
  owner: User;
  role: Role;
}
export interface Share { userId: number; name: string; email: string; role: "viewer" | "editor" }
export interface OwnedItem { id: string; title: string; updatedAt: string; sharedWith: number }
export interface SharedItem { id: string; title: string; updatedAt: string; role: "viewer" | "editor"; ownerName: string }

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) {
    super(message);
  }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${url}`, {
      method,
      headers: body && !isForm ? { "Content-Type": "application/json" } : undefined,
      body: isForm ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Cannot reach the server. Check your connection.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status}).`, data);
  return data as T;
}

export const api = {
  me: () => call<{ user: User | null }>("GET", "/auth/me"),
  login: (email: string, password: string) => call<{ user: User }>("POST", "/auth/login", { email, password }),
  logout: () => call("POST", "/auth/logout"),
  users: () => call<{ users: User[] }>("GET", "/users"),
  list: () => call<{ owned: OwnedItem[]; shared: SharedItem[] }>("GET", "/documents"),
  create: () => call<{ document: Doc }>("POST", "/documents", {}),
  importFile: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return call<{ document: Doc }>("POST", "/documents/import", form);
  },
  get: (id: string) => call<{ document: Doc; shares?: Share[] }>("GET", `/documents/${id}`),
  rename: (id: string, title: string) => call<{ document: Doc }>("PATCH", `/documents/${id}`, { title }),
  save: (id: string, content: string, baseVersion: number) =>
    call<{ document: Doc }>("PATCH", `/documents/${id}`, { content, baseVersion }),
  remove: (id: string) => call("DELETE", `/documents/${id}`),
  share: (id: string, email: string, role: "viewer" | "editor") =>
    call<{ shares: Share[] }>("PUT", `/documents/${id}/shares`, { email, role }),
  unshare: (id: string, userId: number) => call<{ shares: Share[] }>("DELETE", `/documents/${id}/shares/${userId}`),
};

export const ROLE_LABEL: Record<Role, string> = { owner: "Owner", editor: "Can edit", viewer: "View only" };

export function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
