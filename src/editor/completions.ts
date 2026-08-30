export interface CompletionItem {
  label: string
  kind: string
  detail?: string
  insertText?: string
}

const tsKeywords: CompletionItem[] = [
  { label: "const", kind: "keyword" },
  { label: "let", kind: "keyword" },
  { label: "var", kind: "keyword" },
  { label: "function", kind: "keyword" },
  { label: "async", kind: "keyword" },
  { label: "await", kind: "keyword" },
  { label: "return", kind: "keyword" },
  { label: "if", kind: "keyword" },
  { label: "else", kind: "keyword" },
  { label: "for", kind: "keyword" },
  { label: "while", kind: "keyword" },
  { label: "switch", kind: "keyword" },
  { label: "case", kind: "keyword" },
  { label: "break", kind: "keyword" },
  { label: "continue", kind: "keyword" },
  { label: "class", kind: "keyword" },
  { label: "extends", kind: "keyword" },
  { label: "implements", kind: "keyword" },
  { label: "interface", kind: "keyword" },
  { label: "type", kind: "keyword" },
  { label: "enum", kind: "keyword" },
  { label: "import", kind: "keyword" },
  { label: "export", kind: "keyword" },
  { label: "from", kind: "keyword" },
  { label: "as", kind: "keyword" },
  { label: "default", kind: "keyword" },
  { label: "try", kind: "keyword" },
  { label: "catch", kind: "keyword" },
  { label: "finally", kind: "keyword" },
  { label: "throw", kind: "keyword" },
  { label: "new", kind: "keyword" },
  { label: "this", kind: "keyword" },
  { label: "super", kind: "keyword" },
  { label: "extends", kind: "keyword" },
  { label: "typeof", kind: "keyword" },
  { label: "instanceof", kind: "keyword" },
  { label: "in", kind: "keyword" },
  { label: "of", kind: "keyword" },
  { label: "keyof", kind: "keyword" },
  { label: "readonly", kind: "keyword" },
  { label: "private", kind: "keyword" },
  { label: "public", kind: "keyword" },
  { label: "protected", kind: "keyword" },
  { label: "static", kind: "keyword" },
  { label: "get", kind: "keyword" },
  { label: "set", kind: "keyword" },
  { label: "yield", kind: "keyword" },
  { label: "true", kind: "constant" },
  { label: "false", kind: "constant" },
  { label: "null", kind: "constant" },
  { label: "undefined", kind: "constant" },
]

const tsTypes: CompletionItem[] = [
  { label: "string", kind: "type" },
  { label: "number", kind: "type" },
  { label: "boolean", kind: "type" },
  { label: "void", kind: "type" },
  { label: "unknown", kind: "type" },
  { label: "any", kind: "type" },
  { label: "never", kind: "type" },
  { label: "object", kind: "type" },
  { label: "Record", kind: "type", detail: "Record<K,T>" },
  { label: "Pick", kind: "type" },
  { label: "Omit", kind: "type" },
  { label: "Partial", kind: "type" },
  { label: "Required", kind: "type" },
  { label: "ReturnType", kind: "type" },
  { label: "Promise", kind: "type" },
  { label: "Array", kind: "type" },
  { label: "Map", kind: "type" },
  { label: "Set", kind: "type" },
  { label: "Date", kind: "type" },
  { label: "Error", kind: "type" },
]

const reactItems: CompletionItem[] = [
  { label: "useState", kind: "function", detail: "React.useState" },
  { label: "useEffect", kind: "function", detail: "React.useEffect" },
  { label: "useRef", kind: "function" },
  { label: "useMemo", kind: "function" },
  { label: "useCallback", kind: "function" },
  { label: "useContext", kind: "function" },
  { label: "useReducer", kind: "function" },
  { label: "useLayoutEffect", kind: "function" },
  { label: "useId", kind: "function" },
  { label: "useImperativeHandle", kind: "function" },
  { label: "createContext", kind: "function" },
  { label: "memo", kind: "function" },
  { label: "forwardRef", kind: "function" },
  { label: "lazy", kind: "function" },
  { label: "Suspense", kind: "component" },
  { label: "Fragment", kind: "component" },
  { label: "createElement", kind: "function" },
  { label: "FC", kind: "type", detail: "React.FC" },
  { label: "ReactNode", kind: "type" },
  { label: "ComponentProps", kind: "type" },
  { label: "useRouter", kind: "function", detail: "next/navigation" },
  { label: "useParams", kind: "function" },
  { label: "useSearchParams", kind: "function" },
  { label: "usePathname", kind: "function" },
  { label: "Link", kind: "component", detail: "next/link" },
  { label: "Image", kind: "component", detail: "next/image" },
  { label: "GetServerSideProps", kind: "type" },
  { label: "GetStaticProps", kind: "type" },
  { label: "NextPage", kind: "type" },
  { label: "NextApiRequest", kind: "type" },
  { label: "NextApiResponse", kind: "type" },
]

const builtinItems: CompletionItem[] = [
  { label: "console.log", kind: "function" },
  { label: "console.error", kind: "function" },
  { label: "console.warn", kind: "function" },
  { label: "console.table", kind: "function" },
  { label: "setTimeout", kind: "function" },
  { label: "setInterval", kind: "function" },
  { label: "clearTimeout", kind: "function" },
  { label: "fetch", kind: "function" },
  { label: "JSON.stringify", kind: "function" },
  { label: "JSON.parse", kind: "function" },
  { label: "Object.keys", kind: "function" },
  { label: "Object.values", kind: "function" },
  { label: "Object.entries", kind: "function" },
  { label: "Array.isArray", kind: "function" },
  { label: "Array.from", kind: "function" },
  { label: "Promise.all", kind: "function" },
  { label: "Promise.resolve", kind: "function" },
  { label: "Math.floor", kind: "function" },
  { label: "Math.random", kind: "function" },
]

const allStatic: CompletionItem[] = [...tsKeywords, ...tsTypes, ...reactItems, ...builtinItems]

export function getCompletions(prefix: string, bufferWords: string[]): CompletionItem[] {
  if (!prefix || prefix.length === 0) return []
  const lower = prefix.toLowerCase()
  const seen = new Set<string>()
  const results: CompletionItem[] = []

  // buffer words first, deduped
  for (const w of bufferWords) {
    if (w.toLowerCase().startsWith(lower) && w.length > prefix.length && !seen.has(w)) {
      seen.add(w)
      results.push({ label: w, kind: "word" })
      if (results.length >= 5) break
    }
  }

  for (const item of allStatic) {
    if (item.label.toLowerCase().startsWith(lower) && !seen.has(item.label)) {
      seen.add(item.label)
      results.push(item)
      if (results.length >= 12) break
    }
  }

  // also match contains
  if (results.length < 8) {
    for (const item of allStatic) {
      if (!seen.has(item.label) && item.label.toLowerCase().includes(lower)) {
        seen.add(item.label)
        results.push(item)
        if (results.length >= 12) break
      }
    }
  }

  return results.slice(0, 12)
}

export function extractBufferWords(text: string): string[] {
  const words = text.match(/\b[A-Za-z_][A-Za-z0-9_]{2,}\b/g) || []
  // dedup preserve order, most frequent last but we want distinct recent-ish; just uniq
  const uniq: string[] = []
  const set = new Set<string>()
  for (let i = words.length - 1; i >= 0; i--) {
    const w = words[i]!
    if (!set.has(w)) {
      set.add(w)
      uniq.push(w)
    }
    if (uniq.length >= 300) break
  }
  return uniq.reverse()
}

export function getWordPrefix(text: string, cursorOffset: number): { prefix: string; start: number } {
  if (cursorOffset <= 0) return { prefix: "", start: 0 }
  let start = cursorOffset - 1
  while (start >= 0 && /[A-Za-z0-9_$.]/.test(text[start]!)) start--
  start++
  // for dot notation, take after last dot
  const raw = text.slice(start, cursorOffset)
  const dotIdx = raw.lastIndexOf(".")
  if (dotIdx !== -1) {
    const after = raw.slice(dotIdx + 1)
    return { prefix: after, start: start + dotIdx + 1 }
  }
  return { prefix: raw, start }
}
