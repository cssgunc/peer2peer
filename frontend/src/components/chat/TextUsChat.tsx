"use client";

import { Skeleton } from "@/components/ui/skeleton";

import ChatWindow, { type ChatContent } from "./ChatWindow";
import type { EmergencyResource } from "./EmergencyResources";
import { useChat } from "./useChat";

/** The live chat on the Text Us page, backed by the chat API (TDD 4.3.1). */
export default function TextUsChat({
  content,
  resources,
}: {
  content: ChatContent;
  resources: EmergencyResource[];
}) {
  const { state, ready, start, send, retry, end, finishSurvey, startOver } =
    useChat();

  if (!ready) {
    return (
      <Skeleton role="status" aria-label="Loading the chat" className="h-96" />
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <ChatWindow
        state={state}
        content={content}
        resources={resources}
        onStart={start}
        onSend={send}
        onRetry={retry}
        onEnd={() => void end()}
        onSurvey={finishSurvey}
        onStartOver={startOver}
      />
    </div>
  );
}
