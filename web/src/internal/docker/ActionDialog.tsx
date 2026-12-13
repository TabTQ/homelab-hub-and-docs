import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, tooManyMessage } from "../../shared/api";
import { useToast } from "../../shared/components/Toast";
import { Modal } from "../components/Modal";
import type { Confirmed, Job, Prepared } from "./types";

/** What to prepare: the POST path under /api/admin/docker (e.g. "hosts/pi/containers/<id>/restart/prepare"). */
export type ActionRequest = { path: string; body?: unknown };

type Phase =
  | { kind: "idle" }
  | { kind: "preparing" }
  | { kind: "confirm"; prepared: Prepared; typed: string; password: string; busy: boolean; error: string | null }
  | { kind: "job"; title: string; job: Job | null }
  | { kind: "done"; title: string; ok: boolean; message: string }
  | { kind: "error"; title: string; message: string };

/**
 * The Docker page's confirmation flow: prepare (shows exactly what will run, with a one-time token), confirm (typing the
 * name for destructive steps), then follow the job's output when the host takes a while (pull, deploy, run).
 */
export function useDockerAction(onDone: () => void, onUnauthorized: () => void) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [now, setNow] = useState(Date.now());
  const last = useRef<ActionRequest | null>(null);
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const pw = useRef<HTMLInputElement>(null);
  const out = useRef<HTMLPreElement>(null);

  const start = useCallback(
    (req: ActionRequest) => {
      last.current = req;
      setPhase({ kind: "preparing" });
      api<Prepared>("/api/admin/docker/" + req.path, { method: "POST", body: req.body })
        .then((prepared) => setPhase({ kind: "confirm", prepared, typed: "", password: "", busy: false, error: null }))
        .catch((e: unknown) => {
          if (e instanceof ApiError && e.status === 401) onUnauthorized();
          setPhase({ kind: "error", ...prepareError(e) });
        });
    },
    [onUnauthorized],
  );

  const close = useCallback(() => setPhase((p) => (p.kind === "confirm" && p.busy ? p : { kind: "idle" })), []);

  // A new confirmation: focus its first field (the typed name, else the password) and tick the expiry clock.
  const token = phase.kind === "confirm" ? phase.prepared.token : "";
  useEffect(() => {
    if (!token) return;
    (input.current ?? pw.current)?.focus();
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [token]);

  const jobId = phase.kind === "job" ? (phase.job?.id ?? null) : null;
  const jobRunning = phase.kind === "job" && (phase.job == null || phase.job.state === "running");
  useEffect(() => {
    if (out.current) out.current.scrollTop = out.current.scrollHeight;
  });

  async function follow(title: string, id: string) {
    let misses = 0;
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000));
      let job: Job;
      try {
        job = await api<Job>(`/api/admin/docker/jobs/${encodeURIComponent(id)}`);
        misses = 0;
      } catch (e) {
        // A blip is retried; a job the hub no longer knows, or a long outage, ends the wait with a message.
        if ((e instanceof ApiError && e.status === 404) || ++misses >= 10) {
          toast.error(`Lost track of “${title}”: ${(e as Error).message}. Check the Activity tab.`);
          onDone();
          return;
        }
        continue;
      }
      setPhase((p) => (p.kind === "job" ? { kind: "job", title, job } : p));
      if (job.state !== "running") {
        const msg = job.message ?? (job.state === "ok" ? "Done." : "Failed.");
        if (job.state === "ok") toast.success(msg);
        else toast.error(msg);
        onDone();
        return;
      }
    }
  }

  async function confirm(p: Prepared, typed: string, password: string) {
    const keep = (error: string | null, pass = password) =>
      setPhase({ kind: "confirm", prepared: p, typed, password: pass, busy: false, error });
    setPhase({ kind: "confirm", prepared: p, typed, password, busy: true, error: null });
    try {
      const r = await api<Confirmed>("/api/admin/docker/confirm", {
        method: "POST",
        body: { token: p.token, typed, ...(p.stepUp ? { password } : {}) },
      });
      if (r.jobId) {
        setPhase({
          kind: "job",
          title: p.title,
          job: {
            id: r.jobId,
            hostId: "",
            title: p.title,
            state: "running",
            started: "",
            ended: null,
            message: null,
            output: "",
          },
        });
        follow(p.title, r.jobId);
        return;
      }
      setPhase({ kind: "done", title: p.title, ok: true, message: r.message });
      toast.success(r.message);
      onDone();
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 401) onUnauthorized();
      // These keep the confirmation (and its token) open so the person can correct and try again.
      if (err.status === 422 && err.code === "typed_mismatch") return keep(err.message);
      if (err.code === "step_up_required") return keep("Enter the dashboard password to continue.");
      if (err.code === "wrong_password") {
        keep("Wrong password. Try again.", "");
        window.setTimeout(() => pw.current?.focus(), 0);
        return;
      }
      if (err.status === 429) return keep(tooManyMessage(err));
      if (err.code === "step_up_unavailable") {
        setPhase({
          kind: "error",
          title: p.title,
          message:
            "This step needs the dashboard password, but the hub has none configured. Set a dashboard password on the server to use it.",
        });
        return;
      }
      setPhase({ kind: "error", title: p.title, message: err.message });
      onDone();
    }
  }

  let dialog: React.ReactNode = null;
  if (phase.kind === "preparing") {
    dialog = (
      <Modal
        title="Checking…"
        onClose={close}
        actions={
          <button className="btn" onClick={close}>
            Cancel
          </button>
        }
      >
        <p className="sub">Asking the host what this would do…</p>
      </Modal>
    );
  } else if (phase.kind === "confirm") {
    const p = phase.prepared;
    const left = Math.max(0, Math.round((Date.parse(p.expiresAt) - now) / 1000));
    const expired = left <= 0;
    const okTyped = !p.word || phase.typed.trim() === p.word;
    const okPassword = !p.stepUp || phase.password !== "";
    const ready = okTyped && okPassword && !phase.busy;
    const destructive = p.confirm === "type" || !!p.stepUp;
    const submit = () => {
      if (ready) confirm(p, phase.typed, phase.password);
    };
    dialog = (
      <Modal
        title={p.title}
        onClose={close}
        wide
        icon={destructive ? "alert" : "docker"}
        tone={destructive ? "bad" : "accent"}
        actions={
          <>
            <button className="btn" onClick={close} disabled={phase.busy}>
              Cancel
            </button>
            {expired ? (
              <button className="btn pri" onClick={() => last.current && start(last.current)}>
                Start again
              </button>
            ) : (
              <button className={"btn " + (destructive ? "danger solid" : "pri")} disabled={!ready} onClick={submit}>
                {phase.busy ? "Working…" : destructive ? "Yes, do it" : "Confirm"}
              </button>
            )}
          </>
        }
      >
        <div className="impact dk-impact">{p.detail}</div>
        {p.command && (
          <p className="dk-runs">
            Runs: <code className="mono">{p.command}</code>
          </p>
        )}
        {p.warnings?.length > 0 && (
          <div className="banner warn" role="alert">
            {p.warnings.map((w) => (
              <div key={w}>⚠ {w}</div>
            ))}
          </div>
        )}
        {p.word && !expired && (
          <div className="field">
            <label htmlFor="dk-typed">
              Type <b className="mono">{p.word}</b> to confirm
            </label>
            <input
              id="dk-typed"
              ref={input}
              type="text"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={phase.typed}
              onChange={(e) => setPhase({ ...phase, typed: e.target.value, error: null })}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
            />
          </div>
        )}
        {p.stepUp && !expired && (
          <div className="field">
            <label htmlFor="dk-password">Dashboard password</label>
            <input
              id="dk-password"
              ref={pw}
              type="password"
              autoComplete="current-password"
              value={phase.password}
              aria-describedby="dk-password-help"
              onChange={(e) => setPhase({ ...phase, password: e.target.value, error: null })}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
            />
            <div className="help" id="dk-password-help">
              This step can delete data or change what runs, so it asks for the password again.
            </div>
          </div>
        )}
        {phase.error && !expired && (
          <div className="err" role="alert">
            {phase.error}
          </div>
        )}
        {expired && (
          <p className="result bad" role="alert">
            This confirmation expired. Start again to get a fresh one.
          </p>
        )}
        <div className="audit">Recorded in the Docker audit log. Expires in {left}s.</div>
      </Modal>
    );
  } else if (phase.kind === "job") {
    const j = phase.job;
    dialog = (
      <Modal
        title={phase.title}
        onClose={close}
        wide
        actions={
          <button className="btn pri" onClick={close}>
            {jobRunning ? "Hide (keeps running)" : "Close"}
          </button>
        }
      >
        <p className={"result " + (j?.state === "failed" ? "bad" : j?.state === "ok" ? "ok" : "")} role="status">
          {jobRunning ? "Running on the host…" : j?.message}
        </p>
        <pre ref={out} className="dk-out" aria-label="Output" data-job={jobId ?? ""}>
          {j?.output || " "}
        </pre>
      </Modal>
    );
  } else if (phase.kind === "done" || phase.kind === "error") {
    const ok = phase.kind === "done" && phase.ok;
    dialog = (
      <Modal
        title={phase.title}
        onClose={close}
        actions={
          <button className="btn pri" onClick={close}>
            Close
          </button>
        }
      >
        <p
          className={"result " + (ok ? "ok" : "bad")}
          role={ok ? "status" : "alert"}
          style={{ whiteSpace: "pre-wrap" }}
        >
          {phase.message}
        </p>
      </Modal>
    );
  }
  return { start, dialog };
}

/** What a failed prepare means, in words (403 host_access, 409 compose_invalid, 429 busy, anything else). */
export function prepareError(e: unknown): { title: string; message: string } {
  const err = e instanceof ApiError ? e : null;
  if (err?.code === "host_access")
    return { title: "Not allowed on this host", message: err.message || "This host does not allow that step." };
  if (err?.code === "compose_invalid")
    return { title: "The compose file is not valid", message: err.message || "Fix the compose file and try again." };
  if (err?.status === 429) return { title: "Cannot do that right now", message: tooManyMessage(err)! };
  return { title: "Cannot do that", message: (e as Error)?.message ?? "Something went wrong." };
}
