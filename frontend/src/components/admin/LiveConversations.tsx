"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { SELECTED_PARAM } from "@/components/portal/InboxScreen";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError, apiFetch } from "@/lib/api";
import {
  inboxQueryKey,
  type LiveConversation,
  liveConversationsQueryKey,
  useLiveConversation,
  useLiveConversations,
  useMe,
} from "@/lib/portal/queries";

import { Transcript } from "./Transcript";

const timeFormat = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});

const STATUS_LABELS: Record<LiveConversation["status"], string> = {
  queued: "Waiting",
  active: "Active",
  closed: "Ended",
};

/**
 * The shift lead's view (TDD 4.3.3, 4.6.6): every open conversation, who has it, and a way
 * to read one and take it over. Reading is audited, so it asks first.
 */
export function LiveConversations() {
  const { data: me } = useMe();
  const { data, isPending, isError, refetch } = useLiveConversations();
  const [reading, setReading] = useState<LiveConversation | null>(null);
  const onShift = Boolean(me?.shift);

  return (
    <section className="space-y-4">
      <p className="text-muted-foreground">
        Open conversations on the line right now. Read one when a responder asks
        for help; take it over if you need to step in. The student won&apos;t
        see any change.
      </p>
      {!onShift && (
        <p className="rounded-lg border p-3 text-sm">
          Start a shift to take over a conversation.
        </p>
      )}
      {isPending ? (
        <p role="status">Loading conversations…</p>
      ) : isError ? (
        <div className="flex flex-col items-start gap-3">
          <p role="alert">Conversations could not be loaded.</p>
          <Button variant="outline" onClick={() => refetch()}>
            Try again
          </Button>
        </div>
      ) : data.length === 0 ? (
        <p className="text-muted-foreground">No open conversations.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Conversation</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Responder</TableHead>
              <TableHead>Opened</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((conversation) => (
              <TableRow key={conversation.conversation_id}>
                <TableCell>{conversation.label}</TableCell>
                <TableCell>{STATUS_LABELS[conversation.status]}</TableCell>
                <TableCell>
                  {conversation.assigned_to_me
                    ? "You"
                    : (conversation.assigned_to ?? "Nobody yet")}
                </TableCell>
                <TableCell>
                  <time dateTime={conversation.opened_at}>
                    {timeFormat.format(new Date(conversation.opened_at))}
                  </time>
                </TableCell>
                <TableCell className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Read ${conversation.label}`}
                    onClick={() => setReading(conversation)}
                  >
                    Read
                  </Button>
                  {!conversation.assigned_to_me && (
                    <TakeOverButton
                      conversation={conversation}
                      disabled={!onShift}
                    />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Dialog
        open={reading !== null}
        onOpenChange={(open) => !open && setReading(null)}
      >
        {reading && (
          // Keyed so each opening asks again.
          <ReadDialog
            key={reading.conversation_id}
            conversation={reading}
            canTakeOver={onShift && !reading.assigned_to_me}
          />
        )}
      </Dialog>
    </section>
  );
}

function TakeOverButton({
  conversation,
  disabled,
}: {
  conversation: LiveConversation;
  disabled: boolean;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function takeOver() {
    setPending(true);
    try {
      await apiFetch(
        `/api/portal/conversations/${conversation.conversation_id}/take-over`,
        { method: "POST" },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: inboxQueryKey }),
        queryClient.invalidateQueries({ queryKey: liveConversationsQueryKey }),
      ]);
      toast.success(`You took over ${conversation.label}`);
      router.push(`/portal?${SELECTED_PARAM}=${conversation.conversation_id}`);
    } catch (error) {
      toast.error(
        error instanceof ApiError && error.code === "conversation_closed"
          ? "That conversation has already ended."
          : "Couldn't take over the conversation. Try again.",
      );
      void queryClient.invalidateQueries({
        queryKey: liveConversationsQueryKey,
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <Button
      size="sm"
      onClick={takeOver}
      disabled={disabled || pending}
      aria-label={`Take over ${conversation.label}`}
    >
      Take over
    </Button>
  );
}

function ReadDialog({
  conversation,
  canTakeOver,
}: {
  conversation: LiveConversation;
  canTakeOver: boolean;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const detail = useLiveConversation(
    confirmed ? conversation.conversation_id : null,
  );

  return (
    <DialogContent className="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{conversation.label}</DialogTitle>
        <DialogDescription>Reading a conversation is logged.</DialogDescription>
      </DialogHeader>
      {!confirmed ? (
        <DialogFooter>
          <Button onClick={() => setConfirmed(true)}>Read conversation</Button>
        </DialogFooter>
      ) : detail.isPending ? (
        <p role="status">Loading conversation…</p>
      ) : detail.isError ? (
        <p role="alert">
          The conversation could not be loaded. It may have ended.
        </p>
      ) : (
        <div className="space-y-3">
          {(detail.data.intake_topics?.length ?? 0) > 0 && (
            <p className="text-sm text-muted-foreground">
              Hopes to talk about: {detail.data.intake_topics?.join(", ")}
            </p>
          )}
          <Transcript
            messages={detail.data.messages}
            studentLabel={detail.data.nickname ?? undefined}
          />
          {canTakeOver && (
            <DialogFooter>
              <TakeOverButton conversation={conversation} disabled={false} />
            </DialogFooter>
          )}
        </div>
      )}
    </DialogContent>
  );
}
