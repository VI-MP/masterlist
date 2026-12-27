import assert from "node:assert/strict";
import test from "node:test";
import { ipv4, parseAddress, proves, sha256hex } from "../src/listing.js";

const socket = (reply) => () => ({
  writable: new WritableStream(),
  readable: new ReadableStream({ start(c) { if (reply !== null) { c.enqueue(new TextEncoder().encode(reply)); c.close(); } } }),
  close: async () => {},
});

test("an address needs a host and a port", () => {
  assert.deepEqual(parseAddress("play.example.com:12345"), { host: "play.example.com", port: 12345 });
  for (const a of ["play.example.com", "a b:1", "x:0", "x:65536", "http://x:1", "", undefined]) assert.equal(parseAddress(a), null, String(a));
});

test("only the server that holds the key proves an address", async () => {
  const hash = await sha256hex("abc");
  assert.equal(hash, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  const info = `HTTP/1.1 200 OK\r\n\r\n{"listingKey":"${hash}","vars":{}}`;
  assert.equal(await proves(socket(info), "203.0.113.7", 1, "h", hash), true);
  assert.equal(await proves(socket(info), "203.0.113.7", 1, "h", await sha256hex("other")), false);
  assert.equal(await proves(socket(null), "203.0.113.7", 1, "h", hash, 20), false);
});

test("a name is resolved to IPv4", async () => {
  const dns = (Answer) => async () => ({ json: async () => ({ Answer }) });
  assert.equal(await ipv4("203.0.113.7"), "203.0.113.7");
  assert.equal(await ipv4("play.example.com", dns([{ type: 5, data: "t." }, { type: 1, data: "203.0.113.9" }])), "203.0.113.9");
  assert.equal(await ipv4("none.example.com", dns(undefined)), null);
});
