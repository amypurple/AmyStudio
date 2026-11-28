import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createToolBridgeClient, createToolBridgeHost } from "../studio/core/toolBridge.js";

const channelName = randomUUID();
const channels = [];
const channel = () => {
  const c = new BroadcastChannel(channelName);
  channels.push(c);
  return c;
};
const a = { projectName: "Game A", sourceText: "" };
const b = { projectName: "Game B", sourceText: "" };
const replacement = { projectName: "Game A", sourceText: "" };
let current = a;
const first = createToolBridgeHost({
  channel: channel(), getProject: () => current,
  applySourceText: text => { current.sourceText = text; },
});
createToolBridgeHost({
  channel: channel(), getProject: () => b,
  applySourceText: text => { b.sourceText = text; },
});
const payload = { blocks: [{ id: "os7-tracker:Sound", text: "data Notes bytes 1" }] };
try {
  const ambiguous = createToolBridgeClient({ tool: "Tracker", channel: channel(), timeoutMs: 200, search: "" });
  await assert.rejects(ambiguous.apply(payload), /Multiple Studio tabs/);
  assert.equal(a.sourceText, "");
  assert.equal(b.sourceText, "");
  const { hostId, projectId } = first.target();
  const search = new URLSearchParams({ studioHost: hostId, studioProject: projectId }).toString();
  const pinned = createToolBridgeClient({ tool: "Tracker", channel: channel(), search });
  assert.equal((await pinned.apply(payload)).projectName, "Game A");
  assert.match(a.sourceText, /data Notes bytes 1/);
  assert.equal(b.sourceText, "");
  current = replacement;
  await assert.rejects(pinned.apply(payload), /project changed/);
  assert.equal(replacement.sourceText, "");
  current = a;
  await assert.rejects(pinned.readFile("sound.alexis"), /project changed/);
  console.log("Tool bridge: ambiguous discovery, targeted write, stale target and same-name project checks passed.");
} finally {
  channels.forEach(c => c.close());
}
