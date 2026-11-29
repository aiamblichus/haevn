import { describe, expect, it } from "vitest";
import { parseClaudeCodeJsonl } from "../src/providers/claudecode/importer";
import { transformToHaevnChat } from "../src/providers/claudecode/transformer";

const base = {
  sessionId: "session-1",
  cwd: "/tmp/project",
  gitBranch: "main",
  version: "2.1.5",
  userType: "external",
  isSidechain: false,
};

function jsonl(): string {
  return [
    {
      ...base,
      type: "user",
      uuid: "u1",
      parentUuid: null,
      timestamp: "2026-03-23T10:00:00.000Z",
      message: { role: "user", content: "Read the readme" },
    },
    {
      ...base,
      type: "assistant",
      uuid: "a1",
      parentUuid: "u1",
      requestId: "req-1",
      timestamp: "2026-03-23T10:00:01.000Z",
      message: {
        role: "assistant",
        model: "claude-sonnet-4-5",
        stop_reason: "end_turn",
        content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: { path: "README.md" } }],
      },
    },
    {
      ...base,
      type: "user",
      uuid: "u2",
      parentUuid: "a1",
      timestamp: "2026-03-23T10:00:02.000Z",
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_1", content: "# Title", is_error: false },
          { type: "tool_result", tool_use_id: "toolu_missing", content: "oops", is_error: true },
        ],
      },
    },
  ]
    .map((line) => JSON.stringify(line))
    .join("\n");
}

// The shape current Claude Code writes (HVN-189): harness records of type "attachment" sit in the
// parentUuid chain, before the first prompt and between a prompt and the answer. They are not
// messages, so a message's parent must be the nearest record that is one.
function threadWithAttachments(): string {
  const attachment = (uuid: string, parentUuid: string | null, second: number) => ({
    ...base,
    type: "attachment",
    uuid,
    parentUuid,
    timestamp: `2026-03-23T10:00:0${second}.000Z`,
    attachment: { type: "hook_success", content: "synthetic" },
  });
  return [
    attachment("att-1", null, 0),
    attachment("att-2", "att-1", 0),
    {
      ...base,
      type: "system",
      uuid: "s0",
      parentUuid: "att-2",
      timestamp: "2026-03-23T10:00:00.500Z",
      message: { role: "system", content: "Be brief" },
    },
    {
      ...base,
      type: "user",
      uuid: "u1",
      parentUuid: "s0",
      timestamp: "2026-03-23T10:00:01.000Z",
      message: { role: "user", content: "Read the readme" },
    },
    attachment("att-3", "u1", 1),
    attachment("att-4", "att-3", 1),
    {
      ...base,
      type: "assistant",
      uuid: "a1",
      parentUuid: "att-4",
      timestamp: "2026-03-23T10:00:02.000Z",
      message: {
        role: "assistant",
        model: "claude-sonnet-4-5",
        stop_reason: "tool_use",
        content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: { path: "README.md" } }],
      },
    },
    attachment("att-5", "a1", 3),
    {
      ...base,
      type: "user",
      uuid: "u2",
      parentUuid: "att-5",
      timestamp: "2026-03-23T10:00:04.000Z",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "# Title" }],
      },
    },
    {
      ...base,
      type: "assistant",
      uuid: "a2",
      parentUuid: "u2",
      timestamp: "2026-03-23T10:00:05.000Z",
      message: {
        role: "assistant",
        model: "claude-sonnet-4-5",
        stop_reason: "end_turn",
        content: [{ type: "text", text: "Done" }],
      },
    },
    {
      ...base,
      type: "system",
      subtype: "turn_duration",
      uuid: "sys-1",
      parentUuid: "a2",
      timestamp: "2026-03-23T10:00:06.000Z",
    },
    {
      // Telemetry stays out even when it also carries a message field
      ...base,
      type: "system",
      subtype: "turn_duration",
      uuid: "sys-2",
      parentUuid: "sys-1",
      timestamp: "2026-03-23T10:00:07.000Z",
      message: { role: "system", content: "took 1s" },
    },
  ]
    .map((line) => JSON.stringify(line))
    .join("\n");
}

describe("claudecode_transformer", () => {
  it("names a tool result after the tool_use block it answers", async () => {
    const chat = transformToHaevnChat(await parseClaudeCodeJsonl(jsonl()));

    const toolReturns = Object.values(chat.messages)
      .flatMap((msg) => msg.message.flatMap((modelMsg) => modelMsg.parts))
      .filter((part) => part.part_kind === "tool-return");

    expect(toolReturns.map((part) => part.tool_name)).toEqual(["Read", "unknown_tool"]);
    expect(toolReturns.map((part) => part.tool_call_id)).toEqual(["toolu_1", "toolu_missing"]);
    expect(toolReturns[1].metadata).toEqual({ is_error: true });
  });

  it("stamps request parts with the message's ISO timestamp, as the model declares", async () => {
    const chat = transformToHaevnChat(await parseClaudeCodeJsonl(jsonl()));

    const parts = Object.values(chat.messages)
      .flatMap((msg) => msg.message.flatMap((modelMsg) => modelMsg.parts))
      .filter((part) => part.part_kind === "user-prompt" || part.part_kind === "tool-return");

    expect(parts.length).toBe(3);
    for (const part of parts) {
      expect(typeof part.timestamp).toBe("string");
      expect(new Date(part.timestamp).toISOString()).toBe(part.timestamp);
    }
  });

  it("returns a chat whose sync metadata the persistence layer can fill in", async () => {
    const chat = transformToHaevnChat(await parseClaudeCodeJsonl(jsonl()));

    expect(chat.deleted).toBe(0);
    expect(chat.syncStatus).toBe("new");
    expect(chat.checksum).toBe("");
  });

  it("links each message to the nearest record that is a message when attachments sit between them", async () => {
    const chat = transformToHaevnChat(await parseClaudeCodeJsonl(threadWithAttachments()));
    const messages = Object.values(chat.messages);

    // Five messages: the attachments and the two telemetry records are not messages
    expect(messages).toHaveLength(5);
    expect(messages.filter((msg) => !msg.parentId)).toHaveLength(1);
    for (const msg of messages) {
      if (msg.parentId) expect(chat.messages[msg.parentId]).toBeDefined();
    }

    // From the last message back to the root, in order
    const path: string[] = [];
    for (let id: string | undefined = chat.currentId; id; id = chat.messages[id].parentId) {
      const part = chat.messages[id].message[0].parts[0];
      path.unshift(part.part_kind === "text" ? "answer" : part.part_kind);
      expect(chat.messages[id].childrenIds.length).toBe(id === chat.currentId ? 0 : 1);
    }
    expect(path).toEqual(["system-prompt", "user-prompt", "tool-call", "tool-return", "answer"]);
  });
});
