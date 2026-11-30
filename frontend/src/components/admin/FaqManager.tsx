"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";

import Markdown from "@/components/content/Markdown";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, apiFetch } from "@/lib/api";
import type { components } from "@/lib/api-types";

import { SortableList } from "./SortableList";

export type AdminFaq = components["schemas"]["AdminFaqDTO"];

const faqsKey = ["admin-faqs"] as const;

function sendJson<T>(path: string, method: string, body: unknown) {
  return apiFetch<T>(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function errorMessage(error: unknown) {
  return error instanceof ApiError
    ? error.detail
    : "Something went wrong. Please try again.";
}

type Editor =
  { kind: "edit"; faq?: AdminFaq } | { kind: "delete"; faq: AdminFaq } | null;

export function FaqManager() {
  const id = useId();
  const queryClient = useQueryClient();
  const faqs = useQuery({
    queryKey: faqsKey,
    queryFn: () => apiFetch<AdminFaq[]>("/api/admin/faqs"),
  });
  const [editor, setEditor] = useState<Editor>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: faqsKey });
  const saved = () => {
    setEditor(null);
    void refresh();
  };
  const reorder = useMutation({
    mutationFn: (ids: string[]) =>
      sendJson("/api/admin/faqs/reorder", "PUT", { ids }),
    onSuccess: refresh,
  });

  if (faqs.isPending) return <p role="status">Loading FAQs…</p>;
  if (!faqs.data) {
    return (
      <div className="space-y-3">
        <p role="alert">FAQs could not be loaded.</p>
        <Button variant="outline" onClick={() => void faqs.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const groups = new Map<string, AdminFaq[]>();
  for (const faq of faqs.data) {
    const group = groups.get(faq.category);
    if (group) group.push(faq);
    else groups.set(faq.category, [faq]);
  }

  return (
    <div className="space-y-4">
      {faqs.isError && (
        <div className="space-y-2">
          <p role="alert">The latest FAQs could not be loaded.</p>
          <Button variant="outline" onClick={() => void refresh()}>
            Try again
          </Button>
        </div>
      )}
      <Button
        disabled={reorder.isPending}
        onClick={() => setEditor({ kind: "edit" })}
      >
        New FAQ
      </Button>
      {groups.size === 0 ? (
        <p>No FAQs yet.</p>
      ) : (
        Array.from(groups, ([category, items], index) => (
          <section
            key={category}
            aria-labelledby={`${id}-category-${index}`}
            className="space-y-2"
          >
            <h2
              id={`${id}-category-${index}`}
              className="text-lg font-semibold break-words"
            >
              {category}
            </h2>
            <SortableList
              items={items}
              getId={(faq) => faq.id}
              getLabel={(faq) => faq.question}
              disabled={reorder.isPending || faqs.isFetching}
              onReorder={(ids) => reorder.mutate(ids)}
              renderItem={(faq) => (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="font-medium break-words">
                      {faq.question}
                    </span>
                    <Badge variant={faq.is_published ? "default" : "outline"}>
                      {faq.is_published ? "Published" : "Draft"}
                    </Badge>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      className="min-h-11"
                      aria-label={`Edit ${faq.question}`}
                      disabled={reorder.isPending}
                      onClick={() => setEditor({ kind: "edit", faq })}
                    >
                      Edit
                    </Button>
                    <Button
                      variant="outline"
                      className="min-h-11"
                      aria-label={`Delete ${faq.question}`}
                      disabled={reorder.isPending}
                      onClick={() => setEditor({ kind: "delete", faq })}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              )}
            />
          </section>
        ))
      )}
      {reorder.isError && <p role="alert">{errorMessage(reorder.error)}</p>}
      {editor?.kind === "edit" && (
        <FaqDialog
          faq={editor.faq}
          categories={Array.from(groups.keys())}
          onClose={() => setEditor(null)}
          onSaved={saved}
        />
      )}
      {editor?.kind === "delete" && (
        <DeleteFaqDialog
          faq={editor.faq}
          onClose={() => setEditor(null)}
          onDeleted={saved}
        />
      )}
    </div>
  );
}

function FaqDialog({
  faq,
  categories,
  onClose,
  onSaved,
}: {
  faq?: AdminFaq;
  categories: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const id = useId();
  const [category, setCategory] = useState(faq?.category ?? "");
  const [question, setQuestion] = useState(faq?.question ?? "");
  const [answer, setAnswer] = useState(faq?.answer_md ?? "");
  const [isPublished, setIsPublished] = useState(faq?.is_published ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (body: unknown) =>
      sendJson(
        faq ? `/api/admin/faqs/${faq.id}` : "/api/admin/faqs",
        faq ? "PATCH" : "POST",
        body,
      ),
    onSuccess: onSaved,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (save.isPending) return;
    const invalid: Record<string, string> = {};
    if (!category.trim()) invalid.category = "Enter a category.";
    if (!question.trim()) invalid.question = "Enter a question.";
    if (!answer.trim()) invalid.answer = "Enter an answer.";
    setErrors(invalid);
    if (Object.keys(invalid).length) return;
    save.mutate({
      category: category.trim(),
      question: question.trim(),
      answer_md: answer.trim(),
      is_published: isPublished,
    });
  }

  const fieldError = (field: string) =>
    errors[field] && (
      <p
        id={`${id}-${field}-error`}
        role="alert"
        className="text-sm text-destructive"
      >
        {errors[field]}
      </p>
    );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto sm:max-w-xl"
        showCloseButton={!save.isPending}
      >
        <DialogHeader>
          <DialogTitle>{faq ? "Edit FAQ" : "New FAQ"}</DialogTitle>
          <DialogDescription>
            Only published FAQs appear on the public site.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={submit}
          aria-busy={save.isPending}
          className="space-y-4"
        >
          <fieldset disabled={save.isPending} className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor={`${id}-category`}>Category</Label>
              <Input
                id={`${id}-category`}
                list={`${id}-categories`}
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                required
                maxLength={100}
                aria-invalid={!!errors.category}
                aria-describedby={
                  errors.category ? `${id}-category-error` : undefined
                }
              />
              <datalist id={`${id}-categories`}>
                {categories.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              {fieldError("category")}
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${id}-question`}>Question</Label>
              <Input
                id={`${id}-question`}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                required
                maxLength={300}
                aria-invalid={!!errors.question}
                aria-describedby={
                  errors.question ? `${id}-question-error` : undefined
                }
              />
              {fieldError("question")}
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${id}-answer`}>Answer (Markdown)</Label>
              <Textarea
                id={`${id}-answer`}
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                required
                rows={6}
                aria-invalid={!!errors.answer}
                aria-describedby={
                  errors.answer ? `${id}-answer-error` : undefined
                }
              />
              {fieldError("answer")}
            </div>
            <section
              aria-label="Answer preview"
              className="space-y-1 rounded-lg border p-3"
            >
              <p className="text-sm font-medium">Preview</p>
              {answer.trim() ? (
                <div className="[&_.prose]:max-w-none [&_.prose]:break-words">
                  <Markdown>{answer}</Markdown>
                </div>
              ) : (
                <p className="text-muted-foreground">Nothing to preview.</p>
              )}
            </section>
            <Label className="min-h-11" htmlFor={`${id}-published`}>
              <Checkbox
                id={`${id}-published`}
                checked={isPublished}
                onCheckedChange={(checked) => setIsPublished(checked === true)}
              />
              Published
            </Label>
          </fieldset>
          {save.isError && <p role="alert">{errorMessage(save.error)}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={save.isPending}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : faq ? "Save changes" : "Create FAQ"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteFaqDialog({
  faq,
  onClose,
  onDeleted,
}: {
  faq: AdminFaq;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const deletion = useMutation({
    mutationFn: () =>
      apiFetch<void>(`/api/admin/faqs/${faq.id}`, { method: "DELETE" }),
    onSuccess: onDeleted,
  });
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !deletion.isPending) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{`Delete “${faq.question}”?`}</AlertDialogTitle>
          <AlertDialogDescription>
            This FAQ will be permanently deleted.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {deletion.isError && <p role="alert">{errorMessage(deletion.error)}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deletion.isPending}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={deletion.isPending}
            onClick={(event) => {
              event.preventDefault();
              if (!deletion.isPending) deletion.mutate();
            }}
          >
            {deletion.isPending ? "Deleting…" : "Delete"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
