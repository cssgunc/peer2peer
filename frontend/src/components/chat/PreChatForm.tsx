"use client";

import { type FormEvent, useEffect, useId, useState } from "react";

import Markdown from "@/components/content/Markdown";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { apiFetch } from "@/lib/api";

import EmergencyResources, {
  type EmergencyResource,
} from "./EmergencyResources";
import type { Intake } from "./useChat";

const NICKNAME_MAX = 40;

type Topic = { id: string; label: string };

/**
 * The pre-chat screen (TDD 4.3.1): what the service is, emergency resources, and a short
 * form. Only "Are you a UNC-Chapel Hill student?" is required, and it must be yes.
 */
export default function PreChatForm({
  notice,
  resources,
  onStart,
}: {
  notice: string;
  resources: EmergencyResource[];
  onStart: (intake: Intake) => Promise<boolean>;
}) {
  const id = useId();
  const [student, setStudent] = useState("");
  const [topics, setTopics] = useState<Topic[]>([]);
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [nickname, setNickname] = useState("");
  const [usedBefore, setUsedBefore] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Optional question: if the list can't load, the form works without it.
    apiFetch<Topic[]>("/api/chat/topics", { credentials: "omit" })
      .then((list) => {
        if (!cancelled) setTopics(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (student !== "yes" || pending) return;
    setPending(true);
    setFailed(false);
    const started = await onStart({
      topic_ids: topicIds,
      nickname: nickname.trim() || null,
      has_used_before: usedBefore === "" ? null : usedBefore === "yes",
    });
    setPending(false);
    if (!started) setFailed(true);
  }

  return (
    <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-4">
      <Markdown>{notice}</Markdown>
      <EmergencyResources resources={resources} />
      <form
        onSubmit={submit}
        aria-labelledby={`${id}-title`}
        className="space-y-6"
      >
        <h3 id={`${id}-title`} className="text-lg font-semibold">
          Before we connect you
        </h3>
        <fieldset>
          <legend id={`${id}-student`} className="mb-2 font-medium">
            Are you a UNC-Chapel Hill student (undergraduate, graduate, or
            professional)? <span aria-hidden="true">*</span>
            <span className="sr-only">(required)</span>
          </legend>
          <RadioGroup
            aria-labelledby={`${id}-student`}
            value={student}
            onValueChange={setStudent}
            aria-required="true"
          >
            {["yes", "no"].map((value) => (
              <Label
                key={value}
                htmlFor={`${id}-student-${value}`}
                className="min-h-11"
              >
                <RadioGroupItem id={`${id}-student-${value}`} value={value} />
                {value === "yes" ? "Yes" : "No"}
              </Label>
            ))}
          </RadioGroup>
          {student === "no" && (
            <p role="status" className="mt-2 text-sm">
              Peer2Peer is only for UNC-Chapel Hill students right now. The
              resources above are open to everyone, and our{" "}
              <a href="/resources" className="underline underline-offset-4">
                Resources page
              </a>{" "}
              lists more.
            </p>
          )}
        </fieldset>
        {topics.length > 0 && (
          <fieldset className="space-y-2">
            <legend className="font-medium">
              What would you like to talk about? (optional)
            </legend>
            <div className="grid gap-x-4 sm:grid-cols-2">
              {topics.map((topic) => (
                <Label
                  key={topic.id}
                  htmlFor={`${id}-topic-${topic.id}`}
                  className="min-h-11"
                >
                  <Checkbox
                    id={`${id}-topic-${topic.id}`}
                    checked={topicIds.includes(topic.id)}
                    onCheckedChange={(checked) =>
                      setTopicIds((current) =>
                        checked === true
                          ? [...current, topic.id]
                          : current.filter((topicId) => topicId !== topic.id),
                      )
                    }
                  />
                  {topic.label}
                </Label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="space-y-2">
          <Label htmlFor={`${id}-nickname`} className="font-medium">
            What should we call you? (optional)
          </Label>
          <Input
            id={`${id}-nickname`}
            value={nickname}
            maxLength={NICKNAME_MAX}
            autoComplete="off"
            onChange={(event) => setNickname(event.target.value)}
            aria-describedby={`${id}-nickname-help`}
          />
          <p
            id={`${id}-nickname-help`}
            className="text-sm text-muted-foreground"
          >
            Any name or nickname is fine.
          </p>
        </div>
        <fieldset>
          <legend id={`${id}-used`} className="mb-2 font-medium">
            Have you used Peer2Peer before? (optional)
          </legend>
          <RadioGroup
            aria-labelledby={`${id}-used`}
            value={usedBefore}
            onValueChange={setUsedBefore}
          >
            {["yes", "no"].map((value) => (
              <Label
                key={value}
                htmlFor={`${id}-used-${value}`}
                className="min-h-11"
              >
                <RadioGroupItem id={`${id}-used-${value}`} value={value} />
                {value === "yes" ? "Yes" : "No"}
              </Label>
            ))}
          </RadioGroup>
        </fieldset>
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            We couldn&apos;t start the chat. Please try again.
          </p>
        )}
        <Button type="submit" size="lg" disabled={student !== "yes" || pending}>
          {pending ? "Connecting…" : "Start a conversation"}
        </Button>
      </form>
    </div>
  );
}
