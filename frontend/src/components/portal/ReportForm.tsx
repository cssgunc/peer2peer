"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ApiError, apiFetch } from "@/lib/api";
import {
  type InboxItem,
  inboxQueryKey,
  useReportOptions,
} from "@/lib/portal/queries";

type ReportFormProps = {
  conversationId: string;
  onSubmitted: () => void;
};

// Mirrors SubmitReportDTO in backend/app/schemas/report.py.
type SubmitReport = {
  topic_ids: string[];
  resource_ids: string[];
  outcome_id: string | null;
  went_well: number;
  wellbeing: number;
  debrief_requested: boolean;
  notes: string | null;
};

const NOTES_MAX = 1000;

export function ReportForm(props: ReportFormProps) {
  // Answers belong to one conversation, including when the parent changes its selection.
  return <ConversationReportForm key={props.conversationId} {...props} />;
}

type Option = { id: string; label: string };

function CheckboxList({
  id,
  name,
  options,
  selected,
  onChange,
  disabled,
}: {
  id: string;
  name: string;
  options: Option[];
  selected: string[];
  onChange: (next: string[]) => void;
  disabled: boolean;
}) {
  return options.map((option) => (
    <Label
      key={option.id}
      htmlFor={`${id}-${name}-${option.id}`}
      className="min-h-11"
    >
      <Checkbox
        id={`${id}-${name}-${option.id}`}
        checked={selected.includes(option.id)}
        disabled={disabled}
        onCheckedChange={(checked) =>
          onChange(
            checked === true
              ? [...selected, option.id]
              : selected.filter((optionId) => optionId !== option.id),
          )
        }
      />
      {option.label}
    </Label>
  ));
}

function Scale({
  id,
  legend,
  low,
  high,
  value,
  onChange,
  disabled,
}: {
  id: string;
  legend: string;
  low: string;
  high: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <fieldset>
      <legend id={`${id}-legend`} className="mb-2 font-medium">
        {legend}
      </legend>
      <ToggleGroup
        type="single"
        variant="outline"
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        aria-labelledby={`${id}-legend`}
        aria-describedby={`${id}-help`}
        aria-required="true"
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <ToggleGroupItem
            key={n}
            value={String(n)}
            className="min-h-11 min-w-11"
            aria-label={
              n === 1 ? `1 — ${low}` : n === 5 ? `5 — ${high}` : String(n)
            }
          >
            {n}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <p id={`${id}-help`} className="mt-2 text-sm text-muted-foreground">
        1: {low} · 5: {high}
      </p>
    </fieldset>
  );
}

function ConversationReportForm({
  conversationId,
  onSubmitted,
}: ReportFormProps) {
  const id = useId();
  const queryClient = useQueryClient();
  const options = useReportOptions();
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [resourceIds, setResourceIds] = useState<string[]>([]);
  const [outcomeId, setOutcomeId] = useState("");
  const [wentWell, setWentWell] = useState("");
  const [wellbeing, setWellbeing] = useState("");
  const [debrief, setDebrief] = useState(false);
  const [notes, setNotes] = useState("");

  const submission = useMutation({
    retry: false,
    mutationFn: async (report: SubmitReport) => {
      try {
        await apiFetch<void>(
          `/api/portal/conversations/${conversationId}/report`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(report),
          },
        );
      } catch (error) {
        if (
          !(error instanceof ApiError) ||
          error.status !== 409 ||
          error.code !== "report_exists"
        ) {
          throw error;
        }
      }
    },
    onSuccess: () => {
      // Remove immediately, even if refreshing the inbox temporarily fails.
      queryClient.setQueryData<InboxItem[]>(inboxQueryKey, (items) =>
        items?.filter((item) => item.conversation_id !== conversationId),
      );
      void queryClient.invalidateQueries({ queryKey: inboxQueryKey });
      onSubmitted();
    },
  });

  const known = (list: Option[] | undefined, ids: string[]) =>
    ids.every((optionId) => list?.some((option) => option.id === optionId));

  const canSubmit =
    !submission.isPending &&
    !submission.isSuccess &&
    topicIds.length > 0 &&
    known(options.data?.topics, topicIds) &&
    known(options.data?.resources, resourceIds) &&
    (outcomeId === "" || known(options.data?.outcomes, [outcomeId])) &&
    wentWell !== "" &&
    wellbeing !== "" &&
    notes.length <= NOTES_MAX;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    submission.mutate({
      topic_ids: topicIds,
      resource_ids: resourceIds,
      outcome_id: outcomeId || null,
      went_well: Number(wentWell),
      wellbeing: Number(wellbeing),
      debrief_requested: debrief,
      notes: notes.trim() || null,
    });
  }

  if (options.isPending) {
    return <p role="status">Loading report options…</p>;
  }

  if (!options.data) {
    return (
      <div className="space-y-3">
        <p role="alert">
          Report options could not be loaded. Please try again.
        </p>
        <Button variant="outline" onClick={() => options.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const unavailable = options.data.topics.length === 0;
  const disabled = submission.isPending || submission.isSuccess;

  return (
    <form
      onSubmit={submit}
      aria-labelledby={`${id}-title`}
      aria-busy={submission.isPending}
      className="space-y-6"
    >
      <div className="space-y-1">
        <h2 id={`${id}-title`} className="text-xl font-semibold">
          Post-conversation form
        </h2>
        <p className="text-sm text-muted-foreground">
          File this now if you can. Every form must be filed before you end your
          shift.
        </p>
      </div>
      {unavailable && (
        <p role="alert">
          Report options are unavailable. Please contact a coordinator.
        </p>
      )}
      <fieldset className="space-y-2" aria-describedby={`${id}-topics-help`}>
        <legend className="font-medium">Topics</legend>
        <p id={`${id}-topics-help`} className="text-sm text-muted-foreground">
          Choose at least one topic.
        </p>
        <CheckboxList
          id={id}
          name="topic"
          options={options.data.topics}
          selected={topicIds}
          onChange={setTopicIds}
          disabled={disabled}
        />
      </fieldset>
      {options.data.resources.length > 0 && (
        <fieldset
          className="space-y-2"
          aria-describedby={`${id}-resources-help`}
        >
          <legend className="font-medium">Resources shared</legend>
          <p
            id={`${id}-resources-help`}
            className="text-sm text-muted-foreground"
          >
            Leave blank if you didn&apos;t share any.
          </p>
          <CheckboxList
            id={id}
            name="resource"
            options={options.data.resources}
            selected={resourceIds}
            onChange={setResourceIds}
            disabled={disabled}
          />
        </fieldset>
      )}
      {options.data.outcomes.length > 0 && (
        <fieldset>
          <legend id={`${id}-outcome`} className="mb-2 font-medium">
            Outcome (optional)
          </legend>
          <RadioGroup
            aria-labelledby={`${id}-outcome`}
            name={`${id}-outcome`}
            value={outcomeId}
            onValueChange={setOutcomeId}
            disabled={disabled}
          >
            {options.data.outcomes.map((outcome) => (
              <Label
                key={outcome.id}
                htmlFor={`${id}-outcome-${outcome.id}`}
                className="min-h-11"
              >
                <RadioGroupItem
                  id={`${id}-outcome-${outcome.id}`}
                  value={outcome.id}
                />
                {outcome.label}
              </Label>
            ))}
          </RadioGroup>
        </fieldset>
      )}
      <Scale
        id={`${id}-went-well`}
        legend="How did the conversation go?"
        low="Not well"
        high="Very well"
        value={wentWell}
        onChange={setWentWell}
        disabled={disabled}
      />
      <Scale
        id={`${id}-wellbeing`}
        legend="How are you feeling?"
        low="Not okay"
        high="Doing well"
        value={wellbeing}
        onChange={setWellbeing}
        disabled={disabled}
      />
      <Label htmlFor={`${id}-debrief`} className="min-h-11">
        <Checkbox
          id={`${id}-debrief`}
          checked={debrief}
          disabled={disabled}
          onCheckedChange={(checked) => setDebrief(checked === true)}
        />
        Request a debrief with the shift lead
      </Label>
      <div className="space-y-2">
        <Label htmlFor={`${id}-notes`} className="font-medium">
          Notes for the shift lead (optional)
        </Label>
        <Textarea
          id={`${id}-notes`}
          value={notes}
          maxLength={NOTES_MAX}
          disabled={disabled}
          onChange={(event) => setNotes(event.target.value)}
          aria-describedby={`${id}-notes-help`}
        />
        <p id={`${id}-notes-help`} className="text-sm text-muted-foreground">
          Don&apos;t include anything that could identify the student.{" "}
          {notes.length}/{NOTES_MAX}
        </p>
      </div>
      {submission.isError && (
        <p role="alert" className="text-destructive">
          Your form could not be submitted. Your answers have been kept. Please
          try again.
        </p>
      )}
      <Button type="submit" disabled={!canSubmit} className="min-h-11">
        {submission.isPending ? "Submitting…" : "Submit form"}
      </Button>
    </form>
  );
}
