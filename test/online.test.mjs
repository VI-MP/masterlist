// node --test test/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Cloudflare's module does not exist in Node: an empty base class is all online.js takes from it.
registerHooks({ resolve: (s, c, next) => (s === "cloudflare:workers" ? { url: "data:text/javascript,export class DurableObject {}", shortCircuit: true } : next(s, c)) });
const { Counter, validId, atLeast, EVERY_MS, KEEP_MS } = await import("../src/online.js");
const id = (n) => n.toString(16).padStart(32, "0");

test("each open launcher counts once, until it stops saying so", () => {
  const c = new Counter(0);
  c.ping(id(1), 1000); c.ping(id(2), 2000);
  assert.equal(c.count(3000), null, "just started: not everyone has said so yet");
  c.ping(id(1), 1000 + EVERY_MS);
  assert.equal(c.count(EVERY_MS + 10000), 2);
  assert.equal(c.count(2000 + KEEP_MS + 1), 1, "the second one closed");
  assert.equal(c.count(1000 + EVERY_MS + KEEP_MS + 1), 0);
  assert.equal(c.seen.size, 0, "nothing of who left is kept");
});

test("made-up ids stop at a limit, and who is in stays in", () => {
  const c = new Counter(0);
  for (let i = 0; i < 50010; i++) c.ping(id(i), 200000);
  c.ping(id(0), 300000);
  assert.equal(c.count(300000), 50000);
  assert.equal(c.count(200000 + KEEP_MS + 1), 1);
});

test("only the launcher's kind of id", () => {
  assert.ok(validId(id(7)));
  for (const bad of ["", "x".repeat(32), id(7) + "0", 7, null, undefined]) assert.ok(!validId(bad));
});

test("never fewer online than playing, and unknown stays unknown", () => {
  assert.equal(atLeast(3, [{ players: 5 }, { players: 2 }]), 7);
  assert.equal(atLeast(30, [{ players: 5 }]), 30);
  assert.equal(atLeast(null, [{ players: 5 }]), null);
});
