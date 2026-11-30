import type { Metadata } from "next";

import { FaqManager } from "@/components/admin/FaqManager";
import { FitGuideManager } from "@/components/admin/FitGuideManager";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const metadata: Metadata = { title: "FAQs" };

export default function Page() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">FAQs</h1>
      <Tabs defaultValue="faqs">
        <TabsList aria-label="FAQ management">
          <TabsTrigger value="faqs">FAQs</TabsTrigger>
          <TabsTrigger value="fit-guide">Fit guide</TabsTrigger>
        </TabsList>
        <TabsContent value="faqs">
          <FaqManager />
        </TabsContent>
        <TabsContent value="fit-guide">
          <FitGuideManager />
        </TabsContent>
      </Tabs>
    </div>
  );
}
