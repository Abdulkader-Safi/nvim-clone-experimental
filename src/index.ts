import { createCliRenderer, BoxRenderable, TextRenderable, TextareaRenderable, LineNumberRenderable } from "@opentui/core"
import { createTSSyntaxStyle, colors } from "./editor/theme.ts"
import { getCompletions, extractBufferWords, getWordPrefix } from "./editor/completions.ts"
import { resolveFiletype, readFileSafe, writeFileSafe, getDisplayName } from "./editor/file.ts"
import { resolve } from "node:path"

type Mode = "normal" | "insert" | "visual" | "visual_line" | "command" | "search"

const args = process.argv.slice(2)
let filePath: string | null = args[0] ? resolve(args[0]) : null

const renderer = await createCliRenderer({
  exitOnCtrlC: false,
  backgroundColor: colors.bg,
  targetFps: 30,
})

const syntaxStyle = createTSSyntaxStyle()
// register search highlight
syntaxStyle.registerStyle("search", { bg: "#3d59a1", fg: "#c0caf5" })
const searchStyleId = syntaxStyle.getStyleId("search") ?? 0
syntaxStyle.registerStyle("visual_sel", { bg: colors.bgVisual })
const visualStyleId = syntaxStyle.getStyleId("visual_sel") ?? 0

// layout
const root = new BoxRenderable(renderer, {
  id: "root",
  width: "100%",
  height: "100%",
  flexDirection: "column",
  backgroundColor: colors.bg,
})

const header = new BoxRenderable(renderer, {
  id: "header",
  width: "100%",
  height: 1,
  backgroundColor: colors.bgDark,
  flexDirection: "row",
  paddingLeft: 1,
  paddingRight: 1,
})

const headerLeft = new TextRenderable(renderer, { id: "header-left", content: "", fg: colors.fg })
const headerRight = new TextRenderable(renderer, { id: "header-right", content: "", fg: colors.fgDark })
header.add(headerLeft)
header.add(new BoxRenderable(renderer, { flexGrow: 1 }))
header.add(headerRight)

const main = new BoxRenderable(renderer, {
  id: "main",
  flexGrow: 1,
  width: "100%",
  backgroundColor: colors.bg,
  flexDirection: "row",
})

const gutterAndEditor = new BoxRenderable(renderer, {
  id: "gutter-editor",
  flexGrow: 1,
  width: "100%",
  height: "100%",
  backgroundColor: colors.bg,
})

// create textarea with no default bindings, we handle keys
const textarea = new TextareaRenderable(renderer, {
  id: "editor",
  flexGrow: 1,
  width: "100%",
  height: "100%",
  backgroundColor: colors.bg,
  textColor: colors.fg,
  cursorColor: colors.cursor,
  focusedBackgroundColor: colors.bg,
  focusedTextColor: colors.fg,
  selectionBg: colors.selection,
  wrapMode: "none",
  showCursor: true,
  cursorStyle: { style: "block", blinking: false },
  syntaxStyle,
  keyBindings: [],
  placeholder: " — empty —  type :e <file> or start typing, :w to save",
  placeholderColor: colors.fgGutter,
})

// gate textarea so it only inserts in insert mode — fixes hjkl and : writing in normal mode
const _origHandleKeyPress = textarea.handleKeyPress.bind(textarea)
;(textarea as any).handleKeyPress = (key: any): boolean => {
  if (isShuttingDown) return false
  // In insert mode, delegate to original (handles text input, tab, enter, backspace)
  // In all other modes, prevent the fallback insertText path that writes hjkl/: into buffer
  if (mode === "insert") {
    // also block our own handleInsertKey duplication: let textarea handle printable
    // but we will handle insert via our handleInsertKey via renderer.keyInput — so we must NOT double-insert
    // Instead, return false here and let our global handler do the insert
    // If we return true here, key would be inserted twice
    return false
  }
  return false
}
const _origHandlePaste = (textarea as any).handlePaste?.bind(textarea)
if (_origHandlePaste) {
  ;(textarea as any).handlePaste = (event: any) => {
    if (isShuttingDown) return
    if (mode !== "insert") return
    return _origHandlePaste(event)
  }
}

const lineNumbers = new LineNumberRenderable(renderer, {
  id: "gutter",
  target: textarea as any,
  bg: colors.bg,
  fg: colors.lineNumber,
  minWidth: 4,
  paddingRight: 1,
})
lineNumbers.add(textarea)
gutterAndEditor.add(lineNumbers)
main.add(gutterAndEditor)

const statusline = new BoxRenderable(renderer, {
  id: "statusline",
  width: "100%",
  height: 1,
  backgroundColor: colors.statusBg,
  flexDirection: "row",
  paddingLeft: 1,
  paddingRight: 1,
})

const statusMode = new TextRenderable(renderer, { id: "mode", content: " NORMAL ", fg: "#1a1b26", bg: colors.info })
const statusFile = new TextRenderable(renderer, { id: "file", content: " [No Name] ", fg: colors.fg })
const statusMid = new BoxRenderable(renderer, { flexGrow: 1 })
const statusPos = new TextRenderable(renderer, { id: "pos", content: "1:1", fg: colors.fgDark })
statusline.add(statusMode)
statusline.add(statusFile)
statusline.add(statusMid)
statusline.add(statusPos)

const cmdline = new BoxRenderable(renderer, {
  id: "cmdline",
  width: "100%",
  height: 1,
  backgroundColor: colors.commandBg,
  paddingLeft: 1,
})
const cmdText = new TextRenderable(renderer, { id: "cmd", content: "", fg: colors.fg })
cmdline.add(cmdText)

// completion popup
const completionBox = new BoxRenderable(renderer, {
  id: "completion",
  position: "absolute",
  width: 36,
  height: 10,
  backgroundColor: "#24283b",
  border: true,
  borderStyle: "rounded",
  borderColor: "#565f89",
  padding: 1,
  flexDirection: "column",
  gap: 0,
  zIndex: 10,
})
;(completionBox as any).visible = false

let completionItems: { label: string; kind: string; detail?: string }[] = []
let completionIdx = 0
let completionPrefixStart = 0
let completionActive = false
let completionRenderables: TextRenderable[] = []

function hideCompletion() {
  completionActive = false
  ;(completionBox as any).visible = false
  completionItems = []
}

function showCompletion() {
  if (completionItems.length === 0) {
    hideCompletion()
    return
  }
  // build list - destroy previous
  for (const r of completionRenderables) {
    try { completionBox.remove(r) } catch {}
    try { r.destroy() } catch {}
  }
  completionRenderables = []

  for (let i = 0; i < Math.min(completionItems.length, 8); i++) {
    const item = completionItems[i]!
    const isSel = i === completionIdx
    const row = new TextRenderable(renderer, {
      content: `${isSel ? "▶ " : "  "}${item.label.padEnd(18)} ${item.kind}`,
      fg: isSel ? "#c0caf5" : "#a9b1d6",
      bg: isSel ? "#33467c" : undefined,
    })
    completionRenderables.push(row)
    completionBox.add(row)
  }
  // position near cursor: estimate cols
  const cur = textarea.logicalCursor
  // clamp
  const termW = renderer.width
  const termH = renderer.height
  let left = Math.min(termW - 38, Math.max(4, (cur.col ?? 0) + 5))
  let topVal = Math.min(termH - 12, Math.max(2, (cur.row ?? 0) + 2))
  completionBox.left = left
  completionBox.top = topVal as any
  completionBox.width = 36
  completionBox.height = Math.min(10, completionItems.length + 2)
  completionBox.visible = false
  // BoxRenderable visible not typed? use opacity trick: we use hidden via removal
  ;(completionBox as any).visible = true
  completionActive = true
}

function updateCompletionFromBuffer() {
  if (mode !== "insert") {
    hideCompletion()
    return
  }
  const text = textarea.plainText
  const offset = textarea.cursorOffset
  const { prefix, start } = getWordPrefix(text, offset)
  if (prefix.length < 1) {
    hideCompletion()
    return
  }
  const words = extractBufferWords(text)
  const items = getCompletions(prefix, words)
  if (items.length === 0) {
    hideCompletion()
    return
  }
  completionItems = items
  completionIdx = 0
  completionPrefixStart = start
  showCompletion()
}

function applyCompletion() {
  if (!completionActive || completionItems.length === 0) return false
  const chosen = completionItems[completionIdx]
  if (!chosen) return false
  const text = textarea.plainText
  const offset = textarea.cursorOffset
  const { start } = getWordPrefix(text, offset)
  // delete prefix and insert chosen
  const before = text.slice(0, start)
  const after = text.slice(offset)
  const newText = before + chosen.label + after
  // use editBuffer
  textarea.setText(newText)
  const newOffset = start + chosen.label.length
  textarea.cursorOffset = newOffset
  hideCompletion()
  return true
}

// state
let mode: Mode = "normal"
let countStr = ""
let pendingOperator: string | null = null // d y c > <
let pendingG = false
let pendingD = false
let yank = ""
let message = ""
let messageIsError = false
let messageTimeout: any = null
let visualAnchorOffset: number | null = null
let commandBuf = ""
let searchBuf = ""
let lastSearch = ""
let dirty = false
let lastSavedText = ""
let searchHighlights: number[] = []
let isShuttingDown = false

function setMessage(msg: string, isError = false, timeout = 3000) {
  if (isShuttingDown) return
  message = msg
  messageIsError = isError
  if (messageTimeout) clearTimeout(messageTimeout)
  if (timeout > 0 && msg) {
    messageTimeout = setTimeout(() => {
      if (isShuttingDown) return
      message = ""
      safeRenderStatus()
    }, timeout)
  }
  safeRenderStatus()
}

function safeRenderStatus() {
  if (isShuttingDown) return
  try {
    renderStatus()
  } catch {}
}
function safeUpdateDirty() {
  if (isShuttingDown) return
  try {
    updateDirty()
  } catch {}
}

function getCount(): number {
  if (!countStr) return 1
  const n = parseInt(countStr, 10)
  return isNaN(n) || n <= 0 ? 1 : n
}
function clearCount() {
  countStr = ""
}

function isTextareaAlive(): boolean {
  try {
    // Accessing plainText after destroy throws; use guard
    const anyTa = textarea as any
    if (anyTa._destroyed || anyTa.editBuffer?._destroyed) return false
    return true
  } catch {
    return false
  }
}

function renderHeader() {
  if (isShuttingDown || !isTextareaAlive()) return
  const name = getDisplayName(filePath)
  let lineCount = 0
  try {
    lineCount = textarea.plainText.split("\n").length
  } catch {
    lineCount = 0
  }
  try {
    headerLeft.content = ` ${name}${dirty ? " [+]" : ""}`
    headerRight.content = `${resolveFiletype(filePath || "file.ts")}  ${lineCount} lines `
  } catch {}
}

function renderMode() {
  const labels: Record<Mode, { txt: string; bg: string; fg: string }> = {
    normal: { txt: " NORMAL ", bg: colors.info, fg: "#1a1b26" },
    insert: { txt: " INSERT ", bg: "#9ece6a", fg: "#1a1b26" },
    visual: { txt: " VISUAL ", bg: "#bb9af7", fg: "#1a1b26" },
    visual_line: { txt: " V-LINE ", bg: "#bb9af7", fg: "#1a1b26" },
    command: { txt: " COMMAND ", bg: "#e0af68", fg: "#1a1b26" },
    search: { txt: " SEARCH ", bg: "#e0af68", fg: "#1a1b26" },
  }
  const l = labels[mode]
  statusMode.content = l.txt
  statusMode.bg = l.bg as any
  statusMode.fg = l.fg as any
  // cursor style
  if (mode === "insert") {
    textarea.cursorStyle = { style: "line", blinking: true }
  } else if (mode === "visual" || mode === "visual_line") {
    textarea.cursorStyle = { style: "block", blinking: false }
  } else {
    textarea.cursorStyle = { style: "block", blinking: false }
  }
}

function renderCmdline() {
  if (mode === "command") {
    cmdText.content = ":" + commandBuf
    cmdText.fg = colors.fg as any
  } else if (mode === "search") {
    cmdText.content = "/" + searchBuf
    cmdText.fg = colors.fg as any
  } else if (message) {
    cmdText.content = message
    cmdText.fg = (messageIsError ? colors.error : colors.fgDark) as any
  } else {
    const hints: Record<Mode, string> = {
      normal: "h/j/k/l move  i insert  v visual  : cmd  / search  u undo  <C-r> redo  :w :q",
      insert: "Esc normal  Tab complete  <C-n>/<C-p> cycle  <C-w> del word",
      visual: "y yank  d delete  c change  Esc cancel  > indent  < outdent",
      visual_line: "y yank  d delete  c change  Esc cancel  > indent  < outdent",
      command: "",
      search: "",
    }
    cmdText.content = hints[mode] || ""
    cmdText.fg = colors.fgGutter as any
  }
}

function renderPos() {
  if (isShuttingDown || !isTextareaAlive()) return
  try {
    const c = textarea.logicalCursor as any // {row, col}
    const off = textarea.cursorOffset
    statusPos.content = `${(c.row ?? c.logicalRow ?? 0) + 1}:${(c.col ?? c.logicalCol ?? 0) + 1}  ${off} `
  } catch {}
}

function renderStatus() {
  if (isShuttingDown) return
  try {
    renderHeader()
    renderMode()
    renderCmdline()
    renderPos()
    const curPending = `${pendingOperator || ""}${countStr}${pendingG ? "g" : ""}${pendingD ? "d" : ""}`
    if (curPending && mode === "normal") {
      statusFile.content = ` ${getDisplayName(filePath)}  ${curPending} `
    } else {
      statusFile.content = ` ${getDisplayName(filePath)}${dirty ? " [+]" : ""} `
    }
  } catch {}
}

function updateDirty() {
  if (isShuttingDown || !isTextareaAlive()) return
  try {
    dirty = textarea.plainText !== lastSavedText
  } catch {}
}

function clearSearchHighlights() {
  textarea.clearAllHighlights()
  searchHighlights = []
}

function highlightSearch(query: string) {
  clearSearchHighlights()
  if (!query) return
  const text = textarea.plainText
  let idx = 0
  let count = 0
  while (count < 200) {
    const found = text.indexOf(query, idx)
    if (found === -1) break
    // add highlight
    // EditBuffer's addHighlightByCharRange needs styleId; we registered searchStyleId
    // Highlight is {start,end,styleId}
    try {
      textarea.addHighlightByCharRange({ start: found, end: found + query.length, styleId: searchStyleId })
      searchHighlights.push(found)
    } catch {}
    idx = found + query.length
    count++
  }
}

function setMode(newMode: Mode) {
  mode = newMode
  if (newMode !== "visual" && newMode !== "visual_line") {
    visualAnchorOffset = null
    textarea.clearSelection()
  }
  if (newMode !== "insert") hideCompletion()
  if (newMode !== "command") commandBuf = ""
  if (newMode !== "search") searchBuf = ""
  renderStatus()
}

function setVisualAnchor() {
  visualAnchorOffset = textarea.cursorOffset
  textarea.setSelection(visualAnchorOffset, visualAnchorOffset)
}

function updateVisualSelection() {
  if (visualAnchorOffset === null) return
  const cur = textarea.cursorOffset
  const start = Math.min(visualAnchorOffset, cur)
  let end = Math.max(visualAnchorOffset, cur)
  if (mode === "visual_line") {
    // expand to line boundaries
    const text = textarea.plainText
    // find line starts
    const startPos = textarea.editBuffer.offsetToPosition(start)
    const endPos = textarea.editBuffer.offsetToPosition(end)
    if (!startPos || !endPos) return
    const sOff = textarea.editBuffer.positionToOffset(startPos.row, 0)
    // end line inclusive to next line start -1 or end of file
    const lines = text.split("\n")
    let eLine = endPos.row
    let eOff: number
    if (eLine < lines.length - 1) {
      eOff = textarea.editBuffer.positionToOffset(eLine + 1, 0)
    } else {
      eOff = text.length
    }
    textarea.setSelection(sOff, eOff)
    return
  }
  textarea.setSelection(start, end)
}

function getLineCol(offset: number) {
  const pos = textarea.editBuffer.offsetToPosition(offset)
  return pos || { row: 0, col: 0 }
}

// motions via offset scanning
function offsetAt(row: number, col: number): number {
  return textarea.editBuffer.positionToOffset(row, col)
}

function moveToOffset(targetOffset: number, opts?: { select?: boolean }) {
  const clamped = Math.max(0, Math.min(textarea.plainText.length, targetOffset))
  textarea.cursorOffset = clamped
}

function currentOffset(): number {
  return textarea.cursorOffset
}
function currentPos() {
  const p = textarea.editBuffer.offsetToPosition(currentOffset())
  return p || { row: 0, col: 0 }
}

function findNextWordStart(offset: number): number {
  const text = textarea.plainText
  if (offset >= text.length) return text.length
  let i = offset
  // skip current word chars if inside word
  const isWord = (c: string) => /[A-Za-z0-9_]/.test(c)
  // if on word, skip to end of word + spaces
  if (isWord(text[i] || "")) {
    while (i < text.length && isWord(text[i]!)) i++
    while (i < text.length && /\s/.test(text[i]!)) {
      // skip newlines as separate? vim w skips newline differently, but okay
      if (text[i] === "\n") {
        // if we crossed a line, the word start may be next line
        i++
        while (i < text.length && text[i] === " " ) i++
        break
      }
      i++
      if (text[i] && !/\s/.test(text[i]!) ) break
    }
  } else {
    // skip non-word non-space (punct) as word?
    if (text[i] && !/\s/.test(text[i]!) && !isWord(text[i]!)) {
      i++
      while (i < text.length && /\s/.test(text[i]!)) i++
    } else {
      while (i < text.length && /\s/.test(text[i]!)) i++
    }
  }
  return Math.min(i, text.length)
}

function findPrevWordStart(offset: number): number {
  const text = textarea.plainText
  if (offset <= 0) return 0
  let i = offset - 1
  // skip spaces backward
  while (i >= 0 && /\s/.test(text[i]!)) i--
  if (i < 0) return 0
  const isWord = (c: string) => /[A-Za-z0-9_]/.test(c)
  if (isWord(text[i]!)) {
    while (i >= 0 && isWord(text[i]!)) i--
  } else if (text[i] && !/\s/.test(text[i]!)) {
    while (i >= 0 && text[i]! && !/\s/.test(text[i]!) && !isWord(text[i]!)) i--
  }
  return i + 1
}

function findWordEnd(offset: number): number {
  const text = textarea.plainText
  let i = offset
  const isWord = (c: string) => /[A-Za-z0-9_]/.test(c)
  // skip spaces first? vim e stays on current word end
  if (i < text.length && /\s/.test(text[i]!)) {
    while (i < text.length && /\s/.test(text[i]!)) i++
    if (i >= text.length) return text.length - 1
  }
  if (i < text.length && isWord(text[i]!)) {
    while (i < text.length && isWord(text[i]!)) i++
    return i - 1
  } else if (i < text.length) {
    while (i < text.length && text[i]! && !/\s/.test(text[i]!) && !isWord(text[i]!)) i++
    return i - 1
  }
  return i
}

function lineStartOffset(row: number): number {
  return offsetAt(row, 0)
}
function lineEndOffset(row: number): number {
  const text = textarea.plainText
  const lines = text.split("\n")
  if (row < 0) return 0
  if (row >= lines.length) return text.length
  const start = lineStartOffset(row)
  return start + lines[row]!.length
}

function applyMotion(motion: string, count: number): number {
  const cur = currentOffset()
  const text = textarea.plainText
  const pos = currentPos()
  let target = cur
  switch (motion) {
    case "h":
      for (let i = 0; i < count; i++) target = Math.max(0, target - 1)
      // avoid crossing line? allow
      break
    case "l":
      for (let i = 0; i < count; i++) target = Math.min(text.length, target + 1)
      break
    case "j":
      for (let i = 0; i < count; i++) {
        const p = getLineCol(target)
        const nextRow = Math.min(text.split("\n").length - 1, p.row + 1)
        const lineLen = text.split("\n")[nextRow]!.length
        const col = Math.min(p.col, lineLen)
        target = offsetAt(nextRow, col)
      }
      break
    case "k":
      for (let i = 0; i < count; i++) {
        const p = getLineCol(target)
        const prevRow = Math.max(0, p.row - 1)
        const lineLen = text.split("\n")[prevRow]!.length
        const col = Math.min(p.col, lineLen)
        target = offsetAt(prevRow, col)
      }
      break
    case "0":
      target = lineStartOffset(pos.row)
      break
    case "^": {
      const start = lineStartOffset(pos.row)
      const line = text.split("\n")[pos.row] || ""
      let col = 0
      while (col < line.length && line[col] === " ") col++
      target = start + col
      break
    }
    case "$": {
      // count-1 lines down then end, vim $ with count moves down
      let row = pos.row + count - 1
      row = Math.min(row, text.split("\n").length - 1)
      target = lineEndOffset(row)
      // in normal mode cursor on last char not beyond, but our buffer allows end; keep as is for now
      // if we want vim-like, target = lineEnd -1 when line non-empty and mode normal
      const line = text.split("\n")[row] || ""
      if (mode === "normal" && line.length > 0) {
        // ensure not beyond last char; offsetAt gives start+len which is after last char (like insert). For normal we clamp to len-1
        // But our textarea block cursor expects offset on char; allow len, but will normalize later
      }
      break
    }
    case "w":
      for (let i = 0; i < count; i++) target = findNextWordStart(target)
      break
    case "b":
      for (let i = 0; i < count; i++) target = findPrevWordStart(target)
      break
    case "e":
      for (let i = 0; i < count; i++) {
        // e moves to end of current or next word
        const tmp = findWordEnd(target + 1)
        // if target already at word end, need next
        if (tmp === target && count === 1) {
          target = findWordEnd(target + 1)
        } else {
          target = tmp
        }
        // adjust: findWordEnd expects offset at start; we passed target+1 edge case
        // simpler fallback: if we didn't move, try next
        if (target === cur && i === 0) {
          target = findWordEnd(cur + 1)
        }
      }
      // vim e with inclusive needs +1 for range, but motion target is inclusive char
      break
    case "gg":
      if (countStr) {
        const row = Math.max(0, Math.min(text.split("\n").length - 1, count - 1))
        target = lineStartOffset(row)
      } else {
        target = 0
      }
      break
    case "G": {
      const row = countStr ? Math.max(0, Math.min(text.split("\n").length - 1, count - 1)) : text.split("\n").length - 1
      target = lineStartOffset(row)
      break
    }
    case "goto_line":
      // already handled
      break
  }
  return target
}

function deleteRange(start: number, end: number) {
  const s = Math.min(start, end)
  const e = Math.max(start, end)
  if (s === e) return
  const text = textarea.plainText
  yank = text.slice(s, e)
  const newText = text.slice(0, s) + text.slice(e)
  textarea.setText(newText)
  textarea.cursorOffset = s
  updateDirty()
}

function deleteLineRange(startRow: number, endRow: number) {
  const text = textarea.plainText
  const lines = text.split("\n")
  const sRow = Math.max(0, Math.min(startRow, endRow))
  const eRow = Math.min(lines.length - 1, Math.max(startRow, endRow))
  const start = lineStartOffset(sRow)
  let end: number
  if (eRow < lines.length - 1) {
    end = lineStartOffset(eRow + 1)
  } else {
    // last line: include previous newline if exists
    end = text.length
    if (sRow > 0) {
      // delete newline before as well? vim dd on last line leaves empty
      const before = lineStartOffset(sRow) - 1
      if (before >= 0 && text[before] === "\n") {
        // keep logic simple: from start to end, but if start>0 include newline before
        // we'll just delete from start to end, and if result ends with newline removal we handle
      }
    }
  }
  const deleted = text.slice(start, end)
  yank = deleted
  const newText = text.slice(0, start) + text.slice(end)
  // ensure at least one line
  const finalText = newText === "" ? "" : newText.endsWith("\n") && sRow === lines.length - 1 && lines.length > 1 ? newText.slice(0, -1) : newText
  // Actually keep simple: if newText is "" => empty, else as is
  const toSet = newText === "" ? "" : newText
  // handle edge: if we deleted last line and newText empty, stay 0
  textarea.setText(toSet === "" ? "" : toSet)
  const newRow = Math.min(sRow, Math.max(0, (toSet || "").split("\n").length - 1))
  textarea.cursorOffset = lineStartOffset(newRow)
  updateDirty()
}

function yankRange(start: number, end: number) {
  const s = Math.min(start, end)
  const e = Math.max(start, end)
  yank = textarea.plainText.slice(s, e)
  setMessage(`yanked ${e - s} chars`)
}

function yankLineRange(sRow: number, eRow: number) {
  const s = Math.min(sRow, eRow)
  const e = Math.max(sRow, eRow)
  const lines = textarea.plainText.split("\n")
  const slice = lines.slice(s, e + 1).join("\n")
  yank = slice + (e < lines.length - 1 ? "\n" : "")
  setMessage(`${e - s + 1} lines yanked`)
}

function indentLines(sRow: number, eRow: number, dir: 1 | -1) {
  const lines = textarea.plainText.split("\n")
  const s = Math.min(sRow, eRow)
  const e = Math.max(sRow, eRow)
  for (let i = s; i <= e; i++) {
    if (dir === 1) {
      lines[i] = "  " + (lines[i] ?? "")
    } else {
      lines[i] = (lines[i] ?? "").replace(/^  /, "").replace(/^\t/, "")
    }
  }
  const curRow = currentPos().row
  textarea.setText(lines.join("\n"))
  textarea.cursorOffset = lineStartOffset(Math.min(curRow, lines.length - 1))
  updateDirty()
}

function execOperator(op: string, motion: string, countArg: number) {
  const cur = currentOffset()
  const pos = currentPos()
  if (motion === "d" && op === "d") {
    // dd
    const c = countArg
    deleteLineRange(pos.row, pos.row + c - 1)
    return
  }
  if (motion === "y" && op === "y") {
    const c = countArg
    yankLineRange(pos.row, pos.row + c - 1)
    return
  }
  if (motion === "c" && op === "c") {
    const c = countArg
    deleteLineRange(pos.row, pos.row + c - 1)
    // cc: after delete, insert new line content? keep empty line
    const lines = textarea.plainText.split("\n")
    if (lines.length === 0 || (lines.length === 1 && lines[0] === "")) {
      textarea.setText("")
      textarea.cursorOffset = 0
    } else {
      // we already deleted, ensure cursor at line start
    }
    setMode("insert")
    return
  }
  // general motions
  const target = applyMotion(motion, countArg)
  if (op === "d") {
    // for w, need exclusive? vim dw deletes to next word start. Our findNextWordStart is exclusive, so delete [cur, target)
    // for others inclusive/exclusive nuanced; simplify exclusive for w/b, inclusive for e/$
    let s = cur
    let e = target
    if (motion === "e" || motion === "$") {
      // inclusive: include char at target
      e = Math.min(textarea.plainText.length, target + 1)
      s = Math.min(s, e)
    }
    if (motion === "w" || motion === "b") {
      // exclusive already
    }
    // normalize direction
    if (e < s) { const t = s; s = e; e = t }
    if (s === e) return
    deleteRange(s, e)
  } else if (op === "y") {
    let s = cur
    let e = target
    if (motion === "e" || motion === "$") e = Math.min(textarea.plainText.length, target + 1)
    if (e < s) { const t = s; s = e; e = t }
    yankRange(s, e)
  } else if (op === "c") {
    let s = cur
    let e = target
    if (motion === "e" || motion === "$") e = Math.min(textarea.plainText.length, target + 1)
    if (e < s) { const t = s; s = e; e = t }
    deleteRange(s, e)
    setMode("insert")
  } else if (op === ">") {
    const startRow = pos.row
    const endPos = getLineCol(target)
    const endRow = motion === "j" || motion === "k" ? endPos.row : pos.row
    indentLines(startRow, endRow, 1)
  } else if (op === "<") {
    const startRow = pos.row
    const endPos = getLineCol(target)
    const endRow = motion === "j" || motion === "k" ? endPos.row : pos.row
    indentLines(startRow, endRow, -1)
  }
}

function handleNormalKey(key: any): boolean {
  const name = key.name as string
  const seq = key.sequence as string

  // count handling
  if (/^[0-9]$/.test(name) && !(countStr === "" && name === "0" && !pendingOperator && !pendingG && !pendingD)) {
    // if pending operator exists, still count? vim allows count before motion after operator, but we simplify: accumulate countStr for motion
    // Need separate operator count vs motion count: we store countStr and on operator we capture opCount
    countStr += name
    renderStatus()
    return true
  }

  // pending operator expects motion
  if (pendingOperator) {
    const op = pendingOperator
    const opCount = getCount()
    clearCount()
    // motions that can follow operator
    const motions = ["h", "j", "k", "l", "w", "b", "e", "$", "0", "^", "G"]
    if (name === "g" && !pendingG) {
      pendingG = true
      countStr = opCount > 1 ? String(opCount) : ""
      return true
    }
    if (pendingG && name === "g") {
      // operator + gg
      execOperator(op, "gg", opCount)
      pendingOperator = null
      pendingG = false
      clearCount()
      renderStatus()
      return true
    }
    if (pendingG) {
      pendingG = false
      // invalid
      pendingOperator = null
      clearCount()
      setMessage("invalid motion after g", true)
      return true
    }
    if (name === "d" && op === "d") { execOperator(op, "d", opCount); pendingOperator=null; clearCount(); renderStatus(); return true}
    if (name === "y" && op === "y") { execOperator(op, "y", opCount); pendingOperator=null; clearCount(); renderStatus(); return true}
    if (name === "c" && op === "c") { execOperator(op, "c", opCount); pendingOperator=null; clearCount(); renderStatus(); return true}
    if (motions.includes(name)) {
      execOperator(op, name, opCount * getCount() || opCount)
      pendingOperator = null
      clearCount()
      renderStatus()
      return true
    }
    if (name === "escape") {
      pendingOperator = null
      pendingG = false
      clearCount()
      renderStatus()
      return true
    }
    // if other key, cancel operator
    pendingOperator = null
    clearCount()
    setMessage("unknown motion", true)
    return true
  }

  // g handling
  if (pendingG) {
    pendingG = false
    if (name === "g") {
      const c = getCount()
      clearCount()
      const target = applyMotion("gg", c)
      moveToOffset(target)
      renderPos()
      renderStatus()
      return true
    }
    if (name === "0") { /* ignore */ }
    setMessage("unknown g motion", true)
    clearCount()
    return true
  }
  if (name === "g") {
    if (countStr) {
      // could be count for gg
      pendingG = true
      renderStatus()
      return true
    }
    pendingG = true
    renderStatus()
    return true
  }

  // dd handling with pendingD
  if (pendingD) {
    if (name === "d") {
      const c = getCount()
      clearCount()
      pendingD = false
      const pos = currentPos()
      deleteLineRange(pos.row, pos.row + c - 1)
      renderStatus()
      return true
    }
    // if pendingD and other motion, treat as operator d with motion name
    const c = getCount()
    clearCount()
    pendingD = false
    // treat as d{motion}
    pendingOperator = "d"
    // re-handle this key as motion for operator
    // we have opCount = c, countStr now empty, need to handle motion immediately
    // push back via recursion
    countStr = ""
    // simulate operator pending then handle motion
    // we already set pendingOperator, now we need to process this key as motion
    // call operator handler path
    const motions = ["h","j","k","l","w","b","e","$","0","^","G"]
    if (motions.includes(name) || name==="g") {
      // handle as pending operator case: need to re-enter handleNormalKey with pendingOperator set
      // simplify: directly exec
      if (name === "g") {
        pendingG = true
        return true
      }
      execOperator("d", name, c * (getCount() || 1))
      pendingOperator = null
      clearCount()
      renderStatus()
      return true
    }
    pendingOperator = null
    return true
  }

  const cnt = getCount()

  switch (name) {
    case "h":
    case "left":
      for(let i=0;i<cnt;i++) textarea.moveCursorLeft()
      clearCount(); renderPos(); renderStatus(); return true
    case "l":
    case "right":
      for(let i=0;i<cnt;i++) textarea.moveCursorRight()
      clearCount(); renderPos(); renderStatus(); return true
    case "j":
    case "down":
      for(let i=0;i<cnt;i++) textarea.moveCursorDown()
      clearCount(); renderPos(); renderStatus(); return true
    case "k":
    case "up":
      for(let i=0;i<cnt;i++) textarea.moveCursorUp()
      clearCount(); renderPos(); renderStatus(); return true
    case "w": {
      let t = currentOffset()
      for(let i=0;i<cnt;i++) t = findNextWordStart(t)
      moveToOffset(t); clearCount(); renderPos(); renderStatus(); return true
    }
    case "b": {
      let t = currentOffset()
      for(let i=0;i<cnt;i++) t = findPrevWordStart(t)
      moveToOffset(t); clearCount(); renderPos(); renderStatus(); return true
    }
    case "e": {
      let t = currentOffset()
      for(let i=0;i<cnt;i++) {
        const nxt = findWordEnd(t+1)
        t = nxt
        if (t < currentOffset()) t = findWordEnd(currentOffset()+1)
      }
      moveToOffset(t); clearCount(); renderPos(); renderStatus(); return true
    }
    case "0": {
      const pos = currentPos()
      moveToOffset(lineStartOffset(pos.row)); clearCount(); renderPos(); return true
    }
    case "4": // $ is shift+4 on some terminals sequence "$"
      // fallback
      break
    case "$": {
      const pos = currentPos()
      let row = pos.row + cnt -1
      row = Math.min(row, textarea.plainText.split("\n").length -1)
      moveToOffset(lineEndOffset(row)); clearCount(); renderPos(); return true
    }
    case "^": {
      const pos = currentPos()
      const start = lineStartOffset(pos.row)
      const line = textarea.plainText.split("\n")[pos.row] || ""
      let col=0; while(col<line.length && line[col]===" ") col++
      moveToOffset(start+col); clearCount(); renderPos(); return true
    }
  }

  // check sequence dollar via seq
  if (seq === "$") {
    const pos = currentPos()
    let row = pos.row + cnt -1
    row = Math.min(row, textarea.plainText.split("\n").length -1)
    moveToOffset(lineEndOffset(row)); clearCount(); renderPos(); return true
  }

  switch (seq) {
    case "G": {
      const target = applyMotion("G", cnt)
      moveToOffset(target); clearCount(); renderPos(); renderStatus(); return true
    }
  }

  // single letter commands
  switch (name) {
    case "x": {
      for(let i=0;i<cnt;i++) {
        const off = currentOffset()
        if (off < textarea.plainText.length) {
          // delete char at cursor
          const text = textarea.plainText
          const newText = text.slice(0, off) + text.slice(off+1)
          textarea.setText(newText)
          textarea.cursorOffset = off
        }
      }
      clearCount(); updateDirty(); renderStatus(); return true
    }
    case "d": {
      if (cnt>1) {
        // d with count pending, treat as d count? Actually vim "3d" waits for motion; simplify: mark pendingD with countStr
        pendingD = true
        // keep countStr for dd
        renderStatus()
        return true
      }
      pendingOperator = "d"
      renderStatus()
      return true
    }
    case "y": {
      if (cnt>1) { pendingOperator="y"; renderStatus(); return true}
      pendingOperator="y"; renderStatus(); return true
    }
    case "c": {
      pendingOperator="c"; renderStatus(); return true
    }
    case ">": {
      pendingOperator=">"; renderStatus(); return true
    }
    case "<": {
      pendingOperator="<"; renderStatus(); return true
    }
    case "p": {
      if (!yank) { setMessage("nothing to paste", true); clearCount(); return true}
      for(let i=0;i<cnt;i++) {
        const pos = currentPos()
        const lineEnd = lineEndOffset(pos.row)
        // if yank contains newline, paste below
        if (yank.includes("\n")) {
          const text = textarea.plainText
          const insertPos = lineEnd + (text[lineEnd] === "\n" ? 1 : 0)
          // Actually simpler: if yank ends with newline, paste after line
          // Use lineEnd +1 if not at end
          const before = text.slice(0, lineEnd + (lineEnd < text.length ? 1 : 0))
          const after = text.slice(lineEnd + (lineEnd < text.length ? 1 : 0))
          // Ensure yank ends without extra? keep as is
          const newText = before + yank + after
          textarea.setText(newText)
          textarea.cursorOffset = before.length
        } else {
          const off = currentOffset()
          const text = textarea.plainText
          const newOff = off + 1 // paste after cursor like vim
          const insertAt = Math.min(text.length, off + 1)
          const newText = text.slice(0, insertAt) + yank + text.slice(insertAt)
          textarea.setText(newText)
          textarea.cursorOffset = insertAt + yank.length -1
        }
      }
      clearCount(); updateDirty(); renderStatus(); return true
    }
    case "P": {
      if (!yank) { setMessage("nothing to paste", true); clearCount(); return true}
      for(let i=0;i<cnt;i++) {
        if (yank.includes("\n")) {
          const pos = currentPos()
          const start = lineStartOffset(pos.row)
          const text = textarea.plainText
          const newText = text.slice(0, start) + yank + text.slice(start)
          textarea.setText(newText)
          textarea.cursorOffset = start
        } else {
          const off = currentOffset()
          const text = textarea.plainText
          const newText = text.slice(0, off) + yank + text.slice(off)
          textarea.setText(newText)
          textarea.cursorOffset = off
        }
      }
      clearCount(); updateDirty(); renderStatus(); return true
    }
    case "u": {
      textarea.undo(); clearCount(); updateDirty(); renderStatus(); return true
    }
    case "r": {
      if (key.ctrl) {
        textarea.redo(); clearCount(); updateDirty(); renderStatus(); return true
      }
      return false
    }
    case "i": {
      clearCount(); setMode("insert"); return true
    }
    case "a": {
      const off = currentOffset()
      const text = textarea.plainText
      if (off < text.length) moveToOffset(off+1)
      clearCount(); setMode("insert"); return true
    }
    case "A": {
      const pos = currentPos()
      moveToOffset(lineEndOffset(pos.row)); clearCount(); setMode("insert"); return true
    }
    case "I": {
      const pos = currentPos()
      const line = textarea.plainText.split("\n")[pos.row] || ""
      let col=0; while(col<line.length && line[col]===" ") col++
      moveToOffset(lineStartOffset(pos.row)+col); clearCount(); setMode("insert"); return true
    }
    case "o": {
      const pos = currentPos()
      const lineEnd = lineEndOffset(pos.row)
      const text = textarea.plainText
      // insert newline after line
      const before = text.slice(0, lineEnd)
      const after = text.slice(lineEnd)
      // if lineEnd < text.length and text[lineEnd] === "\n", we are before newline; need to keep newline
      // Actually lineEnd is start+len, which is position of newline char or end. So before is up to lineEnd, after from lineEnd
      // For o, we want newline after current line: insert "\n" at lineEnd
      let newText: string
      let newOff: number
      if (lineEnd < text.length) {
        // lineEnd is at newline? need check: if text[lineEnd] === "\n", then before includes up to lineEnd, but we want after newline?
        // Simpler: insert at lineEnd + (at line with content? need to decide)
        // If text[lineEnd] === "\n", before is up to lineEnd (excluding newline? actually slice 0,lineEnd excludes newline). So after starts with "\n"
        // So inserting "\n" at lineEnd will create empty line between
        newText = before + "\n" + after
        newOff = before.length + 1
      } else {
        newText = before + "\n" + after
        newOff = before.length + 1
      }
      textarea.setText(newText)
      textarea.cursorOffset = newOff
      clearCount(); updateDirty(); setMode("insert"); return true
    }
    case "O": {
      const pos = currentPos()
      const start = lineStartOffset(pos.row)
      const text = textarea.plainText
      const newText = text.slice(0, start) + "\n" + text.slice(start)
      textarea.setText(newText)
      textarea.cursorOffset = start
      clearCount(); updateDirty(); setMode("insert"); return true
    }
    case "v": {
      clearCount(); setMode("visual"); setVisualAnchor(); return true
    }
    case "V": {
      clearCount(); setMode("visual_line"); setVisualAnchor(); return true
    }
    case "J": {
      // join lines
      for(let i=0;i<cnt;i++) {
        const pos = currentPos()
        const lines = textarea.plainText.split("\n")
        if (pos.row >= lines.length -1) break
        const row = pos.row
        const start = lineStartOffset(row)
        const nextStart = lineStartOffset(row+1)
        const lineLen = lines[row]!.length
        const nextLine = lines[row+1] ?? ""
        // remove newline and add space
        const off = start + lineLen
        const text = textarea.plainText
        const newText = text.slice(0, off) + " " + nextLine + text.slice(nextStart + nextLine.length + 1)
        // simpler via lines join
        lines[row] = lines[row]!.trimEnd() + " " + (nextLine.trimStart())
        lines.splice(row+1,1)
        textarea.setText(lines.join("\n"))
        textarea.cursorOffset = off
      }
      clearCount(); updateDirty(); renderStatus(); return true
    }
    case "semicolon":
    case ":":
      // command
      clearCount(); setMode("command"); commandBuf=""; renderStatus(); return true
    case "slash":
      // also check seq "/"
      break
  }
  if (seq === ":" ) { clearCount(); setMode("command"); return true}
  if (seq === "/" ) { clearCount(); setMode("search"); searchBuf=""; return true}
  if (name === "escape") {
    pendingOperator=null; pendingG=false; pendingD=false; clearCount(); clearSearchHighlights(); renderStatus(); return true
  }

  // ctrl combos
  if (key.ctrl) {
    if (name === "r") { textarea.redo(); clearCount(); updateDirty(); renderStatus(); return true}
    if (name === "d") { // half page down: move 10 lines
      const c = 10
      for(let i=0;i<c;i++) textarea.moveCursorDown()
      clearCount(); renderPos(); return true
    }
    if (name === "u") {
      for(let i=0;i<10;i++) textarea.moveCursorUp()
      clearCount(); renderPos(); return true
    }
  }

  // if we had count and no command matched, clear?
  if (countStr && /[a-z]/.test(name)) {
    clearCount()
  }
  return false
}

function handleVisualKey(key: any): boolean {
  const name = key.name as string
  if (name === "escape") { setMode("normal"); return true}
  switch (name) {
    case "h":
    case "left": textarea.moveCursorLeft({select:false}); updateVisualSelection(); renderPos(); return true
    case "j":
    case "down": textarea.moveCursorDown({select:false}); updateVisualSelection(); renderPos(); return true
    case "k":
    case "up": textarea.moveCursorUp({select:false}); updateVisualSelection(); renderPos(); return true
    case "l":
    case "right": textarea.moveCursorRight({select:false}); updateVisualSelection(); renderPos(); return true
    case "w": { let t=currentOffset(); t=findNextWordStart(t); moveToOffset(t); updateVisualSelection(); return true}
    case "b": { let t=currentOffset(); t=findPrevWordStart(t); moveToOffset(t); updateVisualSelection(); return true}
    case "e": { let t=findWordEnd(currentOffset()+1); moveToOffset(t); updateVisualSelection(); return true}
    case "0": { const p=currentPos(); moveToOffset(lineStartOffset(p.row)); updateVisualSelection(); return true}
    case "$": { const p=currentPos(); moveToOffset(lineEndOffset(p.row)); updateVisualSelection(); return true}
    case "y": {
      const sel = textarea.getSelection()
      if (sel) {
        yankRange(sel.start, sel.end)
      } else if (visualAnchorOffset!==null) {
        const cur=currentOffset()
        yankRange(visualAnchorOffset, cur)
      }
      setMode("normal"); return true
    }
    case "d":
    case "x": {
      const sel = textarea.getSelection()
      if (sel) {
        deleteRange(sel.start, sel.end)
      } else if (visualAnchorOffset!==null) {
        const cur=currentOffset()
        deleteRange(visualAnchorOffset, cur)
      }
      setMode("normal"); updateDirty(); return true
    }
    case "c": {
      const sel = textarea.getSelection()
      if (sel) deleteRange(sel.start, sel.end)
      else if (visualAnchorOffset!==null) deleteRange(visualAnchorOffset, currentOffset())
      setMode("insert"); updateDirty(); return true
    }
    case "greater":
    case ".": {
      // need shift+>
      break
    }
  }
  const seq = key.sequence as string
  if (seq === ">" || key.shift && name==="period") {
    // indent
    if (visualAnchorOffset!==null) {
      const sPos=getLineCol(visualAnchorOffset)
      const ePos=currentPos()
      indentLines(sPos.row, ePos.row, 1)
      setMode("normal")
    }
    return true
  }
  if (seq === "<") {
    if (visualAnchorOffset!==null) {
      const sPos=getLineCol(visualAnchorOffset)
      const ePos=currentPos()
      indentLines(sPos.row, ePos.row, -1)
      setMode("normal")
    }
    return true
  }
  if (seq === "$") { const p=currentPos(); moveToOffset(lineEndOffset(p.row)); updateVisualSelection(); return true}
  return false
}

async function execCommand(cmd: string) {
  const trimmed = cmd.trim()
  if (trimmed === "w" || trimmed === "write") {
    if (!filePath) {
      setMessage("no file name: use :w <path>", true)
      return
    }
    const ok = await writeFileSafe(filePath, textarea.plainText)
    if (ok) {
      lastSavedText = textarea.plainText
      updateDirty()
      setMessage(`"${filePath}" ${textarea.plainText.split("\n").length}L written`)
    } else {
      setMessage("write failed", true)
    }
    return
  }
  if (trimmed.startsWith("w ")) {
    const p = trimmed.slice(2).trim()
    const resolved = resolve(p)
    const ok = await writeFileSafe(resolved, textarea.plainText)
    if (ok) {
      filePath = resolved
      lastSavedText = textarea.plainText
      updateDirty()
      setMessage(`"${filePath}" written`)
      // update filetype
      textarea.syntaxStyle = syntaxStyle
    } else setMessage("write failed", true)
    return
  }
  if (trimmed === "q" || trimmed === "quit") {
    if (dirty) { setMessage("No write since last change (add ! to override)", true); return}
    doDestroy()
    return
  }
  if (trimmed === "q!" || trimmed === "quit!") {
    doDestroy(); return
  }
  if (trimmed === "wq" || trimmed === "x") {
    if (filePath) await writeFileSafe(filePath, textarea.plainText)
    doDestroy(); return
  }
  if (trimmed.startsWith("e ")) {
    const p = trimmed.slice(2).trim()
    const resolved = resolve(p)
    const { text, exists } = await readFileSafe(resolved)
    if (!exists) {
      setMessage(`"${resolved}" [New File]`)
    } else {
      setMessage(`"${resolved}" ${text.split("\n").length}L`)
    }
    filePath = resolved
    textarea.setText(text)
    lastSavedText = text
    updateDirty()
    textarea.cursorOffset = 0
    return
  }
  if (trimmed === "e" || trimmed === "edit") {
    setMessage("use :e <path>", true); return
  }
  if (trimmed === "noh" || trimmed === "nohlsearch") {
    clearSearchHighlights(); setMessage("search highlight cleared"); return
  }
  if (/^\d+$/.test(trimmed)) {
    const n = parseInt(trimmed,10)
    const row = Math.max(0, Math.min(textarea.plainText.split("\n").length-1, n-1))
    textarea.cursorOffset = lineStartOffset(row)
    setMessage("")
    return
  }
  setMessage(`Not an editor command: ${trimmed}`, true)
}

function handleInsertKey(key: any): boolean {
  const name = key.name
  const seq = key.sequence

  if (key.ctrl && name === "w") {
    // delete word backward
    const off = currentOffset()
    const text = textarea.plainText
    // find word start
    let s = off -1
    while (s>=0 && text[s]===" ") s--
    while (s>=0 && /[A-Za-z0-9_]/.test(text[s]!)) s--
    const start = s+1
    if (start < off) {
      const newText = text.slice(0, start) + text.slice(off)
      textarea.setText(newText)
      textarea.cursorOffset = start
      updateDirty()
      hideCompletion()
    }
    return true
  }
  if (key.ctrl && name === "n") {
    if (!completionActive) updateCompletionFromBuffer()
    else {
      completionIdx = (completionIdx + 1) % completionItems.length
      showCompletion()
    }
    return true
  }
  if (key.ctrl && name === "p") {
    if (!completionActive) updateCompletionFromBuffer()
    else {
      completionIdx = (completionIdx -1 + completionItems.length) % completionItems.length
      showCompletion()
    }
    return true
  }
  if (name === "escape") {
    hideCompletion()
    // move left one if beyond line
    const off = currentOffset()
    if (off>0) {
      // stay but vim would move left; we keep
      // move left if not at line start?
      const pos=currentPos()
      if (pos.col>0) textarea.moveCursorLeft()
    }
    setMode("normal")
    return true
  }
  if (name === "tab") {
    if (completionActive) {
      applyCompletion()
      return true
    }
    // insert 2 spaces
    textarea.insertText("  ")
    updateDirty()
    updateCompletionFromBuffer()
    renderPos()
    return true
  }
  if (name === "enter" || name === "return") {
    if (completionActive) {
      applyCompletion()
      return true
    }
    textarea.newLine()
    // auto indent: copy indent from previous line
    const pos = currentPos()
    // newLine already moved to new line, previous line is pos.row-1
    const prevRow = pos.row -1
    if (prevRow>=0) {
      const lines = textarea.plainText.split("\n")
      const prevLine = lines[prevRow] || ""
      const indent = prevLine.match(/^ */)?.[0] || ""
      if (indent) {
        textarea.insertText(indent)
      }
    }
    updateDirty()
    hideCompletion()
    renderPos()
    return true
  }
  if (name === "backspace") {
    if (completionActive) {
      textarea.deleteCharBackward()
      updateDirty()
      // after delete, update completion or hide
      const { prefix } = getWordPrefix(textarea.plainText, textarea.cursorOffset)
      if (prefix.length===0) hideCompletion()
      else {
        const words = extractBufferWords(textarea.plainText)
        const items = getCompletions(prefix, words)
        if (items.length===0) hideCompletion()
        else { completionItems=items; completionIdx=0; showCompletion()}
      }
      renderPos()
      return true
    }
    textarea.deleteCharBackward()
    updateDirty()
    renderPos()
    return true
  }
  if (name === "delete") {
    textarea.deleteChar()
    updateDirty()
    renderPos()
    return true
  }
  // printable
  if (seq && seq.length===1 && !key.ctrl && !key.meta) {
    textarea.insertText(seq)
    updateDirty()
    updateCompletionFromBuffer()
    renderPos()
    return true
  }
  if (key.ctrl && name==="space") {
    updateCompletionFromBuffer()
    if (!completionActive) {
      const { prefix } = getWordPrefix(textarea.plainText, textarea.cursorOffset)
      const words = extractBufferWords(textarea.plainText)
      const items = getCompletions(prefix || "a", words)
      if (items.length>0) { completionItems=items; completionIdx=0; showCompletion()}
    }
    return true
  }
  return false
}

function handleCommandKey(key: any): boolean {
  const name = key.name
  const seq = key.sequence
  if (name === "escape") { setMode("normal"); return true}
  if (name === "enter" || name==="return") {
    const cmd = commandBuf
    setMode("normal")
    execCommand(cmd)
    return true
  }
  if (name === "backspace") {
    if (commandBuf.length===0) { setMode("normal"); return true}
    commandBuf = commandBuf.slice(0,-1)
    renderCmdline()
    return true
  }
  if (seq && seq.length===1 && !key.ctrl) {
    commandBuf += seq
    renderCmdline()
    return true
  }
  return true
}

function handleSearchKey(key: any): boolean {
  const name = key.name
  const seq = key.sequence
  if (name==="escape") { setMode("normal"); clearSearchHighlights(); return true}
  if (name==="enter" || name==="return") {
    const q = searchBuf
    lastSearch = q
    if (q) {
      highlightSearch(q)
      // jump to next
      const text = textarea.plainText
      const cur = currentOffset()+1
      let idx = text.indexOf(q, cur)
      if (idx===-1) idx = text.indexOf(q, 0)
      if (idx!==-1) textarea.cursorOffset = idx
    }
    setMode("normal")
    renderPos()
    return true
  }
  if (name==="backspace") {
    if (searchBuf.length===0) { setMode("normal"); return true}
    searchBuf = searchBuf.slice(0,-1)
    renderCmdline()
    // live highlight
    if (searchBuf) highlightSearch(searchBuf)
    else clearSearchHighlights()
    return true
  }
  if (seq && seq.length===1 && !key.ctrl) {
    searchBuf += seq
    renderCmdline()
    if (searchBuf) highlightSearch(searchBuf)
    return true
  }
  return true
}

function doDestroy() {
  if (isShuttingDown) return
  isShuttingDown = true
  if (messageTimeout) clearTimeout(messageTimeout)
  try { hideCompletion() } catch {}
  try { renderer.destroy() } catch {}
}
renderer.on("destroy", () => {
  isShuttingDown = true
  if (messageTimeout) clearTimeout(messageTimeout)
})

// global key handler - must be before textarea default
renderer.keyInput.on("keypress", (key: any) => {
  if (isShuttingDown) return
  try {
    // global quit ctrl+c
    if (key.ctrl && key.name==="c") {
      if (mode==="insert" || mode==="command" || mode==="search") {
        // in insert ctrl-c is escape to normal
        if (mode==="insert") { setMode("normal"); return}
        if (mode==="command"||mode==="search") { setMode("normal"); return}
      }
      // if dirty prompt?
      if (dirty) { setMessage("No write since last change (add ! to override) Use :q! to force quit", true)}
      else doDestroy()
      return
    }
    if (key.ctrl && key.name==="q") { doDestroy(); return}

    // route by mode
    let handled = false
    if (mode==="normal") handled = handleNormalKey(key)
    else if (mode==="visual" || mode==="visual_line") handled = handleVisualKey(key)
    else if (mode==="insert") handled = handleInsertKey(key)
    else if (mode==="command") handled = handleCommandKey(key)
    else if (mode==="search") handled = handleSearchKey(key)

    if (handled) {
      safeUpdateDirty()
      safeRenderStatus()
      // special n/N for search
      return
    }

    // n/N handling in normal if not handled
    if (mode==="normal" && (key.name==="n" || key.name==="N")) {
      if (!lastSearch) { setMessage("no previous search", true); return}
      const text = textarea.plainText
      const cur = currentOffset()
      if (key.name==="n") {
        let idx = text.indexOf(lastSearch, cur+1)
        if (idx===-1) idx = text.indexOf(lastSearch, 0)
        if (idx!==-1) textarea.cursorOffset = idx
      } else {
        let idx = text.lastIndexOf(lastSearch, cur-1)
        if (idx===-1) idx = text.lastIndexOf(lastSearch)
        if (idx!==-1) textarea.cursorOffset = idx
      }
      renderPos()
      return
    }

    safeRenderStatus()
  } catch (err) {
    // swallow errors after destroy to avoid KeyHandler crash on exit
    if (isShuttingDown) return
    console.error(err)
  }
})

// mouse not needed

// build tree
root.add(header)
root.add(main)
root.add(statusline)
root.add(cmdline)
renderer.root.add(root)
renderer.root.add(completionBox)

// focus
 textarea.focus()

// load file
if (filePath) {
  const { text, exists } = await readFileSafe(filePath)
  textarea.setText(text)
  lastSavedText = text
  textarea.cursorOffset = 0
  if (!exists) {
    setMessage(`"${filePath}" [New File]`, false, 2000)
  } else {
    // ensure syntax
    setMessage(`"${filePath}" ${text.split("\n").length}L ${text.length}B`)
  }
} else {
  const sample = `// clone-nvim — quick edit TypeScript\n// :w to save, :q to quit, :wq to save & quit\n// motions: h/j/k/l w/b e 0 $ gg G  x dd yy p u <C-r>\n// insert: i a A o O  visual: v V  search: /  next: n N\n\nimport { useState, useEffect } from "react"\n\ntype User = {\n  id: string\n  name: string\n  email: string\n}\n\nexport function useUser(id: string) {\n  const [user, setUser] = useState<User | null>(null)\n\n  useEffect(() => {\n    fetch(\`/api/users/\${id}\`)\n      .then(r => r.json())\n      .then(setUser)\n  }, [id])\n\n  return user\n}\n`
  textarea.setText(sample)
  lastSavedText = ""
  updateDirty()
}

renderStatus()

// resize handler
renderer.on("resize", () => {
  safeRenderStatus()
})

// keep cursor visible — guarded against post-destroy calls
textarea.onCursorChange = () => { if (!isShuttingDown) try { renderPos() } catch {} }
textarea.onContentChange = () => { if (!isShuttingDown) try { updateDirty(); renderHeader(); renderPos() } catch {} }

// initial render
renderer.requestRender()

console.log("clone-nvim ready: " + (filePath || "[scratch]"))
