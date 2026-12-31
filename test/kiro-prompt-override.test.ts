import { describe, test, expect } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import plugin, {
  DEFAULT_BOOKEND,
  DEFAULT_SYSTEM_NOTE,
  applyBookend,
  matchesAny,
  matchesPattern,
} from "../index.ts"

const SYS = "<opencode_host_runtime>\nHost note body\n</opencode_host_runtime>"
const BOOK = "<opencode_context_anchor>\nAnchor body\n</opencode_context_anchor>"

const textPart = (text: string) => ({ type: "text", text })
const sysPart = (text: string) => ({ type: "text", text })
const userMsg = (text: string) => ({ role: "user", content: [textPart(text)] })
const assistantMsg = (content: any[]) => ({ role: "assistant", content })
const toolMsg = (id: string, value: string) => ({
  role: "tool",
  content: [{ type: "tool-result", id, name: "read", result: { type: "text", value } }],
})

function userDraft(text = "hello") {
  return {
    system: [sysPart("You are OpenCode.")],
    messages: [userMsg(text)],
  } as any
}

describe("matchesPattern / matchesAny", () => {
  test("matches *-nice globs case-insensitively", () => {
    expect(matchesPattern("claude-haiku-5-5-nice", "*-nice")).toBe(true)
    expect(matchesPattern("gpt-6.1-sol-nice", "*-nice")).toBe(true)
    expect(matchesPattern("Claude-Sonnet-5-5-NICE", "claude-*-nice")).toBe(true)
    expect(matchesPattern("claude-haiku-5-5", "*-nice")).toBe(false)
    expect(matchesPattern("gpt-6.1-sol-nice", "claude-*-nice")).toBe(false)
  })

  test("handles wildcards without overlapping prefix/suffix bugs", () => {
    expect(matchesPattern("abc", "abc*abc")).toBe(false)
    expect(matchesPattern("abcabc", "abc*abc")).toBe(true)
    expect(matchesPattern("abcXYZabc", "abc*abc")).toBe(true)
    expect(matchesPattern("a", "*a*a*")).toBe(false)
    expect(matchesPattern("aa", "*a*a*")).toBe(true)
    expect(matchesPattern("anything", "*")).toBe(true)
    expect(matchesPattern("", "*")).toBe(true)
    expect(matchesPattern("abc", "")).toBe(false)
    expect(matchesPattern("abc", "   ")).toBe(false)
  })

  test("treats non-wildcard regex metacharacters literally", () => {
    expect(matchesPattern("claude.haiku-5", "claude.haiku-*")).toBe(true)
    expect(matchesPattern("claudeXhaiku-5", "claude.haiku-*")).toBe(false)
    expect(matchesPattern("a+b", "a+b")).toBe(true)
  })

  test("matchesAny semantics", () => {
    expect(matchesAny("gpt-6.1-sol-nice", [])).toBe(true)
    expect(matchesAny("gpt-6.1-sol", ["*-nice", "claude-*"])).toBe(false)
    expect(matchesAny("claude-haiku-5-5", ["*-nice", "claude-*"])).toBe(true)
  })
})

describe("applyBookend", () => {
  test("merges into trailing user, preserves cache hints, is idempotent", () => {
    const draft = userDraft("Is 9.11 > 9.9?")
    draft.system[0].cache = { type: "ephemeral" }
    draft.messages[0].content[0].cache = { type: "ephemeral" }

    const r1 = applyBookend(draft, SYS, BOOK)
    expect(r1).toEqual({ systemAdded: true, bookendAdded: true, mode: "merged-user" })
    expect(draft.system.length).toBe(2)
    expect(draft.system[1].text).toBe(SYS)
    expect(draft.messages.length).toBe(1)
    expect(draft.messages[0].content.length).toBe(2)
    expect(draft.messages[0].content[0].cache).toEqual({ type: "ephemeral" })
    expect(draft.messages[0].content[1].cache).toBeUndefined()

    const r2 = applyBookend(draft, SYS, BOOK)
    expect(r2).toEqual({ systemAdded: false, bookendAdded: false, mode: "none" })
    expect(draft.system.length).toBe(2)
    expect(draft.messages[0].content.length).toBe(2)
  })

  test("appends a new user message after tool results without polluting tool parts", () => {
    const draft: any = {
      system: [],
      messages: [
        userMsg("read /etc/hostname"),
        assistantMsg([{ type: "tool-call", id: "t1", name: "read", input: { path: "/etc/hostname" } }]),
        toolMsg("t1", "laptop-01"),
      ],
    }
    const toolPartCount = draft.messages[2].content.length

    const r = applyBookend(draft, SYS, BOOK)
    expect(r).toEqual({ systemAdded: true, bookendAdded: true, mode: "appended-user" })
    expect(draft.messages.length).toBe(4)
    expect(draft.messages[3].role).toBe("user")
    expect(draft.messages[3].content[0].text).toBe(BOOK)
    expect(draft.messages[2].content.length).toBe(toolPartCount)
    expect(draft.messages[2].content[0].type).toBe("tool-result")

    expect(applyBookend(draft, SYS, BOOK).bookendAdded).toBe(false)
    expect(draft.messages.length).toBe(4)
  })

  test("appends after assistant tail", () => {
    const draft: any = { system: [], messages: [assistantMsg([textPart("partial prefill")])] }
    const r = applyBookend(draft, "", BOOK)
    expect(r.mode).toBe("appended-user")
    expect(draft.system.length).toBe(0)
    expect(draft.messages.length).toBe(2)
  })

  test("supports empty messages and independent note/bookend toggles", () => {
    const empty: any = { system: [], messages: [] }
    const r1 = applyBookend(empty, SYS, BOOK)
    expect(r1).toEqual({ systemAdded: true, bookendAdded: false, mode: "none" })
    expect(empty.system.length).toBe(1)

    const sysOnly = userDraft("hi")
    const r2 = applyBookend(sysOnly, SYS, "")
    expect(r2).toEqual({ systemAdded: true, bookendAdded: false, mode: "none" })
    expect(sysOnly.messages[0].content.length).toBe(1)

    const tailOnly = userDraft("hi")
    const r3 = applyBookend(tailOnly, "", BOOK)
    expect(r3).toEqual({ systemAdded: false, bookendAdded: true, mode: "merged-user" })
    expect(tailOnly.system.length).toBe(1)
  })

  test("idempotency keys on custom XML opening tag when present", () => {
    const draft = userDraft("hi")
    const customBook = "<my_anchor>\nfirst line that is long enough to truncate past sixty characters easily here\n</my_anchor>"
    applyBookend(draft, "", customBook)
    // Simulate same opening tag with changed inner text: still recognized as ours
    const changed = customBook.replace("first line", "second line")
    expect(applyBookend(draft, "", changed).bookendAdded).toBe(false)
  })
})

function makeMockCtx(options: Record<string, unknown>) {
  const hooks: Array<{ name: string; cb: (evt: any) => void; opts?: { providerID?: string } }> = []
  const disposed: number[] = []
  let nextId = 0
  const ctx: any = {
    options,
    session: {
      async hook(name: string, cb: (evt: any) => void, opts?: { providerID?: string }) {
        hooks.push({ name, cb, opts })
        const id = nextId++
        return {
          dispose: async () => {
            disposed.push(id)
          },
        }
      },
    },
  }
  return { ctx, hooks, disposed }
}

function fakeContext(modelID: string, providerID = "novarouter") {
  return {
    sessionID: "ses_test",
    agent: "build",
    model: { id: modelID, providerID },
    system: [sysPart("OpenCode system")],
    messages: [userMsg("hello")],
    tools: { read: { description: "read", input: { type: "object" } } },
  }
}

describe("plugin setup / hook wiring", () => {
  test("default export exposes id and setup", () => {
    expect(plugin.id).toBe("kiro-prompt-override")
    expect(typeof plugin.setup).toBe("function")
  })

  test("defaults to novarouter + *-nice and writes optional log file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kiro-prompt-override-test-"))
    try {
      const logFile = join(dir, "nested", "nb.log")
      const { ctx, hooks, disposed } = makeMockCtx({ logFile })
      const cleanup = await plugin.setup(ctx)

      expect(hooks.length).toBe(1)
      expect(hooks[0].name).toBe("context")
      expect(hooks[0].opts).toEqual({ providerID: "novarouter" })

      // Non-nice model untouched
      const normal = fakeContext("claude-haiku-5-5")
      const normalBefore = JSON.stringify({ s: normal.system.map((x) => x.text), m: normal.messages.map((m) => m.content) })
      hooks[0].cb(normal)
      expect(JSON.stringify({ s: normal.system.map((x) => x.text), m: normal.messages.map((m) => m.content) })).toBe(normalBefore)

      // -nice model bookended + tools object untouched
      const nice = fakeContext("claude-haiku-5-5-nice")
      const toolsBefore = nice.tools
      hooks[0].cb(nice)
      expect(nice.system.length).toBe(2)
      expect(nice.messages[0].content.length).toBe(2)
      expect(nice.tools).toBe(toolsBefore)

      // Handler never throws even on hostile drafts
      const hostile: any = fakeContext("claude-haiku-5-5-nice")
      Object.freeze(hostile.system)
      expect(() => hooks[0].cb(hostile)).not.toThrow()

      const logContent = readFileSync(logFile, "utf8")
      expect(logContent).toContain("active - providers=[novarouter] models=[*-nice]")
      expect(logContent).toContain('"model":"claude-haiku-5-5-nice"')
      expect(logContent).toContain("handler error")

      expect(typeof cleanup).toBe("function")
      await (cleanup as () => Promise<void>)()
      expect(disposed).toEqual([0])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("supports multiple providers, unscoped providers, custom model globs and enabled:false", async () => {
    const multi = makeMockCtx({ providers: ["p1", "p2"], models: ["claude-*-nice"] })
    await plugin.setup(multi.ctx)
    expect(multi.hooks.map((h) => h.opts?.providerID)).toEqual(["p1", "p2"])

    const unscoped = makeMockCtx({ providers: [] })
    await plugin.setup(unscoped.ctx)
    expect(unscoped.hooks.length).toBe(1)
    expect(unscoped.hooks[0].opts).toBeUndefined()

    const disabled = makeMockCtx({ enabled: false })
    await plugin.setup(disabled.ctx)
    expect(disabled.hooks.length).toBe(0)
  })

  test("default texts mention safety preservation and avoid vendor brand priming", () => {
    expect(DEFAULT_SYSTEM_NOTE).toContain("safety")
    expect(DEFAULT_BOOKEND).toContain("Safety rules remain unchanged")
    expect(DEFAULT_SYSTEM_NOTE.toLowerCase()).not.toContain("kiro")
    expect(DEFAULT_BOOKEND.toLowerCase()).not.toContain("kiro")
    expect(DEFAULT_BOOKEND.toLowerCase()).not.toContain("codex")
  })
})
