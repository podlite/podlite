import React, { useState, useRef, useImperativeHandle, useEffect, useCallback } from 'react'
import type { ViewUpdate } from '@codemirror/view'
import type { EditorState } from '@codemirror/state'
import CodeMirror, { type CodeMirrorProps, type CodeMirrorRef } from './codemirror'
import Podlite from '@podlite/to-jsx'
import { podlite as podlite_core } from 'podlite'
import * as events from '@uiw/codemirror-extensions-events'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { defaultTheme } from './theme'
import { EditorView, keymap } from '@codemirror/view'
import { defaultKeymap } from '@codemirror/commands'
import { foldGutter, foldKeymap, foldedRanges, foldEffect, unfoldEffect } from '@codemirror/language'
import { search } from '@codemirror/search'
import { Node, Rules } from '@podlite/schema'
import { autocompletion, snippet } from '@codemirror/autocomplete'
import dictionary from './dict'
import { listContinuationKeymap, itemLevelKeymap } from './listContinuation'
import { podliteFoldService } from './foldPodlite'
import { dictionaryFor } from './helpers'
import {
  podliteTreeLang,
  suggestionContextAt,
  markdownHeadingStyle,
  SuggestionContext,
  inAttributeZone,
  attributeNamesInDocument,
  openableLinkAt,
  linkTextOf,
} from './podliteMarkdown'
import { ATTRIBUTE_NAMES } from '@podlite/schema'
import { podliteDecorations } from './podliteDecorations'
import { podliteImages } from './imageDecorations'
import { podliteDiagnostics } from './diagnostics'
import type { EditorSessionState } from './types'
import { PlaceRestore, scrollerOf, type PlaceOutcome } from './sessionPlace'
import { HighlightedCode } from '@podlite/highlight'
import { createImagePasteDropHandler } from './imagePasteHandler'
import { SaveAssetCallback } from './imagePaste'

function useDebouncedEffect(fn, deps, time) {
  const dependencies = [...deps, time]
  useEffect(() => {
    const timeout = setTimeout(fn, time)
    return () => {
      clearTimeout(timeout)
    }
  }, dependencies)
}

/* set window title */
export interface ConverterResult {
  errors?: any
  result: React.ReactElement | string //React.ReactNode
}

export interface IPodliteEditor extends CodeMirrorProps {
  /** Passed on, but the editor sets its own: it installs its keymap over the standard one */
  basicSetup?: CodeMirrorProps['basicSetup']
  value?: string
  /** Source language for editor syntax highlighting @default `podlite` */
  language?: 'podlite' | 'markdown'
  /** Preview expanded width @default `50%` */
  previewWidth?: string
  /** Whether to enable preview function @default `true` */
  enablePreview?: boolean
  /** Whether to enable scrolling */
  enableScroll?: boolean
  /** Edit mode and preview mode switching event */
  onPreviewMode?: (isHide: boolean) => void
  /** Setfull screen */
  isFullscreen?: boolean
  onChange?: (value: string, viewUpdate: ViewUpdate) => void
  makePreviewComponent?: (source: string) => ConverterResult
  /** Set the start line number of the preview */
  startLinePreview?: number
  /**  */
  enableAutocompletion?: boolean
  /** Handler for opening links from editor.
   When provided, enables extensions that handle open links */
  onOpenLink?: (url: string) => void
  /** Enable code highlighting */
  enableHighlighting?: boolean
  /** Enable code folding (fold gutter + fold keymap) @default `true` */
  enableFolding?: boolean
  /** Initial editor session state to restore (cursor, scroll, folds) */
  initialEditorState?: EditorSessionState
  /** Called when editor state changes (cursor move, scroll, fold/unfold). The scroll
      is reported 200 ms after it stops, and not at all while the line of the cursor
      is being restored: a host that saves the place when the person leaves the note
      reads it from the view at that moment instead of waiting for a message. */
  onEditorStateChange?: (state: EditorSessionState) => void
  /** Give the editor focus once the place of `initialEditorState` is put back. @default `true` */
  focusOnRestore?: boolean
  /** Called once for each `initialEditorState`, when its place is reached, given up
      because the person acted, or replaced by the next one before it was reached */
  onPlaceRestored?: (outcome: PlaceOutcome) => void
  /** Save a pasted or dropped image file. Return the path to insert in
      `=picture`, or `null` to cancel (e.g. buffer not yet saved to disk). */
  onSaveAsset?: SaveAssetCallback
  /** Resolve `=include file:X` at preview render time. Receives the path
      from the selector and an optional base directory. Return the source
      text to inline, or `null` to leave the directive unresolved. */
  includeReader?: IncludeReader
  /** Base directory for relative `file:` paths inside `=include`. */
  includeBaseDir?: string
  /** Expand a glob pattern in `=include file:**...` to a concrete list of
      paths. Required when authors use globs; without it glob targets read
      as literal paths and resolve to nothing. */
  expandPaths?: ExpandPaths
  /** Read included files from a source that answers later: a file dialog, a
      shell call, a virtual file system. The preview shows the document at
      once and the included content when it has come. Takes the place of
      `includeReader`; a mask is expanded by `expand`, or by `expandPaths`
      when there is none. */
  includeSource?: IncludeSource
  /** Resolve image `src` at preview render time. Receives the path from
      `=picture file:X` or markdown `![](X)` and an optional base directory.
      Return a resolved URL (string) or a Promise — sandboxed hosts (Tauri,
      Mac App Store) can map relative paths to allowed URIs (data: URLs,
      `convertFileSrc`, etc.). */
  imageSrc?: ImageSrcResolver
  /** Base directory for relative paths passed to `imageSrc`. */
  imageBaseDir?: string
  /** Show the picture a directive names, under the line that names it. Apart
   * from any switch over the raw text: the two are separate choices. */
  showInlineImages?: boolean
}

export type IncludeReader = (path: string, baseDir?: string) => string | null | undefined
export type ExpandPaths = (pattern: string, baseDir?: string) => string[] | undefined
export type IncludeSource = {
  read: (path: string, baseDir?: string) => Promise<string | null>
  expand?: (pattern: string, baseDir?: string) => Promise<string[]>
}
export type ImageSrcResolver = (src: string, baseDir?: string) => string | Promise<string>

export interface PodliteEditorRef {
  editor: React.RefObject<CodeMirrorRef>
  preview: React.RefObject<HTMLDivElement> | null
  /** Forget what `includeSource` answered for a path, or for everything when
      no path is given, and ask again. */
  invalidateIncludes: (path?: string) => void
}
const PodliteEditor: PodliteEditorComponent = React.forwardRef<PodliteEditorRef, IPodliteEditor>(
  PodliteEditorInternal,
) as PodliteEditorComponent

type PodliteEditorComponent = React.ForwardRefExoticComponent<IPodliteEditor & React.RefAttributes<PodliteEditorRef>>

export default PodliteEditor

function PodliteEditorInternal(
  props: IPodliteEditor,
  ref?: ((instance: PodliteEditorRef) => void) | React.RefObject<PodliteEditorRef> | null,
) {
  const isBrowser = typeof window !== 'undefined'
  if (!isBrowser) return null
  const {
    onChange,
    enableScroll = true,
    enablePreview = true,
    extensions = [],
    previewWidth = '50%',
    onPreviewMode,
    isFullscreen,
    makePreviewComponent,
    startLinePreview = 1, // start line number
    enableAutocompletion = false,
    onOpenLink,
    enableHighlighting = false,
    enableFolding = true,
    language = 'podlite',
    initialEditorState,
    onEditorStateChange,
    focusOnRestore = true,
    onPlaceRestored,
    onSaveAsset,
    includeReader,
    includeBaseDir,
    expandPaths,
    includeSource,
    imageSrc,
    imageBaseDir,
    showInlineImages = false,
    ...codemirrorProps
  } = props
  const full_preview = previewWidth === '100%'
  const [value, setValue] = useState(props.value || '')
  const pendingTextRef = useRef(props.value || '')
  const codeMirror = useRef<CodeMirrorRef>(null)
  // Held as state, not read off the ref: an effect has to re-run when the editor
  // appears, and a ref read during render cannot tell anyone that it did
  const [editorView, setEditorView] = useState<EditorView>()
  // Both: we need the view, and a caller that asked for it still gets it
  const handleCreateEditor = useCallback(
    (view: EditorView, state: EditorState) => {
      setEditorView(view)
      codemirrorProps.onCreateEditor?.(view, state)
    },
    [codemirrorProps],
  )
  const container = useRef<HTMLDivElement>(null)
  const containerEditor = useRef<HTMLDivElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const active = useRef<'editor' | 'preview'>(full_preview ? 'preview' : 'editor')
  const topLine = useRef<number>(startLinePreview)
  const $viewHeight = useRef<number>(0)
  const initialStateApplied = useRef(false)
  // In full-preview mode we record the top visible line during scroll but defer
  // the CodeMirror cursor/scroll dispatch until the user leaves preview, since
  // dispatching on the hidden editor forces an expensive measure pass.
  const pendingPreviewLine = useRef<number | null>(null)
  const fullPreviewScrollRaf = useRef<number>(0)

  // Stable refs for callbacks used in memoized extensions
  // Stable refs for callbacks used in memoized extensions
  const onEditorStateChangeRef = useRef(onEditorStateChange)
  onEditorStateChangeRef.current = onEditorStateChange
  const onPlaceRestoredRef = useRef(onPlaceRestored)
  onPlaceRestoredRef.current = onPlaceRestored
  const focusOnRestoreRef = useRef(focusOnRestore)
  focusOnRestoreRef.current = focusOnRestore
  const placeRestore = useRef<PlaceRestore | null>(null)
  // the wrapper that scrolls when CodeMirror grows with its content
  const editorWrapper = useCallback(() => containerEditor.current?.parentElement, [])
  const onOpenLinkRef = useRef(onOpenLink)
  onOpenLinkRef.current = onOpenLink
  const onSaveAssetRef = useRef(onSaveAsset)
  onSaveAssetRef.current = onSaveAsset

  // Stable basicSetup config to prevent CodeMirror reconfiguration on re-render
  const basicSetupConfig = React.useMemo(() => ({ defaultKeymap: false }), [])
  // What includeSource has answered so far. The preview reads it while it
  // renders; what is missing is noted then and asked for once the render is done.
  type IncludeAnswer = { text: string | null } | { paths: string[] } | { error: string }
  type IncludeQuestion = { source: number; kind: 'read' | 'expand'; value: string; baseDir?: string }
  const includeAnswers = useRef(new Map<string, IncludeAnswer>())
  const includeMissed = useRef(new Map<string, IncludeQuestion>())
  // the request each key was last asked with, and the request it is at now
  const includeAsked = useRef(new Map<string, number>())
  const includeRequests = useRef(new Map<string, number>())
  // answers of an earlier source, or after everything was forgotten, are dropped
  const includeEpoch = useRef(0)
  const includeMounted = useRef(false)
  const [includeTick, setIncludeTick] = useState(0)
  const forgetIncludes = () => {
    includeAnswers.current.clear()
    includeMissed.current.clear()
    includeAsked.current.clear()
    includeEpoch.current++
  }
  // Each source has answers of its own, so a render that is put off and one
  // that is shown may read from two sources at once.
  const includeSourceIds = useRef(new WeakMap<object, number>())
  const includeSourceCount = useRef(0)
  const includeSourceId = (source: IncludeSource): number => {
    const known = includeSourceIds.current.get(source)
    if (known !== undefined) return known
    const id = ++includeSourceCount.current
    includeSourceIds.current.set(source, id)
    return id
  }
  // A path read and the same string expanded as a mask are two questions, and
  // so are no base directory and an empty one.
  const includeKey = (q: IncludeQuestion): string =>
    JSON.stringify([q.source, q.kind, q.baseDir === undefined ? null : [q.baseDir], q.value])
  const includeAnswer = (question: IncludeQuestion): IncludeAnswer | undefined => {
    const key = includeKey(question)
    const answer = includeAnswers.current.get(key)
    if (!answer) includeMissed.current.set(key, question)
    else if ('error' in answer) throw new Error(answer.error)
    return answer
  }
  const includeSourceNow = includeSource ? includeSourceId(includeSource) : 0
  const readIncluded = useCallback(
    (path: string, baseDir?: string): string | null | undefined => {
      const answer = includeAnswer({ source: includeSourceNow, kind: 'read', value: path, baseDir })
      return answer && 'text' in answer ? answer.text : undefined
    },
    [includeSourceNow],
  )
  const expandIncluded = useCallback(
    (pattern: string, baseDir?: string): string[] | undefined => {
      const answer = includeAnswer({ source: includeSourceNow, kind: 'expand', value: pattern, baseDir })
      return answer && 'paths' in answer ? answer.paths : undefined
    },
    [includeSourceNow],
  )
  const includeSourceRef = useRef(includeSource)
  useEffect(() => {
    includeSourceRef.current = includeSource
    // what a source that is no longer shown answered, and was asked, is let go:
    // it is asked again when it comes back
    for (const key of [...includeAnswers.current.keys(), ...includeAsked.current.keys()]) {
      if (JSON.parse(key)[0] === includeSourceNow) continue
      includeAnswers.current.delete(key)
      includeAsked.current.delete(key)
    }
  }, [includeSource])
  useEffect(() => {
    includeMounted.current = true
    return () => {
      includeMounted.current = false
    }
  }, [])
  useEffect(() => {
    const source = includeSource
    const missed = [...includeMissed.current].filter(([, question]) => question.source === includeSourceNow)
    includeMissed.current.clear()
    if (!source) return
    const epoch = includeEpoch.current
    for (const [key, question] of missed) {
      const request = includeRequests.current.get(key) ?? 0
      if (includeAsked.current.get(key) === request) continue
      includeAsked.current.set(key, request)
      const accept = (answer: IncludeAnswer) => {
        const current = includeRequests.current.get(key) ?? 0
        if (!includeMounted.current || includeEpoch.current !== epoch || current !== request) return
        const shown = includeSourceRef.current ? includeSourceId(includeSourceRef.current) : 0
        if (question.source !== shown) return
        includeAnswers.current.set(key, answer)
        setIncludeTick(tick => tick + 1)
      }
      const failed = (e: unknown) => accept({ error: String((e as Error)?.message ?? e) })
      try {
        if (question.kind === 'read') {
          source.read(question.value, question.baseDir).then(text => accept({ text: text ?? null }), failed)
        } else if (source.expand) {
          source.expand(question.value, question.baseDir).then(paths => accept({ paths: paths ?? [] }), failed)
        }
      } catch (e) {
        failed(e)
      }
    }
  })
  const invalidateIncludes = useCallback((path?: string) => {
    if (path === undefined) forgetIncludes()
    else {
      for (const key of [...includeAnswers.current.keys(), ...includeAsked.current.keys()]) {
        const [, kind, , value] = JSON.parse(key)
        if (kind !== 'read' || value !== path) continue
        includeAnswers.current.delete(key)
        includeAsked.current.delete(key)
        includeRequests.current.set(key, (includeRequests.current.get(key) ?? 0) + 1)
      }
    }
    setIncludeTick(tick => tick + 1)
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      editor: codeMirror,
      preview: preview,
      invalidateIncludes,
    }),
    [codeMirror],
  )

  // Helper: serialize current fold ranges from EditorState
  const serializeFoldedRanges = useCallback(
    (view: { state: { field: Function } }): Array<{ from: number; to: number }> => {
      const ranges: Array<{ from: number; to: number }> = []
      const folded = foldedRanges(view.state as any)
      const iter = folded.iter()
      while (iter.value) {
        ranges.push({ from: iter.from, to: iter.to })
        iter.next()
      }
      return ranges
    },
    [],
  )

  // The scroll a message carries: what the restore intends while it is pending,
  // else the element that scrolls now
  const placeScrollTop = useCallback(
    (view: EditorView): number | undefined =>
      placeRestore.current ? placeRestore.current.scrollTopToReport() : scrollerOf(view, editorWrapper()).scrollTop,
    [editorWrapper],
  )
  const placeOf = useCallback(
    (view: EditorView): EditorSessionState => {
      const scrollTop = placeScrollTop(view)
      return {
        cursorOffset: view.state.selection.main.head,
        ...(scrollTop === undefined ? {} : { scrollTop }),
        foldedRanges: serializeFoldedRanges(view),
      }
    },
    [placeScrollTop, serializeFoldedRanges],
  )

  // One restorer for the life of the view; it listens for the person and the layout
  useEffect(() => {
    if (!editorView) return
    const restorer = new PlaceRestore(editorView, editorWrapper, {
      report: () => onEditorStateChangeRef.current?.(placeOf(editorView)),
      restored: outcome => onPlaceRestoredRef.current?.(outcome),
    })
    placeRestore.current = restorer
    return () => {
      restorer.dispose()
      if (placeRestore.current === restorer) placeRestore.current = null
    }
  }, [editorView, editorWrapper, placeOf])

  // Reset applied flag when initialEditorState changes (new file opened)
  useEffect(() => {
    initialStateApplied.current = false
    if (!initialEditorState) placeRestore.current?.drop()
  }, [initialEditorState])

  // Restore editor session state once after mount or file change
  useEffect(() => {
    if (initialStateApplied.current || !initialEditorState) return
    const view = editorView
    if (!view) return
    initialStateApplied.current = true
    // the intention comes first, so the messages of the cursor and the folds carry it
    placeRestore.current?.begin(initialEditorState)

    // Restore cursor position
    if (initialEditorState.cursorOffset != null) {
      const offset = Math.min(initialEditorState.cursorOffset, view.state.doc.length)
      view.dispatch({ selection: { anchor: offset } })
    }

    // Restore fold ranges. What is folded now belongs to whatever was open before,
    // so it goes first: a file that saved no folds must not inherit the last one's
    const standing = serializeFoldedRanges(view).map(r => unfoldEffect.of({ from: r.from, to: r.to }))
    const wanted = (initialEditorState.foldedRanges || [])
      .filter(r => r.from < view.state.doc.length && r.to <= view.state.doc.length)
      .map(r => foldEffect.of({ from: r.from, to: r.to }))
    if (standing.length > 0 || wanted.length > 0) {
      view.dispatch({ effects: [...standing, ...wanted] })
    }

    // once, with the cursor, so the blinking cursor is visible; a host that keeps
    // the focus for itself turns it off
    if (focusOnRestoreRef.current) view.focus()
    // the scroll or the cursor line, once the editor is measured
    placeRestore.current?.apply()
  }, [initialEditorState, editorView])

  // Expose editor state changes via callback
  useEffect(() => {
    if (!onEditorStateChange) return
    const view = editorView
    if (!view) return

    const emitState = (): void => {
      onEditorStateChange(placeOf(view))
    }

    // Debounce scroll events
    let scrollTimer: ReturnType<typeof setTimeout> | null = null
    const handleScroll = (): void => {
      if (scrollTimer) clearTimeout(scrollTimer)
      scrollTimer = setTimeout(emitState, 200)
    }

    // either may be the one that scrolls; the other stays silent
    const scrollers = [view.scrollDOM, editorWrapper()].filter(Boolean) as HTMLElement[]
    scrollers.forEach(el => el.addEventListener('scroll', handleScroll))
    return () => {
      scrollers.forEach(el => el.removeEventListener('scroll', handleScroll))
      if (scrollTimer) clearTimeout(scrollTimer)
    }
  }, [onEditorStateChange, editorView, placeOf, editorWrapper])

  const height = isFullscreen
    ? '100%'
    : typeof codemirrorProps.height === 'number'
    ? `${codemirrorProps.height}px`
    : codemirrorProps.height

  const preValue = props.value

  useEffect(() => setValue(preValue ?? ''), [preValue])
  useEffect(() => {
    pendingTextRef.current = preValue ?? ''
  }, [preValue])
  const fullRef = useRef(isFullscreen)
  useEffect(() => {
    fullRef.current = isFullscreen
  }, [isFullscreen])

  const onAnyUpdateEditorSize = () => {
    const clientHeight = containerEditor?.current?.parentElement?.clientHeight
    if (clientHeight && codeMirror?.current?.view?.dom) {
      if (fullRef.current) {
        codeMirror.current.view.dom.style.height = `${clientHeight}px`
        $viewHeight.current = clientHeight
      } else {
        codeMirror.current.view.dom.removeAttribute('style')
      }
    }
  }
  type ScrollMap = { line: number; offsetTop: number }
  const getScrollMap = (el: HTMLDivElement): ScrollMap[] => {
    const res = [...preview.current.querySelectorAll('.line-src')].map(n => {
      const line = parseInt(n.getAttribute('data-line'), 10)
      const offsetTop = (n as HTMLDivElement).offsetTop
      return { line, offsetTop }
    })
    if (res.length === 0) {
      console.warn(`[podlite-editor] can't get line for offset. Forget add .line-src ?`)
    }
    return res
  }
  const getNearestMapForLine = (scrollMap: ScrollMap[], line): ScrollMap => {
    const res = scrollMap.findIndex(i => i.line > line)
    if (res === -1) {
      return scrollMap[scrollMap.length - 1]
    }
    return scrollMap[res]
  }

  const getNearestMapForLineReverse = (scrollMap: ScrollMap[], line): ScrollMap => {
    const res = scrollMap.findIndex(i => i.line > line)
    if (res === -1) {
      return scrollMap[0]
    }
    return scrollMap[res]
  }
  const getNearestMapForOffset = (scrollMap: ScrollMap[], offset): ScrollMap => {
    const res = scrollMap.findIndex(i => i.offsetTop > offset)
    if (res === -1) {
      return scrollMap[scrollMap.length - 1]
    }
    return scrollMap[res]
  }

  // we tray to get the line number of the preview

  useEffect(() => {
    if (!preview.current) return
    const previewEl = preview.current
    const listener = e => {
      if (!enableScroll) return
      if (active.current === 'editor') return
      const scrollTop = (e.target as HTMLElement).scrollTop

      if (full_preview) {
        // Defer CM6 work: only record the target line, coalesced per frame.
        if (fullPreviewScrollRaf.current) return
        fullPreviewScrollRaf.current = requestAnimationFrame(() => {
          fullPreviewScrollRaf.current = 0
          if (!preview.current) return
          pendingPreviewLine.current = getNearestMapForOffset(getScrollMap(preview.current), scrollTop).line
        })
        return
      }

      const line = getNearestMapForOffset(getScrollMap(preview.current), scrollTop).line

      // get pos from
      const pos = codeMirror.current.view.state.doc.line(line).from + 0

      // Set the cursor selection to the position
      codeMirror.current.view.dispatch({
        selection: { anchor: pos },
        scrollIntoView: true,
      })

      const linePos = codeMirror.current.view.coordsAtPos(codeMirror.current.view.state.doc.line(line).from)
      // Calculate to try to center the line in the editor
      if (linePos) {
        const editorRect = codeMirror.current.view.dom.getBoundingClientRect()
        const offset = linePos.top - editorRect.top - editorRect.height / 4 // 2 for middle of screen
        codeMirror.current.view.scrollDOM.scrollTop += offset
      }
      return true
    }
    previewEl.addEventListener('scroll', listener)

    return () => {
      previewEl.removeEventListener('scroll', listener)
      if (fullPreviewScrollRaf.current) {
        cancelAnimationFrame(fullPreviewScrollRaf.current)
        fullPreviewScrollRaf.current = 0
      }
    }
  }, [preview, enableScroll, enablePreview, value, full_preview])

  // Bidirectional scroll handoff for full-preview mode:
  //   entering  → scroll the preview to the editor's current top line
  //   leaving   → move the editor cursor + scroll to the last preview line
  // All CodeMirror measure work is concentrated in these two transitions so
  // nothing expensive runs during the scroll itself.
  useEffect(() => {
    const view = editorView
    if (!view) return

    if (full_preview) {
      if (!preview.current) return
      const rect = view.dom.getBoundingClientRect()
      const topBlock = view.lineBlockAtHeight(rect.top - view.documentTop)
      const targetLine = view.state.doc.lineAt(topBlock.from).number
      topLine.current = targetLine
      const timer = setTimeout(() => {
        const previewEl = preview.current
        if (!previewEl) return
        const map = getNearestMapForLine(getScrollMap(previewEl), targetLine)
        const el = previewEl.querySelector(`#line-${map?.line || targetLine}`) as HTMLDivElement
        if (el) {
          previewEl.scrollTo({ top: el.offsetTop, left: 0, behavior: 'auto' })
        }
      }, 100)
      return () => clearTimeout(timer)
    }

    const line = pendingPreviewLine.current
    if (line == null) return
    pendingPreviewLine.current = null
    if (line < 1 || line > view.state.doc.lines) return
    const pos = view.state.doc.line(line).from
    view.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
    // Re-center so the target line sits at ~1/4 from the top of the editor,
    // matching the pre-optimization positioning.
    const rafId = requestAnimationFrame(() => {
      const linePos = view.coordsAtPos(pos)
      if (!linePos) return
      const editorRect = view.dom.getBoundingClientRect()
      const offset = linePos.top - editorRect.top - editorRect.height / 4
      view.scrollDOM.scrollTop += offset
    })
    return () => cancelAnimationFrame(rafId)
  }, [full_preview])

  const previewScrollHandle = useCallback(
    (event: Event) => {
      if (!enableScroll) return
      if (full_preview) return
      onAnyUpdateEditorSize()
      if (codeMirror?.current?.view) {
        const rect = codeMirror.current.view.dom.getBoundingClientRect()
        const topVisibleLineBlock = codeMirror.current.view.lineBlockAtHeight(
          rect.top - codeMirror.current.view.documentTop,
        )

        const tLine = codeMirror.current.view.state.doc.lineAt(topVisibleLineBlock.from).number
        // set current editor visible top line
        topLine.current = tLine
      }

      if (active.current === 'editor' && preview.current) {
        if (preview) {
          let scrollToElement = preview.current.querySelector(`#line-${topLine.current}`) as HTMLDivElement
          if (!scrollToElement) {
            const map = getNearestMapForLineReverse(getScrollMap(preview.current), topLine.current)
            scrollToElement = preview.current.querySelector(`#line-${map?.line || 1}`) as HTMLDivElement
          }
          if (scrollToElement) {
            preview.current.scrollTo({
              top: scrollToElement.offsetTop,
              left: 0,
              behavior: 'auto',
              //   behavior: 'smooth',
            })
          } else {
            console.log('scrollToElement not found' + `#line-${topLine.current}`)
          }
        }
      }
    },
    [enableScroll, full_preview],
  )
  const mouseoverHandle = () => {
    active.current = 'preview'
    onAnyUpdateEditorSize()
  }
  const mouseleaveHandle = () => {
    if (!full_preview) {
      active.current = 'editor'
    }
    onAnyUpdateEditorSize()
  }
  useEffect(() => {
    const $preview = preview.current
    if ($preview && enableScroll) {
      $preview.addEventListener('mouseover', mouseoverHandle, false)
      $preview.addEventListener('mouseleave', mouseleaveHandle, false)
      $preview.addEventListener('scroll', previewScrollHandle, false)
    }
    return () => {
      if ($preview && enableScroll) {
        $preview.removeEventListener('mouseover', mouseoverHandle)
        $preview.removeEventListener('mouseleave', mouseoverHandle)
        $preview.removeEventListener('scroll', previewScrollHandle, false)
      }
    }
  }, [preview, enableScroll, previewScrollHandle, enablePreview])

  const scrollExtensions = React.useMemo(
    () =>
      events.scroll({
        scroll: previewScrollHandle,
      }),
    [previewScrollHandle],
  )

  // A DOM change the editor did not make arrives as typing, and typing brings the
  // caret into view by walking up to whatever scrolls — the page, when the editor
  // is embedded in one. Keep it inside unless the person is in the editor.
  // The handler runs inside a measure pass, where reading layout throws, so it
  // decides on focus alone. The two places that sync the preview to the editor
  // put the line where they want it themselves.
  // The restore of a note's place sends a target of its own; the hook moves the
  // element that scrolls for it, so nothing above the editor moves either.
  const keepScrollInside = React.useMemo(
    () =>
      EditorView.scrollHandler.of((view, range, options) => {
        const restorer = placeRestore.current
        if (restorer && restorer.isOwnTarget(options)) return restorer.scrollOwnTarget(range.head)
        return !view.hasFocus
      }),
    [],
  )
  // a change of the layout gives a pending place another try
  const placeOnLayout = React.useMemo(
    () =>
      EditorView.updateListener.of(update => {
        if (update.geometryChanged || update.heightChanged) placeRestore.current?.retryLater()
      }),
    [],
  )
  // Create custom keymap that prevents the toggle comment shortcut
  const preventToggleComment = React.useMemo(
    () =>
      keymap.of([
        {
          key: 'Ctrl-/',
          run: () => true, // Return true to indicate key was handled
          preventDefault: true,
        },
        {
          key: 'Cmd-/',
          run: () => true, // Return true to indicate key was handled
          preventDefault: false,
        },
        ...defaultKeymap,
      ]),
    [],
  )

  // A new list reaches CodeMirror as a reconfiguration, which resolves every
  // extension again; every value below has to keep its identity for that to stop

  const modKeyClass = React.useMemo(
    () =>
      EditorView.domEventHandlers({
        keydown(e, view) {
          if (e.metaKey || e.ctrlKey) view.dom.classList.add('cm-mod-pressed')
        },
        keyup(e, view) {
          if (!e.metaKey && !e.ctrlKey) view.dom.classList.remove('cm-mod-pressed')
        },
        blur(_, view) {
          view.dom.classList.remove('cm-mod-pressed')
        },
        mouseleave(_, view) {
          view.dom.classList.remove('cm-mod-pressed')
        },
      }),
    [],
  )

  const openStyledLinkOnClick = React.useMemo(
    () =>
      EditorView.domEventHandlers({
        click(event, view) {
          const target = event.target as HTMLElement | null
          if (!target) return

          if (!target.closest('.cm-clickable-link')) return

          const modPressed = event.metaKey || event.ctrlKey
          if (!modPressed) return

          // the mark is split by every colour inside the link, so the link is taken from the tree
          const link = openableLinkAt(view.state, view.posAtDOM(target, 0))
          if (!link) return

          onOpenLinkRef.current?.(linkTextOf(link, view.state))

          event.preventDefault()
          event.stopPropagation()
        },
      }),
    [],
  )

  const imagePasteDropHandler = React.useMemo(() => createImagePasteDropHandler(() => onSaveAssetRef.current), [])

  // Track fold/unfold and cursor changes to emit editor state
  const stateChangeListener = React.useMemo(
    () =>
      onEditorStateChange
        ? EditorView.updateListener.of(update => {
            const hasFoldChange = update.transactions.some(tr =>
              tr.effects.some(e => e.is(foldEffect) || e.is(unfoldEffect)),
            )
            const hasCursorChange = update.selectionSet
            if (hasFoldChange || hasCursorChange) {
              onEditorStateChangeRef.current?.(placeOf(update.view))
            }
          })
        : [],
    [!!onEditorStateChange, placeOf],
  )

  const linkTheme = React.useMemo(
    () =>
      EditorView.theme({
        '&.cm-editor.cm-mod-pressed .cm-clickable-link:hover': {
          cursor: 'pointer',
        },
      }),
    [],
  )

  const makeApply = useCallback(
    (text: string) => (editor, completion, from, to) => {
      return snippet(text)(editor, completion, from - 1, to)
    },
    [],
  )

  type Dict = {
    displayText: string
    text: string
    lang?: 'pod6' | 'md'
  }

  const autocompletionExt = React.useMemo(() => {
    if (!enableAutocompletion) return null
    const optionsFor = (want: SuggestionContext) =>
      dictionaryFor(dictionary as Dict[], want).map(({ displayText, text }) => {
        function cleanBraces(text: string): string {
          return text.replace(/\#\{[^\}]*\}/g, '')
        }
        return {
          label: displayText,
          type: 'keyword',
          apply: makeApply(text),
          info: cleanBraces(text),
        }
      })
    const completions: Record<SuggestionContext, ReturnType<typeof optionsFor>> = {
      pod6: optionsFor('pod6'),
      md: optionsFor('md'),
    }
    // In the header of a block everything after the block name is settings, so
    // the names of settings belong there — the block names do not.
    function attributeCompletions(context) {
      const before = context.matchBefore(/:[\w-]*/)
      if (!before && !context.explicit) return null
      if (language === 'markdown') return null
      if (!inAttributeZone(context.state, context.pos)) return null
      const inDocument = attributeNamesInDocument(context.state)
      const seen = new Set(inDocument)
      const options = [
        ...inDocument.map(name => ({ label: `:${name}`, type: 'property', detail: 'in this document' })),
        ...ATTRIBUTE_NAMES.filter(name => !seen.has(name)).map(name => ({
          label: `:${name}`,
          type: 'property',
          detail: 'standard',
        })),
      ]
      return { from: before ? before.from : context.pos, options, validFor: /^:[\w-]*$/ }
    }

    function myCompletions(context) {
      const inHeader = attributeCompletions(context)
      if (inHeader) return inHeader
      let before = context.matchBefore(/^\s*=\w*/)
      if (!context.explicit && !before) return null
      // a markdown file is markdown throughout; inside a Podlite document the
      // tree says whether the caret stands in the body of a markdown block
      const where: SuggestionContext = language === 'markdown' ? 'md' : suggestionContextAt(context.state, context.pos)
      return {
        from: before ? before.from + before.text.indexOf('=') + 1 : context.pos,
        options: completions[where],
        validFor: /^=\w*$/,
      }
    }
    return autocompletion({ override: [myCompletions] })
  }, [enableAutocompletion, makeApply, language])

  const extensionsData = React.useMemo(() => {
    const exts: IPodliteEditor['extensions'] = [
      language === 'markdown'
        ? markdown({ base: markdownLanguage, codeLanguages: languages, extensions: [markdownHeadingStyle] })
        : podliteTreeLang(),
      EditorView.lineWrapping,
      search({ top: true }),
      stateChangeListener,
      itemLevelKeymap,
      listContinuationKeymap,
      preventToggleComment,
      imagePasteDropHandler,
      // covered content and the settings of a fenced block; a markdown file has
      // fences too, so this is not kept to Podlite documents
      podliteDecorations(),
      podliteImages({ show: showInlineImages, resolve: imageSrc, baseDir: imageBaseDir }),
      keepScrollInside,
      placeOnLayout,
    ]

    if (language === 'podlite') {
      exts.push(podliteDiagnostics())
    }

    if (enableFolding) {
      if (language === 'podlite') exts.push(podliteFoldService)
      exts.push(foldGutter(), keymap.of(foldKeymap))
    }

    if (onOpenLink) {
      exts.push(modKeyClass, openStyledLinkOnClick, linkTheme)
    }
    if (enableScroll) {
      exts.push(scrollExtensions)
    }
    if (autocompletionExt) {
      exts.push(autocompletionExt)
    }
    return exts
  }, [
    stateChangeListener,
    modKeyClass,
    openStyledLinkOnClick,
    linkTheme,
    !!onOpenLink,
    enableScroll,
    scrollExtensions,
    preventToggleComment,
    autocompletionExt,
    enableFolding,
    keepScrollInside,
    placeOnLayout,
    language,
    imagePasteDropHandler,
    showInlineImages,
    imageSrc,
    imageBaseDir,
  ])

  // Debounced preview update: check ref every 300ms, update value state only when text changed
  useEffect(() => {
    const interval = setInterval(() => {
      if (pendingTextRef.current !== value) {
        setValue(pendingTextRef.current)
      }
    }, 300)
    return () => clearInterval(interval)
  }, [value])

  useEffect(() => {
    if (!isBrowser || !container.current) return

    let resizeObserver: ResizeObserver | undefined

    const handleContainerResize: ResizeObserverCallback = (entries: ResizeObserverEntry[]) => {
      onAnyUpdateEditorSize()
    }

    resizeObserver = new ResizeObserver(handleContainerResize)
    resizeObserver.observe(container.current)

    onAnyUpdateEditorSize()

    return () => {
      if (resizeObserver) {
        resizeObserver.disconnect()
        resizeObserver = undefined
      }
    }
  }, [container, isFullscreen])

  // Add effect to handle initial scroll to startLinePreview.
  // Skipped in full-preview mode — the dedicated full_preview effect above
  // syncs the preview to the editor's current top line instead.
  useEffect(() => {
    onAnyUpdateEditorSize()
    if (!preview.current || !enablePreview || full_preview) return

    // Small delay to ensure preview content is rendered
    const timer = setTimeout(() => {
      const map = getNearestMapForLine(getScrollMap(preview.current), startLinePreview)
      const scrollToElement = preview.current.querySelector(`#line-${map?.line || 1}`) as HTMLDivElement
      if (scrollToElement) {
        preview.current.scrollTo({
          top: scrollToElement.offsetTop,
          left: 0,
          //   behavior: 'auto',
          behavior: 'smooth',
        })
      }
    }, 100)

    return () => clearTimeout(timer)
  }, [startLinePreview, enablePreview, full_preview])

  const handleChange = useCallback(
    (value: string, viewUpdate: ViewUpdate) => {
      pendingTextRef.current = value
      // Defer parent callback to next frame so CodeMirror textupdate handler
      // completes immediately and the typed character appears without delay
      requestAnimationFrame(() => {
        onChange?.(value, viewUpdate)
      })
    },
    [onChange],
  )

  useEffect(() => {
    if (preview.current) {
      const $preview = preview.current
      if (preview) {
        $preview.style.borderBottomRightRadius = '3px'
      }
      //@ts-ignore
      if ($preview && (previewWidth !== '0' || previewWidth !== '0%')) {
        $preview.style.width = previewWidth
        $preview.style.overflow = 'auto'
        if (previewWidth !== '100%') {
          $preview.style.borderLeft = '1px solid var(--color-border-muted)'
        }
        $preview.style.padding = '20px'
        if (containerEditor.current) {
          if (previewWidth == '100%') {
            containerEditor.current.style.width = '100%'
            containerEditor.current.style.visibility = 'hidden'
            containerEditor.current.style.opacity = '0'
          } else {
            containerEditor.current.style.width = previewWidth !== '100%' ? `calc(100% - ${previewWidth})` : '0%'
            containerEditor.current.style.visibility = 'visible'
            containerEditor.current.style.opacity = '1'
          }
        }
      } else if ($preview) {
        $preview.style.width = '0%'
        $preview.style.overflow = 'hidden'
        $preview.style.borderLeft = '0px'
        $preview.style.padding = '0'
        if (containerEditor.current) {
          containerEditor.current.style.width = '100%'
          containerEditor.current.style.visibility = 'visible'
          containerEditor.current.style.opacity = '1'
        }
      }
    } else {
      if (containerEditor.current) {
        containerEditor.current.style.width = '100%'
        containerEditor.current.style.visibility = 'visible'
        containerEditor.current.style.opacity = '1'
        if (codeMirror?.current?.view) {
          console.log('set focus')
          codeMirror.current.view.focus()
        }
      }
    }
  }, [containerEditor, preview, previewWidth])

  const $height = useRef<number>(0)
  const entriesHandle: ResizeObserverCallback = (entries: ResizeObserverEntry[]) => {
    for (const entry of entries) {
      if (codeMirror?.current?.view?.dom) {
        if (fullRef.current) {
          codeMirror.current.view.dom.style.height = `${entry.target.clientHeight}px`
          $viewHeight.current = entry.target.clientHeight
        } else {
          codeMirror.current.view.dom.removeAttribute('style')
        }
      }
    }
    robserver?.current?.disconnect()
    if (robserver !== null) {
      robserver.current = undefined
    }
  }

  const robserver = useRef<ResizeObserver | undefined>(new ResizeObserver(entriesHandle))

  useEffect(() => {
    if (!robserver.current) {
      robserver.current = new ResizeObserver(entriesHandle)
    }
    if (containerEditor?.current?.parentElement && robserver.current) {
      const parentElement = containerEditor.current.parentElement
      robserver.current.observe(parentElement)
    }
    return () => {
      if (robserver.current) {
        robserver.current.disconnect()
        robserver.current = undefined
      }
    }
  }, [containerEditor, entriesHandle, codeMirror, isFullscreen, robserver])

  useEffect(() => {
    if (!document) return
    const containerEl = container.current
    document.body.style.overflow = isFullscreen ? 'hidden' : 'initial'
    isFullscreen
      ? document.body.classList.add(`podlite-editor-fullscreen`)
      : document.body.classList.remove(`podlite-editor-fullscreen`)

    if (containerEl && isFullscreen) {
      containerEl.style.zIndex = '999'
      containerEl.style.position = 'fixed'
      containerEl.style.top = '0px'
      containerEl.style.bottom = '0px'
      containerEl.style.left = '0px'
      containerEl.style.right = '0px'
    }
  }, [isFullscreen, container])

  const clsPreview = 'podlite-editor-preview Editorright layoutPreview'
  const cls = ['podlite-editor', 'podlite-var'].filter(Boolean).join(' ')

  const getTree = (value: string) => {
    let podlite = podlite_core({ importPlugins: true })
    let tree = podlite.parse(value)
    const asAst = podlite.toAstResult(tree)
    return asAst
  }

  // wrap all elements and add line link info
  const wrapFunction = (node: any, children) => {
    if (node?.location?.start?.line) {
      const line = node.location.start.line

      return (
        <div key={line} className="line-src" data-line={line} id={`line-${line}`}>
          {children}
        </div>
      )
    } else {
      return children
    }
  }

  const wrapFunctionNoLines = (node: Node, children) => children

  const defaultPreview = (source: string) => {
    const plugins = (makeComponent): Partial<Rules> => {
      if (!enableHighlighting) {
        return {}
      }
      const mkComponent = src => (writer, processor) => (node, ctx, interator) => {
        // check if node.content defined
        return makeComponent(src, node, 'content' in node ? interator(node.content, { ...ctx }) : [], ctx)
      }
      const hcode = mkComponent(({ children, key, ...node }, ctx) => (
        <HighlightedCode node={node} keyProp={key} ctx={ctx}>
          {children}
        </HighlightedCode>
      ))
      return {
        ':code': hcode,
        code: hcode,
      }
    }
    const result = (
      <Podlite
        wrapElement={wrapFunction}
        plugins={plugins}
        tree={getTree(source)}
        includeReader={includeSource ? readIncluded : includeReader}
        includeBaseDir={includeBaseDir}
        expandPaths={includeSource?.expand ? expandIncluded : expandPaths}
        imageSrc={imageSrc}
        imageBaseDir={imageBaseDir}
      />
    )
    return { result }
  }

  // Memoise the preview by source text and the converter identity. Without
  // this, every parent re-render (theme toggle, unrelated state) triggers a
  // full Podlite re-parse + JSX tree rebuild because previewContent() runs
  // on every render. Consumers should wrap makePreviewComponent in
  // React.useCallback so the identity stays stable across renders.
  const previewJsx = React.useMemo(() => {
    if (!enablePreview) return null
    const preview = makePreviewComponent ? makePreviewComponent(value) : defaultPreview(value)
    if (!preview) return null
    return React.isValidElement(preview.result) ? (
      <div className="content">{preview.result}</div>
    ) : (
      <div dangerouslySetInnerHTML={{ __html: preview.result as string }} className="content"></div>
    )
  }, [enablePreview, value, makePreviewComponent, includeTick, includeSource, includeBaseDir])
  const previewContent = () => previewJsx
  const conentView = (
    <div className={`podlite-editor-content`} style={{ height: codemirrorProps?.height }}>
      <div className={`podlite-editor-content-editor`} ref={containerEditor}>
        <CodeMirror
          theme={defaultTheme}
          indentWithTab={false}
          autoFocus
          {...codemirrorProps}
          basicSetup={basicSetupConfig}
          className={`podlite-editor-inner`}
          extensions={extensionsData}
          height={height}
          ref={codeMirror}
          onCreateEditor={handleCreateEditor}
          onChange={handleChange}
        />
      </div>
      {enablePreview && (
        <div
          className={clsPreview}
          data-full-preview={full_preview ? 'true' : 'false'}
          style={{ overflow: full_preview ? 'visible' : 'hidden' }}
          ref={preview}
        >
          {previewContent()}
        </div>
      )}
    </div>
  )

  return (
    <div>
      <div className={cls} ref={container}>
        {conentView}
      </div>
      <div style={{ minWidth: '80rem', display: 'flex' }}> </div>
    </div>
  )
}
