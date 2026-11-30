import type { Metadata } from "next";

import { ConversationRecords } from "@/components/admin/ConversationRecords";

export const metadata: Metadata = { title: "Conversation records" };

export default function Page() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Conversation records</h1>
      <ConversationRecords />
    </div>
  );
}
