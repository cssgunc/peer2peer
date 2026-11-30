import type { Metadata } from "next";

import { ContentSettingsManager } from "@/components/admin/ContentSettingsManager";

export const metadata: Metadata = { title: "Content" };

export default function Page() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Site content</h1>
        <p className="mt-1 text-muted-foreground">
          Manage site settings and page text.
        </p>
      </header>
      <ContentSettingsManager />
    </div>
  );
}
