import type { Metadata } from "next";

import { LiveConversations } from "@/components/admin/LiveConversations";

export const metadata: Metadata = { title: "Live chats" };

export default function Page() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Live chats</h1>
      <LiveConversations />
    </div>
  );
}
