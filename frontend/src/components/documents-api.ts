import { num } from "./locale";
import { API_URL } from "./chat-context";

export type DocStatus = "indexed" | "changed" | "not_indexed" | "locked" | "missing";

// What the file pickers accept: PDFs, and images read with OCR.
export const DOCUMENT_ACCEPT =
  "application/pdf,.pdf,image/png,image/jpeg,image/tiff,image/webp,image/bmp,.png,.jpg,.jpeg,.tif,.tiff,.webp,.bmp,text/plain,text/markdown,.txt,.md,.markdown,text/html,.html,.htm,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx";

export type DocFile = {
  name: string;
  status: DocStatus;
  chunks: number;
  size: number | null;
  kind: "pdf" | "image" | "text" | "web" | "word";
  ocr: boolean; // some or all of it was read with OCR
  password_protected: boolean;
  added_at?: string | null; // only when asked for (Settings > Privacy > File dates)
  indexed_at?: string | null;
  modified_at?: string | null;
};

export type UploadResult = {
  name: string;
  status: "indexed" | "failed" | "rejected" | "locked";
  chunks?: number;
  reason?: string | null;
  metadata?: { removed: string[]; note: string | null; summary: string }; // when metadata removal is on
  existing?: "new" | "same" | "changed"; // was it already in the library?
};

async function errorText(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
  } catch {
    // body wasn't JSON
  }
  return `Request failed (${res.status}).`;
}

export async function fetchDocuments(withDates = false): Promise<DocFile[]> {
  const res = await fetch(`${API_URL}/documents${withDates ? "?with_dates=true" : ""}`);
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()).files;
}

// Uploads PDFs and indexes them in the same request (can take a while for big files).
export async function uploadPdfs(files: File[], options: { stripMetadata?: boolean } = {}): Promise<{ results: UploadResult[]; files: DocFile[] }> {
  const body = new FormData();
  for (const f of files) body.append("files", f);
  const res = await fetch(`${API_URL}/documents${options.stripMetadata ? "?strip_metadata=true" : ""}`, { method: "POST", body });
  if (!res.ok) throw new Error(await errorText(res));
  const data = await res.json();
  return { results: data.results, files: data.files };
}

export async function deleteDocument(name: string): Promise<DocFile[]> {
  const res = await fetch(`${API_URL}/documents/${encodeURIComponent(name)}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()).files;
}

// Indexes a password-protected PDF. The password is sent once and never stored.
export async function unlockDocument(name: string, password: string): Promise<DocFile[]> {
  const res = await fetch(`${API_URL}/documents/${encodeURIComponent(name)}/unlock`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()).files;
}

// Password protection. Passwords go to the API once and are never stored.
export async function protectedCopy(name: string, password: string, currentPassword?: string): Promise<Blob> {
  const res = await fetch(`${API_URL}/documents/${encodeURIComponent(name)}/protected-copy`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password, current_password: currentPassword || null }),
  });
  if (!res.ok) throw new Error(await errorText(res));
  return await res.blob();
}

export async function protectDocument(name: string, password: string, currentPassword?: string): Promise<{ name: string; files: DocFile[] }> {
  const res = await fetch(`${API_URL}/documents/${encodeURIComponent(name)}/protect`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password, current_password: currentPassword || null }),
  });
  if (!res.ok) throw new Error(await errorText(res));
  return await res.json();
}

export async function indexNow(): Promise<number> {
  const res = await fetch(`${API_URL}/ingest`, { method: "POST" });
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()).chunks_added;
}

// One line describing an upload: what was added, and what wasn't and why.
export function uploadSummary(results: UploadResult[]): string {
  const added = results.filter((r) => r.status === "indexed");
  const chunks = added.reduce((n, r) => n + (r.chunks ?? 0), 0);
  const parts: string[] = [];
  if (added.length > 0) {
    parts.push(`Added ${added.length} PDF${added.length === 1 ? "" : "s"} (${num(chunks)} chunks)`);
  }
  for (const r of results.filter((x) => x.status !== "indexed"))
    parts.push(`${r.name}: ${r.status === "locked" ? "needs its password (unlock it on the Documents page)" : (r.reason ?? r.status)}`);
  return parts.join("; ") || "Nothing was uploaded.";
}

// Collections: named sets of documents a chat can ask within. They live with
// the library (not in this browser), so every chat sees the same ones.
export type Collection = { name: string; documents: string[]; indexed: number };

export async function fetchCollections(): Promise<Collection[]> {
  const res = await fetch(`${API_URL}/collections`);
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()).collections;
}

export async function saveCollection(name: string, documents: string[], renameTo?: string): Promise<Collection> {
  const res = await fetch(`${API_URL}/collections/${encodeURIComponent(name)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ documents, ...(renameTo === undefined ? {} : { rename_to: renameTo }) }),
  });
  if (!res.ok) throw new Error(await errorText(res));
  return res.json();
}

export async function deleteCollection(name: string): Promise<void> {
  const res = await fetch(`${API_URL}/collections/${encodeURIComponent(name)}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await errorText(res));
}
