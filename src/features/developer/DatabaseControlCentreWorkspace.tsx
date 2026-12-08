import { useCallback, useEffect, useState } from "react";
import { Activity, Database, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";
import { getDeveloperSessionToken } from "./devAdminAuth";

type RetentionSettings = {
  commentsAfterSessionDays: number;
  reactionsAfterSessionDays: number;
  resolvedClaimsAfterUpdateDays: number;
  expiredPushAfterDays: number;
  pushNotificationMarkersAfterSessionDays: number;
  updatedAt: string;
  updatedByRole: string;
  updatedByIdentity: string;
};

type PushDeliverySummary = {
  pendingDeliveries: number;
  processingDeliveries: number;
  deliveredNotifications: number;
  failedDeliveries: number;
  retryableFailures: number;
  expiredSubscriptions: number;
  lastSuccessfulDelivery: string | null;
};

type ControlCentreData = {
  checkedAt: string;
  configured: boolean;
  urlConfigured: boolean;
  serverCredentialConfigured: boolean;
  apiReachable: boolean;
  requiredTablesAvailable: boolean;
  requiredRpcsAvailable: boolean;
  requiredRpcsExecutable: boolean;
  rpcExecutionProbeScope: string[];
  requiredRpcsNotExecuted: string[];
  databaseOperational: boolean;
  tables: Record<string, { available: boolean; error: string | null }>;
  rpcs: Record<string, { advertised: boolean; executable: boolean | null }>;
  recordCounts: Record<string, number> | null;
  retention: RetentionSettings | null;
  cleanupPreview: Record<string, number> | null;
  cleanupHistory: {
    id: string;
    actorRole: string;
    actorIdentity: string;
    status: string;
    deletedCounts: Record<string, number>;
    errorCode: string | null;
    startedAt: string;
    finishedAt: string | null;
  }[];
  diagnostics: {
    checkedAt: string;
    tables: {
      table: string;
      sequentialScans: number;
      indexScans: number;
      estimatedLiveRows: number;
      estimatedDeadRows: number;
      lastVacuum: string | null;
      lastAutovacuum: string | null;
      lastAnalyze: string | null;
      lastAutoanalyze: string | null;
    }[];
  } | null;
  pushNotificationDelivery: PushDeliverySummary | null;
  errors: string[];
};

type CleanupPreview = {
  previewId: string;
  counts: Record<string, number>;
  expiresInSeconds: number;
};

const retentionFields: {
  key: keyof Pick<
    RetentionSettings,
    | "commentsAfterSessionDays"
    | "reactionsAfterSessionDays"
    | "resolvedClaimsAfterUpdateDays"
    | "expiredPushAfterDays"
    | "pushNotificationMarkersAfterSessionDays"
  >;
  label: string;
}[] = [
  {
    key: "commentsAfterSessionDays",
    label: "Comments after session ends (days)",
  },
  {
    key: "reactionsAfterSessionDays",
    label: "Reactions after session ends (days)",
  },
  {
    key: "resolvedClaimsAfterUpdateDays",
    label: "Resolved/cancelled W claims after update (days)",
  },
  {
    key: "expiredPushAfterDays",
    label: "Expired push subscriptions (days)",
  },
  {
    key: "pushNotificationMarkersAfterSessionDays",
    label: "Notification markers after session ends (days)",
  },
];

export function DatabaseControlCentreWorkspace() {
  const [data, setData] = useState<ControlCentreData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSavingRetention, setIsSavingRetention] = useState(false);
  const [isRunningCleanup, setIsRunningCleanup] = useState(false);
  const [retentionDraft, setRetentionDraft] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<CleanupPreview | null>(null);
  const [confirmation, setConfirmation] = useState("");

  const refresh = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const payload = await requestJson(
        "/api/dev-admin/database/control-centre",
        "GET",
      );
      if (!isControlCentreData(payload)) {
        throw new Error("Database control centre returned invalid diagnostics.");
      }
      setData(payload);
      setRetentionDraft(
        payload.retention
          ? Object.fromEntries(
              retentionFields.map(({ key }) => [
                key,
                String(payload.retention?.[key] ?? ""),
              ]),
            )
          : {},
      );
    } catch (requestError) {
      setError(
        normalizeUserFacingError(
          requestError,
          "Database diagnostics could not be loaded.",
        ),
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  async function saveRetention() {
    const values = Object.fromEntries(
      retentionFields.map(({ key }) => [key, Number(retentionDraft[key])]),
    );
    if (
      retentionFields.some(({ key }) => {
        const value = values[key];
        return !Number.isInteger(value) || value < 1 || value > 3650;
      })
    ) {
      setError("Retention periods must be whole numbers from 1 to 3650 days.");
      return;
    }
    setError(null);
    setIsSavingRetention(true);
    try {
      await requestJson("/api/dev-admin/database/retention", "PUT", values);
      setPreview(null);
      setConfirmation("");
      await refresh();
    } catch (requestError) {
      setError(
        normalizeUserFacingError(
          requestError,
          "Retention settings could not be saved.",
        ),
      );
    } finally {
      setIsSavingRetention(false);
    }
  }

  async function loadCleanupPreview() {
    setError(null);
    setPreview(null);
    setConfirmation("");
    try {
      const payload = await requestJson(
        "/api/dev-admin/database/cleanup/preview",
        "GET",
      );
      if (
        !isRecord(payload) ||
        typeof payload.previewId !== "string" ||
        !isRecord(payload.counts) ||
        typeof payload.expiresInSeconds !== "number"
      ) {
        throw new Error("Cleanup preview returned invalid counts.");
      }
      setPreview(payload as CleanupPreview);
    } catch (requestError) {
      setError(
        normalizeUserFacingError(
          requestError,
          "Cleanup preview could not be loaded.",
        ),
      );
    }
  }

  async function runCleanup() {
    if (!preview || confirmation !== "CLEAN UP") {
      return;
    }
    setError(null);
    setIsRunningCleanup(true);
    try {
      await requestJson("/api/dev-admin/database/cleanup", "POST", {
        previewId: preview.previewId,
        confirmation,
      });
      setPreview(null);
      setConfirmation("");
      await refresh();
    } catch (requestError) {
      setError(
        normalizeUserFacingError(
          requestError,
          "Database cleanup did not complete.",
        ),
      );
      setPreview(null);
      setConfirmation("");
    } finally {
      setIsRunningCleanup(false);
    }
  }

  return (
    <div className="grid gap-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Database aria-hidden="true" className="mt-0.5 text-secondary" size={19} />
            <div>
              <h2 className="font-heading text-base font-semibold">
                Database &amp; Backend Control Centre
              </h2>
              <p className="mt-1 text-sm leading-6 text-secondary">
                Review database readiness and performance, set post-session
                retention, and manually clean eligible live data. Nothing is
                deleted automatically.
              </p>
            </div>
          </div>
          <Button disabled={isLoading} onClick={() => void refresh()} variant="secondary">
            <RefreshCw aria-hidden="true" className={isLoading ? "animate-spin" : ""} size={15} />
            {isLoading ? "Checking…" : "Refresh"}
          </Button>
        </div>
        {error && <p className="mt-4 text-sm text-error" role="alert">{error}</p>}
        {data && (
          <>
            <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <StatusValue label="Supabase URL" value={data.urlConfigured ? "configured" : "not configured"} />
              <StatusValue label="Server credential" value={data.serverCredentialConfigured ? "configured · server only" : "not configured"} />
              <StatusValue label="Database API" value={data.apiReachable ? "reachable" : "unavailable"} />
              <StatusValue label="Required tables" value={data.requiredTablesAvailable ? "available" : "missing or inaccessible"} />
              <StatusValue label="Required RPC routes" value={data.requiredRpcsAvailable ? "advertised" : "missing or inaccessible"} />
              <StatusValue label="Read-only RPC probes" value={data.requiredRpcsExecutable ? "executed successfully" : "failed or unavailable"} />
              <StatusValue label="Mutating RPC probes" value={`${data.requiredRpcsNotExecuted.length} not executed`} />
              <StatusValue label="Database-backed stores" value={data.databaseOperational ? "operational" : "not ready"} />
            </dl>
            <p className="mt-3 text-xs leading-5 text-muted">
              Checked {formatDate(data.checkedAt)}. This control centre never
              displays credentials, hashes, or subscription payloads. Mutating
              RPCs are not executed by the health check; they remain marked as
              untested until used by their normal application operations.
            </p>
            <h3 className="mt-5 font-heading text-sm font-semibold">
              Push notification delivery
            </h3>
            {data.pushNotificationDelivery ? (
              <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <StatusValue
                  label="Pending"
                  value={data.pushNotificationDelivery.pendingDeliveries.toLocaleString()}
                />
                <StatusValue
                  label="Processing"
                  value={data.pushNotificationDelivery.processingDeliveries.toLocaleString()}
                />
                <StatusValue
                  label="Delivered"
                  value={data.pushNotificationDelivery.deliveredNotifications.toLocaleString()}
                />
                <StatusValue
                  label="Permanently failed"
                  value={data.pushNotificationDelivery.failedDeliveries.toLocaleString()}
                />
                <StatusValue
                  label="Retryable failures"
                  value={data.pushNotificationDelivery.retryableFailures.toLocaleString()}
                />
                <StatusValue
                  label="Expired subscriptions"
                  value={data.pushNotificationDelivery.expiredSubscriptions.toLocaleString()}
                />
                <StatusValue
                  label="Last successful delivery"
                  value={
                    data.pushNotificationDelivery.lastSuccessfulDelivery
                      ? formatDate(data.pushNotificationDelivery.lastSuccessfulDelivery)
                      : "None recorded"
                  }
                />
              </dl>
            ) : (
              <p className="mt-2 text-sm text-muted">
                Delivery metrics are unavailable until the delivery lifecycle migration is installed and its read-only RPC succeeds.
              </p>
            )}
          </>
        )}
      </Card>

      {data && (
        <>
          <Card>
            <h3 className="font-heading text-sm font-semibold">Schema readiness</h3>
            <div className="mt-3 grid gap-4 lg:grid-cols-2">
              <AvailabilityList title="Tables" values={data.tables} />
              <AvailabilityList title="RPC functions" values={data.rpcs} />
            </div>
            <h3 className="mt-5 font-heading text-sm font-semibold">
              Record counts
            </h3>
            {data.recordCounts ? (
              <dl className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {Object.entries(data.recordCounts).map(([name, count]) => (
                  <StatusValue
                    key={name}
                    label={formatLabel(name)}
                    value={count.toLocaleString()}
                  />
                ))}
              </dl>
            ) : (
              <p className="mt-2 text-sm text-muted">
                Counts are unavailable until the database overview RPC is installed.
              </p>
            )}
          </Card>

          <Card>
            <div className="flex items-start gap-3">
              <ShieldCheck aria-hidden="true" className="mt-0.5 text-secondary" size={18} />
              <div>
                <h3 className="font-heading text-sm font-semibold">Retention settings</h3>
                <p className="mt-1 text-xs leading-5 text-secondary">
                  Unresolved claims, active-session comments, customer identities,
                  announcements, settings, session history, and audit logs are
                  never eligible for automatic cleanup.
                </p>
              </div>
            </div>
            {data.retention ? (
              <>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {retentionFields.map(({ key, label }) => (
                    <label className="grid gap-1 text-xs font-medium" key={key}>
                      {label}
                      <input
                        className="min-h-10 rounded-control border border-border px-3 text-sm"
                        max={3650}
                        min={1}
                        onChange={(event) =>
                          setRetentionDraft((current) => ({
                            ...current,
                            [key]: event.target.value,
                          }))
                        }
                        type="number"
                        value={retentionDraft[key] ?? ""}
                      />
                    </label>
                  ))}
                </div>
                <p className="mt-3 text-xs text-muted">
                  Last updated by {data.retention.updatedByRole} ·{" "}
                  {formatDate(data.retention.updatedAt)}
                </p>
                <Button
                  className="mt-4"
                  disabled={isSavingRetention || !data.requiredRpcsAvailable}
                  onClick={() => void saveRetention()}
                  variant="secondary"
                >
                  {isSavingRetention ? "Saving…" : "Save retention settings"}
                </Button>
              </>
            ) : (
              <p className="mt-3 text-sm text-muted" role="status">
                Retention settings are unavailable until the approved database
                migration is applied.
              </p>
            )}
          </Card>

          <Card>
            <h3 className="font-heading text-sm font-semibold">
              Clean up old live data
            </h3>
            <p className="mt-1 text-sm leading-6 text-secondary">
              Only data past its retention period is eligible: ended-session
              comments and reactions, resolved or cancelled W claims, expired
              push subscriptions, and old notification markers. Active-session
              comments and unresolved claims are preserved. Review a fresh
              preview and type CLEAN UP to run this Developer-only action.
            </p>
            <Button className="mt-4" onClick={() => void loadCleanupPreview()} variant="secondary">
              Preview eligible records
            </Button>
            {preview && (
              <div className="mt-4 rounded-control border border-border p-3">
                <p className="text-sm font-semibold">
                  Preview counts · expires in {preview.expiresInSeconds} seconds
                </p>
                <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                  {Object.entries(preview.counts).map(([name, count]) => (
                    <StatusValue
                      key={name}
                      label={formatLabel(name)}
                      value={count.toLocaleString()}
                    />
                  ))}
                </dl>
                <label className="mt-4 grid gap-1 text-xs font-medium">
                  Type CLEAN UP to confirm
                  <input
                    autoComplete="off"
                    className="min-h-10 rounded-control border border-border px-3 text-sm"
                    onChange={(event) => setConfirmation(event.target.value)}
                    value={confirmation}
                  />
                </label>
                <Button
                  className="mt-3"
                  disabled={confirmation !== "CLEAN UP" || isRunningCleanup}
                  onClick={() => void runCleanup()}
                  variant="secondary"
                >
                  {isRunningCleanup ? "Cleaning…" : "Run cleanup"}
                </Button>
              </div>
            )}
          </Card>

          <Card>
            <div className="flex items-start gap-3">
              <Activity aria-hidden="true" className="mt-0.5 text-secondary" size={18} />
              <div>
                <h3 className="font-heading text-sm font-semibold">Performance diagnostics</h3>
                <p className="mt-1 text-xs leading-5 text-secondary">
                  PostgreSQL table statistics are estimates, not query-level
                  tracing or a performance guarantee. Deleted rows become
                  reusable after vacuum/autovacuum; the database's reported
                  size may not shrink immediately.
                </p>
              </div>
            </div>
            {data.diagnostics?.tables.length ? (
              <div className="mt-4">
                <div className="grid gap-3 xl:hidden">
                  {data.diagnostics.tables.map((row) => (
                    <article
                      className="min-w-0 rounded-control border border-border p-3"
                      key={row.table}
                    >
                      <h4 className="break-words text-sm font-semibold">
                        {row.table}
                      </h4>
                      <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
                        <DiagnosticValue
                          label="Live rows (est.)"
                          value={row.estimatedLiveRows.toLocaleString()}
                        />
                        <DiagnosticValue
                          label="Dead rows (est.)"
                          value={row.estimatedDeadRows.toLocaleString()}
                        />
                        <DiagnosticValue
                          label="Sequential scans"
                          value={row.sequentialScans.toLocaleString()}
                        />
                        <DiagnosticValue
                          label="Index scans"
                          value={row.indexScans.toLocaleString()}
                        />
                        <DiagnosticValue
                          label="Last vacuum"
                          value={row.lastVacuum ? formatDate(row.lastVacuum) : "not reported"}
                        />
                        <DiagnosticValue
                          label="Last autovacuum"
                          value={
                            row.lastAutovacuum
                              ? formatDate(row.lastAutovacuum)
                              : "not reported"
                          }
                        />
                      </dl>
                    </article>
                  ))}
                </div>
                <div className="hidden overflow-hidden rounded-control border border-border xl:block">
                  <table className="w-full table-fixed text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-muted">
                        <th className="w-[18%] break-words px-2 py-2">Table</th>
                        <th className="w-[12%] break-words px-2 py-2">Live rows (est.)</th>
                        <th className="w-[12%] break-words px-2 py-2">Dead rows (est.)</th>
                        <th className="w-[12%] break-words px-2 py-2">Seq scans</th>
                        <th className="w-[12%] break-words px-2 py-2">Index scans</th>
                        <th className="w-[17%] break-words px-2 py-2">Last vacuum</th>
                        <th className="w-[17%] break-words px-2 py-2">Last autovacuum</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.diagnostics.tables.map((row) => (
                        <tr className="border-b border-border/70" key={row.table}>
                          <td className="break-words px-2 py-2 align-top font-medium">{row.table}</td>
                          <td className="break-words px-2 py-2 align-top">{row.estimatedLiveRows.toLocaleString()}</td>
                          <td className="break-words px-2 py-2 align-top">{row.estimatedDeadRows.toLocaleString()}</td>
                          <td className="break-words px-2 py-2 align-top">{row.sequentialScans.toLocaleString()}</td>
                          <td className="break-words px-2 py-2 align-top">{row.indexScans.toLocaleString()}</td>
                          <td className="break-words px-2 py-2 align-top">{row.lastVacuum ? formatDate(row.lastVacuum) : "not reported"}</td>
                          <td className="break-words px-2 py-2 align-top">{row.lastAutovacuum ? formatDate(row.lastAutovacuum) : "not reported"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted">
                Performance diagnostics are unavailable until the approved
                diagnostics RPC is installed.
              </p>
            )}
          </Card>

          <Card>
            <h3 className="font-heading text-sm font-semibold">Cleanup history</h3>
            {data.cleanupHistory.length === 0 ? (
              <p className="mt-2 text-sm text-muted">
                No cleanup runs are recorded, or the cleanup-history table is unavailable.
              </p>
            ) : (
              <ul className="mt-3 grid gap-3">
                {data.cleanupHistory.map((run) => (
                  <li className="border-t border-border pt-3 first:border-0 first:pt-0" key={run.id}>
                    <p className="text-sm font-medium">
                      {run.status} · {formatDate(run.startedAt)}
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      {run.actorRole} · {run.actorIdentity} ·{" "}
                      {JSON.stringify(run.deletedCounts)}
                      {run.errorCode ? ` · ${run.errorCode}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {data.errors.length > 0 && (
            <Card>
              <h3 className="font-heading text-sm font-semibold">
                Incomplete checks
              </h3>
              <ul className="mt-2 grid gap-1 text-sm text-muted">
                {data.errors.map((item, index) => (
                  <li key={`${item}:${index}`}>{item}</li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function DiagnosticValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted">{label}</dt>
      <dd className="mt-1 break-words font-medium text-primary">{value}</dd>
    </div>
  );
}

function AvailabilityList({
  title,
  values,
}: {
  title: string;
  values: Record<
    string,
    {
      available?: boolean;
      error?: string | null;
      advertised?: boolean;
      executable?: boolean | null;
    }
  >;
}) {
  return (
    <section>
      <h4 className="text-xs font-semibold">{title}</h4>
      <ul className="mt-2 grid max-h-56 gap-1 overflow-y-auto">
        {Object.entries(values).map(([name, state]) => (
          <li className="flex items-center justify-between gap-2 text-xs" key={name}>
            <code className="break-all">{name}</code>
            <Badge
              variant={
                state.advertised === undefined
                  ? state.available
                    ? "success"
                    : "warning"
                  : state.executable === true
                    ? "success"
                    : state.advertised
                      ? "neutral"
                      : "warning"
              }
            >
              {state.advertised === undefined
                ? state.available
                  ? "available"
                  : state.error ?? "missing"
                : !state.advertised
                  ? "not advertised"
                  : state.executable === true
                    ? "executed"
                    : state.executable === false
                      ? "failed"
                      : "not executed"}
            </Badge>
          </li>
        ))}
      </ul>
    </section>
  );
}

function StatusValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-control bg-soft-grey/60 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 break-words font-medium text-primary">{value}</dd>
    </div>
  );
}

async function requestJson(
  path: string,
  method: "GET" | "POST" | "PUT",
  body?: unknown,
): Promise<unknown> {
  const token = getDeveloperSessionToken();
  const response = await fetch(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!text.trim()) {
    throw new Error("Database control centre returned an empty response.");
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text) as unknown;
  } catch {
    throw new Error("Database control centre returned an invalid response.");
  }
  if (!response.ok) {
    throw new Error(
      isRecord(payload) && typeof payload.error === "string"
        ? payload.error
        : `Database request failed (HTTP ${response.status}).`,
    );
  }
  return payload;
}

function isControlCentreData(value: unknown): value is ControlCentreData {
  return (
    isRecord(value) &&
    typeof value.checkedAt === "string" &&
    typeof value.configured === "boolean" &&
    typeof value.urlConfigured === "boolean" &&
    typeof value.serverCredentialConfigured === "boolean" &&
    typeof value.apiReachable === "boolean" &&
    typeof value.requiredTablesAvailable === "boolean" &&
    typeof value.requiredRpcsAvailable === "boolean" &&
    typeof value.requiredRpcsExecutable === "boolean" &&
    Array.isArray(value.rpcExecutionProbeScope) &&
    value.rpcExecutionProbeScope.every((name) => typeof name === "string") &&
    Array.isArray(value.requiredRpcsNotExecuted) &&
    value.requiredRpcsNotExecuted.every((name) => typeof name === "string") &&
    typeof value.databaseOperational === "boolean" &&
    isRecord(value.tables) &&
    isRecord(value.rpcs) &&
    (value.pushNotificationDelivery === null ||
      isPushDeliverySummary(value.pushNotificationDelivery)) &&
    Array.isArray(value.cleanupHistory) &&
    Array.isArray(value.errors)
  );
}

function isPushDeliverySummary(value: unknown): value is PushDeliverySummary {
  return (
    isRecord(value) &&
    [
      "pendingDeliveries",
      "processingDeliveries",
      "deliveredNotifications",
      "failedDeliveries",
      "retryableFailures",
      "expiredSubscriptions",
    ].every(
      (key) => {
        const count = value[key];
        return (
          typeof count === "number" &&
          Number.isSafeInteger(count) &&
          count >= 0
        );
      },
    ) &&
    (value.lastSuccessfulDelivery === null ||
      typeof value.lastSuccessfulDelivery === "string")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatLabel(value: string) {
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (character) => character.toUpperCase());
}

function formatDate(value: string) {
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime())
    ? "Unavailable"
    : timestamp.toLocaleString();
}
