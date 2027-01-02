import type { Metadata } from "next";
import { NetworkPage } from "@/components/network";

export const metadata: Metadata = {
  title: "Network · DocuRAG",
};

export default function Network() {
  return <NetworkPage />;
}
