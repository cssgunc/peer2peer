import type { PortalMessage } from "@/lib/portal/queries";

const SENDER_LABELS: Record<PortalMessage["sender"], string> = {
  texter: "Student",
  responder: "Responder",
  system: "Peer2Peer",
};

const timeFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/New_York",
});

/** A read-only transcript for coordinators. Messages are plain text, never Markdown. */
export function Transcript({
  messages,
  studentLabel,
}: {
  messages: PortalMessage[];
  studentLabel?: string;
}) {
  if (messages.length === 0) {
    return <p className="text-muted-foreground">No messages yet.</p>;
  }
  return (
    <ol className="max-h-[50vh] space-y-3 overflow-y-auto rounded-lg border p-3">
      {messages.map((message) => (
        <li key={message.id} className="space-y-0.5">
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              {message.sender === "texter" && studentLabel
                ? studentLabel
                : SENDER_LABELS[message.sender]}
            </span>{" "}
            ·{" "}
            <time dateTime={message.created_at}>
              {timeFormat.format(new Date(message.created_at))}
            </time>
          </p>
          <p className="break-words whitespace-pre-wrap">{message.body}</p>
        </li>
      ))}
    </ol>
  );
}
