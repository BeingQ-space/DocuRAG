import type { Metadata } from "next";
import { Database } from "@/components/database";

export const metadata: Metadata = {
  title: "Database · DocuRAG",
};

export default function DatabasePage() {
  return <Database />;
}
