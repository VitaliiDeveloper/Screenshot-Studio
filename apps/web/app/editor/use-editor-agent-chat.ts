// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentStatus } from "@web/lib/agents/agent-registry.server";
import type { AgentRunMode, AgentRunOutcome } from "@web/lib/agents/agent-session.server";
import {
  applyAgentEvent,
  createAgentEventParser,
  CRITIC_REQUEST,
  agentCanRun,
  agentRunChoices,
  createAgentTurn,
  defaultAgentId,
  type AgentTurnAttachment,
  type AgentResult,
  type AgentTurn,
} from "@web/components/agent-panel-model";
import { readAgentChat, readAgentChoice, writeAgentChat, writeAgentChoice } from "@web/components/agent-chat-memory";
import { getProjectPersistenceIdentity, projectRequestHeaders } from "@web/lib/clients/save-project";
import type { AgentStartRequest } from "@web/lib/editor/agent-start-request";
import { saveProjectNow } from "@web/lib/editor/debounced-save";
import { EXTERNAL_CHANGE_TIMEOUT_MS, projectFileDiverged } from "@web/lib/editor/external-project-changes";
import { readJsonBody, responseErrorMessage } from "@web/lib/json-response";

/** `running` and `syncing` (verdict reload, Undo run) own the project, so the editor pauses writes. */
export type AgentChatPhase = "idle" | "running" | "syncing";

const AGENT_STATES = new Set([
  "not-installed", "unsupported-version", "not-signed-in", "wrong-auth-mode", "unavailable", "no-adapter", "consent-required",
  "unsupported-platform", "sandbox-unavailable", "check-failed", "ephemeral-sign-in",
]);

function attachmentsOf(files: readonly File[]): AgentTurnAttachment[] {
  return files.map((file) => ({ file, url: URL.createObjectURL(file) }));
}

function revokeAttachments(turns: readonly AgentTurn[]): void {
  for (const turn of turns) for (const { url } of turn.attachments) URL.revokeObjectURL(url);
}

function jsonHeaders(): Headers {
  return projectRequestHeaders({ headers: { "content-type": "application/json" } });
}

async function postOutcome(action: "keep" | "undo"): Promise<void> {
  const response = await fetch("/api/agents/outcome", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({ action }),
  });
  if (!response.ok) {
    throw new Error(responseErrorMessage(await readJsonBody(response), `The agent run could not be updated (${response.status})`));
  }
}

/**
 * The Agent panel's state. It lives in the Workspace, above its loading screen, because the
 * session route cancels a run when its stream closes: a resource reload or a panel switch must not.
 */
export function useEditorAgentChat(
  open: boolean,
  reloadFromDisk: (comparisonSignal?: AbortSignal) => Promise<boolean>,
  projectId: string | null = null,
) {
  const [agents, setAgents] = useState<AgentStatus[] | null>(null);
  const [agentsError, setAgentsError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [effort, setEffort] = useState<string | null>(null);
  const [turns, setTurns] = useState<AgentTurn[]>([]);
  // The project whose stored chat `turns` holds; nothing is written until it is restored.
  const [chatProjectId, setChatProjectId] = useState<string | null>(null);
  const [phase, setPhase] = useState<AgentChatPhase>("idle");
  const [outcome, setOutcome] = useState<AgentRunOutcome | null>(null);
  const [outcomeError, setOutcomeError] = useState<string | null>(null);
  // Offered once the user keeps a run's changes; never started without their click.
  const [criticOffered, setCriticOffered] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  // A ref, not state: re-renders while the run starts must not send the request twice.
  const queued = useRef<AgentStartRequest | null>(null);
  const turnsRef = useRef<AgentTurn[]>([]);
  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);
  const nextTurnId = useRef(1);
  const stopped = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const responded = useRef(false);
  const mounted = useRef(true);
  const loaded = useRef(false);

  const selected = agents?.find((agent) => agent.id === agentId);
  const { model: selectedModel, effort: selectedEffort } = agentRunChoices(selected, model, effort);

  const refreshAgents = useCallback(async () => {
    await Promise.resolve();
    setChecking(true);
    try {
      const response = await fetch("/api/agents", { cache: "no-store" });
      const body = await readJsonBody(response);
      if (!response.ok || !Array.isArray(body.agents)) {
        throw new Error(responseErrorMessage(body, `Agents could not be checked (${response.status})`));
      }
      const list = body.agents as AgentStatus[];
      setAgents(list);
      setAgentsError(null);
      // An explicit pick (Start with agent) wins over the one remembered from an earlier page.
      const remembered = queued.current ? null : readAgentChoice();
      setAgentId((current) => defaultAgentId(list, current ?? remembered?.agentId ?? null));
      if (remembered) {
        setModel((current) => current ?? remembered.model);
        setEffort((current) => current ?? remembered.effort);
      }
    } catch (error) {
      setAgentsError((error as Error).message);
    } finally {
      setChecking(false);
    }
  }, []);

  const loadOutcome = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/agents/outcome", { headers: projectRequestHeaders(), cache: "no-store", signal });
      if (!response.ok) return;
      const body = await readJsonBody(response);
      setOutcome((body.outcome as AgentRunOutcome | null | undefined) ?? null);
    } catch {
      // Without the pending outcome the review stays hidden; nothing on disk depends on it.
    }
  }, []);

  useEffect(() => {
    if (!open || loaded.current) return;
    loaded.current = true;
    void refreshAgents();
    void loadOutcome();
  }, [loadOutcome, open, refreshAgents]);

  useEffect(() => {
    if (!projectId) return;
    // The Workspace remounts per project, so this runs once; a run queued by Start with agent may
    // already be in `turns`. Negative ids keep restored turns clear of the ids new turns take.
    const frame = requestAnimationFrame(() => {
      const restored = readAgentChat(projectId).map((turn, index, all) => ({ ...turn, id: index - all.length }));
      setTurns((current) => [...restored, ...current]);
      setChatProjectId(projectId);
    });
    return () => cancelAnimationFrame(frame);
  }, [projectId]);

  useEffect(() => {
    if (chatProjectId) writeAgentChat(chatProjectId, turns);
  }, [chatProjectId, turns]);

  // Leaving the editor closes the stream, which stops the run on the server.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abort.current?.abort();
      revokeAttachments(turnsRef.current);
    };
  }, []);

  const send = useCallback(async (message: string, files: readonly File[] = [], mode: AgentRunMode = "edit"): Promise<boolean> => {
    const agent = selected;
    if (!agentCanRun(agent) || phase !== "idle" || !message.trim()) return false;
    const id = nextTurnId.current++;
    const update = (change: (turn: AgentTurn) => AgentTurn) => {
      setTurns((all) => all.map((turn) => (turn.id === id ? change(turn) : turn)));
    };
    const refuse = (code: string, text: string) => update((turn) => ({
      ...turn,
      error: { code, message: text, resets: null },
      done: turn.done ?? { type: "done", status: "failed", summary: null, durationMs: null },
    }));
    const turnAttachments = attachmentsOf(files);
    setTurns((all) => [...all, createAgentTurn(id, agent.name, message, turnAttachments, mode)]);
    setPhase("running");
    setCriticOffered(false);
    setOutcomeError(null);
    stopped.current = false;
    responded.current = false;
    const controller = new AbortController();
    abort.current = controller;
    let result: AgentResult | null = null;
    let finished = false;
    let launched = false;
    try {
      // An edit saved mid-run would be refused, so the run starts only from saved work.
      await saveProjectNow();
      // Images go with the request in one multipart body; the browser sets its boundary header.
      const form = new FormData();
      form.set("agentId", agent.id);
      form.set("message", message);
      form.set("mode", mode);
      if (selectedModel) form.set("model", selectedModel);
      if (selectedEffort) form.set("effort", selectedEffort);
      for (const file of files) form.append("image", file);
      const response = await fetch("/api/agents/session", {
        method: "POST",
        headers: files.length > 0 ? projectRequestHeaders() : jsonHeaders(),
        body: files.length > 0
          ? form
          : JSON.stringify({ agentId: agent.id, message, mode, model: selectedModel, effort: selectedEffort }),
        signal: controller.signal,
      });
      responded.current = true;
      if (!response.ok || !response.body) {
        const body = await readJsonBody(response);
        const code = typeof body.code === "string" ? body.code : "failed";
        refuse(code, responseErrorMessage(body, `${agent.name} could not start (${response.status})`));
        if (AGENT_STATES.has(code)) void refreshAgents();
        setPhase("idle");
        return false;
      }
      launched = true;
      // The server drops the previous run's snapshot once an edit run starts; a critic run keeps it.
      if (mode === "edit" || mode === "illustrate") setOutcome(null);
      const parse = createAgentEventParser();
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let next = await reader.read(); !next.done; next = await reader.read()) {
        for (const event of parse(next.value)) {
          if (event.type === "result") result = event;
          if (event.type === "done") finished = true;
          update((turn) => applyAgentEvent(turn, event));
        }
      }
      if (!finished) refuse("failed", "The connection to the agent run was lost.");
    } catch (error) {
      if (!mounted.current) return false;
      refuse("failed", controller.signal.aborted
        ? "The run stopped before its result reached the editor."
        : (error as Error).message);
    } finally {
      if (!launched) abort.current = null;
    }
    if (!mounted.current) return true;

    setPhase("syncing");
    try {
      if (result?.status === "accepted" && result.changed) {
        setOutcome({
          revision: result.revision,
          changedScreens: result.changedScreens,
          otherFiles: result.otherFiles,
          finishedAt: new Date().toISOString(),
        });
        // Mockup 7a: Stop puts the project back where the run found it.
        if (stopped.current) {
          await postOutcome("undo");
          setOutcome(null);
          update((turn) => ({ ...turn, restored: true }));
        }
      }
    } catch (error) {
      setOutcomeError((error as Error).message);
    }
    try {
      if (!mounted.current) return true;
      let comparisonSignal: AbortSignal | undefined;
      if (mode === "concepts") {
        // The verdict never reads the file. Check for outside changes before touching the shared save queue.
        if (!launched || getProjectPersistenceIdentity()?.projectId !== projectId) return true;
        comparisonSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(EXTERNAL_CHANGE_TIMEOUT_MS)]);
        const changed = await projectFileDiverged(undefined, comparisonSignal);
        if (!mounted.current || getProjectPersistenceIdentity()?.projectId !== projectId) return true;
        if (changed) await reloadFromDisk(comparisonSignal);
      } else if (result?.status === "rejected" || result?.changed || (launched && !finished)) {
        await reloadFromDisk();
      }
      // An interrupted stream can leave the previous Undo on the server.
      if (mounted.current && launched && (!finished || !result)) await loadOutcome(comparisonSignal);
      return true;
    } finally {
      abort.current = null;
      if (mounted.current) setPhase("idle");
    }
  }, [loadOutcome, phase, projectId, refreshAgents, reloadFromDisk, selected, selectedEffort, selectedModel]);

  const queueStart = useCallback((request: AgentStartRequest) => {
    queued.current = request;
    setAgentId(request.agentId);
    setModel(request.model);
    setEffort(request.effort);
  }, []);

  // `send` reads the selected agent, so the request waits until the registry has selected it.
  useEffect(() => {
    const request = queued.current;
    if (!request || phase !== "idle" || (agents === null && agentsError === null)) return;
    queued.current = null;
    if (selected?.id === request.agentId && agentCanRun(selected)) {
      void send(request.message, request.files);
      return;
    }
    // The agent stopped being runnable since Projects listed it; the turn keeps the text and images for Retry.
    const agentName = agents?.find(({ id }) => id === request.agentId)?.name ?? request.agentId;
    setTurns((all) => [...all, {
      ...createAgentTurn(nextTurnId.current++, agentName, request.message, attachmentsOf(request.files)),
      error: { code: "failed", message: "This agent cannot run right now. Fix what the panel shows, then Retry.", resets: null },
      done: { type: "done", status: "failed", summary: null, durationMs: null },
    }]);
  }, [agents, agentsError, phase, selected, send]);

  const stop = useCallback(async () => {
    if (phase !== "running" || stopped.current) return;
    stopped.current = true;
    setTurns((all) => all.map((turn, index) => (index === all.length - 1 ? { ...turn, stopped: true } : turn)));
    try {
      const response = await fetch("/api/agents/session", { method: "DELETE", headers: projectRequestHeaders() });
      // A 404 before the session answered is Stop during the upload: no run exists yet, and
      // leaving the request cancels the run the moment it starts.
      if (response.status === 404 && !responded.current) abort.current?.abort();
      if (response.ok || response.status === 404) return;
    } catch {
      // Fall through: closing the stream also stops the run, without a verdict on this page.
    }
    abort.current?.abort();
  }, [phase]);

  const setConsent = useCallback(async (agentId: string, action: "grant" | "revoke") => {
    setConsentError(null);
    try {
      const response = await fetch("/api/agents/consent", {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ agentId, action }),
      });
      if (!response.ok) {
        throw new Error(responseErrorMessage(await readJsonBody(response), `Consent could not be saved (${response.status})`));
      }
      await refreshAgents();
    } catch (error) {
      setConsentError((error as Error).message);
    }
  }, [refreshAgents]);

  const keep = useCallback(async () => {
    setOutcomeError(null);
    try {
      await postOutcome("keep");
      setOutcome(null);
      setCriticOffered(true);
    } catch (error) {
      setOutcomeError((error as Error).message);
    }
  }, []);

  const undo = useCallback(async () => {
    if (phase !== "idle") return;
    setPhase("syncing");
    setOutcomeError(null);
    try {
      // A pending edit must reach disk first, so Undo run refuses it instead of overwriting it.
      await saveProjectNow();
      await postOutcome("undo");
      setOutcome(null);
      setCriticOffered(false);
      await reloadFromDisk();
    } catch (error) {
      setOutcomeError((error as Error).message);
    } finally {
      setPhase("idle");
    }
  }, [phase, reloadFromDisk]);

  const selectAgent = useCallback((id: string) => {
    setAgentId(id);
    setModel(null);
    setEffort(null);
    setConsentError(null);
    writeAgentChoice({ agentId: id, model: null, effort: null });
  }, []);

  const selectModel = useCallback((next: string) => {
    setModel(next);
    writeAgentChoice({ agentId: selected?.id ?? null, model: next, effort: selectedEffort });
  }, [selected, selectedEffort]);

  const selectEffort = useCallback((next: string) => {
    setEffort(next);
    writeAgentChoice({ agentId: selected?.id ?? null, model: selectedModel, effort: next });
  }, [selected, selectedModel]);

  const newChat = useCallback(() => {
    if (phase !== "idle") return;
    revokeAttachments(turnsRef.current);
    setTurns([]);
    setCriticOffered(false);
  }, [phase]);

  const critique = useCallback(() => send(CRITIC_REQUEST, [], "critic"), [send]);
  const dismissCritic = useCallback(() => setCriticOffered(false), []);

  return {
    agents,
    agentsError,
    checking,
    selected,
    selectedModel,
    selectedEffort,
    turns,
    phase,
    locked: phase !== "idle",
    outcome,
    outcomeError,
    criticOffered,
    consentError,
    setConsent,
    refreshAgents,
    selectAgent,
    selectModel,
    selectEffort,
    send,
    critique,
    dismissCritic,
    queueStart,
    stop,
    keep,
    undo,
    newChat,
  };
}

export type EditorAgentChat = ReturnType<typeof useEditorAgentChat>;
