import { ActivityPanel } from "@/components/activity-panel";
import { MainPanel } from "@/components/main-panel";
import { Sidebar } from "@/components/sidebar";

export default function Home() {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[auto_1fr_auto] grid-rows-[minmax(0,1fr)] max-[680px]:grid-cols-1">
      <Sidebar />
      <MainPanel />
      <ActivityPanel />
    </div>
  );
}
