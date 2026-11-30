"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useEffect, useId, useState } from "react";

import Markdown from "@/components/content/Markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, apiFetch } from "@/lib/api";

type SettingValue = string | number | boolean | string[] | null;

type AdminSetting = {
  key: string;
  value: SettingValue;
  description: string;
  public: boolean;
  updated_by: string | null;
  updated_at: string | null;
};

type ContentBlock = {
  slug: string;
  title: string;
  body_md: string;
  updated_at: string | null;
};

type ContentDraft = Pick<ContentBlock, "title" | "body_md">;

const settingsQueryKey = ["admin-settings"] as const;
const contentQueryKey = ["admin-content"] as const;
const unsavedMessage = "You have unsaved changes. Leave without saving?";

function errorMessage(error: unknown) {
  return error instanceof ApiError
    ? error.detail
    : "Something went wrong. Please try again.";
}

function sendJson<T>(path: string, method: string, body: unknown) {
  return apiFetch<T>(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function toLocalDateTime(value: SettingValue) {
  if (typeof value !== "string" || !value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

function formatUpdatedAt(value: string | null) {
  return value ? new Date(value).toLocaleString() : "Never";
}

export function ContentSettingsManager() {
  const [tab, setTab] = useState("settings");
  const [contentDirty, setContentDirty] = useState(false);

  function changeTab(nextTab: string) {
    if (tab === "content" && contentDirty && !window.confirm(unsavedMessage)) {
      return;
    }
    setTab(nextTab);
  }

  return (
    <Tabs value={tab} onValueChange={changeTab}>
      <TabsList aria-label="Content management">
        <TabsTrigger value="settings">Settings</TabsTrigger>
        <TabsTrigger value="content">Page text</TabsTrigger>
      </TabsList>
      <TabsContent value="settings" className="mt-4">
        <SettingsEditor />
      </TabsContent>
      <TabsContent value="content" className="mt-4">
        <ContentEditor onDirtyChange={setContentDirty} />
      </TabsContent>
    </Tabs>
  );
}

function SettingsEditor() {
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: settingsQueryKey,
    queryFn: () => apiFetch<AdminSetting[]>("/api/admin/settings"),
  });

  if (settings.isPending) {
    return (
      <p role="status" className="text-muted-foreground">
        Loading settings…
      </p>
    );
  }

  if (settings.isError) {
    return (
      <div className="space-y-3">
        <p role="alert">Settings could not be loaded.</p>
        <Button variant="outline" onClick={() => settings.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  function updateSetting(updated: AdminSetting) {
    queryClient.setQueryData<AdminSetting[]>(settingsQueryKey, (current) =>
      current?.map((setting) =>
        setting.key === updated.key ? updated : setting,
      ),
    );
  }

  return (
    <div className="space-y-4">
      {settings.data.map((setting) => (
        <SettingRow
          key={setting.key}
          setting={setting}
          onSaved={updateSetting}
        />
      ))}
    </div>
  );
}

function SettingRow({
  setting,
  onSaved,
}: {
  setting: AdminSetting;
  onSaved: (setting: AdminSetting) => void;
}) {
  const id = useId();
  const [value, setValue] = useState<SettingValue>(() =>
    setting.key === "line_launch_at"
      ? toLocalDateTime(setting.value)
      : setting.value,
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function changeValue(nextValue: SettingValue) {
    setValue(nextValue);
    setError(null);
  }

  async function save() {
    if (pending) return;
    setPending(true);
    setError(null);

    try {
      let submittedValue: SettingValue = value;
      if (setting.key === "line_launch_at") {
        submittedValue =
          typeof value === "string" && value
            ? new Date(value).toISOString()
            : null;
      } else if (
        (setting.key === "responder_form_url" ||
          setting.key === "sms_number") &&
        value === ""
      ) {
        submittedValue = null;
      }

      const updated = await sendJson<AdminSetting>(
        `/api/admin/settings/${encodeURIComponent(setting.key)}`,
        "PUT",
        { value: submittedValue },
      );
      onSaved(updated);
      setValue(
        setting.key === "line_launch_at"
          ? toLocalDateTime(updated.value)
          : updated.value,
      );
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  }

  // Only feedback retention still waits on the privacy policy (TDD 6, #2).
  const isPlaceholderSetting = setting.key === "feedback_retention_days";

  return (
    <section className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{setting.key}</h2>
        {setting.public && <Badge variant="secondary">Public</Badge>}
      </div>
      <p className="text-sm text-muted-foreground">{setting.description}</p>
      {isPlaceholderSetting && (
        <p className="text-sm text-muted-foreground">
          This value is a placeholder until Peer2Peer decides.
        </p>
      )}
      <SettingControl
        id={id}
        setting={setting}
        value={value}
        onChange={changeValue}
      />
      <p className="text-sm text-muted-foreground">
        Last changed by: {setting.updated_by ?? "Not recorded"}
      </p>
      <p className="text-sm text-muted-foreground">
        Last changed: {formatUpdatedAt(setting.updated_at)}
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="button" disabled={pending} onClick={() => void save()}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </section>
  );
}

function SettingControl({
  id,
  setting,
  value,
  onChange,
}: {
  id: string;
  setting: AdminSetting;
  value: SettingValue;
  onChange: (value: SettingValue) => void;
}) {
  if (setting.key === "report_required") {
    return (
      <div className="flex items-center gap-2">
        <Switch
          id={id}
          aria-label="Require every post-conversation form before ending a shift"
          checked={value === true}
          onCheckedChange={onChange}
        />
        <Label htmlFor={id}>
          Require every post-conversation form before ending a shift
        </Label>
      </div>
    );
  }

  if (setting.key === "channels") {
    const channels = Array.isArray(value) ? value : [];
    return (
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Channels</legend>
        {(["web", "sms"] as const).map((channel) => (
          <label key={channel} className="flex items-center gap-2 text-sm">
            <Checkbox
              id={`${id}-${channel}`}
              checked={channels.includes(channel)}
              onCheckedChange={(checked) =>
                onChange(
                  checked
                    ? [...channels, channel]
                    : channels.filter((item) => item !== channel),
                )
              }
            />
            {channel.toUpperCase()}
          </label>
        ))}
      </fieldset>
    );
  }

  if (setting.key === "after_hours_behavior") {
    return (
      <div className="space-y-1">
        <Label htmlFor={id}>After-hours behavior</Label>
        <select
          id={id}
          className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
          value={typeof value === "string" ? value : "close"}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="close">Close the conversation</option>
          <option value="queue">Keep it queued</option>
        </select>
      </div>
    );
  }

  const label = setting.key.replaceAll("_", " ");
  const inputType =
    setting.key === "line_launch_at"
      ? "datetime-local"
      : setting.key === "contact_email"
        ? "email"
        : setting.key === "responder_form_url"
          ? "url"
          : setting.key.endsWith("_minutes") || setting.key.endsWith("_days")
            ? "number"
            : "text";
  const inputValue =
    inputType === "number"
      ? typeof value === "number"
        ? value
        : ""
      : typeof value === "string"
        ? value
        : "";

  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={inputType}
        min={inputType === "number" ? 1 : undefined}
        step={inputType === "number" ? 1 : undefined}
        value={inputValue}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          if (inputType === "number") {
            onChange(
              event.target.value === "" ? null : Number(event.target.value),
            );
          } else {
            onChange(event.target.value);
          }
        }}
      />
    </div>
  );
}

function ContentEditor({
  onDirtyChange,
}: {
  onDirtyChange: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const blocksQuery = useQuery({
    queryKey: contentQueryKey,
    queryFn: () => apiFetch<ContentBlock[]>("/api/admin/content"),
  });
  const [selectedSlugState, setSelectedSlug] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, ContentDraft>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const blocks = blocksQuery.data ?? [];
  const selectedSlug = selectedSlugState ?? blocks[0]?.slug ?? null;
  const selectedBlock =
    blocks.find((block) => block.slug === selectedSlug) ?? null;
  const draft =
    selectedBlock && drafts[selectedBlock.slug]
      ? drafts[selectedBlock.slug]
      : selectedBlock;
  const dirty =
    !!selectedBlock &&
    !!draft &&
    (draft.title !== selectedBlock.title ||
      draft.body_md !== selectedBlock.body_md);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;

    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }

    function guardNavigation(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      ) {
        return;
      }

      const anchor = event.target.closest("a[href]");
      if (
        !(anchor instanceof HTMLAnchorElement) ||
        anchor.getAttribute("target") === "_blank"
      ) {
        return;
      }

      const destination = new URL(anchor.href, window.location.href);
      if (
        destination.origin === window.location.origin &&
        destination.pathname === window.location.pathname
      ) {
        return;
      }

      if (window.confirm(unsavedMessage)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }

    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", guardNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", guardNavigation, true);
    };
  }, [dirty]);

  if (blocksQuery.isPending) {
    return (
      <p role="status" className="text-muted-foreground">
        Loading page text…
      </p>
    );
  }

  if (blocksQuery.isError) {
    return (
      <div className="space-y-3">
        <p role="alert">Page text could not be loaded.</p>
        <Button variant="outline" onClick={() => blocksQuery.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const groupedBlocks = blocks.reduce<Record<string, ContentBlock[]>>(
    (groups, block) => {
      const page = block.slug.split(".")[0];
      groups[page] ??= [];
      groups[page].push(block);
      return groups;
    },
    {},
  );

  function selectBlock(slug: string) {
    if (slug === selectedSlug) return;
    if (dirty && !window.confirm(unsavedMessage)) return;
    if (dirty && selectedSlug) {
      setDrafts((current) => {
        const next = { ...current };
        delete next[selectedSlug];
        return next;
      });
    }
    setError(null);
    setSelectedSlug(slug);
  }

  function updateDraft(field: keyof ContentDraft, value: string) {
    if (!selectedBlock || !draft) return;
    setDrafts((current) => ({
      ...current,
      [selectedBlock.slug]: {
        title: draft.title,
        body_md: draft.body_md,
        [field]: value,
      },
    }));
    setError(null);
  }

  async function saveBlock() {
    if (!selectedBlock || !draft || !dirty || pending) return;
    setPending(true);
    setError(null);

    try {
      const updated = await sendJson<ContentBlock>(
        `/api/admin/content/${encodeURIComponent(selectedBlock.slug)}`,
        "PUT",
        { title: draft.title, body_md: draft.body_md },
      );
      queryClient.setQueryData<ContentBlock[]>(contentQueryKey, (current) =>
        current?.map((block) =>
          block.slug === updated.slug ? updated : block,
        ),
      );
      setDrafts((current) => {
        const next = { ...current };
        delete next[updated.slug];
        return next;
      });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  }

  function pageTitle(page: string) {
    return page
      .split("-")
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join(" ");
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(12rem,0.8fr)_minmax(0,2fr)]">
      <nav aria-label="Page text blocks" className="space-y-4">
        {Object.entries(groupedBlocks).map(([page, pageBlocks]) => (
          <section key={page} className="space-y-2">
            <h2 className="text-sm font-semibold">{pageTitle(page)}</h2>
            <ul className="space-y-1">
              {pageBlocks.map((block) => (
                <li key={block.slug}>
                  <Button
                    type="button"
                    variant={
                      selectedSlug === block.slug ? "secondary" : "ghost"
                    }
                    className="h-auto w-full justify-start text-left whitespace-normal"
                    aria-current={
                      selectedSlug === block.slug ? "page" : undefined
                    }
                    onClick={() => selectBlock(block.slug)}
                  >
                    {block.title}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>

      <section className="min-w-0 space-y-4">
        {selectedBlock && draft ? (
          <>
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">
                {selectedBlock.slug}
              </p>
              <Label htmlFor="content-title">Title</Label>
              <Input
                id="content-title"
                value={draft.title}
                onChange={(event) => updateDraft("title", event.target.value)}
              />
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="content-markdown">Markdown</Label>
                <Textarea
                  id="content-markdown"
                  className="min-h-64 font-mono"
                  maxLength={20_000}
                  value={draft.body_md}
                  onChange={(event) =>
                    updateDraft("body_md", event.target.value)
                  }
                />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-medium">Live preview</h3>
                <div
                  aria-label="Markdown preview"
                  className="min-h-64 rounded-lg border p-3"
                >
                  <Markdown>{draft.body_md}</Markdown>
                </div>
              </div>
            </div>
            {dirty && (
              <p role="status" className="text-sm text-amber-700">
                Unsaved changes. Switching blocks or leaving this page will
                prompt you to confirm.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button
              type="button"
              disabled={!dirty || pending}
              onClick={() => void saveBlock()}
            >
              {pending ? "Saving…" : "Save page text"}
            </Button>
          </>
        ) : (
          <p role="status">Choose a page text block to edit.</p>
        )}
      </section>
    </div>
  );
}
