import { API_URL } from "./chat-context";

export type DocStatus = "indexed" | "changed" | "not_indexed" | "missing";

export type DocFile = {
  name: string;
  status: DocStatus;
  chunks: number;
  size: number | null;
  modified: number | null; // seconds since epoch
};

export type UploadResult = {
  name: string;
  status: "indexed" | "failed" | "rejected";
  chunks?: number;
  reason?: string | null;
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

export async function fetchDocuments(): Promise<DocFile[]> {
  const res = await fetch(`${API_URL}/documents`);
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()).files;
}

// Uploads PDFs and indexes them in the same request (can take a while for big files).
export async function uploadPdfs(files: File[]): Promise<{ results: UploadResult[]; files: DocFile[] }> {
  const body = new FormData();
  for (const f of files) body.append("files", f);
  const res = await fetch(`${API_URL}/documents`, { method: "POST", body });
  if (!res.ok) throw new Error(await errorText(res));
  const data = await res.json();
  return { results: data.results, files: data.files };
}

export async function deleteDocument(name: string): Promise<DocFile[]> {
  const res = await fetch(`${API_URL}/documents/${encodeURIComponent(name)}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()).files;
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
    parts.push(`Added ${added.length} PDF${added.length === 1 ? "" : "s"} (${chunks.toLocaleString()} chunks)`);
  }
  for (const r of results.filter((x) => x.status !== "indexed")) parts.push(`${r.name}: ${r.reason ?? r.status}`);
  return parts.join(" · ") || "Nothing was uploaded.";
}
