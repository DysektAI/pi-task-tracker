import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  SessionManager,
  type ExtensionAPI,
  type ExtensionContext,
  type ExtensionCommandContext,
  type ExtensionToolContext,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import taskTracker from "../extensions/task-tracker.js";

test("a bundled task session resumes and reconciles its original plan IDs", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-task-tracker-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const sessionPath = join(cwd, "legacy.jsonl");
  const timestamp = "2026-11-15T12:00:00.000Z";
  const sessionId = "bundled-task-session";
  const first = {
    id: "plan-one", sessionId, subject: "Verify baseline", status: "completed",
    owner: "agent", blockedBy: [], blocks: ["plan-two"], metadata: { source: "update_plan" },
    createdAt: timestamp, updatedAt: timestamp, completedAt: timestamp,
  };
  const second = {
    id: "plan-two", sessionId, subject: "Verify the cutover", status: "in_progress",
    owner: "agent", blockedBy: ["plan-one"], blocks: [], metadata: { source: "update_plan" },
    createdAt: timestamp, updatedAt: timestamp,
  };
  const legacyResult = (id: string, parentId: string, toolName: string, tasks: unknown[]) => ({
    type: "message", id, parentId, timestamp,
    message: {
      role: "toolResult", toolCallId: id, toolName, content: [], isError: false,
      timestamp: Date.parse(timestamp), details: { tasks, sessionId },
    },
  });
  const entries = [
    { type: "session", version: 3, id: sessionId, timestamp, cwd },
    { type: "custom", id: "mapping", parentId: null, timestamp,
      customType: "task-tracker-plan-ids", data: { planTaskIds: [first.id, second.id] } },
    legacyResult("plan", "mapping", "update_plan", [first, second]),
    legacyResult("other", "plan", "TaskUpdate", [first, { ...second, subject: "Another branch" }]),
    legacyResult("current", "plan", "TaskUpdate", [first, second]),
  ];
  const contents = entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n";
  await writeFile(sessionPath, contents);

  const sessionManager = SessionManager.open(sessionPath);
  const tools = new Map<string, ToolDefinition>();
  const commands = new Map<string, (args: string, context: ExtensionCommandContext) => Promise<void>>();
  const emitted: unknown[] = [];
  const handlers = new Map<string, (event: unknown, context: ExtensionContext) => Promise<unknown>>();
  taskTracker({
    registerTool(tool: ToolDefinition) {
      assert.ok(!tools.has(tool.name), `duplicate tool ${tool.name}`);
      tools.set(tool.name, tool);
    },
    registerCommand(name: string, command: {
      handler: (args: string, context: ExtensionCommandContext) => Promise<void>;
    }) {
      assert.ok(!commands.has(name), `duplicate command ${name}`);
      commands.set(name, command.handler);
    },
    on(name: string, handler: (event: unknown, context: ExtensionContext) => Promise<unknown>) {
      handlers.set(name, handler);
    },
    appendEntry(customType: string, data: unknown) {
      emitted.push({ customType, data });
    },
  } as unknown as ExtensionAPI);
  const ctx = {
    sessionManager,
    ui: {
      setWidget() {},
      notify() {},
      confirm: async () => true,
      theme: { fg: (_color: string, text: string) => text, bold: (text: string) => text },
    },
  } as unknown as ExtensionToolContext;
  const execute = (name: string, parameters: Record<string, unknown>) => {
    const tool = tools.get(name);
    assert.ok(tool?.execute);
    return tool.execute("test-call", parameters, undefined, undefined, ctx);
  };
  const emit = (type: string) => {
    const handler = handlers.get(type);
    assert.ok(handler);
    return handler({ type }, ctx);
  };
  assert.deepEqual([...tools.keys()], ["TaskCreate", "TaskUpdate", "TaskList", "TaskGet", "update_plan"]);
  assert.deepEqual([...commands.keys()], ["tasks", "task-clear", "task-export"]);

  await emit("session_start");
  assert.deepEqual((await execute("TaskList", {})).details, { tasks: [first, second], sessionId });
  sessionManager.branch("other");
  await emit("session_tree");
  assert.deepEqual((await execute("TaskList", {})).details, {
    tasks: [first, { ...second, subject: "Another branch" }], sessionId,
  });
  sessionManager.branch("current");
  await emit("session_tree");
  assert.equal(await readFile(sessionPath, "utf8"), contents);

  const earlier = (await execute("TaskList", {})).details;
  const updated = await execute("update_plan", {
    plan: [
      { step: first.subject, status: "completed" },
      { step: second.subject, status: "completed" },
    ],
  });
  assert.deepEqual(emitted, [{
    customType: "task-tracker-plan-ids",
    data: { planTaskIds: [first.id, second.id] },
  }]);
  const { tasks, sessionId: restoredId } = updated.details as {
    tasks: { id: string; status: string }[]; sessionId: string;
  };
  assert.equal(restoredId, sessionId);
  assert.deepEqual(tasks.map(({ id, status }) => [id, status]), [
    [first.id, "completed"], [second.id, "completed"],
  ]);
  assert.deepEqual(earlier, { tasks: [first, second], sessionId }, "earlier tool results remain unchanged");
  await emit("session_tree");
  assert.deepEqual((await execute("TaskList", {})).details, { tasks: [first, second], sessionId },
    "reconstructing the earlier branch must not see later in-memory changes");

  const clear = commands.get("task-clear");
  assert.ok(clear);
  await clear("", ctx as unknown as ExtensionCommandContext);
  const entry = emitted.at(-1) as { customType: string; data: unknown };
  sessionManager.appendCustomEntry(entry.customType, entry.data);
  const reopened = SessionManager.open(sessionPath);
  Object.assign(ctx, { sessionManager: reopened });
  await emit("session_start");
  const cleared = (await execute("TaskList", {})).details as { tasks: { status: string }[] };
  assert.deepEqual(cleared.tasks.map(({ status }) => status), ["deleted", "deleted"],
    "cleared tasks must stay cleared after resume");
});
