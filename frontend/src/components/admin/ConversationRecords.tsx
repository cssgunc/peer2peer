"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  type ConversationRecord,
  type ConversationRecordSummary,
  useConversationRecord,
  useConversationRecords,
} from "@/lib/portal/queries";

import { Transcript } from "./Transcript";

const dateTime = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/New_York",
});

const CLOSED_BY_LABELS: Record<string, string> = {
  texter: "Student",
  responder: "Responder",
  inactivity: "Inactivity",
  closing_time: "Closing time",
  system: "After hours",
};

const FEELING_LABELS: Record<string, string> = {
  better: "Better",
  same: "The same",
  worse: "Worse",
};

const USE_AGAIN_LABELS: Record<string, string> = {
  yes: "Yes",
  no: "No",
  not_sure: "Not sure",
};

/**
 * Finished conversations for Peer2Peer leadership (TDD 4.3.3): the responder's form and the
 * student's exit survey (kept indefinitely), and the transcript while it's within retention.
 */
export function ConversationRecords() {
  const [page, setPage] = useState(1);
  const [debriefOnly, setDebriefOnly] = useState(false);
  const [selected, setSelected] = useState<ConversationRecordSummary | null>(
    null,
  );
  const { data, isPending, isError, refetch } = useConversationRecords(
    page,
    debriefOnly,
  );
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;

  return (
    <section className="space-y-4">
      <Label htmlFor="debrief-only" className="min-h-11">
        <Checkbox
          id="debrief-only"
          checked={debriefOnly}
          onCheckedChange={(checked) => {
            setDebriefOnly(checked === true);
            setPage(1);
          }}
        />
        Only show debrief requests
      </Label>
      {isPending ? (
        <p role="status">Loading records…</p>
      ) : isError ? (
        <div className="flex flex-col items-start gap-3">
          <p role="alert">Records could not be loaded.</p>
          <Button variant="outline" onClick={() => refetch()}>
            Try again
          </Button>
        </div>
      ) : data.items.length === 0 ? (
        <p className="text-muted-foreground">No finished conversations yet.</p>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ended</TableHead>
                <TableHead>Conversation</TableHead>
                <TableHead>Ended by</TableHead>
                <TableHead>Responder</TableHead>
                <TableHead>Form</TableHead>
                <TableHead>Survey</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((record) => (
                <TableRow key={record.conversation_id}>
                  <TableCell>
                    {record.closed_at
                      ? dateTime.format(new Date(record.closed_at))
                      : "—"}
                  </TableCell>
                  <TableCell>{record.label}</TableCell>
                  <TableCell>
                    {record.closed_by
                      ? (CLOSED_BY_LABELS[record.closed_by] ?? record.closed_by)
                      : "—"}
                  </TableCell>
                  <TableCell>{record.responder ?? "—"}</TableCell>
                  <TableCell>
                    {record.has_report
                      ? record.debrief_requested
                        ? "Filed · debrief requested"
                        : "Filed"
                      : "Not filed"}
                  </TableCell>
                  <TableCell>{record.has_survey ? "Yes" : "—"}</TableCell>
                  <TableCell>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Open record for ${record.label}`}
                      onClick={() => setSelected(record)}
                    >
                      Open
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <nav
            aria-label="Pages"
            className="flex items-center justify-between gap-3"
          >
            <Button
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>
            <span className="text-sm text-muted-foreground">
              Page {page} of {pages}
            </span>
            <Button
              variant="outline"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </nav>
        </>
      )}
      <Dialog
        open={selected !== null}
        onOpenChange={(open) => !open && setSelected(null)}
      >
        {selected && (
          <RecordDialog key={selected.conversation_id} summary={selected} />
        )}
      </Dialog>
    </section>
  );
}

function RecordDialog({ summary }: { summary: ConversationRecordSummary }) {
  // A transcript read is audited, so fetch only after the coordinator confirms.
  const [confirmed, setConfirmed] = useState(!summary.transcript_available);
  const record = useConversationRecord(
    confirmed ? summary.conversation_id : null,
  );

  return (
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{summary.label}</DialogTitle>
        <DialogDescription>
          {summary.transcript_available
            ? "Opening this record shows the transcript, and that is logged."
            : "The transcript has been deleted; the forms are kept."}
        </DialogDescription>
      </DialogHeader>
      {!confirmed ? (
        <DialogFooter>
          <Button onClick={() => setConfirmed(true)}>Open record</Button>
        </DialogFooter>
      ) : record.isPending ? (
        <p role="status">Loading record…</p>
      ) : record.isError ? (
        <p role="alert">The record could not be loaded.</p>
      ) : (
        <RecordDetail record={record.data} />
      )}
    </DialogContent>
  );
}

function RecordDetail({ record }: { record: ConversationRecord }) {
  const { report, survey } = record;
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h3 className="font-semibold">Before the chat</h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="font-medium">Hoped to talk about</dt>
          <dd>
            {record.intake_topics.length
              ? record.intake_topics.join(", ")
              : "—"}
          </dd>
          <dt className="font-medium">Used Peer2Peer before</dt>
          <dd>
            {record.has_used_before == null
              ? "—"
              : record.has_used_before
                ? "Yes"
                : "No"}
          </dd>
        </dl>
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold">Responder&apos;s form</h3>
        {report ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="font-medium">Filed by</dt>
            <dd>{report.responder ?? "—"}</dd>
            <dt className="font-medium">Topics</dt>
            <dd>{report.topics.join(", ")}</dd>
            <dt className="font-medium">Resources shared</dt>
            <dd>
              {report.resources.length ? report.resources.join(", ") : "—"}
            </dd>
            {report.outcome && (
              <>
                <dt className="font-medium">Outcome</dt>
                <dd>{report.outcome}</dd>
              </>
            )}
            <dt className="font-medium">How it went</dt>
            <dd>{report.went_well} / 5</dd>
            <dt className="font-medium">Responder feeling</dt>
            <dd>{report.wellbeing} / 5</dd>
            <dt className="font-medium">Debrief</dt>
            <dd>{report.debrief_requested ? "Requested" : "Not requested"}</dd>
            <dt className="font-medium">Notes</dt>
            <dd className="whitespace-pre-wrap">{report.notes ?? "—"}</dd>
          </dl>
        ) : (
          <p className="text-muted-foreground">Not filed yet.</p>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold">Student&apos;s exit survey</h3>
        {survey ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="font-medium">Helpfulness</dt>
            <dd>{survey.helpfulness ? `${survey.helpfulness} / 5` : "—"}</dd>
            <dt className="font-medium">Compared with the start</dt>
            <dd>{survey.feeling ? FEELING_LABELS[survey.feeling] : "—"}</dd>
            <dt className="font-medium">Would use again</dt>
            <dd>
              {survey.use_again ? USE_AGAIN_LABELS[survey.use_again] : "—"}
            </dd>
            <dt className="font-medium">Comment</dt>
            <dd className="whitespace-pre-wrap">{survey.comment ?? "—"}</dd>
          </dl>
        ) : (
          <p className="text-muted-foreground">Skipped or not submitted.</p>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold">Transcript</h3>
        {record.messages ? (
          <Transcript messages={record.messages} />
        ) : (
          <p className="text-muted-foreground">
            Deleted after the retention period.
          </p>
        )}
      </section>
    </div>
  );
}
