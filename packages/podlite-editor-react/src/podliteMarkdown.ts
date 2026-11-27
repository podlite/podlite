import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree, LanguageDescription, LanguageSupport, ParseContext, syntaxTree } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { styleTags, tags as t } from '@lezer/highlight'
import { parseMixed } from '@lezer/common'
import type { Parser, SyntaxNode } from '@lezer/common'
import { parser as mdParser } from '@lezer/markdown'
import { isVerbatimBlock } from '@podlite/schema'
import { isStandardName, nodeForName } from './blockNameClass'
import { selectorLanguage } from './selectorLanguage'
import { RangeSetBuilder, type EditorState, type Extension } from '@codemirror/state'
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

const directiveRe = /^=([A-Za-z][\w-]*)(.*)$/
// a directive may go on over the next lines, each opened by a bare `=`
const continuationRe = /^=(\s.*)$/
const nameRe = /^(\s+)([A-Za-z][\w-]*)/

// `=Markdown` with a capital letter is the old spelling, still met in documents
const isMarkdownName = (name: string): boolean => /^markdown$/i.test(name)

const TAKES_A_NAME = new Set(['begin', 'end', 'for', 'config'])
// the directives whose marker line carries settings; on every other one what
// follows the keyword is content, and `C<…>` there is a markup code, not a value
const TAKES_SETTINGS = new Set(['begin', 'for', 'config', 'alias', 'set', 'boundary'])

// a value keeps its own delimiters; the norm has no square brackets since 2026-08
const attrRe = /:!?[\w-]+|<[^>]*>|\([^)]*\)|\{[^}]*\}|'[^']*'|"[^"]*"|｢[^｣]*｣/g

// every markup code the grammar accepts, coloured by what it turns into when
// the document is rendered: K and T are typed text like C, R names a stand-in
// value, H and J stand above and below the line, N and X leave a mark for the
// reader rather than text
const CODE_TAGS: Record<string, any> = {
  A: t.variableName,
  B: t.strong,
  C: t.monospace,
  D: t.definition(t.variableName),
  E: t.escape,
  F: t.literal,
  G: t.comment,
  H: t.annotation,
  I: t.emphasis,
  J: t.annotation,
  K: t.monospace,
  L: t.link,
  N: t.meta,
  O: t.strikethrough,
  R: t.variableName,
  S: t.content,
  T: t.monospace,
  U: t.labelName,
  V: t.content,
  W: t.link,
  X: t.meta,
  Z: t.comment,
}
const CODE_LETTERS = Object.keys(CODE_TAGS)

const codeNodeNames = CODE_LETTERS.map(c => `PodCode${c}`)

// a heading is sized by its level; it also carries t.heading for the colour and
// weight the level tags leave out — the same pair a markdown heading is given
const HEAD_TAGS: Record<string, any> = {
  PodHead1: [t.heading1, t.heading],
  PodHead2: [t.heading2, t.heading],
  PodHead3: [t.heading3, t.heading],
  PodHead4: [t.heading4, t.heading],
  PodHead5: [t.heading5, t.heading],
  PodHead6: [t.heading6, t.heading],
}
const headNodeNames = Object.keys(HEAD_TAGS)

// the markdown parser gives a heading its level tag alone, which the theme sizes
// but leaves in body colour and weight; pairing it the way a podlite heading is
// paired makes a heading read the same in both languages
const MD_HEAD_TAGS: Record<string, any> = {
  'ATXHeading1/... SetextHeading1/...': [t.heading1, t.heading],
  'ATXHeading2/... SetextHeading2/...': [t.heading2, t.heading],
  'ATXHeading3/...': [t.heading3, t.heading],
  'ATXHeading4/...': [t.heading4, t.heading],
  'ATXHeading5/...': [t.heading5, t.heading],
  'ATXHeading6/...': [t.heading6, t.heading],
}

// a .md file is read by the stock markdown language, which never sees the podlite
// extension; the same pairing is exported so a heading reads alike in both
export const markdownHeadingStyle = { props: [styleTags(MD_HEAD_TAGS)] }

const closingFor = (open: string): string => (open === '«' ? '»' : '>'.repeat(open.length))

const openerAt = (src: string, at: number): string | null => {
  if (!CODE_TAGS[src[at]]) return null
  if (src[at + 1] === '«') return '«'
  let open = ''
  let i = at + 1
  while (src[i] === '<') {
    open += '<'
    i++
  }
  return open || null
}

// a code ends at its matching bracket, so nested codes of the same width count
const matchingEnd = (src: string, bodyFrom: number, open: string): number => {
  const close = closingFor(open)
  let depth = 1
  let i = bodyFrom
  while (i < src.length) {
    const nested = openerAt(src, i)
    if (nested === open) {
      depth++
      i += 1 + open.length
      continue
    }
    if (src.startsWith(close, i)) {
      depth--
      if (!depth) return i
      i += close.length
      continue
    }
    i++
  }
  return -1
}

// L and W carry two parts: what the reader sees and where it points
const SPLIT_CODES = new Set(['L', 'W'])

// reads the codes standing between two places in the text
const readCodesIn = (cx: any, src: string, from: number, to: number, offset: number): any[] => {
  const found = []
  for (let i = from; i < to; ) {
    const inner = readCode(cx, src, i, offset)
    if (inner) {
      found.push(inner)
      i = inner.to - offset
    } else i++
  }
  return found
}

// reads one code at `at`; the body is scanned again so nested codes become children
const readCode = (cx: any, src: string, at: number, offset: number): any => {
  const open = openerAt(src, at)
  if (!open) return null
  const letter = src[at]
  const bodyFrom = at + 1 + open.length
  const end = matchingEnd(src, bodyFrom, open)
  if (end === -1) return null
  const children = [cx.elt('PodCodeMark', offset + at, offset + bodyFrom)]
  const bar = SPLIT_CODES.has(letter) ? topLevelBar(src, bodyFrom, end, open) : -1
  if (bar === -1) {
    children.push(...readCodesIn(cx, src, bodyFrom, end, offset))
  } else {
    children.push(...readCodesIn(cx, src, bodyFrom, bar, offset))
    children.push(cx.elt('PodCodeMark', offset + bar, offset + bar + 1))
    children.push(cx.elt('PodCodeTarget', offset + bar + 1, offset + end, readCodesIn(cx, src, bar + 1, end, offset)))
  }
  children.push(cx.elt('PodCodeMark', offset + end, offset + end + closingFor(open).length))
  return cx.elt(`PodCode${letter}`, offset + at, offset + end + closingFor(open).length, children)
}

// the bar that splits the body, the one outside any code nested in it
const topLevelBar = (src: string, from: number, to: number, open: string): number => {
  for (let i = from; i < to; ) {
    const nested = openerAt(src, i)
    if (nested) {
      const end = matchingEnd(src, i + 1 + nested.length, nested)
      if (end !== -1) {
        i = end + closingFor(nested).length
        continue
      }
    }
    if (src[i] === '|') return i
    i++
  }
  return -1
}

// the tag each kind of name is coloured by; a check compares the colours these
// reach, because two of them once reached the same one
export const ROLE_TAGS = {
  keyword: t.keyword,
  blockName: t.operator,
  semanticBlock: t.macroName,
  customBlock: t.tagName,
  unknownBlock: t.variableName,
  attrName: t.attributeName,
  attrValue: t.string,
}

export const podliteMarkdownExtension: any = {
  defineNodes: [
    { name: 'PodDirective', block: true },
    {
      name: 'PodMarkdownBody',
      block: true,
      // 1 — the body of a delimited block, it runs up to its closing marker;
      // 0 — the body of an abbreviated one, it runs to a blank line or the next directive
      composite: (_cx: any, line: any, value: number) =>
        value ? !/^\s*=end\s+markdown\b/i.test(line.text) : !!line.text.trim() && !/^\s*=/.test(line.text),
    },
    { name: 'PodKeyword' },
    { name: 'PodBlockName' },
    { name: 'PodSemanticBlock' },
    { name: 'PodCustomBlock' },
    { name: 'PodUnknownBlock' },
    { name: 'PodAttrName' },
    { name: 'PodAttrValue' },
    { name: 'PodVerbatim' },
    { name: 'PodCodeBody' },
    { name: 'PodCodeMark' },
    { name: 'PodCodeTarget' },
    ...codeNodeNames.map(name => ({ name })),
    ...headNodeNames.map(name => ({ name })),
  ],
  props: [
    styleTags({
      // the same tags the stream highlighter gave these, so colours stay put
      PodKeyword: t.keyword,
      PodBlockName: t.operator,
      PodSemanticBlock: t.macroName,
      PodCustomBlock: t.tagName,
      PodUnknownBlock: t.variableName,
      PodAttrName: t.attributeName,
      PodAttrValue: t.string,
      PodVerbatim: t.content,
      PodCodeBody: t.content,
      PodCodeMark: t.processingInstruction,
      PodCodeTarget: t.url,
      ...Object.fromEntries(CODE_LETTERS.map(c => [`PodCode${c}`, CODE_TAGS[c]])),
      ...HEAD_TAGS,
      ...MD_HEAD_TAGS,
    }),
  ],
  parseInline: [
    {
      name: 'PodFormattingCode',
      before: 'Emphasis',
      parse(cx: any, next: number, pos: number) {
        const el = readCode(cx, cx.text, pos - cx.offset, cx.offset)
        return el ? cx.addElement(el) : -1
      },
    },
  ],
  parseBlock: [
    {
      name: 'PodDirective',
      before: 'ATXHeading',
      // a directive right under a line of text starts a block of its own,
      // it does not go on the paragraph above
      endLeaf(_cx: any, line: any) {
        return directiveRe.test(line.text) || continuationRe.test(line.text)
      },
      parse(cx: any, line: any) {
        const text = line.text.slice(line.pos)
        const m = directiveRe.exec(text)
        const cont = m ? null : continuationRe.exec(text)
        if (!m && !cont) return false
        const start = cx.lineStart + line.pos
        const markerEnd = cx.lineStart + line.text.length
        const children = []
        let at = start
        let word = ''
        let blockName = ''
        let rest = ''
        if (cont) {
          children.push(cx.elt('PodKeyword', at, at + 1))
          at += 1
          rest = cont[1]
        } else {
          word = (m as RegExpExecArray)[1]
          rest = (m as RegExpExecArray)[2]
          // `=begin`, `=head1` and the like read as one word; a name of its own
          // keeps the `=` a keyword and takes its colour from what the name is
          if (isStandardName(word)) {
            children.push(cx.elt('PodKeyword', at, at + 1 + word.length))
          } else {
            children.push(cx.elt('PodKeyword', at, at + 1))
            children.push(cx.elt(nodeForName(word), at + 1, at + 1 + word.length))
          }
          at += 1 + word.length
          const n = TAKES_A_NAME.has(word) ? nameRe.exec(rest) : null
          if (n) {
            blockName = n[2]
            children.push(cx.elt(nodeForName(blockName), at + n[1].length, at + n[0].length))
            at += n[0].length
            rest = rest.slice(n[0].length)
          }
        }
        if (cont || TAKES_SETTINGS.has(word)) {
          for (const a of rest.matchAll(attrRe)) {
            const from = at + (a.index as number)
            children.push(cx.elt(a[0][0] === ':' ? 'PodAttrName' : 'PodAttrValue', from, from + a[0].length))
          }
        } else if (rest) {
          // an abbreviated block carries its content on the marker line
          const inline = cx.parser.parseInline(rest, at)
          const head = /^head([1-6])$/.exec(word)
          // the text of a heading is wrapped so its level sizes it
          if (head) children.push(cx.elt(`PodHead${head[1]}`, at, at + rest.length, inline))
          else children.push(...inline)
        }
        // a block that keeps its content as written: markdown must not read it.
        // `=begin markdown` is the exception — its content is markdown by definition
        if (word === 'begin' && blockName && !isMarkdownName(blockName) && isVerbatimBlock(blockName)) {
          const endRe = new RegExp(`^\\s*=end\\s+${blockName}\\b`)
          cx.nextLine()
          let closed = false
          while (cx.line) {
            if (endRe.test(cx.line.text)) {
              closed = true
              break
            }
            if (!cx.nextLine()) break
          }
          // the closing marker is left to be read as a directive of its own,
          // so its keyword and block name get their colours
          const to = closed ? cx.lineStart - 1 : cx.line ? cx.lineStart + cx.line.text.length : markerEnd
          // the body sits in a node of its own inside the verbatim one: a
          // language mounted on it replaces that child, and `PodVerbatim`
          // stays where folding and the rest of the editor look for it
          if (to > markerEnd)
            children.push(cx.elt('PodVerbatim', markerEnd, to, [cx.elt('PodCodeBody', markerEnd, to)]))
          cx.addElement(cx.elt('PodDirective', start, Math.max(to, markerEnd), children))
          if (!closed) cx.nextLine()
          return true
        }
        // `=for table` carries the name in blockName, `=table` in word
        const abbrevName = cont || TAKES_A_NAME.has(word) ? (word === 'for' ? blockName : '') : word
        if (abbrevName && !isMarkdownName(abbrevName) && isVerbatimBlock(abbrevName)) {
          // the marker, the lines its settings go on over and the body make one node, as a
          // delimited block does: a parse picked up again in the middle would otherwise
          // keep the marker and read the body after it as a paragraph
          let end = markerEnd
          cx.nextLine()
          // only a marker line that takes settings can have them go on below it
          while (TAKES_SETTINGS.has(word) && cx.line) {
            const on = continuationRe.exec(cx.line.text.slice(cx.line.pos))
            if (!on) break
            const from = cx.lineStart + cx.line.pos
            const kids = [cx.elt('PodKeyword', from, from + 1)]
            for (const a of on[1].matchAll(attrRe)) {
              const at2 = from + 1 + (a.index ?? 0)
              kids.push(cx.elt(a[0][0] === ':' ? 'PodAttrName' : 'PodAttrValue', at2, at2 + a[0].length))
            }
            end = cx.lineStart + cx.line.text.length
            children.push(cx.elt('PodDirective', from, end, kids))
            if (!cx.nextLine()) break
          }
          let bodyStart = -1
          let bodyEnd = -1
          // a rule of `=` is not a directive, so it stays inside the body
          while (cx.line && cx.line.text.trim() && !directiveRe.test(cx.line.text.slice(cx.line.pos))) {
            if (bodyStart < 0) bodyStart = cx.lineStart
            bodyEnd = cx.lineStart + cx.line.text.length
            if (!cx.nextLine()) break
          }
          if (bodyStart >= 0 && bodyEnd > bodyStart) {
            children.push(cx.elt('PodVerbatim', bodyStart, bodyEnd, [cx.elt('PodCodeBody', bodyStart, bodyEnd)]))
            end = bodyEnd
          }
          cx.addElement(cx.elt('PodDirective', start, end, children))
          return true
        }
        cx.addElement(cx.elt('PodDirective', start, markerEnd, children))
        cx.nextLine()
        // the body of a markdown block is markdown; it gets a node of its own so
        // the editor can tell from the tree that the caret stands inside one
        const opensBody =
          (word === 'begin' && isMarkdownName(blockName)) || (!cont && !TAKES_A_NAME.has(word) && isMarkdownName(word))
        if (opensBody && cx.line) {
          cx.startComposite('PodMarkdownBody', cx.line.pos, word === 'begin' ? 1 : 0)
          return null
        }
        return true
      },
    },
  ],
}

export type SuggestionContext = 'pod6' | 'md'

// The header of a block is settings from the block name to the end of the line,
// and the tree already marks those pieces. Asking it beats a second regular
// expression that would drift from the one the highlighting uses.
export const inAttributeZone = (state: EditorState, pos: number): boolean => {
  const line = state.doc.lineAt(pos)
  const head = line.text.match(/^\s*=(\w+)/)
  if (!head || !TAKES_SETTINGS.has(head[1])) {
    // a continuation line carries settings too: it opens with = and a space
    if (!/^\s*=\s/.test(line.text)) return false
  }
  return pos > line.from + (head ? head[0].length : 1)
}

// Names already written in this document, so a name chosen once is spelled the
// same way the next time.
export const attributeNamesInDocument = (state: EditorState): string[] => {
  const found = new Set<string>()
  const tree = syntaxTree(state)
  tree.iterate({
    enter: (node: any) => {
      if (node.name !== 'PodAttrName') return
      const text = state.doc.sliceString(node.from, node.to)
      const name = text.replace(/^:/, '').replace(/[<({].*$/, '')
      if (/^[a-zA-Z][\w-]*$/.test(name)) found.add(name)
    },
  })
  return [...found].sort()
}

// the tree already knows where the caret stands, so nothing is parsed a second time
export const suggestionContextAt = (state: EditorState, pos: number): SuggestionContext => {
  // the tree may not have reached the caret yet; give the parse a moment to get there
  const tree = ensureSyntaxTree(state, pos, 100) || syntaxTree(state)
  // both sides, so a caret at the very start or the very end of the body counts as inside
  for (const side of [-1, 1] as const)
    for (let node: any = tree.resolveInner(pos, side); node; node = node.parent)
      if (node.name === 'PodMarkdownBody') return 'md'
  return 'pod6'
}

// the same question answered on a piece of text, for callers that hold no editor state
export const suggestionContextForLine = (text: string, line: number): SuggestionContext => {
  const tree = mdParser.configure(podliteMarkdownExtension).parse(text)
  const from = lineStartOf(text, line)
  const nl = text.indexOf('\n', from)
  const to = nl === -1 ? text.length : nl
  let found: SuggestionContext = 'pod6'
  // the body starts past the indent, so the line is measured by overlap
  tree.iterate({
    enter: n => {
      if (n.name === 'PodMarkdownBody' && n.from <= to && from < n.to) found = 'md'
    },
  })
  return found
}

const lineStartOf = (text: string, line: number): number => {
  let at = 0
  for (let n = 1; n < line; n++) {
    const next = text.indexOf('\n', at)
    if (next === -1) return at
    at = next + 1
  }
  return at
}

// the body of `=begin code :lang<js>` is read by that language, the same way a
// markdown fence is read by the language named after its backticks
// the languages of a body chosen by the name of its block rather than by :lang
export type BodyLanguages = {
  podlite: () => Parser | undefined
  markdown: () => Parser | undefined
}

// the value of an option of a marker, read option by option, so that text inside
// the value of another option is not taken for one
const optionOf = (marker: string, name: string): string => {
  const parts = [...marker.matchAll(attrRe)]
  for (let i = 0; i < parts.length - 1; i++) {
    const [part, value] = [parts[i], parts[i + 1]]
    if (part[0] !== `:${name}` || value.index !== (part.index ?? 0) + part[0].length) continue
    const inner = value[0].slice(1, -1).trim()
    return (value[0][0] === '(' ? inner.replace(/^(['"｢])(.*)['"｣]$/, '$2') : inner).trim()
  }
  return ''
}

// a fixture is a Podlite document, a resource is read by the extension of its
// name, an assertion carries a selector
const bodyByName = (block: string, marker: string, settings: boolean, own: BodyLanguages): Parser | undefined => {
  if (block === 'fixture') return own.podlite()
  if (block === 'assert') return selectorLanguage.parser
  if (block !== 'resource' || !settings) return undefined
  const file = optionOf(marker, 'name')
  if (/\.(podlite|pod6)$/i.test(file)) return own.podlite()
  if (/\.(md|markdown)$/i.test(file)) return own.markdown()
  return undefined
}

// the body of `=begin code :lang<js>` is read by that language, the same way a
// markdown fence is read by the language named after its backticks; without
// :lang, the name of the block may choose one
export const podliteCodeLanguage = (codeLanguages: any, own?: BodyLanguages): any => ({
  wrap: parseMixed((node: any, input: any) => {
    if (node.name !== 'PodCodeBody') return null
    // every verbatim block holds its body inside the marker, settings lines included
    const body = node.node.parent
    const head = body?.parent?.name === 'PodDirective' ? body.parent : null
    const marker: string = input.read(head ? head.from : node.from, node.from)
    const opening = /^\s*=([A-Za-z][\w-]*)(?:[ \t]+([A-Za-z][\w-]*))?/.exec(marker)
    // only =begin and =for carry settings; the rest of an abbreviated line is data
    const settings = !!opening && (opening[1] === 'begin' || opening[1] === 'for')
    const block = opening ? (settings ? opening[2] ?? '' : opening[1]) : ''
    const name = settings ? optionOf(marker, 'lang') : ''
    if (!name) {
      const parser = own ? bodyByName(block, marker, settings, own) : undefined
      return parser ? { parser } : null
    }
    if (!codeLanguages) return null
    const found =
      typeof codeLanguages === 'function'
        ? codeLanguages(name)
        : LanguageDescription.matchLanguageName(codeLanguages, name, true)
    if (!found) return null
    if (found instanceof LanguageDescription)
      // a language that has not been loaded yet parses as nothing until it is
      return { parser: found.support ? found.support.language.parser : ParseContext.getSkippingParser(found.load()) }
    return { parser: found.parser }
  }),
})

// Podlite read on top of the markdown parser: the content of a markdown block
// and the code inside a fence get their own highlighting for free
// `codeLanguages` is a parameter so a test can hand in a list it loads itself
export const podliteTreeLang = (codeLanguages: any = languages): Extension => {
  // a fixture body is read by this same language, which exists only once built
  let own: LanguageSupport | undefined
  const resourceMarkdown = markdown({
    base: markdownLanguage,
    codeLanguages,
    completeHTMLTags: false,
    extensions: [markdownHeadingStyle],
  })
  own = markdown({
    base: markdownLanguage,
    codeLanguages,
    // in Podlite the angle opens a markup code and an attribute value, not an
    // HTML tag, so the tag list would follow the caret through ordinary writing
    completeHTMLTags: false,
    extensions: [
      podliteMarkdownExtension as any,
      podliteCodeLanguage(codeLanguages, {
        podlite: () => own?.language.parser,
        markdown: () => resourceMarkdown.language.parser,
      }),
    ],
  })
  return [own, podliteLinkMarks()]
}

// the content of C<> is verbatim and V<> turns codes off, so a link written there is text
const LITERAL_CODES = new Set(['PodCodeC', 'PodCodeV'])

const bodyOf = (node: SyntaxNode, state: EditorState): { from: number; text: string } | null => {
  const open = node.firstChild
  const close = node.lastChild
  if (!open || !close || close.from < open.to) return null
  return { from: open.to, text: state.doc.sliceString(open.to, close.from) }
}

// a link a click opens: an L<> code outside literal text, with an address that is not blank
export const openableLink = (node: SyntaxNode, state: EditorState): boolean => {
  if (node.name !== 'PodCodeL') return false
  for (let up = node.parent; up; up = up.parent) if (LITERAL_CODES.has(up.name)) return false
  const target = node.getChild('PodCodeTarget')
  const address = target ? state.doc.sliceString(target.from, target.to) : bodyOf(node, state)?.text
  return !!address?.trim()
}

export const openableLinkAt = (state: EditorState, pos: number): SyntaxNode | null => {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); node; node = node.parent)
    if (openableLink(node, state)) return node
  return null
}

// what is handed to the application: the body of the code, the way it reads the address after the first bar;
// a bar inside a code nested in the text comes before the real one, so then only the address goes, after a bar
export const linkTextOf = (node: SyntaxNode, state: EditorState): string => {
  const body = bodyOf(node, state)
  if (!body) return ''
  const target = node.getChild('PodCodeTarget')
  const firstBar = body.text.indexOf('|')
  if (target && firstBar !== -1 && body.from + firstBar < target.from - 1)
    return '|' + state.doc.sliceString(target.from, target.to).trim()
  return body.text.trim()
}

const clickableLink = Decoration.mark({ class: 'cm-clickable-link' })

const linkMarks = (view: EditorView): DecorationSet => {
  const tree = syntaxTree(view.state)
  const found = new Map<string, [number, number]>()
  for (const { from, to } of view.visibleRanges)
    tree.iterate({
      from,
      to,
      enter: node => {
        // a link that crosses a fold touches two visible ranges and is marked once
        if (node.name === 'PodCodeL' && openableLink(node.node, view.state))
          found.set(`${node.from}:${node.to}`, [node.from, node.to])
      },
    })
  const builder = new RangeSetBuilder<Decoration>()
  for (const [from, to] of [...found.values()].sort((a, b) => a[0] - b[0] || b[1] - a[1]))
    builder.add(from, to, clickableLink)
  return builder.finish()
}

// the class a modified click on a link looks for; the parse of a long document arrives in parts,
// so a new tree is a reason to mark again as well
export const podliteLinkMarks = () =>
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = linkMarks(view)
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged || syntaxTree(update.state) !== syntaxTree(update.startState))
          this.decorations = linkMarks(update.view)
      }
    },
    { decorations: v => v.decorations },
  )
