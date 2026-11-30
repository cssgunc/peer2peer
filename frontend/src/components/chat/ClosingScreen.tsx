"use client";

import { type FormEvent, useId, useState } from "react";

import Markdown from "@/components/content/Markdown";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import type { ClosedBy } from "./chatReducer";
import EmergencyResources, {
  type EmergencyResource,
} from "./EmergencyResources";
import type { SurveyAnswers } from "./useChat";

const COMMENT_MAX = 300;

const ENDED_BY: Record<ClosedBy, string> = {
  texter: "You ended the conversation.",
  responder: "Your peer responder ended the conversation.",
  inactivity: "This conversation closed after a while without a reply.",
  closing_time:
    "The line has closed for the night, so this conversation has ended. If something is still on your mind, reach out the next time we're open.",
  system: "We're closed right now.",
};

/** The closing screen (TDD 4.3.1): why it ended, the optional exit survey, then resources. */
export default function ClosingScreen({
  closedBy,
  surveyDone,
  closingMessage,
  resources,
  onSurvey,
  onStartOver,
}: {
  closedBy: ClosedBy | null;
  surveyDone: boolean;
  closingMessage: string;
  resources: EmergencyResource[];
  onSurvey: (answers: SurveyAnswers | null) => Promise<boolean>;
  onStartOver: () => void;
}) {
  return (
    <div className="flex flex-col gap-4 border-t border-border p-4">
      <p className="font-medium">{ENDED_BY[closedBy ?? "system"]}</p>
      {surveyDone ? (
        <>
          <Markdown>{closingMessage}</Markdown>
          <EmergencyResources
            resources={resources}
            heading="If you need more support"
          />
          <Button className="self-start" onClick={onStartOver}>
            Start a new conversation
          </Button>
        </>
      ) : (
        <ExitSurvey onSurvey={onSurvey} />
      )}
    </div>
  );
}

function ExitSurvey({
  onSurvey,
}: {
  onSurvey: (answers: SurveyAnswers | null) => Promise<boolean>;
}) {
  const id = useId();
  const [helpfulness, setHelpfulness] = useState("");
  const [feeling, setFeeling] = useState("");
  const [useAgain, setUseAgain] = useState("");
  const [comment, setComment] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function finish(answers: SurveyAnswers | null) {
    setPending(true);
    setFailed(false);
    const done = await onSurvey(answers);
    setPending(false);
    if (!done) setFailed(true);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void finish({
      helpfulness: helpfulness ? Number(helpfulness) : null,
      feeling: (feeling || null) as SurveyAnswers["feeling"],
      use_again: (useAgain || null) as SurveyAnswers["use_again"],
      comment: comment.trim() || null,
    });
  }

  return (
    <form
      onSubmit={submit}
      aria-labelledby={`${id}-title`}
      className="space-y-5"
    >
      <div>
        <h3 id={`${id}-title`} className="text-lg font-semibold">
          Before you go
        </h3>
        <p className="text-sm text-muted-foreground">
          Four optional questions. Your answers are anonymous and help us
          improve.
        </p>
      </div>
      <fieldset>
        <legend id={`${id}-helpful`} className="mb-2 font-medium">
          How helpful was this conversation?
        </legend>
        <ToggleGroup
          type="single"
          variant="outline"
          value={helpfulness}
          onValueChange={setHelpfulness}
          aria-labelledby={`${id}-helpful`}
          aria-describedby={`${id}-helpful-help`}
        >
          {[1, 2, 3, 4, 5].map((n) => (
            <ToggleGroupItem
              key={n}
              value={String(n)}
              className="min-h-11 min-w-11"
              aria-label={
                n === 1
                  ? "1 — Not helpful"
                  : n === 5
                    ? "5 — Very helpful"
                    : String(n)
              }
            >
              {n}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p
          id={`${id}-helpful-help`}
          className="mt-2 text-sm text-muted-foreground"
        >
          1: Not helpful · 5: Very helpful
        </p>
      </fieldset>
      <Choice
        id={`${id}-feeling`}
        legend="Compared with when you started, do you feel…"
        value={feeling}
        onChange={setFeeling}
        options={[
          ["better", "Better"],
          ["same", "The same"],
          ["worse", "Worse"],
        ]}
      />
      <Choice
        id={`${id}-again`}
        legend="Would you use Peer2Peer again?"
        value={useAgain}
        onChange={setUseAgain}
        options={[
          ["yes", "Yes"],
          ["no", "No"],
          ["not_sure", "Not sure"],
        ]}
      />
      <div className="space-y-2">
        <Label htmlFor={`${id}-comment`} className="font-medium">
          Anything you&apos;d like us to know?
        </Label>
        <Textarea
          id={`${id}-comment`}
          value={comment}
          maxLength={COMMENT_MAX}
          onChange={(event) => setComment(event.target.value)}
          aria-describedby={`${id}-comment-help`}
        />
        <p id={`${id}-comment-help`} className="text-sm text-muted-foreground">
          {comment.length}/{COMMENT_MAX}
        </p>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          We couldn&apos;t send your answers. Try again, or skip.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          Submit
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => void finish(null)}
        >
          Skip
        </Button>
      </div>
    </form>
  );
}

function Choice({
  id,
  legend,
  value,
  onChange,
  options,
}: {
  id: string;
  legend: string;
  value: string;
  onChange: (value: string) => void;
  options: [string, string][];
}) {
  return (
    <fieldset>
      <legend id={id} className="mb-2 font-medium">
        {legend}
      </legend>
      <RadioGroup
        aria-labelledby={id}
        value={value}
        onValueChange={onChange}
        className="flex flex-wrap gap-x-6"
      >
        {options.map(([optionValue, label]) => (
          <Label
            key={optionValue}
            htmlFor={`${id}-${optionValue}`}
            className="min-h-11"
          >
            <RadioGroupItem id={`${id}-${optionValue}`} value={optionValue} />
            {label}
          </Label>
        ))}
      </RadioGroup>
    </fieldset>
  );
}
