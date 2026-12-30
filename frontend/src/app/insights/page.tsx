import type { Metadata } from "next";
import { Insights } from "@/components/insights";

export const metadata: Metadata = {
  title: "Insights · DocuRAG",
};

export default function InsightsPage() {
  return <Insights />;
}
