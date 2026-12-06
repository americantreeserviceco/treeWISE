import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

test("chat sends complete curated watering replies and preserves Ollama fallback", async (t) => {
  const registerPost = express.application.post;
  let chat;
  t.mock.method(express.application, "listen", () => {});
  t.mock.method(express.application, "post", function (path, ...handlers) {
    if (path === "/api/chat") [chat] = handlers;
    return registerPost.call(this, path, ...handlers);
  });
  const ollama = t.mock.method(globalThis, "fetch", async () => ({
    ok: true,
    json: async () => ({ message: { content: "Model reply" } })
  }));
  await import("../server.mjs");

  const ask = async (message, extra = {}) => {
    let result;
    await chat({ body: { message, ...extra } }, { json: value => { result = value; } });
    return result;
  };

  const sparse = "How should I water a newly planted tree in Denver?";
  const detailed = "My two-inch tree was planted last week in Denver. The root zone is still moist, the soil drains slowly, and it rained yesterday. Should I water today?";

  const first = await ask(sparse);
  assert.match(first.answer, /^Check the root-zone moisture before watering\./);
  assert.equal(first.answer.match(/\?/g)?.length, 2);
  assert.doesNotMatch(first.answer, /gallon|every |per week/i);
  assert.equal(first.model, null);
  assert.deepEqual(first.sources.map(source => source.id), ["watering"]);

  const second = await ask(detailed);
  assert.match(second.answer, /^Hold off on watering today/);
  assert.match(second.answer, /still moist, the soil drains slowly, and it rained yesterday/);
  assert.match(second.answer, /Recheck root-zone moisture before watering\.$/);
  assert.doesNotMatch(second.answer, /saturat|\?/i);
  assert.equal(ollama.mock.callCount(), 0);

  for (const [message, extra] of [
    [detailed.replace("still moist", "not moist")],
    [detailed + " A branch is hanging over a power line."],
    [sparse, { history: [{ role: "user", content: "I noticed brown leaves." }] }],
    [sparse, { image: "data:image/png;base64,AAAA" }]
  ]) {
    assert.match((await ask(message, extra)).answer, /Model reply/);
  }
  assert.equal(ollama.mock.callCount(), 4);
});
