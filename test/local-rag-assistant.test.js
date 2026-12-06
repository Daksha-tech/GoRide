const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function loadLocalRag({ role = "passenger", rides = [] } = {}) {
  const elements = [];
  function element(tag) {
    const listeners = {};
    const child = {
      tag, listeners, attributes: {}, children: [], className: "", textContent: "",
      value: "", innerHTML: "", scrollHeight: 0, scrollTop: 0,
      classList: { toggle() { return true; }, add() {}, remove() {} },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, callback) { listeners[name] = callback; },
      append(...items) { this.children.push(...items); },
      querySelector() { return element("nested"); },
      querySelectorAll() { return []; },
      focus() {}
    };
    elements.push(child);
    return child;
  }
  const document = { body: { append() {} }, createElement: element };
  const window = { GoRide: { getSession: () => ({ role, phone: "test" }), state: () => ({ rides }) } };
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "local-rag-assistant.js"), "utf8");
  vm.runInNewContext(source, { window, document, Set, String, Array, Math });
  return window.GoRideLocalRAG;
}

test("local RAG retrieves grounded ride lifecycle help without an external model", () => {
  const rag = loadLocalRag();
  const result = rag.answer("What happens after the driver accepts my ride?");
  assert.match(result.text, /searching, accepted, arrived, in progress, and completed/i);
  assert.ok(result.sources.includes("Ride status and trip stages"));
});

test("local RAG scopes help documents to the signed-in role", () => {
  const passenger = loadLocalRag({ role: "passenger" });
  const driver = loadLocalRag({ role: "driver" });
  assert.equal(passenger.retrieve("How can I submit a driver application?", "passenger").length, 0);
  assert.ok(driver.retrieve("How can I submit a driver application?", "driver").length > 0);
});

test("local RAG can retrieve the current user's own ride status", () => {
  const rag = loadLocalRag({ rides: [{ id: "ride-test-1", status: "in_progress", pickup: "Biratnagar", destination: "Itahari" }] });
  const result = rag.answer("What is my ride status?");
  assert.match(result.text, /in progress/i);
  assert.ok(result.sources.some(source => source.includes("Your ride")));
});

test("local RAG has a safe fallback for unsupported questions", () => {
  const rag = loadLocalRag();
  const result = rag.answer("Can you predict tomorrow's lottery numbers?");
  assert.match(result.text, /couldn't find a reliable answer/i);
  assert.deepEqual(Array.from(result.sources), []);
});

test("local RAG implementation does not call a remote AI or embedding API", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "local-rag-assistant.js"), "utf8");
  assert.doesNotMatch(source, /fetch\s*\(|XMLHttpRequest|https?:\/\//i);
  assert.match(source, /window\.GoRideLocalRAG = \{ answer, retrieve, knowledge \}/);
});
