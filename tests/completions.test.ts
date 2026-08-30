import { test, expect } from "bun:test"
import { getCompletions, extractBufferWords, getWordPrefix } from "../src/editor/completions.ts"
import { resolveFiletype } from "../src/editor/file.ts"

test("resolveFiletype", () => {
  expect(resolveFiletype("foo.ts")).toBe("typescript")
  expect(resolveFiletype("bar.tsx")).toBe("tsx")
  expect(resolveFiletype("app.js")).toBe("javascript")
  expect(resolveFiletype("notes.md")).toBe("markdown")
})

test("getWordPrefix dot notation", () => {
  const r = getWordPrefix("console.log", "console.log".length)
  expect(r.prefix).toBe("log")
  expect(getWordPrefix("useState", 4).prefix).toBe("useS")
})

test("extractBufferWords dedup", () => {
  const words = extractBufferWords("const foo = bar; const foo2 = bar; console.log(foo)")
  expect(words).toContain("foo")
  expect(words).toContain("console")
})

test("getCompletions prefix", () => {
  const items = getCompletions("useS", [])
  expect(items.some((i) => i.label === "useState")).toBe(true)
  const items2 = getCompletions("conso", ["myCustomWord"])
  expect(items2.some((i) => i.label === "console.log")).toBe(true)
})

test("completions include buffer words", () => {
  const items = getCompletions("myC", ["myCustomWord", "myCustomWord2"])
  expect(items[0]?.label).toBe("myCustomWord")
})
