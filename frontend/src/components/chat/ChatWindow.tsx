"use client";

import Markdown from "@/components/content/Markdown";

import type { ChatPhase, ChatState } from "./chatReducer";
import ClosingScreen from "./ClosingScreen";
import Composer from "./Composer";
import EmergencyResources, {
  type EmergencyResource,
} from "./EmergencyResources";
import EndConversationDialog from "./EndConversationDialog";
import MessageList from "./MessageList";
import PreChatForm from "./PreChatForm";
import type { Intake, SurveyAnswers } from "./useChat";

/** Editable copy for each screen (content blocks `chat.notice`, `chat.waiting`, `chat.closing`). */
export type ChatContent = {
  notice: string;
  waiting: string;
  closing: string;
};

export type ChatWindowProps = {
  state: ChatState;
  content: ChatContent;
  resources: EmergencyResource[];
  onStart: (intake: Intake) => Promise<boolean>;
  onSend: (body: string) => void;
  onRetry: (tempId: string) => void;
  onEnd: () => void;
  onSurvey: (answers: SurveyAnswers | null) => Promise<boolean>;
  onStartOver: () => void;
};

const PLACEHOLDERS: Partial<Record<ChatPhase, string>> = {
  connecting: "Connecting…",
  ended: "This conversation has ended",
};

/** Pre-chat form → waiting → chat → closing screen and survey (TDD 4.3.1). */
export default function ChatWindow({
  state,
  content,
  resources,
  onStart,
  onSend,
  onRetry,
  onEnd,
  onSurvey,
  onStartOver,
}: ChatWindowProps) {
  const { phase, messages, error, assigned } = state;
  const waiting = phase === "active" && !assigned;

  return (
    <section
      aria-label="Chat with a peer responder"
      className="flex h-dvh flex-col bg-background"
    >
      <header className="flex items-center justify-between gap-2 border-b border-border p-3">
        <h2 className="font-semibold">Peer2Peer chat</h2>
        {phase === "active" && <EndConversationDialog onConfirm={onEnd} />}
      </header>

      {phase === "notice" ? (
        <PreChatForm
          notice={content.notice}
          resources={resources}
          onStart={onStart}
        />
      ) : (
        <>
          {phase === "connecting" && (
            <p role="status" className="p-3 text-center text-sm">
              Connecting…
            </p>
          )}
          {waiting && (
            <div role="status" className="space-y-3 p-4">
              <Markdown>{content.waiting}</Markdown>
              <EmergencyResources resources={resources} />
            </div>
          )}
          <MessageList messages={messages} onRetry={onRetry} />
          {error && (
            <p role="alert" className="px-3 pt-2 text-sm text-destructive">
              {error}
            </p>
          )}
          {phase === "ended" ? (
            <ClosingScreen
              closedBy={state.closedBy}
              surveyDone={state.surveyDone}
              closingMessage={content.closing}
              resources={resources}
              onSurvey={onSurvey}
              onStartOver={onStartOver}
            />
          ) : (
            <Composer
              onSend={onSend}
              disabled={phase !== "active"}
              placeholder={
                waiting
                  ? "You can start typing while you wait"
                  : PLACEHOLDERS[phase]
              }
            />
          )}
        </>
      )}
    </section>
  );
}
