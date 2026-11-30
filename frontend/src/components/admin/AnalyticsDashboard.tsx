"use client";

import { useRouter, useSearchParams } from "next/navigation";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/api";
import {
  daysInclusive,
  formatDateOnly,
  formatDuration,
  toDateOnly,
} from "@/lib/dates";
import {
  type AnalyticsBucket,
  type AnalyticsChannel,
  type LineAnalytics,
  useLineAnalytics,
  useWebsiteAnalytics,
  type WebsiteAnalytics,
} from "@/lib/portal/queries";

const PATH = "/portal/admin/analytics";
const MAX_DAYS = 366;

const selectClass =
  "h-8 rounded-lg border border-input bg-transparent px-2 text-sm dark:bg-input/30";

const presets = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  semester: "This semester",
  custom: "Custom",
} as const;
type Preset = keyof typeof presets;

const channels: Record<AnalyticsChannel, string> = { web: "Web", sms: "SMS" };

const numberFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
});

function formatNumber(value: number | null) {
  return value === null ? "—" : numberFormat.format(value);
}

function daysAgo(today: Date, days: number) {
  return new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - days,
  );
}

// No semester setting yet: spring is Jan–May, summer Jun–Jul, fall Aug–Dec.
function semesterStart(today: Date) {
  const month = today.getMonth();
  const startMonth = month < 5 ? 0 : month < 7 ? 5 : 7;
  return new Date(today.getFullYear(), startMonth, 1);
}

function presetRange(preset: Exclude<Preset, "custom">, today: Date) {
  const start =
    preset === "7d"
      ? daysAgo(today, 6)
      : preset === "30d"
        ? daysAgo(today, 29)
        : semesterStart(today);
  return { start: toDateOnly(start), end: toDateOnly(today) };
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function rangeError(start: string, end: string) {
  if (!DATE_ONLY.test(start) || !DATE_ONLY.test(end))
    return "Choose a start and end date.";
  const days = daysInclusive(start, end);
  if (days < 1) return "The start date must be on or before the end date.";
  if (days > MAX_DAYS) return `Choose a range of ${MAX_DAYS} days or fewer.`;
  return null;
}

// The range and channel live in the URL so a view can be bookmarked or shared.
function useFilters() {
  const params = useSearchParams();
  const router = useRouter();
  const today = new Date();

  const rawPreset = params.get("range");
  const preset: Preset =
    rawPreset !== null && rawPreset in presets ? (rawPreset as Preset) : "30d";
  const rawChannel = params.get("channel");
  const channel =
    rawChannel !== null && rawChannel in channels
      ? (rawChannel as AnalyticsChannel)
      : null;
  const fallback = presetRange("30d", today);
  const { start, end } =
    preset === "custom"
      ? {
          start: params.get("start") ?? fallback.start,
          end: params.get("end") ?? fallback.end,
        }
      : presetRange(preset, today);

  function update(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    router.replace(query ? `${PATH}?${query}` : PATH);
  }

  return {
    preset,
    channel,
    start,
    end,
    error: rangeError(start, end),
    setPreset: (value: Preset) =>
      // Switching to custom starts from the range already on screen.
      update(
        value === "custom"
          ? { range: value, start, end }
          : { range: value, start: null, end: null },
      ),
    setDate: (key: "start" | "end", value: string) => update({ [key]: value }),
    setChannel: (value: string) => update({ channel: value || null }),
  };
}

export function AnalyticsDashboard() {
  const filters = useFilters();
  const { start, end, channel, error } = filters;
  const analytics = useLineAnalytics(
    { start, end, channel },
    { enabled: error === null },
  );
  const csvHref = `/api/admin/analytics/line.csv?${new URLSearchParams({ start, end })}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-1">
          <Label htmlFor="analytics-range">Date range</Label>
          <select
            id="analytics-range"
            className={selectClass}
            value={filters.preset}
            onChange={(e) => filters.setPreset(e.target.value as Preset)}
          >
            {Object.entries(presets).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {filters.preset === "custom" && (
          <>
            <div className="space-y-1">
              <Label htmlFor="analytics-start">Start date</Label>
              <Input
                id="analytics-start"
                type="date"
                value={start}
                onChange={(e) => filters.setDate("start", e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="analytics-end">End date</Label>
              <Input
                id="analytics-end"
                type="date"
                value={end}
                onChange={(e) => filters.setDate("end", e.target.value)}
              />
            </div>
          </>
        )}
        <div className="space-y-1">
          <Label htmlFor="analytics-channel">Channel</Label>
          <select
            id="analytics-channel"
            className={selectClass}
            value={channel ?? ""}
            onChange={(e) => filters.setChannel(e.target.value)}
          >
            <option value="">All channels</option>
            {Object.entries(channels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {error === null && (
          <a
            href={csvHref}
            download
            className={buttonVariants({ variant: "outline" })}
          >
            Download CSV
          </a>
        )}
      </div>
      {error === null && channel !== null && (
        <p className="text-sm text-muted-foreground">
          The CSV export always covers all channels.
        </p>
      )}

      {error !== null ? (
        <p role="alert">{error}</p>
      ) : analytics.isPending ? (
        <p role="status">Loading analytics…</p>
      ) : analytics.isError ? (
        <div className="space-y-3">
          <p role="alert">
            {analytics.error instanceof ApiError
              ? analytics.error.detail
              : "Analytics could not be loaded."}
          </p>
          <Button variant="outline" onClick={() => analytics.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <Results data={analytics.data} />
      )}

      {error === null && <WebsiteSection start={start} end={end} />}
    </div>
  );
}

function WebsiteSection({ start, end }: { start: string; end: string }) {
  const website = useWebsiteAnalytics({ start, end });

  return (
    <section
      aria-labelledby="website-heading"
      className="space-y-4 border-t pt-8"
    >
      <div className="space-y-1">
        <h2 id="website-heading" className="text-xl font-semibold">
          Website
        </h2>
        <p className="text-sm text-muted-foreground">
          Cookieless page views of the public pages. The channel filter
          doesn&apos;t apply, and chat and the portal are never counted.
        </p>
      </div>
      {website.isPending ? (
        <p role="status">Loading website analytics…</p>
      ) : website.isError ? (
        <div className="space-y-3">
          <p role="alert">
            {website.error instanceof ApiError
              ? website.error.detail
              : "Website analytics could not be loaded."}
          </p>
          <Button variant="outline" onClick={() => website.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <WebsiteResults data={website.data} />
      )}
    </section>
  );
}

function WebsiteResults({ data }: { data: WebsiteAnalytics }) {
  return (
    <div className="space-y-8">
      <p className="text-sm text-muted-foreground">
        Page views are kept for {data.retention_days} days. A visitor is counted
        once per day.
      </p>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="Page views" value={formatNumber(data.page_views)} />
        <Tile label="Visitors" value={formatNumber(data.visitors)} />
        <Tile label="Visits" value={formatNumber(data.visits)} />
        <Tile
          label="Average time on site"
          value={formatDuration(data.avg_visit_seconds)}
        />
      </dl>

      <ChartSection
        title="Page views per day"
        rows={data.series.map((day) => ({
          label: formatDateOnly(day.date),
          count: day.page_views,
        }))}
        labelHeader="Date"
      />

      <ChartSection
        title="Pages"
        rows={data.pages}
        labelHeader="Page"
        horizontal
      />

      <ChartSection
        title="Visitors by source"
        rows={data.sources}
        labelHeader="Source"
        horizontal
        note={
          data.page_views > 0
            ? `Sites that sent fewer than ${data.suppression_threshold} visitors are hidden.`
            : undefined
        }
      />
    </div>
  );
}

function Results({ data }: { data: LineAnalytics }) {
  const hiddenNote = `Groups with fewer than ${data.suppression_threshold} conversations are hidden.`;
  // The API drops small groups without saying so, so any non-empty range may have hidden some.
  const mayHide = data.conversations_total > 0;

  return (
    <div className="space-y-8">
      <p className="text-sm text-muted-foreground">
        {formatDateOnly(data.range.start)} – {formatDateOnly(data.range.end)}
      </p>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Tile
          label="Conversations"
          value={formatNumber(data.conversations_total)}
        />
        <Tile
          label="Median time to first response"
          value={formatDuration(data.first_response_seconds.median)}
        />
        <Tile
          label="90th percentile time to first response"
          value={formatDuration(data.first_response_seconds.p90)}
        />
        <Tile
          label="Median conversation length"
          value={formatDuration(data.duration_seconds.median)}
        />
        <Tile
          label="Median messages per conversation"
          value={formatNumber(data.message_count.median)}
        />
        <Tile
          label="After-hours attempts"
          value={formatNumber(data.after_hours_attempts)}
        />
      </dl>

      <ChartSection
        title="Conversations per day"
        rows={data.series.map((day) => ({
          label: formatDateOnly(day.date),
          count: day.conversations,
        }))}
        labelHeader="Date"
      />

      <ChartSection
        title="Topics"
        rows={data.topics}
        labelHeader="Topic"
        horizontal
        note={mayHide ? hiddenNote : undefined}
      />

      <ChartSection
        title="Resources shared"
        rows={data.resources}
        labelHeader="Resource"
        horizontal
        note={mayHide ? hiddenNote : undefined}
      />

      <ChartSection
        title="Outcomes"
        rows={data.outcomes}
        labelHeader="Outcome"
        horizontal
        note={mayHide ? hiddenNote : undefined}
      />

      <ChartSection
        title="How conversations ended"
        rows={data.closed_by.map((bucket) => ({
          label: CLOSED_BY_LABELS[bucket.label] ?? bucket.label,
          count: bucket.count,
        }))}
        labelHeader="Ended by"
        horizontal
        note={mayHide ? hiddenNote : undefined}
      />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Responder check-ins</h2>
        {data.went_well_avg === null ? (
          <p className="text-sm text-muted-foreground">
            Hidden when fewer than {data.suppression_threshold} conversations
            have a post-conversation form.
          </p>
        ) : (
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Tile
              label="How it went (avg, out of 5)"
              value={formatNumber(data.went_well_avg)}
            />
            <Tile
              label="Responder wellbeing (avg, out of 5)"
              value={formatNumber(data.wellbeing_avg)}
            />
            <Tile
              label="Debriefs requested"
              value={formatNumber(data.debrief_requests)}
            />
          </dl>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Student exit survey</h2>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Tile label="Responses" value={formatNumber(data.survey_responses)} />
          <Tile
            label="Helpfulness (avg, out of 5)"
            value={
              data.helpfulness_avg === null
                ? "Hidden"
                : formatNumber(data.helpfulness_avg)
            }
          />
        </dl>
      </section>

      <ChartSection
        title="Compared with the start, students felt…"
        rows={data.survey_feeling.map((bucket) => ({
          label: FEELING_LABELS[bucket.label] ?? bucket.label,
          count: bucket.count,
        }))}
        labelHeader="Feeling"
        horizontal
        note={hiddenNote}
      />

      <ChartSection
        title="Would use Peer2Peer again"
        rows={data.survey_use_again.map((bucket) => ({
          label: USE_AGAIN_LABELS[bucket.label] ?? bucket.label,
          count: bucket.count,
        }))}
        labelHeader="Answer"
        horizontal
        note={hiddenNote}
      />
    </div>
  );
}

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

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-semibold">{value}</dd>
    </div>
  );
}

// Each chart is decorative for screen readers; the visually hidden table carries the data.
// Topic and outcome labels are editable and can be long, so those charts put them on the
// left as horizontal bars, where a narrow screen doesn't drop them.
function ChartSection({
  title,
  rows,
  labelHeader,
  note,
  horizontal = false,
}: {
  title: string;
  rows: AnalyticsBucket[];
  labelHeader: string;
  note?: string;
  horizontal?: boolean;
}) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm">No data to show.</p>
      ) : (
        <>
          <div
            aria-hidden="true"
            className={horizontal ? undefined : "h-64"}
            style={horizontal ? { height: rows.length * 40 + 40 } : undefined}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={rows}
                layout={horizontal ? "vertical" : "horizontal"}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={horizontal}
                  horizontal={!horizontal}
                />
                {horizontal ? (
                  <>
                    <XAxis type="number" allowDecimals={false} />
                    <YAxis
                      type="category"
                      dataKey="label"
                      width={130}
                      interval={0}
                      tick={{ fontSize: 12 }}
                    />
                  </>
                ) : (
                  <>
                    <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} width={32} />
                  </>
                )}
                <Tooltip />
                <Bar
                  dataKey="count"
                  name="Conversations"
                  fill="var(--primary)"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <table className="sr-only">
            <caption>{title}</caption>
            <thead>
              <tr>
                <th scope="col">{labelHeader}</th>
                <th scope="col">Conversations</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  <td>{row.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
    </section>
  );
}
