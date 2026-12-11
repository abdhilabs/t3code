// oxlint-disable shadcn/no-arbitrary-values -- Match the requested 13px body and 10.5px section-label metrics without changing the global theme scale.
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { ProjectDocsFile } from "@t3tools/contracts";
import { FileTextIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { useVisibleThreadShells } from "../state/entities";
import { formatRelativeTimeLabel } from "../timestampFormat";
import { useProjectDocs } from "../hooks/useProjectDocs";
import { docsBadge, docsTree } from "./projectDocs.logic";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";

export const DOCS_LABEL_CLASS = "text-[10.5px] uppercase tracking-wider text-muted-foreground";
export function DocsBadge({ state }: { state: ProjectDocsFile["state"] }) {
  const badge = docsBadge(state);
  return <span className={cn("text-[10.5px]", badge.className)}>{badge.label}</span>;
}
export function projectSessions(
  group: SidebarProjectSnapshot,
  threads: readonly EnvironmentThreadShell[],
) {
  return threads
    .filter(
      (t) =>
        !t.archivedAt &&
        !t.deletedAt &&
        group.memberProjects.some(
          (p) => p.environmentId === t.environmentId && p.id === t.projectId,
        ),
    )
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export function DocsSessionRow({
  thread,
  compact = false,
}: {
  thread: EnvironmentThreadShell;
  compact?: boolean;
}) {
  const running = threadRuntimeIsActive(thread.runtime);
  return (
    <Link
      to="/$environmentId/$threadId"
      params={{ environmentId: thread.environmentId, threadId: thread.id }}
      className={cn(
        "flex min-w-0 items-center gap-2 rounded-md px-3 hover:bg-sidebar-row-hover",
        compact ? "h-7" : "h-10 border-b last:border-b-0",
      )}
    >
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          running ? "bg-success" : "bg-muted-foreground/40",
        )}
      />
      <span className="min-w-0 flex-1 truncate">{thread.title}</span>
      {!compact && (
        <>
          <span className="hidden text-xs text-muted-foreground md:inline">
            {thread.providerInstanceId} · {thread.modelSelection?.model}
          </span>
          <span className={cn("w-20 text-xs", running ? "text-success" : "text-muted-foreground")}>
            {running ? "running" : "idle"}
          </span>
        </>
      )}
      <span className="shrink-0 text-[10.5px] text-muted-foreground">
        {formatRelativeTimeLabel(thread.updatedAt)}
      </span>
    </Link>
  );
}

export function SidebarDocsTree({ group }: { group: SidebarProjectSnapshot }) {
  return (
    <>
      {group.memberProjects.map((member) => (
        <MemberDocsTree
          key={`${member.environmentId}:${member.id}`}
          group={group}
          member={member}
        />
      ))}
    </>
  );
}
function MemberDocsTree({
  group,
  member,
}: {
  group: SidebarProjectSnapshot;
  member: SidebarProjectSnapshot["memberProjects"][number];
}) {
  const gt = useGT();
  const ref = scopeProjectRef(member.environmentId, member.id);
  const docs = useProjectDocs(ref);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set(["memory/"]));
  if (!docs.supported || docs.error) return null;
  const projectKey = scopedProjectKey(ref);
  const row = (path: string, state: ProjectDocsFile["state"], nested = false) => (
    <Link
      key={path}
      to="/projects/$projectKey"
      params={{ projectKey }}
      search={{ doc: path }}
      className={cn(
        "flex h-7 min-w-0 items-center gap-2 rounded-md pr-3 text-[13px] hover:bg-sidebar-row-hover",
        nested ? "pl-9" : "pl-5",
      )}
    >
      <FileTextIcon className="size-3 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">
        {nested ? path.slice(path.indexOf("/") + 1) : path}
      </span>
      <DocsBadge state={state} />
    </Link>
  );
  return (
    <div className="py-1" aria-label={gt`Documents in ${{ project: member.title }}`}>
      {group.memberProjects.length > 1 && (
        <p className="px-5 py-1 text-xs text-muted-foreground">
          {member.title} · {member.workspaceRoot}
        </p>
      )}
      {docsTree(docs.files).map((item) =>
        item.path.endsWith("/") ? (
          <div key={item.path}>
            <button
              type="button"
              aria-expanded={expanded.has(item.path)}
              className="flex h-7 w-full items-center gap-2 rounded-md pl-5 pr-3 hover:bg-sidebar-row-hover"
              onClick={() =>
                setExpanded((current) => {
                  const next = new Set(current);
                  if (next.has(item.path)) next.delete(item.path);
                  else next.add(item.path);
                  return next;
                })
              }
            >
              <ChevronRightIcon
                className={cn(
                  "size-3 text-muted-foreground",
                  expanded.has(item.path) && "rotate-90",
                )}
              />
              <span className="flex-1 text-left">{item.path}</span>
              <DocsBadge state={item.state} />
            </button>
            {expanded.has(item.path) &&
              item.children.map((file) => row(file.path, file.state, true))}
          </div>
        ) : (
          row(item.path, item.state)
        ),
      )}
    </div>
  );
}

export function ProjectDocsNavigation({
  groups,
  active,
  onAdd,
  onContextMenu,
}: {
  groups: readonly SidebarProjectSnapshot[];
  active: SidebarProjectSnapshot;
  onAdd: () => void;
  onContextMenu: (
    group: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: "mouse",
  ) => void;
}) {
  const gt = useGT();
  const threads = useVisibleThreadShells();
  const [closed, setClosed] = useState(false);
  const other = groups.filter((group) => !group.archived && group.projectKey !== active.projectKey);
  return (
    <div className="px-2 text-[13px]">
      <div className="flex h-8 items-center justify-between px-2">
        <h2 className={DOCS_LABEL_CLASS}>
          <T>Projects</T>
        </h2>
        <Button variant="ghost" size="icon-xs" aria-label={gt`Add project`} onClick={onAdd}>
          +
        </Button>
      </div>
      <button
        type="button"
        aria-expanded={!closed}
        className="flex h-8 w-full items-center gap-2 rounded-md bg-sidebar-row-hover px-2"
        onClick={() => setClosed(!closed)}
        onContextMenu={(event) => {
          event.preventDefault();
          onContextMenu(active, { x: event.clientX, y: event.clientY }, "mouse");
        }}
      >
        <ChevronRightIcon className={cn("size-3", !closed && "rotate-90")} />
        <span className="size-1.5 rounded-full bg-success" />
        <span className="truncate">{active.displayName}</span>
      </button>
      {!closed && (
        <>
          <SidebarDocsTree group={active} />
          <h2 className={cn(DOCS_LABEL_CLASS, "px-2 pb-2 pt-3")}>
            <T>Sessions</T>
          </h2>
          {projectSessions(active, threads).map((thread) => (
            <DocsSessionRow key={`${thread.environmentId}:${thread.id}`} thread={thread} compact />
          ))}
        </>
      )}
      <h2 className={cn(DOCS_LABEL_CLASS, "px-2 pb-2 pt-5")}>
        <T>Other</T>
      </h2>
      {other.map((group) => (
        <Link
          key={group.projectKey}
          to="/projects/$projectKey"
          params={{ projectKey: scopedProjectKey(scopeProjectRef(group.environmentId, group.id)) }}
          search={{ doc: undefined }}
          onContextMenu={(event) => {
            event.preventDefault();
            onContextMenu(group, { x: event.clientX, y: event.clientY }, "mouse");
          }}
          className="flex h-8 items-center gap-2 rounded-md px-2 text-muted-foreground hover:bg-sidebar-row-hover"
        >
          <ChevronRightIcon className="size-3" />
          <span className="size-1.5 rounded-full bg-muted-foreground/40" />
          <span className="truncate">{group.displayName}</span>
        </Link>
      ))}
    </div>
  );
}
