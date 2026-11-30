"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";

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
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, apiFetch } from "@/lib/api";
import type { components } from "@/lib/api-types";

import { SortableList } from "./SortableList";

export type AdminFitGuideItem = components["schemas"]["AdminFitGuideItemDTO"];
type AdminResource = components["schemas"]["AdminResourceDTO"];
type Fit = AdminFitGuideItem["fit"];

// Shared with ResourcesManager, which reads the same endpoints.
const fitGuideKey = ["admin-fit-guide"] as const;
const resourcesKey = ["admin-resources"] as const;
const selectClass =
  "min-h-11 rounded-lg border border-input bg-transparent px-2 text-sm dark:bg-input/30";

const fits: { fit: Fit; title: string }[] = [
  { fit: "good_fit", title: "Good fit" },
  { fit: "other_resource", title: "Another resource may fit better" },
];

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
  | { kind: "edit"; fit: Fit; item?: AdminFitGuideItem }
  | { kind: "delete"; item: AdminFitGuideItem }
  | null;

export function FitGuideManager() {
  const id = useId();
  const queryClient = useQueryClient();
  const items = useQuery({
    queryKey: fitGuideKey,
    queryFn: () => apiFetch<AdminFitGuideItem[]>("/api/admin/fit-guide"),
  });
  const resources = useQuery({
    queryKey: resourcesKey,
    queryFn: () => apiFetch<AdminResource[]>("/api/admin/resources"),
  });
  const [editor, setEditor] = useState<Editor>(null);

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: fitGuideKey });
  const saved = () => {
    setEditor(null);
    void refresh();
  };
  const reorder = useMutation({
    mutationFn: (ids: string[]) =>
      sendJson("/api/admin/fit-guide/reorder", "PUT", { ids }),
    onSuccess: refresh,
  });

  if (items.isPending || resources.isPending) {
    return <p role="status">Loading the fit guide…</p>;
  }
  if (!items.data || !resources.data) {
    return (
      <div className="space-y-3">
        <p role="alert">The fit guide could not be loaded.</p>
        <Button
          variant="outline"
          onClick={() => {
            void items.refetch();
            void resources.refetch();
          }}
        >
          Try again
        </Button>
      </div>
    );
  }

  const resourceNames = new Map(
    resources.data.map((resource) => [resource.id, resource.name]),
  );
  const nextOrder =
    Math.max(-1, ...items.data.map((item) => item.display_order)) + 1;

  return (
    <div className="space-y-6">
      {(items.isError || resources.isError) && (
        <div className="space-y-2">
          <p role="alert">The latest fit guide could not be loaded.</p>
          <Button
            variant="outline"
            onClick={() =>
              void Promise.all([
                refresh(),
                queryClient.invalidateQueries({ queryKey: resourcesKey }),
              ])
            }
          >
            Try again
          </Button>
        </div>
      )}
      {fits.map(({ fit, title }) => {
        const list = items.data.filter((item) => item.fit === fit);
        return (
          <section
            key={fit}
            aria-labelledby={`${id}-${fit}`}
            className="space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id={`${id}-${fit}`} className="text-lg font-semibold">
                {title}
              </h2>
              <Button
                disabled={reorder.isPending}
                onClick={() => setEditor({ kind: "edit", fit })}
              >
                New item
              </Button>
            </div>
            {list.length === 0 ? (
              <p>No items yet.</p>
            ) : (
              <SortableList
                items={list}
                getId={(item) => item.id}
                getLabel={(item) => item.text}
                disabled={reorder.isPending || items.isFetching}
                onReorder={(ids) => reorder.mutate(ids)}
                renderItem={(item) => (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium break-words">{item.text}</p>
                      {item.resource_id && (
                        <p className="text-sm break-words text-muted-foreground">
                          Links to{" "}
                          {resourceNames.get(item.resource_id) ??
                            "an unknown resource"}
                        </p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        className="min-h-11"
                        aria-label={`Edit ${item.text}`}
                        disabled={reorder.isPending}
                        onClick={() =>
                          setEditor({ kind: "edit", fit: item.fit, item })
                        }
                      >
                        Edit
                      </Button>
                      <Button
                        variant="outline"
                        className="min-h-11"
                        aria-label={`Delete ${item.text}`}
                        disabled={reorder.isPending}
                        onClick={() => setEditor({ kind: "delete", item })}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                )}
              />
            )}
          </section>
        );
      })}
      {reorder.isError && <p role="alert">{errorMessage(reorder.error)}</p>}
      {editor?.kind === "edit" && (
        <FitGuideItemDialog
          fit={editor.fit}
          item={editor.item}
          resources={resources.data}
          displayOrder={nextOrder}
          onClose={() => setEditor(null)}
          onSaved={saved}
        />
      )}
      {editor?.kind === "delete" && (
        <DeleteFitGuideItemDialog
          item={editor.item}
          onClose={() => setEditor(null)}
          onDeleted={saved}
        />
      )}
    </div>
  );
}

function FitGuideItemDialog({
  fit,
  item,
  resources,
  displayOrder,
  onClose,
  onSaved,
}: {
  fit: Fit;
  item?: AdminFitGuideItem;
  resources: AdminResource[];
  displayOrder: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const id = useId();
  const [text, setText] = useState(item?.text ?? "");
  const [resourceId, setResourceId] = useState(item?.resource_id ?? "");
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: (body: unknown) =>
      sendJson(
        item ? `/api/admin/fit-guide/${item.id}` : "/api/admin/fit-guide",
        item ? "PATCH" : "POST",
        body,
      ),
    onSuccess: onSaved,
  });
  const title = fits.find((entry) => entry.fit === fit)!.title;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (save.isPending) return;
    if (!text.trim()) {
      setError("Enter the item text.");
      return;
    }
    setError("");
    save.mutate({
      text: text.trim(),
      resource_id: resourceId || null,
      ...(!item && { fit, display_order: displayOrder }),
    });
  }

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
          <DialogTitle>
            {item ? "Edit fit guide item" : "New fit guide item"}
          </DialogTitle>
          <DialogDescription>{`List: ${title}`}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={submit}
          aria-busy={save.isPending}
          className="space-y-4"
        >
          <fieldset disabled={save.isPending} className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor={`${id}-text`}>Text</Label>
              <Textarea
                id={`${id}-text`}
                value={text}
                onChange={(event) => setText(event.target.value)}
                required
                maxLength={300}
                aria-invalid={!!error}
                aria-describedby={error ? `${id}-text-error` : undefined}
              />
              {error && (
                <p
                  id={`${id}-text-error`}
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {error}
                </p>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${id}-resource`}>
                Linked resource (optional)
              </Label>
              <select
                id={`${id}-resource`}
                className={`${selectClass} w-full`}
                value={resourceId}
                onChange={(event) => setResourceId(event.target.value)}
              >
                <option value="">No linked resource</option>
                {resources.map((resource) => (
                  <option key={resource.id} value={resource.id}>
                    {resource.name}
                  </option>
                ))}
              </select>
            </div>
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
              {save.isPending
                ? "Saving…"
                : item
                  ? "Save changes"
                  : "Create item"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteFitGuideItemDialog({
  item,
  onClose,
  onDeleted,
}: {
  item: AdminFitGuideItem;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const deletion = useMutation({
    mutationFn: () =>
      apiFetch<void>(`/api/admin/fit-guide/${item.id}`, { method: "DELETE" }),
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
          <AlertDialogTitle>{`Delete “${item.text}”?`}</AlertDialogTitle>
          <AlertDialogDescription>
            This fit guide item will be permanently deleted.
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
