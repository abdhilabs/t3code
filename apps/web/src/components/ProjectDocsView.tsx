// oxlint-disable shadcn/no-arbitrary-values -- The mockup specifies 13px body and 10.5px metadata; colors and font family remain native theme tokens.
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  parseScopedProjectKey,
  scopeProjectRef,
  scopedProjectKey,
} from "@t3tools/client-runtime/environment";
import type { ProjectDocsFile, ScopedProjectRef } from "@t3tools/contracts";
import { parseDiffFromFile } from "@pierre/diffs";
import { FileTextIcon } from "lucide-react";
import { useState } from "react";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { docMeta, useDocsCommand, useProjectDocs } from "../hooks/useProjectDocs";
import { useVisibleThreadShells } from "../state/entities";
import { useEnvironmentQuery } from "../state/query";
import {
  projectDocsBase,
  projectDocsCheckout,
  projectDocsCommit,
  projectDocsContent,
  projectDocsLog,
  projectDocsSync,
  projectDocsWrite,
} from "../state/projectDocs";
import { formatRelativeTimeLabel } from "../timestampFormat";
import { useRenderedAppearance } from "../hooks/useTheme";
import { useDiffThemeName } from "../lib/diffRendering";
import {
  DOCS_LABEL_CLASS,
  DocsBadge,
  DocsSessionRow,
  projectSessions,
} from "./ProjectDocsNavigation";
import { visibleDocs } from "./projectDocs.logic";
import { SidebarInset, SidebarTrigger } from "./ui/sidebar";
import { Button } from "./ui/button";
import { Dialog, DialogPopup, DialogTitle } from "./ui/dialog";
import { StyledDiffCodeView } from "./diffs/StyledDiffCodeView";
import ChatMarkdown from "./ChatMarkdown";
import { Tooltip, TooltipTrigger, TooltipPopup } from "./ui/tooltip";

export function ProjectDocsView({
  projectKey,
  doc,
}: {
  projectKey: string;
  doc?: string | undefined;
}) {
  const groups = useSidebarProjectGroups();
  const ref = parseScopedProjectKey(projectKey);
  const group = groups.find(
    (g) =>
      g.projectKey === projectKey ||
      g.memberProjects.some(
        (p) => ref?.projectId === p.id && ref.environmentId === p.environmentId,
      ),
  );
  if (!group || !ref)
    return (
      <SidebarInset>
        <p className="p-6 text-sm text-muted-foreground">
          <T>Project unavailable.</T>
        </p>
      </SidebarInset>
    );
  return <ProjectDocsPane key={projectKey} projectRef={ref} group={group} doc={doc} />;
}

function ProjectDocsPane({
  projectRef: ref,
  group,
  doc,
}: {
  projectRef: ScopedProjectRef;
  group: ReturnType<typeof useSidebarProjectGroups>[number];
  doc?: string | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const docs = useProjectDocs(ref);
  const command = useDocsCommand(ref);
  const threads = useVisibleThreadShells();
  const navigate = useNavigate();
  const [history, setHistory] = useState(false);
  const [diff, setDiff] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState<string | null>(null);
  const [revision, setRevision] = useState<string | null>(null);
  const [sync, setSync] = useState(false);
  const [newPath, setNewPath] = useState<string | null>(null);
  const log = useEnvironmentQuery(
    history || revision !== null ? projectDocsLog(docs.target) : null,
  );
  const files = visibleDocs(docs.files);
  const changes = files.filter((file) => file.state !== "synced").length;
  const remoteDisabled = !docs.status?.remoteUrl;
  const projectKey = scopedProjectKey(ref);
  const goDoc = (path?: string) =>
    void navigate({ to: "/projects/$projectKey", params: { projectKey }, search: { doc: path } });
  const selected = files.find((f) => f.path === (diff ?? doc));
  return (
    <SidebarInset className="h-dvh overflow-auto" data-testid="project-docs-view">
      <header className="flex min-h-12 flex-wrap items-center gap-2 border-b px-4 py-2 text-[13px]">
        <SidebarTrigger className="md:hidden" />
        <h1 className="mr-1 font-medium">{group.displayName}</h1>
        {group.memberProjects.length > 1 && (
          <select
            aria-label={gt`Document repository`}
            value={projectKey}
            className="rounded-md border bg-background px-2 py-1"
            onChange={(e) =>
              void navigate({
                to: "/projects/$projectKey",
                params: { projectKey: e.target.value },
                search: { doc: undefined },
              })
            }
          >
            {group.memberProjects.map((p) => (
              <option
                key={`${p.environmentId}:${p.id}`}
                value={scopedProjectKey(scopeProjectRef(p.environmentId, p.id))}
              >
                {p.title} · {p.workspaceRoot}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className="rounded-md border px-2 py-0.5 text-xs text-muted-foreground"
          disabled={remoteDisabled || command.busy}

          onClick={() => setRevision(docs.status?.branch ?? "main")}
        >
          {docs.status?.branch ?? "detached"} ▾
        </button>
        <span className="rounded-md border px-2 py-0.5 text-xs text-muted-foreground">
          <T>
            <Var>{changes}</Var> uncommitted
          </T>
        </span>
        <div className="ml-auto flex gap-2">
          {["History", "Checkout", "Sync"].map((action) => (
            <Tooltip key={action}>
              <TooltipTrigger render={<span tabIndex={remoteDisabled ? 0 : undefined} />}>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={remoteDisabled || command.busy || !docs.status}
                  onClick={() => {
                    if (action === "History") setHistory(true);
                    else if (action === "Checkout") setRevision(docs.status?.branch ?? "main");
                    else setSync(true);
                  }}
                >
                  {action === "History"
                    ? gt`History`
                    : action === "Checkout"
                      ? gt`Checkout`
                      : gt`Sync`}
                </Button>
              </TooltipTrigger>
              <TooltipPopup>
                {remoteDisabled
                  ? gt`No remote configured for this document store`
                  : action === "History"
                    ? gt`Document history`
                    : action === "Checkout"
                      ? gt`Checkout document revision`
                      : gt`Sync project documents`}
              </TooltipPopup>
            </Tooltip>
          ))}
        </div>
      </header>
      <div className="space-y-5 p-4 text-[13px]">
        {!docs.supported ? (
          <p className="text-muted-foreground">
            <T>This environment does not support project documents.</T>
          </p>
        ) : docs.error ? (
          <p role="alert">
            {docs.error}{" "}
            <Button size="xs" onClick={docs.refresh}>
              <T>Retry</T>
            </Button>
          </p>
        ) : (
          <>
            <section aria-label={gt`Project docs`}>
              <div className="mb-2 flex items-center gap-3">
                <h2 className={DOCS_LABEL_CLASS}>
                  <T>Project docs</T>
                </h2>
                <span className="text-[10.5px] text-muted-foreground">
                  <T>read by every session in this project</T>
                </span>
                <Button
                  className="ml-auto"
                  size="xs"
                  variant="ghost"
                  onClick={() => setNewPath("")}
                >
                  <T>New document</T>
                </Button>
                {changes > 0 && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={command.busy}
                    onClick={() => setCommitMessage(gt`docs: update project documents`)}
                  >
                    <T>
                      Commit <Var>{changes}</Var> changes
                    </T>
                  </Button>
                )}
              </div>
              <div className="overflow-hidden rounded-lg border">
                {files.map((file) => (
                  <div
                    key={file.path}
                    className="flex min-h-12 items-center gap-3 border-b px-3 py-2 last:border-b-0"
                    data-doc-path={file.path}
                  >
                    <FileTextIcon className="size-3 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <button
                        className="block max-w-full truncate text-left hover:underline"
                        type="button"
                        onClick={() => goDoc(file.path)}
                      >
                        {file.path}
                      </button>
                      <p className="mt-0.5 text-[10.5px] text-muted-foreground">
                        {docMeta(file, formatRelativeTimeLabel, messages)}
                      </p>
                    </div>
                    <span className="text-[10.5px] text-muted-foreground">{file.lines} ln</span>
                    <span className="w-14">
                      <DocsBadge state={file.state} />
                    </span>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="xs"
                        aria-label={gt`Diff ${{ path: file.path }}`}
                        onClick={() => setDiff(file.path)}
                      >
                        diff
                      </Button>
                      {file.state === "new" && (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => setCommitMessage(gt`docs: add ${{ path: file.path }}`)}
                        >
                          commit
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="xs"
                        aria-label={gt`Open ${{ path: file.path }}`}
                        onClick={() => goDoc(file.path)}
                      >
                        open
                      </Button>
                    </div>
                  </div>
                ))}
                {!docs.status && (
                  <p className="p-3 text-muted-foreground">
                    <T>Loading documents…</T>
                  </p>
                )}
              </div>
            </section>
            <section aria-label={gt`Sessions`}>
              <div className="mb-2 flex items-center gap-3">
                <h2 className={DOCS_LABEL_CLASS}>
                  <T>Sessions</T>
                </h2>
                <span className="text-[10.5px] text-muted-foreground">
                  <T>newest first</T>
                </span>
              </div>
              <div className="overflow-hidden rounded-lg border">
                {projectSessions(group, threads).map((thread) => (
                  <DocsSessionRow key={`${thread.environmentId}:${thread.id}`} thread={thread} />
                ))}
                {projectSessions(group, threads).length === 0 && (
                  <p className="px-3 py-4 text-muted-foreground">
                    <T>No sessions yet.</T>
                  </p>
                )}
              </div>
            </section>
          </>
        )}
        {command.error && (
          <p role="alert" className="text-error">
            {command.error}
          </p>
        )}
      </div>
      <footer className="flex flex-wrap gap-2 border-t px-4 py-3 text-[10.5px] text-muted-foreground">
        <T>context injected:</T> <code>AGENTS.md</code>
        <code>architecture.md</code>
        <code>conventions.md</code>
        <span>
          <T>decisions and memory are not automatically injected</T>
        </span>
      </footer>
      <Dialog
        open={selected !== undefined}
        onOpenChange={(open) => {
          if (!open) {
            setDiff(null);
            if (doc) goDoc();
          }
        }}
      >
        <DialogPopup className="w-[min(1000px,95vw)] max-w-none">
          <DialogTitle>{selected?.path}</DialogTitle>
          {selected && docs.status && (
            <DocViewer
              key={`${selected.path}:${docs.status.head}:${diff !== null}`}
              file={selected}
              projectRef={ref}
              head={docs.status.head}
              diff={diff !== null}
            />
          )}
        </DialogPopup>
      </Dialog>
      <Dialog
        open={commitMessage !== null}
        onOpenChange={(open) => {
          if (!open) setCommitMessage(null);
        }}
      >
        <DialogPopup>
          <DialogTitle>
            <T>Commit project documents</T>
          </DialogTitle>
          <p className="text-xs text-muted-foreground">
            <T>All uncommitted documents in this store will be included.</T>
          </p>
          <input
            aria-label={gt`Commit message`}
            className="w-full rounded-md border bg-background p-2"
            value={commitMessage ?? ""}
            onChange={(e) => setCommitMessage(e.target.value)}
          />
          <Button
            disabled={command.busy || !commitMessage?.trim()}
            onClick={async () => {
              if (
                commitMessage &&
                (await command.run(projectDocsCommit, {
                  projectId: ref.projectId,
                  message: commitMessage,
                }))
              )
                setCommitMessage(null);
            }}
          >
            <T>Commit documents</T>
          </Button>
        </DialogPopup>
      </Dialog>
      <Dialog
        open={history || revision !== null}
        onOpenChange={(open) => {
          if (!open) {
            setHistory(false);
            setRevision(null);
          }
        }}
      >
        <DialogPopup>
          <DialogTitle>
            {history ? gt`Document history` : gt`Checkout document revision`}
          </DialogTitle>
          {log.error && <p role="alert">{log.error}</p>}
          <div className="max-h-80 overflow-auto">
            {log.data?.map((entry) => (
              <button
                type="button"
                key={entry.revision}
                className="block w-full border-b py-2 text-left text-xs hover:bg-muted"
                onClick={() => {
                  setHistory(false);
                  setRevision(entry.revision);
                }}
              >
                <code>{entry.revision.slice(0, 7)}</code> · {entry.message}
                <span className="block text-muted-foreground">
                  {formatRelativeTimeLabel(entry.authoredAt)}
                </span>
              </button>
            ))}
          </div>
          {revision !== null && (
            <>
              <input
                aria-label={gt`Revision`}
                className="w-full rounded-md border bg-background p-2"
                value={revision}
                onChange={(e) => setRevision(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                <T>Checkout changes the entire document store. Commit your edits first.</T>
              </p>
              <Button
                disabled={command.busy || !!docs.status?.dirty || !revision.trim()}
                onClick={async () => {
                  if (
                    await command.run(projectDocsCheckout, { projectId: ref.projectId, revision })
                  ) {
                    setRevision(null);
                    setHistory(false);
                    goDoc();
                  }
                }}
              >
                <T>Checkout revision</T>
              </Button>
            </>
          )}
        </DialogPopup>
      </Dialog>
      <Dialog open={sync} onOpenChange={setSync}>
        <DialogPopup>
          <DialogTitle>
            <T>Sync project documents</T>
          </DialogTitle>
          <p className="text-xs text-muted-foreground">
            <T>Commit changes before syncing. Pull only accepts a fast-forward.</T>
          </p>
          <div className="flex gap-2">
            {(["pull", "push"] as const).map((direction) => (
              <Button
                key={direction}
                disabled={command.busy || !!docs.status?.dirty}
                onClick={async () => {
                  if (await command.run(projectDocsSync, { projectId: ref.projectId, direction }))
                    setSync(false);
                }}
              >
                {direction === "pull" ? gt`Pull` : gt`Push`}
              </Button>
            ))}
          </div>
        </DialogPopup>
      </Dialog>
      <Dialog
        open={newPath !== null}
        onOpenChange={(open) => {
          if (!open) setNewPath(null);
        }}
      >
        <DialogPopup>
          <DialogTitle>
            <T>New project document</T>
          </DialogTitle>
          <input
            aria-label={gt`Document path`}
            placeholder="memory/yyyy-mm.md"
            className="w-full rounded-md border bg-background p-2"
            value={newPath ?? ""}
            onChange={(e) => setNewPath(e.target.value)}
          />
          <Button
            disabled={
              command.busy || !newPath?.trim() || docs.files.some((f) => f.path === newPath)
            }
            onClick={async () => {
              if (
                newPath &&
                (await command.run(projectDocsWrite, {
                  projectId: ref.projectId,
                  path: newPath,
                  content: "",
                }))
              ) {
                setNewPath(null);
                goDoc(newPath);
              }
            }}
          >
            <T>Create document</T>
          </Button>
        </DialogPopup>
      </Dialog>
    </SidebarInset>
  );
}

function DocViewer({
  file,
  projectRef: ref,
  head,
  diff,
}: {
  file: ProjectDocsFile;
  projectRef: ScopedProjectRef;
  head: string;
  diff: boolean;
}) {
  const target = {
    environmentId: ref.environmentId,
    input: { projectId: ref.projectId, path: file.path },
  };
  const content = useEnvironmentQuery(projectDocsContent(target));
  const base = useEnvironmentQuery(
    diff && file.state !== "new"
      ? projectDocsBase({ ...target, input: { ...target.input, revision: head } })
      : null,
  );
  if (content.error || base.error) return <p role="alert">{content.error ?? base.error}</p>;
  if (content.data === null || (diff && file.state !== "new" && base.data === null))
    return (
      <p>
        <T>Loading document…</T>
      </p>
    );
  return (
    <DocContent
      key={content.data}
      file={file}
      projectRef={ref}
      content={content.data}
      before={base.data ?? ""}
      diff={diff}
      refresh={content.refresh}
    />
  );
}
function DocContent({
  file,
  projectRef: ref,
  content,
  before,
  diff,
  refresh,
}: {
  file: ProjectDocsFile;
  projectRef: ScopedProjectRef;
  content: string;
  before: string;
  diff: boolean;
  refresh: () => void;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(content);
  const command = useDocsCommand(ref);
  const theme = useDiffThemeName(useRenderedAppearance());
  const fileDiff = diff
    ? parseDiffFromFile(
        { name: file.path, contents: before },
        { name: file.path, contents: content },
      )
    : null;
  return (
    <>
      <div className="max-h-[65vh] min-h-40 overflow-auto">
        {fileDiff ? (
          <StyledDiffCodeView
            className="h-[55vh]"
            items={[{ type: "diff", id: file.path, fileDiff }]}
            options={{ theme, diffStyle: "unified" }}
          />
        ) : editing ? (
          <textarea
            aria-label={gt`Document content`}
            className="min-h-80 w-full rounded-md border bg-background p-3 font-mono text-sm"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        ) : (
          <ChatMarkdown text={draft || gt`_Empty document_`} cwd={undefined} />
        )}
      </div>
      {!diff && (
        <div className="flex gap-2">
          <Button variant="outline" disabled={command.busy} onClick={() => setEditing(!editing)}>
            {editing ? gt`Preview` : gt`Edit document`}
          </Button>
          {editing && (
            <Button
              disabled={command.busy || draft === content}
              onClick={async () => {
                if (
                  await command.run(projectDocsWrite, {
                    projectId: ref.projectId,
                    path: file.path,
                    content: draft,
                  })
                ) {
                  refresh();
                  setEditing(false);
                }
              }}
            >
              <T>Save document</T>
            </Button>
          )}
        </div>
      )}
      {command.error && (
        <p role="alert" className="text-error">
          {command.error}
        </p>
      )}
    </>
  );
}
