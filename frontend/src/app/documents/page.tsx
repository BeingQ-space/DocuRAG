import type { Metadata } from "next";
import { Documents } from "@/components/documents";

export const metadata: Metadata = {
  title: "Documents · DocuRAG",
};

export default function DocumentsPage() {
  return <Documents />;
}
