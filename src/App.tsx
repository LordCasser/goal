import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AgentPanel } from "./features/agent/AgentPanel";
import { AI_TURN_MUTATION_KEY } from "./features/agent/PlanWithAI";
import { ExitPollDialog, type ExitPollResolution } from "./features/onboarding/ExitPollDialog";
import { GettingStartedGuide } from "./features/onboarding/GettingStartedGuide";
import { FeedbackDialog } from "./features/onboarding/FeedbackDialog";
import { markExitPollListenerReady } from "./features/onboarding/api";
import CalendarView from "./features/calendar/CalendarView";
import { MissedSummary } from "./features/reminders/MissedSummary";
import { IssuePanel } from "./features/agent/IssuePanel";
import { LaterPanel } from "./features/later/LaterPanel";
import { TrashPanel } from "./features/trash/TrashPanel";
import { PlannerWorkspace } from "./features/planner/PlannerWorkspace";
import { WindowBar } from "./features/desktop/WindowBar";
import { matchesPrimaryShortcut } from "./lib/platform";
import { SettingsDialog } from "./features/settings/SettingsDialog";
import { getSettings, startPlanning, type AgentPageContext, type CoachReference } from "./lib/ipc";
import { completeAgentTurn, initEventInvalidation, invalidateAgentEffects, qk } from "./lib/events";
import { initAgentStreamListener } from "./lib/agentStream";
import { PanelMotion } from "./ui/PanelMotion";
import { AppContextMenu } from "./ui/AppContextMenu";
import { applyTheme, isTheme } from "./lib/theme";
import { applyLocale, isLocale } from "./lib/i18n";

/**
 * Workspace shell: the unified window bar on top, the optional Later panel on
 * the left, the horizontally scrolling planner columns filling the rest, and
 * the pending-proposals bar inside the workspace area (design.md §3.1).
 * Feature modules own their data; this file only wires layout and the global
 * keyboard shortcut.
 */
export default function App() {
  const queryClient = useQueryClient();
  const [leftPanel, setLeftPanel] = useState<"later" | "trash" | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [coachReference, setCoachReference] = useState<{ reference: CoachReference; requestId: number } | null>(null);
  const [revealTask,setRevealTask] = useState<{cycleId:string;taskId:string;requestId:number}|null>(null);
  // Right-side context panel (design.md §3.1): the coach conversation or the
  // planning-issue report, both scoped to the cycle the workspace targets.
  const [rightPanel, setRightPanel] = useState<"agent" | "issues" | null>(null);
  // Exit survey (onboarding §3): the backend only answers once the frontend
  // signals readiness, so late-arriving decisions are never lost.
  const [exitPollOpen, setExitPollOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  useEffect(() => {
    let cancelled = false;
    markExitPollListenerReady()
      .then((presentation) => {
        if (!cancelled && presentation.show) setExitPollOpen(true);
      })
      .catch(() => { /* survey is never load-bearing */ });
    return () => { cancelled = true; };
  }, []);

  // Top-level view switch (calendar change §5.7): workspace or calendar grid.
  const [view, setView] = useState<"workspace" | "calendar">(() => {
    try { return localStorage.getItem("planner.preferred-view") === "calendar" ? "calendar" : "workspace"; }
    catch { return "workspace"; }
  });
  const [visitedViews, setVisitedViews] = useState(() => ({
    workspace: view === "workspace",
    calendar: view === "calendar",
  }));
  const switchView = (next: "workspace" | "calendar") => {
    if (next === view) return;
    setVisitedViews((visited) => ({ ...visited, [next]: true }));
    setView(next);
    try { localStorage.setItem("planner.preferred-view", next); } catch { /* storage optional */ }
  };

  // The panel targets the current visible selection reported by the active
  // planning surface; empty dates intentionally leave the target null.
  const [workingCycleId, setWorkingCycleId] = useState<string | null>(null);
  const selectActiveCycle = useCallback((id: string | null) => {
    setWorkingCycleId(id);
  }, []);
  const [pageContext, setPageContext] = useState<AgentPageContext | null>(null);
  const onPageContextChange = useCallback((context: AgentPageContext) => {
    setPageContext(context);
    setWorkingCycleId((current) => {
      const visible = new Set([context.day_cycle_id, context.week_cycle_id, context.long_term_cycle_id].filter((id): id is string => id !== null));
      return current !== null && visible.has(current) ? current : context.day_cycle_id;
    });
  }, []);
  const activeCycleId = workingCycleId;
  const planning = useMutation({
    mutationKey: AI_TURN_MUTATION_KEY,
    mutationFn: (input: { cycleId: string; pageContext: AgentPageContext | null }) => startPlanning(input.cycleId, input.pageContext),
    onSuccess: (result) => completeAgentTurn(queryClient, result),
    onSettled: (_data, _error) => {
      invalidateAgentEffects(queryClient);
    },
  });
  const planWithAI = (id: string) => {
    if (planning.isPending || queryClient.isMutating({ mutationKey: qk.agentDecision() }) > 0) return;
    selectActiveCycle(id);
    setCoachReference(null);
    setRightPanel("agent");
    planning.mutate({ cycleId: id, pageContext });
  };

  // Backend events → react-query invalidation + live agent streaming store.
  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    initEventInvalidation(queryClient).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    }).catch(() => {
      // Without events the UI just stops self-refreshing; queries still work.
    });
    initAgentStreamListener().then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    }).catch(() => {
      // Streaming degrades gracefully to polling in non-Tauri contexts.
    });
    return () => {
      disposed = true;
      for (const fn of unlisteners) fn();
    };
  }, [queryClient]);

  // app_settings is the durable theme truth; the localStorage copy read at
  // boot (initTheme in main.tsx) only exists to paint before this resolves.
  const { data: settings } = useQuery({ queryKey: qk.settings(), queryFn: getSettings });
  useEffect(() => {
    const theme = settings?.theme;
    if (isTheme(theme)) applyTheme(theme);
  }, [settings?.theme]);

  useEffect(() => {
    if (isLocale(settings?.locale)) applyLocale(settings.locale);
  }, [settings?.locale]);

  // The platform primary modifier toggles Later, outside modal interactions.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (matchesPrimaryShortcut(event, "L", true)
        && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
        event.preventDefault();
        setLeftPanel((panel) => panel === "later" ? null : "later");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="flex h-full flex-col bg-canvas">
      <WindowBar
        hasCycle={activeCycleId !== null}
        laterActive={leftPanel === "later"}
        trashActive={leftPanel === "trash"}
        agentActive={rightPanel === "agent"}
        issuesActive={rightPanel === "issues"}
        onToggleLater={() => setLeftPanel((panel) => panel === "later" ? null : "later")}
        onToggleTrash={() => setLeftPanel((panel) => panel === "trash" ? null : "trash")}
        onReviewChanges={(id) => { setCoachReference(null); selectActiveCycle(id); setRightPanel("agent"); }}
        onToggleAgent={() => { setCoachReference(null); setRightPanel((p) => (p === "agent" ? null : "agent")); }}
        onToggleIssues={() => setRightPanel((p) => (p === "issues" ? null : "issues"))}
        view={view}
        onSwitchView={switchView}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <GettingStartedGuide />
      <div className="flex min-h-0 flex-1">
        <PanelMotion open={leftPanel !== null} side="left">
          {leftPanel === "trash" ? <TrashPanel onClose={() => setLeftPanel(null)} /> : <LaterPanel onClose={() => setLeftPanel(null)} />}
        </PanelMotion>
        <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          {/* Retain visited pages so a round trip preserves navigation and scroll.
              The outgoing page becomes inert immediately, independent of motion. */}
          <div id="view-workspace" role="tabpanel" aria-labelledby="tab-workspace"
            className="view-page" data-view="workspace" data-active={view === "workspace"}
            inert={view !== "workspace"} aria-hidden={view !== "workspace"}>
            {visitedViews.workspace && <>
              <MissedSummary />
              <div className="min-h-0 flex-1">
                <PlannerWorkspace revealTask={revealTask ?? undefined} active={view === "workspace"} onActiveCycleChange={selectActiveCycle} onPageContextChange={onPageContextChange} onReviewIssues={(id) => { selectActiveCycle(id); setRightPanel("issues"); }} onPlanWithAI={planWithAI} />
              </div>
            </>}
          </div>
          <div id="view-calendar" role="tabpanel" aria-labelledby="tab-calendar"
            className="view-page" data-view="calendar" data-active={view === "calendar"}
            inert={view !== "calendar"} aria-hidden={view !== "calendar"}>
            {visitedViews.calendar && <CalendarView active={view === "calendar"} onActiveCycleChange={selectActiveCycle} onPageContextChange={onPageContextChange} onReviewIssues={(id) => { selectActiveCycle(id); setRightPanel("issues"); }} onPlanWithAI={planWithAI} />}
          </div>
        </main>
        <PanelMotion open={rightPanel === "agent"} keepMounted>
          <AgentPanel
            open={rightPanel === "agent"}
            cycleId={activeCycleId}
            pageContext={pageContext}
            initialReference={rightPanel === "agent" ? coachReference : null}
            focusedTaskId={rightPanel === "agent" ? (coachReference?.reference.task_id ?? null) : null}
            onClose={() => { setCoachReference(null); planning.reset(); setRightPanel(null); }}
            externalPlanning={planning.isPending}
            planningError={planning.error}
            onClearPlanningError={() => planning.reset()}
          />
        </PanelMotion>
        <PanelMotion open={rightPanel === "issues" && activeCycleId !== null}>
          {activeCycleId && <IssuePanel key={`issues:${activeCycleId}`} cycleId={activeCycleId} onClose={() => setRightPanel(null)}
            onOpenSettings={() => setSettingsOpen(true)}
            onLocateTask={(cycleId,taskId) => {switchView("workspace");selectActiveCycle(cycleId);setRevealTask({cycleId,taskId,requestId:Date.now()});}}
            onDiscuss={(cycleId,reference) => {selectActiveCycle(cycleId);setCoachReference({reference,requestId:Date.now()});setRightPanel("agent");}} />}
        </PanelMotion>
      </div>
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onOpenFeedback={() => { setSettingsOpen(false); setFeedbackOpen(true); }}
        onPreviewExitPoll={() => {
          setSettingsOpen(false);
          void markExitPollListenerReady(true)
            .then((presentation) => { if (presentation.show) setExitPollOpen(true); })
            .catch(() => undefined);
        }}
      />
      <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
      <ExitPollDialog
        open={exitPollOpen}
        onClose={(resolution: ExitPollResolution) => {
          setExitPollOpen(false);
          // "continued" keeps the app alive; the other resolutions were
          // recorded by the dialog itself and the window close proceeds.
          if (resolution !== "continued") window.close();
        }}
      />
      <AppContextMenu onOpenSettings={() => setSettingsOpen(true)} />
    </div>
  );
}
