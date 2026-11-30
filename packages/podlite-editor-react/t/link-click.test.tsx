/**
 * @jest-environment jsdom
 */
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { ensureSyntaxTree, foldEffect, syntaxTree } from '@codemirror/language'
import { EditorState, RangeSetBuilder, StateEffect, type Extension } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'
import PodliteEditor from '../src/Editor'
import { podliteTreeLang } from '../src/podliteMarkdown'
import { defaultTheme } from '../src/theme'

class NoResize {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Reflect.set(global, 'ResizeObserver', NoResize)
Reflect.set(global, 'IS_REACT_ACT_ENVIRONMENT', true)
// jsdom lays nothing out; the view asks for rectangles all the same
Reflect.set(Range.prototype, 'getClientRects', () => [])
Reflect.set(Range.prototype, 'getBoundingClientRect', () => ({
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
  width: 0,
  height: 0,
}))
// the preview follows the editor's scroll, which jsdom does not implement
Reflect.set(Element.prototype, 'scrollTo', () => {})

const CLICKABLE = 'cm-clickable-link'

// how Podlite Desktop reads the address out of what the editor hands over
const desktopAddress = (written: string) =>
  written.includes('|') ? written.split('|').slice(1).join('|').trim() : written

const elementAt = (view: EditorView, at: number): Element => {
  // the side keeps the position inside the character's own text when a mark ends right after it
  const { node } = view.domAtPos(at + 1, -1)
  const element = node instanceof Element ? node : node.parentElement
  if (!element) throw new Error(`no element at ${at}`)
  return element
}

const marked = (view: EditorView, at: number) => elementAt(view, at).closest(`.${CLICKABLE}`) !== null

const click = (view: EditorView, at: number, keys: MouseEventInit = { metaKey: true }) => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...keys })
  elementAt(view, at).dispatchEvent(event)
  return event
}

// the whole document parsed and the tree handed to the view
const parsed = (view: EditorView) => {
  if (!ensureSyntaxTree(view.state, view.state.doc.length, 5000)) throw new Error('the parse did not finish')
  view.dispatch({})
}

// a plain mark over every L<…> written in the text, for the cases that check a click on a marked link
// on any version of the editor
const standMarks = (doc: string): Extension => {
  const builder = new RangeSetBuilder<Decoration>()
  for (const found of doc.matchAll(/L<[^>]*>/g))
    builder.add(found.index ?? 0, (found.index ?? 0) + found[0].length, Decoration.mark({ class: CLICKABLE }))
  const set: DecorationSet = builder.finish()
  return EditorView.decorations.of(set)
}

const mounted: (() => void)[] = []
afterEach(() => {
  mounted.splice(0).forEach(done => done())
})

const editor = async (doc: string, props: { onOpenLink?: (text: string) => void } = {}) => {
  const node = document.createElement('div')
  document.body.appendChild(node)
  const root = createRoot(node)
  await act(async () => root.render(<PodliteEditor value={doc} {...props} />))
  const view = EditorView.findFromDOM(node)
  if (!view) throw new Error('no editor')
  await act(async () => parsed(view))
  mounted.push(() => {
    act(() => root.unmount())
    node.remove()
  })
  return view
}

const opened = async (doc: string, at: string, keys?: MouseEventInit) => {
  const calls: string[] = []
  const view = await editor(doc, { onOpenLink: text => calls.push(text) })
  const event = click(view, doc.indexOf(at), keys)
  return { calls, event, view }
}

const viewOf = (doc: string, extensions: Extension[] = []) => {
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [podliteTreeLang([]), defaultTheme, ...extensions] }),
    parent: document.body,
  })
  mounted.push(() => view.destroy())
  return view
}

const linkRanges = (view: EditorView): [number, number][] => {
  const found: [number, number][] = []
  for (const source of view.state.facet(EditorView.decorations)) {
    const set = typeof source === 'function' ? source(view) : source
    set.between(0, view.state.doc.length, (from, to, value) => {
      if (value.spec.class === CLICKABLE) found.push([from, to])
    })
  }
  return found
}

describe('a link in the editor', () => {
  it('a link code is marked clickable in every part, the address included', async () => {
    const doc = 'Read L<text|https://a.example> now.\n'
    const view = await editor(doc, { onOpenLink: () => {} })
    const start = doc.indexOf('L<')
    const end = doc.indexOf('> now')
    for (const at of [start, start + 1, doc.indexOf('text'), doc.indexOf('|'), doc.indexOf('https'), end])
      expect([at, marked(view, at)]).toEqual([at, true])
    for (const at of [doc.indexOf('Read'), doc.indexOf('now')]) expect([at, marked(view, at)]).toEqual([at, false])
  })

  it('Cmd-click on the text of a link hands the whole body to onOpenLink', async () => {
    const { calls, event } = await opened('Read L<text|https://a.example> now.\n', 'text')
    expect(calls).toEqual(['text|https://a.example'])
    expect(event.defaultPrevented).toBe(true)
  })

  it('Ctrl-click on the address hands the same body', async () => {
    const { calls } = await opened('Read L<text|https://a.example> now.\n', 'https', { ctrlKey: true })
    expect(calls).toEqual(['text|https://a.example'])
  })

  it('a link with no text hands its address', async () => {
    expect((await opened('See L<https://b.example>.\n', 'https')).calls).toEqual(['https://b.example'])
    expect((await opened('See L<<  https://b.example  >>.\n', 'https')).calls).toEqual(['https://b.example'])
  })

  it('a code nested in the text does not cut the body', async () => {
    const { calls } = await opened('See L<C<x> y|https://c.example>.\n', 'y|')
    expect(calls).toEqual(['C<x> y|https://c.example'])
  })

  it('a bar inside a nested code does not lead to the wrong address', async () => {
    const first = await opened('See L<C<x|y> z|file:b.podlite>.\n', 'z|')
    expect(first.calls).toEqual(['|file:b.podlite'])
    expect(desktopAddress(first.calls[0])).toBe('file:b.podlite')
    const second = await opened('See L<C<x|y> z|file:b|c.podlite>.\n', 'z|')
    expect(desktopAddress(second.calls[0])).toBe('file:b|c.podlite')
  })

  it('a link the parser reaches later is marked once its tree is published', () => {
    const filler = Array.from({ length: 3000 }, (_, i) => `Line ${i} of the long note.`).join('\n\n')
    const doc = `${filler}\n\nFar L<there|https://far.example> away.\n`
    const at = doc.indexOf('there')
    const view = viewOf(doc)
    view.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    expect(view.contentDOM.textContent).toContain('L<there|https://far.example>')
    let inTree = false
    syntaxTree(view.state).iterate({ from: at, to: at + 1, enter: node => void (inTree ||= node.name === 'PodCodeL') })
    expect(inTree).toBe(false)
    parsed(view)
    expect(marked(view, at)).toBe(true)
    const close = doc.indexOf('> away')
    view.dispatch({ changes: { from: close, to: close + 1 } })
    parsed(view)
    expect(marked(view, at)).toBe(false)
    view.dispatch({ changes: { from: close, insert: '>' } })
    parsed(view)
    expect(marked(view, at)).toBe(true)
  })

  it('a link split by a fold is marked once', async () => {
    const doc = 'Read L<see L<inner|https://n.example> and\nmiddle one\nmiddle two\nend|https://f.example> now.\n'
    const calls: string[] = []
    const view = await editor(doc, { onOpenLink: text => calls.push(text) })
    const outer: [number, number] = [doc.indexOf('L<see'), doc.indexOf('> now') + 1]
    await act(async () => {
      view.dispatch({ effects: foldEffect.of({ from: doc.indexOf('\nmiddle one'), to: doc.indexOf('\nend|') }) })
    })
    expect(linkRanges(view).filter(([from, to]) => from === outer[0] && to === outer[1])).toHaveLength(1)
    click(view, doc.indexOf('see'))
    click(view, doc.indexOf('end|'))
    // the first bar of the body belongs to the inner link, so only the address goes
    expect(calls).toEqual(['|https://f.example', '|https://f.example'])
  })

  it('a W code is not marked clickable, while the L beside it is', async () => {
    const doc = 'See W<term> and L<x|https://w.example>.\n'
    const view = await editor(doc, { onOpenLink: () => {} })
    expect(marked(view, doc.indexOf('term'))).toBe(false)
    expect(marked(view, doc.indexOf('x|'))).toBe(true)
  })
})

describe('what a click on a link leaves alone', () => {
  it('a link inside C or V is not opened', async () => {
    for (const doc of ['See C<L<file:b.podlite>>.\n', 'See V<L<file:b.podlite>>.\n']) {
      const { calls, event, view } = await opened(doc, 'file:')
      expect(marked(view, doc.indexOf('file:'))).toBe(false)
      expect(calls).toEqual([])
      expect(event.defaultPrevented).toBe(false)
    }
  })

  it('an empty link is not opened', async () => {
    for (const doc of ['See L<> here.\n', 'See L<label|> here.\n', 'See L<label|  > here.\n']) {
      const { calls, event, view } = await opened(doc, 'L<')
      expect(marked(view, doc.indexOf('L<'))).toBe(false)
      expect(calls).toEqual([])
      expect(event.defaultPrevented).toBe(false)
    }
  })

  it('a click without Cmd or Ctrl opens nothing', async () => {
    const doc = 'Read L<text|https://a.example> now.\n'
    const calls: string[] = []
    const view = await editor(doc, { onOpenLink: text => calls.push(text) })
    await act(async () => view.dispatch({ effects: StateEffect.appendConfig.of(standMarks(doc)) }))
    expect(marked(view, doc.indexOf('text'))).toBe(true)
    const event = click(view, doc.indexOf('text'), {})
    expect(calls).toEqual([])
    expect(event.defaultPrevented).toBe(false)
  })

  it('with no onOpenLink a Cmd-click on a link changes nothing', async () => {
    const doc = 'Read L<text|https://a.example> now.\n'
    const view = await editor(doc)
    await act(async () => view.dispatch({ effects: StateEffect.appendConfig.of(standMarks(doc)) }))
    expect(marked(view, doc.indexOf('text'))).toBe(true)
    let reached = false
    const listen = () => (reached = true)
    document.addEventListener('click', listen)
    try {
      const event = click(view, doc.indexOf('text'))
      expect(event.defaultPrevented).toBe(false)
      expect(reached).toBe(true)
    } finally {
      document.removeEventListener('click', listen)
    }
  })

  it('the colour classes of a link stay as they were', () => {
    const doc = 'Read L<C<x> text|https://a.example> and B<bold> now.\n'
    const colours = (view: EditorView) => {
      parsed(view)
      return Array.from(doc, (_, at) =>
        Array.from(elementAt(view, at).closest('.cm-line span')?.classList ?? [])
          .filter(name => name !== CLICKABLE)
          .sort()
          .join(' '),
      )
    }
    const language = podliteTreeLang([])
    const plain = Array.isArray(language) ? language[0] : language
    const withMarks = colours(viewOf(doc))
    const without = colours(
      (() => {
        const view = new EditorView({
          state: EditorState.create({ doc, extensions: [plain, defaultTheme] }),
          parent: document.body,
        })
        mounted.push(() => view.destroy())
        return view
      })(),
    )
    expect(new Set(without.filter(Boolean)).size).toBeGreaterThan(2)
    expect(withMarks).toEqual(without)
  })
})
