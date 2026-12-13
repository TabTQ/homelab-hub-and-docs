import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { yaml } from "@codemirror/lang-yaml";
import { lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { tags as t } from "@lezer/highlight";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../../shared/api";
import { qk } from "../../shared/query";
import { useUnsavedGuard } from "../../shared/app/unsaved";
import { useConfigValidation } from "../configValidation";
import type { ConfigIssue, ConfigState, ConfigVersion } from "../../shared/types";
import { useToast } from "../../shared/components/Toast";
import { Modal } from "../components/Modal";
import { diffLines, hasChanges, type DiffLine } from "../../shared/diff";
import {
  addAction,
  addMachine,
  addService,
  formatYaml,
  listActions,
  listGroups,
  listMachines,
  listServices,
  removeAction,
  removeService,
  slugId,
  type Edited,
  type ActionRef,
  type MachineRef,
  type ServiceRef,
} from "../yamlEdit";

/** Kept for existing imports; the dialog lives in components/Modal so light pages need not load the editor. */
export { Modal };

const highlight = HighlightStyle.define([
  { tag: t.comment, color: "var(--muted)", fontStyle: "italic" },
  { tag: [t.string, t.special(t.string)], color: "var(--ok)" },
  { tag: [t.number, t.bool, t.null], color: "var(--warn)" },
  { tag: [t.propertyName, t.definition(t.propertyName)], color: "var(--ink)", fontWeight: "600" },
  { tag: [t.keyword, t.operator, t.punctuation], color: "var(--accent)" },
]);

const theme = EditorView.theme({
  "&": { backgroundColor: "var(--ed-bg, var(--surface))", color: "var(--ed-ink, var(--ink))" },
  ".cm-content": { fontFamily: "var(--f-mono)", caretColor: "var(--accent)" },
  ".cm-gutters": {
    backgroundColor: "var(--ed-bg, var(--surface2))",
    color: "var(--muted)",
    borderRight: "1px solid var(--line)",
  },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--accent-soft) 45%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--accent-soft)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "var(--accent-soft)" },
  ".cm-cursor": { borderLeftColor: "var(--accent)" },
});

type Dialog =
  | null
  | { kind: "diff"; lines: DiffLine[] }
  | { kind: "conflict"; theirs: ConfigState }
  | { kind: "service" }
  | { kind: "action" }
  | { kind: "machine" }
  | { kind: "rmservice" }
  | { kind: "rmaction" }
  | { kind: "restore"; v: ConfigVersion };

export default function ConfigPage({ onUnauthorized, onSaved }: { onUnauthorized?: () => void; onSaved: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const editable = useRef(new Compartment());
  const [server, setServer] = useState<ConfigState | null>(null);
  const serverRef = useRef<ConfigState | null>(null);
  const [text, setText] = useState("");
  const [issues, setIssues] = useState<ConfigIssue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const dirty = server != null && text !== server.text;
  useUnsavedGuard(dirty && !readOnly, "dashboard.yaml has unsaved changes. Leave without saving?");

  const versionsQ = useQuery({
    queryKey: qk.configVersions,
    queryFn: ({ signal }) => api<ConfigVersion[]>("/api/admin/config/versions", { signal }),
  });
  const versions = versionsQ.data ?? [];

  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) onUnauthorized?.();
      else if (e instanceof ApiError && e.code === "read_only") {
        setReadOnly(true);
        setError(e.message || "This hub runs without sign-in, so the configuration is read-only.");
      } else setError((e as Error).message);
    },
    [onUnauthorized],
  );

  const adopt = useCallback((s: ConfigState) => {
    setServer(s);
    serverRef.current = s;
    setIssues(s.issues);
    if (s.readOnly !== undefined) setReadOnly(!!s.readOnly);
  }, []);

  const load = useCallback(() => {
    api<ConfigState>("/api/admin/config")
      .then((s) => {
        adopt(s);
        setText(s.text);
        setError(null);
        const v = view.current;
        if (v) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: s.text } });
      })
      .catch(fail);
  }, [adopt, fail]);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  const savedVersion = useCallback(() => {
    qc.invalidateQueries({ queryKey: qk.configVersions });
    qc.invalidateQueries({ queryKey: qk.dashboard });
    onSaved();
  }, [qc, onSaved]);

  // ---- editor (created once; the file is loaded into it) ----
  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: "",
        extensions: [
          lineNumbers(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          lintGutter(),
          yaml(),
          syntaxHighlighting(highlight),
          theme,
          EditorView.lineWrapping,
          editable.current.of([]),
          keymap.of([
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
            {
              key: "Mod-s",
              run: () => {
                window.dispatchEvent(new Event("hub:config-save"));
                return true;
              },
            },
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) setText(u.state.doc.toString());
          }),
          EditorView.contentAttributes.of({ "aria-label": "dashboard.yaml" }),
        ],
      }),
    });
    view.current = v;
    loadRef.current();
    return () => {
      v.destroy();
      view.current = null;
    };
  }, []);

  // Read-only hub: the editor shows the file but takes no typing.
  useEffect(() => {
    view.current?.dispatch({
      effects: editable.current.reconfigure(
        readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : [],
      ),
    });
  }, [readOnly]);

  // ---- live validation (server is the source of truth, including line numbers) ----
  const validation = useConfigValidation(text, server != null && !readOnly, setIssues);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const diags: Diagnostic[] = issues
      .filter((i) => i.line > 0 && i.line <= v.state.doc.lines)
      .map((i) => {
        const l = v.state.doc.line(i.line);
        return {
          from: l.from,
          to: Math.max(l.from, l.to),
          severity: i.level === "ERROR" ? "error" : "warning",
          message: (i.path ? i.path + ": " : "") + i.message,
        };
      });
    v.dispatch(setDiagnostics(v.state, diags));
  }, [issues, text]);

  const errors = issues.filter((i) => i.level === "ERROR");
  const warnings = issues.filter((i) => i.level === "WARNING");

  const setEditorText = (next: string) => {
    const v = view.current;
    if (v) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: next }, scrollIntoView: true });
  };

  // ---- saving ----
  const askSave = useCallback(() => {
    if (!serverRef.current) return;
    const d = diffLines(serverRef.current.text, view.current?.state.doc.toString() ?? "");
    if (!hasChanges(d)) {
      toast("Nothing to save.");
      return;
    }
    setDialog({ kind: "diff", lines: d });
  }, [toast]);
  useEffect(() => {
    window.addEventListener("hub:config-save", askSave);
    return () => window.removeEventListener("hub:config-save", askSave);
  }, [askSave]);

  async function save(sha: string) {
    setBusy(true);
    try {
      const s = await api<ConfigState>("/api/admin/config", {
        method: "PUT",
        headers: { "If-Match": `"${sha}"` },
        body: { text: view.current?.state.doc.toString() ?? "" },
      });
      adopt(s);
      setDialog(null);
      setError(null);
      toast.success("Saved. The dashboard is using it now.");
      savedVersion();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setDialog({ kind: "conflict", theirs: e.body as ConfigState });
      } else if (e instanceof ApiError && e.status === 422) {
        setIssues(e.body?.issues ?? []);
        setDialog(null);
        setError("The file has errors, so it was not saved. The lines are marked in the editor.");
      } else {
        setDialog(null);
        fail(e);
      }
    } finally {
      setBusy(false);
    }
  }

  async function restore(v: ConfigVersion) {
    setBusy(true);
    try {
      const s = await api<ConfigState>(`/api/admin/config/versions/${v.id}/restore`, {
        method: "POST",
        headers: { "If-Match": `"${serverRef.current?.sha256}"` },
      });
      adopt(s);
      setEditorText(s.text);
      setDialog(null);
      setError(null);
      toast.success("Restored.");
      savedVersion();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setDialog({ kind: "conflict", theirs: e.body as ConfigState });
        return;
      }
      setDialog(null);
      if (e instanceof ApiError && e.body?.issues?.[0]?.message) setError(e.body.issues[0].message);
      else fail(e);
    } finally {
      setBusy(false);
    }
  }

  const groups = useMemo(() => listGroups(text), [text]);

  function applyEdit(r: Edited, what: string, verb = "added") {
    setEditorText(r.text);
    setDialog(null);
    toast(
      r.reformatted
        ? `${what} ${verb}. The file layout was unusual, so it was re-formatted. Check the diff before saving.`
        : `${what} ${verb}${verb === "added" ? " to the editor" : " in the editor"}. Review it, then Save.`,
    );
  }
  const services = useMemo(() => listServices(text), [text]);
  const machines = useMemo(() => listMachines(text), [text]);
  // "standard" = already formatted, "can" = formatting would change the text, "error" = it cannot be formatted (syntax errors)
  const fmt = useMemo((): { state: "standard" | "can" | "error"; message: string } => {
    if (!text.trim()) return { state: "standard", message: "" };
    try {
      return { state: formatYaml(text) === text ? "standard" : "can", message: "" };
    } catch (e) {
      return { state: "error", message: (e as Error).message };
    }
  }, [text]);
  function runFormat() {
    try {
      setEditorText(formatYaml(text));
      setError(null);
      toast("Formatted in the editor. Review the changes, then Save.");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const actionRefs = useMemo(() => listActions(text), [text]);

  const health = server?.health ?? "ok";
  return (
    <>
      <div className="screen-title">
        <div>
          <div className="eyebrow">dashboard.yaml</div>
          <h1 className="display">Config</h1>
        </div>
      </div>
      <p className="sub">
        This is <span className="mono">dashboard.yaml</span>. It is checked before it is saved, kept in a version
        history, and a mistake never takes the dashboard down: the last working version keeps being used.
      </p>
      {health !== "ok" && server && (
        <div className="banner bad" role="alert">
          <b>The file on disk has errors.</b>{" "}
          {health === "using_default"
            ? "The starter dashboard is being shown."
            : "The last working version is being shown."}{" "}
          Fix the marked lines below and save.
        </div>
      )}
      {readOnly && (
        <div className="banner warn" role="status">
          <b>Read-only.</b> This hub runs without sign-in, so the configuration can be viewed but not saved or restored.
          Turn on sign-in to edit it here, or edit <span className="mono">dashboard.yaml</span> on the server.
        </div>
      )}
      {error && (
        <div className="banner bad" role="alert">
          {error}
        </div>
      )}
      {validation.error && !error && (
        <div className="banner warn" role="status">
          {validation.error}
        </div>
      )}
      <div className="cfg">
        <div>
          <div className={"cfg-bar" + (dirty && !readOnly ? " dirty" : "")}>
            <button
              className="btn pri"
              // A YAML syntax error is known here at once; the server's checks follow a moment later.
              disabled={readOnly || !dirty || busy || errors.length > 0 || fmt.state === "error"}
              onClick={askSave}
              title={errors.length || fmt.state === "error" ? "Fix the errors first" : "Ctrl+S"}
            >
              Save…
            </button>
            <button
              className="btn"
              disabled={readOnly || !dirty || busy}
              onClick={() => server && setEditorText(server.text)}
            >
              Discard changes
            </button>
            <span className="grow" />
            <button
              className="btn"
              disabled={readOnly || fmt.state !== "can"}
              onClick={runFormat}
              title={
                fmt.state === "error"
                  ? "Fix the syntax errors first, then format the file."
                  : "Rewrite the file in the standard format: block style, double-quoted strings. Nothing is saved until you review it."
              }
            >
              Format
            </button>
            <button className="btn" disabled={readOnly} onClick={() => setDialog({ kind: "machine" })}>
              Add machine
            </button>
            <button className="btn" disabled={readOnly} onClick={() => setDialog({ kind: "service" })}>
              Add service
            </button>
            <button className="btn" disabled={readOnly} onClick={() => setDialog({ kind: "action" })}>
              Add action
            </button>
            <button
              className="btn"
              disabled={readOnly || services.length === 0}
              onClick={() => setDialog({ kind: "rmservice" })}
            >
              Remove service
            </button>
            <button
              className="btn"
              disabled={readOnly || actionRefs.length === 0}
              onClick={() => setDialog({ kind: "rmaction" })}
            >
              Remove action
            </button>
            <span className={"pill cfg-state" + (readOnly ? "" : dirty ? " warn" : " up")} aria-live="polite">
              <span className={"dot " + (readOnly ? "unknown" : dirty ? "warn" : "up")} aria-hidden="true" />
              {readOnly ? "read-only" : dirty ? "unsaved changes" : "saved"}
            </span>
          </div>
          {fmt.state === "error" && (
            <p className="help" role="status" style={{ margin: "0 0 8px" }}>
              Format is off: the file has YAML syntax errors. Fix the marked lines first.
            </p>
          )}
          {fmt.state === "standard" && text.trim() !== "" && (
            <p className="help" role="status" style={{ margin: "0 0 8px" }}>
              The file is already in the standard format.
            </p>
          )}
          <div className="cm-host" ref={host} />
          <div className="eyebrow" style={{ marginTop: 14 }}>
            {errors.length} error{errors.length === 1 ? "" : "s"} · {warnings.length} warning
            {warnings.length === 1 ? "" : "s"}
          </div>
          <ul className="issues" aria-label="Problems">
            {issues.map((i, k) => (
              <li key={k}>
                <span className={"lv " + i.level.toLowerCase()}>{i.level}</span>
                <span>
                  {i.line > 0 && (
                    <button
                      className="linkbtn"
                      onClick={() => {
                        const v = view.current;
                        if (v && i.line <= v.state.doc.lines) {
                          const l = v.state.doc.line(i.line);
                          v.dispatch({ selection: { anchor: l.from }, scrollIntoView: true });
                          v.focus();
                        }
                      }}
                    >
                      line {i.line}
                    </button>
                  )}
                  {i.line > 0 ? ": " : ""}
                  {i.path && <span className="mono">{i.path} </span>}
                  {i.message}
                </span>
              </li>
            ))}
            {issues.length === 0 && <li style={{ color: "var(--muted)" }}>No problems found.</li>}
          </ul>
        </div>
        <aside className="panel hp cfg-side">
          <header>
            <h3>History</h3>
            <span className="count">
              {versions.length} version{versions.length === 1 ? "" : "s"}
            </span>
          </header>
          <p className="sub" style={{ margin: "0 0 8px" }}>
            The last 50 saved versions. Restoring one is itself a saved change.
          </p>
          {versionsQ.error && (
            <p className="help" role="alert">
              The history could not be loaded: {(versionsQ.error as Error).message}{" "}
              <button className="linkbtn" onClick={() => versionsQ.refetch()}>
                Try again
              </button>
            </p>
          )}
          <ul className="vlist">
            {versions.map((v, idx) => (
              <li key={v.id}>
                <span>
                  <span className="mono">{v.ts.replace("T", " ").slice(0, 16)}</span>
                  <br />
                  <span style={{ color: "var(--muted)" }}>
                    {v.source}
                    {v.note ? ` · ${v.note}` : ""}
                  </span>
                </span>
                {idx === 0 ? (
                  <span className="state">current</span>
                ) : (
                  <button className="btn sm" disabled={readOnly} onClick={() => setDialog({ kind: "restore", v })}>
                    Restore
                  </button>
                )}
              </li>
            ))}
          </ul>
        </aside>
      </div>

      {dialog?.kind === "diff" && (
        <Modal
          title="Review your changes"
          onClose={() => setDialog(null)}
          wide
          actions={
            <>
              <button className="btn" onClick={() => setDialog(null)}>
                Back
              </button>
              <button className="btn pri" disabled={busy} onClick={() => server && save(server.sha256)}>
                {busy ? "Saving…" : "Save these changes"}
              </button>
            </>
          }
        >
          <DiffView lines={dialog.lines} />
        </Modal>
      )}
      {dialog?.kind === "conflict" && (
        <Modal
          title="The file changed while you were editing"
          onClose={() => setDialog(null)}
          wide
          actions={
            <>
              <button className="btn" onClick={() => setDialog(null)}>
                Keep editing
              </button>
              <button
                className="btn"
                onClick={() => {
                  setServer(dialog.theirs);
                  serverRef.current = dialog.theirs;
                  setEditorText(dialog.theirs.text);
                  setIssues(dialog.theirs.issues);
                  setDialog(null);
                }}
              >
                Discard mine, load the file on disk
              </button>
              <button
                className="btn danger"
                disabled={busy}
                onClick={() => {
                  const th = dialog.theirs;
                  setServer(th);
                  serverRef.current = th;
                  save(th.sha256);
                }}
              >
                Overwrite with mine
              </button>
            </>
          }
        >
          <p>
            Someone (or you, over SSH) saved a different version. Below is the file on disk compared with your version.
          </p>
          <DiffView lines={diffLines(dialog.theirs.text, view.current?.state.doc.toString() ?? "")} />
        </Modal>
      )}
      {dialog?.kind === "restore" && (
        <Modal
          title={`Restore the version from ${dialog.v.ts.replace("T", " ").slice(0, 16)}?`}
          onClose={() => setDialog(null)}
          actions={
            <>
              <button className="btn" onClick={() => setDialog(null)}>
                Cancel
              </button>
              <button className="btn pri" disabled={busy} onClick={() => restore(dialog.v)}>
                Restore
              </button>
            </>
          }
        >
          <p>Your unsaved edits in the editor will be replaced. The current file stays in the version history.</p>
        </Modal>
      )}
      {dialog?.kind === "service" && (
        <ServiceForm
          groups={groups}
          machines={machines}
          onCancel={() => setDialog(null)}
          onAdd={(svc) => {
            try {
              applyEdit(addService(text, svc), "Service");
            } catch (e) {
              setError((e as Error).message);
              setDialog(null);
            }
          }}
        />
      )}
      {dialog?.kind === "machine" && (
        <MachineForm
          machines={machines}
          actions={actionRefs}
          onCancel={() => setDialog(null)}
          onAdd={(m) => {
            try {
              applyEdit(addMachine(text, m), "Machine");
            } catch (e) {
              setError((e as Error).message);
              setDialog(null);
            }
          }}
        />
      )}
      {dialog?.kind === "rmservice" && (
        <RemoveServiceForm
          services={services}
          onCancel={() => setDialog(null)}
          onRemove={(sv) => {
            try {
              applyEdit(removeService(text, sv.path), `“${sv.name}”`, "removed");
            } catch (e) {
              setError((e as Error).message);
              setDialog(null);
            }
          }}
        />
      )}
      {dialog?.kind === "rmaction" && (
        <RemoveActionForm
          actions={actionRefs}
          onCancel={() => setDialog(null)}
          onRemove={(a) => {
            try {
              const r = removeAction(text, a.id);
              applyEdit(r, `Action “${a.label || a.id}”`, "removed");
            } catch (e) {
              setError((e as Error).message);
              setDialog(null);
            }
          }}
        />
      )}
      {dialog?.kind === "action" && (
        <ActionForm
          groups={groups}
          onCancel={() => setDialog(null)}
          onAdd={(a) => {
            try {
              applyEdit(addAction(text, a), "Action");
            } catch (e) {
              setError((e as Error).message);
              setDialog(null);
            }
          }}
        />
      )}
    </>
  );
}

export function DiffView({ lines }: { lines: DiffLine[] }) {
  const changed = lines.map((l, i) => (l.type !== "same" ? i : -1)).filter((i) => i >= 0);
  const show = new Set<number>();
  changed.forEach((i) => {
    for (let k = Math.max(0, i - 2); k <= Math.min(lines.length - 1, i + 2); k++) show.add(k);
  });
  const rows: React.ReactElement[] = [];
  let skipped = false;
  lines.forEach((l, i) => {
    if (!show.has(i)) {
      if (!skipped)
        rows.push(
          <div key={"s" + i} style={{ color: "var(--muted)" }}>
            …
          </div>,
        );
      skipped = true;
      return;
    }
    skipped = false;
    rows.push(
      <div key={i} className={l.type === "add" ? "add" : l.type === "del" ? "del" : ""}>
        {l.type === "add" ? "+ " : l.type === "del" ? "− " : "  "}
        {l.text || " "}
      </div>,
    );
  });
  return (
    <pre
      className="diff-pre"
      style={{
        margin: 0,
        padding: 10,
        background: "var(--bg)",
        border: "1px solid var(--line)",
        borderRadius: 0,
        font: "12px/1.5 var(--f-mono)",
        overflow: "auto",
        maxHeight: "50vh",
        whiteSpace: "pre-wrap",
      }}
    >
      {style()}
      {rows}
    </pre>
  );
}
const style = () => (
  <style>{`.diff-pre .add{background:color-mix(in srgb,var(--ok) 22%,transparent)}.diff-pre .del{background:color-mix(in srgb,var(--bad) 22%,transparent)}`}</style>
);

function ServiceForm({
  groups,
  machines,
  onAdd,
  onCancel,
}: {
  groups: string[];
  machines: MachineRef[];
  onAdd: (s: Parameters<typeof addService>[1]) => void;
  onCancel: () => void;
}) {
  const [group, setGroup] = useState(groups[0] ?? "");
  const [name, setName] = useState("");
  const [href, setHref] = useState("");
  const [icon, setIcon] = useState("");
  const [desc, setDesc] = useState("");
  const [kind, setKind] = useState<"" | "tcp" | "http" | "icmp">("");
  const [target, setTarget] = useState("");
  const [machine, setMachine] = useState("");
  const ok = group.trim() !== "" && name.trim() !== "";
  return (
    <Modal
      title="Add a service"
      onClose={onCancel}
      actions={
        <>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="btn pri"
            disabled={!ok}
            onClick={() =>
              onAdd({
                group,
                name,
                href,
                icon,
                description: desc,
                status: kind && target ? { kind, target } : undefined,
                machine: machine || undefined,
              })
            }
          >
            Add to the editor
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="sv-g">Group</label>
        <input id="sv-g" type="text" list="sv-groups" value={group} onChange={(e) => setGroup(e.target.value)} />
        <datalist id="sv-groups">
          {groups.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </datalist>
        <div className="help">Pick an existing group, or type a new name to create one.</div>
      </div>
      <div className="field">
        <label htmlFor="sv-n">
          Name <span className="req">*</span>
        </label>
        <input id="sv-n" type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </div>
      <div className="field">
        <label htmlFor="sv-h">Link</label>
        <input
          id="sv-h"
          type="text"
          value={href}
          placeholder="http://192.0.2.101:3000/"
          onChange={(e) => setHref(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="sv-i">Icon</label>
        <input
          id="sv-i"
          type="text"
          value={icon}
          placeholder="/images/logo.png or an https address (optional)"
          onChange={(e) => setIcon(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="sv-d">Description</label>
        <input id="sv-d" type="text" value={desc} onChange={(e) => setDesc(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="sv-m">Machine</label>
        <select id="sv-m" value={machine} onChange={(e) => setMachine(e.target.value)}>
          <option value="">Automatic (by address)</option>
          {machines.map((m) => (
            <option key={m.id} value={m.id}>
              {m.parent ? "  " : ""}
              {m.name || m.id}
            </option>
          ))}
        </select>
        <div className="help">
          Where it runs, for the “By machine” view. Automatic matches the link against the machine addresses.
        </div>
      </div>
      <div className="field">
        <label htmlFor="sv-k">Status check</label>
        <select id="sv-k" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          <option value="">None</option>
          <option value="tcp">TCP port (host:port)</option>
          <option value="http">Web address (http://…)</option>
          <option value="icmp">Ping (host)</option>
        </select>
        {kind && (
          <input
            aria-label="Status target"
            type="text"
            style={{ marginTop: 6 }}
            value={target}
            placeholder={
              kind === "tcp" ? "192.0.2.101:3000" : kind === "http" ? "http://192.0.2.101:3000/" : "192.0.2.101"
            }
            onChange={(e) => setTarget(e.target.value)}
          />
        )}
      </div>
    </Modal>
  );
}

function MachineForm({
  machines,
  actions,
  onAdd,
  onCancel,
}: {
  machines: MachineRef[];
  actions: ActionRef[];
  onAdd: (m: Parameters<typeof addMachine>[1]) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [idTouched, setIdTouched] = useState(false);
  const [inside, setInside] = useState("");
  const [addr, setAddr] = useState("");
  const [power, setPower] = useState<string[]>([]);
  const [toggle, setToggle] = useState("");
  const finalId = idTouched ? id : name.trim() ? slugId(name) : "";
  const idOk = /^[a-z0-9][a-z0-9-]*$/.test(finalId) && !machines.some((m) => m.id === finalId);
  const ok = name.trim() !== "" && idOk;
  const tops = machines.filter((m) => m.parent === null);
  const flip = (a: string) => setPower((p) => (p.includes(a) ? p.filter((x) => x !== a) : [...p, a]));
  return (
    <Modal
      title="Add a machine"
      onClose={onCancel}
      actions={
        <>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="btn pri"
            disabled={!ok}
            onClick={() =>
              onAdd({
                id: finalId,
                name,
                inside: inside || undefined,
                addresses: addr.split(/[\s,]+/).filter(Boolean),
                power,
                toggle: toggle || undefined,
              })
            }
          >
            Add to the editor
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="mc-n">
          Name <span className="req">*</span>
        </label>
        <input id="mc-n" type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </div>
      <div className="field">
        <label htmlFor="mc-i">Id</label>
        <input
          id="mc-i"
          type="text"
          value={finalId}
          aria-invalid={!idOk}
          onChange={(e) => {
            setId(e.target.value);
            setIdTouched(true);
          }}
        />
        <div className="help">
          {idOk || !finalId
            ? "Lower-case letters, digits and hyphens. Services and the “inside” list refer to it."
            : "Use lower-case letters, digits and hyphens, and an id no other machine has."}
        </div>
      </div>
      <div className="field">
        <label htmlFor="mc-in">Inside (optional)</label>
        <select id="mc-in" value={inside} onChange={(e) => setInside(e.target.value)}>
          <option value="">Nothing: a top-level machine</option>
          {tops.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name || m.id}
            </option>
          ))}
        </select>
        <div className="help">Pick the host when this is a container or VM.</div>
      </div>
      <div className="field">
        <label htmlFor="mc-a">Addresses (optional)</label>
        <input
          id="mc-a"
          type="text"
          value={addr}
          placeholder="192.0.2.30, apps.lan"
          onChange={(e) => setAddr(e.target.value)}
        />
        <div className="help">
          Services whose link points at one of these are placed here. Separate with commas or spaces.
        </div>
      </div>
      {actions.length > 0 && (
        <>
          <div className="field">
            <span className="lbl" id="mc-p">
              Power actions (optional)
            </span>
            <div className="pick" role="group" aria-labelledby="mc-p">
              {actions.map((a) => (
                <label key={a.id} className={power.includes(a.id) ? "on" : ""}>
                  <input type="checkbox" checked={power.includes(a.id)} onChange={() => flip(a.id)} /> {a.label || a.id}{" "}
                  <span className="tagx">{a.type}</span>
                </label>
              ))}
            </div>
            <div className="help">Shown as buttons in the machine header.</div>
          </div>
          <div className="field">
            <label htmlFor="mc-t">Start / Stop action (optional)</label>
            <select id="mc-t" value={toggle} onChange={(e) => setToggle(e.target.value)}>
              <option value="">None</option>
              {actions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label || a.id}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
    </Modal>
  );
}

function ActionForm({
  groups,
  onAdd,
  onCancel,
}: {
  groups: string[];
  onAdd: (a: Parameters<typeof addAction>[1]) => void;
  onCancel: () => void;
}) {
  const [type, setType] = useState<"wol" | "proxmox-node" | "proxmox-guest">("wol");
  const [label, setLabel] = useState("");
  const [id, setId] = useState("");
  const [idTouched, setIdTouched] = useState(false);
  const [mac, setMac] = useState("");
  const [node, setNode] = useState("pve");
  const [command, setCommand] = useState<"shutdown" | "reboot">("shutdown");
  const [kind, setKind] = useState<"lxc" | "qemu">("lxc");
  const [vmid, setVmid] = useState("");
  const [icmp, setIcmp] = useState("");
  const [group, setGroup] = useState("");
  const [pin, setPin] = useState(false);
  const finalId = idTouched ? id : slugId(label);
  const ok =
    label.trim() &&
    finalId &&
    (type === "wol" ? mac.trim() : type === "proxmox-node" ? node.trim() : node.trim() && /^\d+$/.test(vmid));
  return (
    <Modal
      title="Add an action"
      onClose={onCancel}
      actions={
        <>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="btn pri"
            disabled={!ok}
            onClick={() =>
              onAdd({
                type,
                id: finalId,
                label,
                mac,
                node,
                command,
                kind,
                vmid: vmid ? Number(vmid) : undefined,
                icmp,
                placeInGroup: group,
                pin,
              })
            }
          >
            Add to the editor
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="ac-t">What should it do?</label>
        <select id="ac-t" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
          <option value="wol">Wake a device (Wake-on-LAN)</option>
          <option value="proxmox-node">Shut down or reboot the Proxmox host</option>
          <option value="proxmox-guest">Start or stop a container / VM</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="ac-l">
          Label <span className="req">*</span>
        </label>
        <input id="ac-l" type="text" value={label} onChange={(e) => setLabel(e.target.value)} autoFocus />
      </div>
      <div className="field">
        <label htmlFor="ac-i">Id</label>
        <input
          id="ac-i"
          type="text"
          value={finalId}
          onChange={(e) => {
            setId(e.target.value);
            setIdTouched(true);
          }}
        />
        <div className="help">Used in pinned and buttons. Lower-case letters, digits, - and _.</div>
      </div>
      {type === "wol" && (
        <div className="field">
          <label htmlFor="ac-m">MAC address</label>
          <input
            id="ac-m"
            type="text"
            value={mac}
            placeholder="AA:BB:CC:DD:EE:01"
            onChange={(e) => setMac(e.target.value)}
          />
        </div>
      )}
      {type !== "wol" && (
        <div className="field">
          <label htmlFor="ac-n">Proxmox node</label>
          <input id="ac-n" type="text" value={node} onChange={(e) => setNode(e.target.value)} />
        </div>
      )}
      {type === "proxmox-node" && (
        <div className="field">
          <label htmlFor="ac-c">Command</label>
          <select id="ac-c" value={command} onChange={(e) => setCommand(e.target.value as typeof command)}>
            <option value="shutdown">Shut down</option>
            <option value="reboot">Reboot</option>
          </select>
        </div>
      )}
      {type === "proxmox-guest" && (
        <>
          <div className="field">
            <label htmlFor="ac-k">Kind</label>
            <select id="ac-k" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="lxc">LXC container</option>
              <option value="qemu">QEMU VM</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="ac-v">ID number</label>
            <input
              id="ac-v"
              type="text"
              inputMode="numeric"
              value={vmid}
              placeholder="100"
              onChange={(e) => setVmid(e.target.value)}
            />
          </div>
        </>
      )}
      <div className="field">
        <label htmlFor="ac-p">Ping this address to show status (optional)</label>
        <input id="ac-p" type="text" value={icmp} placeholder="192.0.2.102" onChange={(e) => setIcmp(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="ac-g">Also add a button to a group (optional)</label>
        <input id="ac-g" type="text" list="ac-groups" value={group} onChange={(e) => setGroup(e.target.value)} />
        <datalist id="ac-groups">
          {groups.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </datalist>
      </div>
      <div className="field">
        <label>
          <input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} /> Pin to “Quick actions” at
          the top
        </label>
      </div>
    </Modal>
  );
}

function RemoveServiceForm({
  services,
  onRemove,
  onCancel,
}: {
  services: ServiceRef[];
  onRemove: (s: ServiceRef) => void;
  onCancel: () => void;
}) {
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<number | null>(null);
  const shown = services
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.label.toLowerCase().includes(q.trim().toLowerCase()));
  const chosen = pick != null ? services[pick] : null;
  return (
    <Modal
      title="Remove a service"
      onClose={onCancel}
      actions={
        <>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn danger" disabled={!chosen} onClick={() => chosen && onRemove(chosen)}>
            Remove from the editor
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="rs-q">Find</label>
        <input
          id="rs-q"
          type="text"
          value={q}
          placeholder="Type part of the name or group"
          onChange={(e) => setQ(e.target.value)}
          autoFocus
        />
      </div>
      <div className="pick" role="radiogroup" aria-label="Service to remove">
        {shown.map(({ s, i }) => (
          <label key={i} className={pick === i ? "on" : ""}>
            <input type="radio" name="rs" checked={pick === i} onChange={() => setPick(i)} /> {s.label}
            {s.isButton && <span className="tagx">button</span>}
          </label>
        ))}
        {shown.length === 0 && <div className="help">Nothing matches.</div>}
      </div>
      <p className="help">
        Nothing is saved yet: the entry is removed in the editor, and you review the change before saving.
      </p>
    </Modal>
  );
}

function RemoveActionForm({
  actions,
  onRemove,
  onCancel,
}: {
  actions: ActionRef[];
  onRemove: (a: ActionRef) => void;
  onCancel: () => void;
}) {
  const [pick, setPick] = useState<string>("");
  const chosen = actions.find((a) => a.id === pick) ?? null;
  return (
    <Modal
      title="Remove an action"
      onClose={onCancel}
      actions={
        <>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn danger" disabled={!chosen} onClick={() => chosen && onRemove(chosen)}>
            Remove from the editor
          </button>
        </>
      }
    >
      <div className="pick" role="radiogroup" aria-label="Action to remove">
        {actions.map((a) => (
          <label key={a.id} className={pick === a.id ? "on" : ""}>
            <input type="radio" name="ra" checked={pick === a.id} onChange={() => setPick(a.id)} /> {a.label || a.id}{" "}
            <span className="tagx">{a.type}</span>
          </label>
        ))}
      </div>
      {chosen && (
        <div className="impact">
          <div>
            This also removes {chosen.buttons} dashboard button{chosen.buttons === 1 ? "" : "s"}
            {chosen.pinned ? " and its “Quick actions” pin" : ""} that use it, so nothing is left pointing at a missing
            action.
          </div>
        </div>
      )}
      <p className="help">Nothing is saved yet: you review the change before saving.</p>
    </Modal>
  );
}
