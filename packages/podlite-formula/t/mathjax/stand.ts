import * as fs from 'fs'
import * as path from 'path'
import * as React from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'

Reflect.set(global, 'IS_REACT_ACT_ENVIRONMENT', true)

export type Output = 'chtml' | 'svg'
const fileOf: { [kind in Output]: string } = { chtml: 'tex-chtml-full.js', svg: 'tex-svg.js' }
export const engineFile = (kind: Output) =>
  path.join(path.dirname(require.resolve('mathjax/es5/tex-svg.js')), fileOf[kind])

// runs the bundle the way a browser runs the script, then reports the script loaded
export const runEngine = (script: HTMLScriptElement, kind: Output) =>
  act(() => {
    Object.defineProperty(document, 'currentScript', { configurable: true, value: script })
    try {
      window.eval(fs.readFileSync(engineFile(kind), 'utf8'))
    } finally {
      Reflect.deleteProperty(document, 'currentScript')
    }
    script.dispatchEvent(new Event('load'))
  })

export const failScript = (script: HTMLScriptElement) => act(() => void script.dispatchEvent(new Event('error')))

export const scripts = () => Array.from(document.querySelectorAll('script'))

export const scriptById = (id: string): HTMLScriptElement => {
  const found = document.getElementById(id)
  if (!(found instanceof HTMLScriptElement)) throw new Error(`no script ${id}`)
  return found
}

// a script the application put on the page itself
export const appScript = (id: string, kind: Output): HTMLScriptElement => {
  const script = document.createElement('script')
  script.id = id
  script.src = `https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/${fileOf[kind]}`
  document.head.appendChild(script)
  return script
}

export const mount = (element: React.ReactElement) => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => root.render(element))
  return {
    host,
    rerender: (next: React.ReactElement) => act(() => root.render(next)),
    unmount: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}

// lets promises and timers run until the condition holds
export const settle = async (until: () => boolean, what: string) => {
  for (let step = 0; step < 300; step++) {
    if (until()) return
    await act(() => new Promise<void>(resolve => setTimeout(resolve, 10)))
  }
  throw new Error(`never came: ${what}`)
}

export const drawn = (host: HTMLElement) => host.querySelector('mjx-container') !== null

// the module keeps the state of the script, so a case that needs it from the start takes
// the package anew, and React with it: one copy of React renders, runs and checks the case
type Isolated = {
  React: typeof import('react')
  act: typeof import('react-dom/test-utils').act
  flushSync: typeof import('react-dom').flushSync
  mathJax: typeof import('../../src/MathJax')
  mount: (element: React.ReactElement) => { host: HTMLElement; rerender: (next: React.ReactElement) => void }
  settle: (until: () => boolean, what: string) => Promise<void>
  // runs the bundle without the load event, the moment between the two in a browser
  runEngineOnly: (kind: Output) => void
  load: (script: HTMLScriptElement) => Promise<void>
  fail: (script: HTMLScriptElement) => Promise<void>
}
// the roots of isolated cases, unmounted by clearPage before the page is emptied
const isolatedRoots: (() => void)[] = []

export const isolated = (): Isolated => {
  const box: Omit<Isolated, 'mount' | 'settle' | 'runEngineOnly' | 'load' | 'fail'>[] = []
  let createRoot: typeof import('react-dom/client').createRoot = () => {
    throw new Error('not loaded')
  }
  jest.isolateModules(() => {
    createRoot = require('react-dom/client').createRoot
    box.push({
      React: require('react'),
      act: require('react-dom/test-utils').act,
      flushSync: require('react-dom').flushSync,
      mathJax: require('../../src/MathJax'),
    })
  })
  const f = box[0]
  const mount = (element: React.ReactElement) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    f.act(() => root.render(element))
    isolatedRoots.push(() => f.act(() => root.unmount()))
    return { host, rerender: (next: React.ReactElement) => f.act(() => root.render(next)) }
  }
  const settle = async (until: () => boolean, what: string) => {
    for (let step = 0; step < 300; step++) {
      if (until()) return
      await f.act(() => new Promise<void>(resolve => setTimeout(resolve, 10)))
    }
    throw new Error(`never came: ${what}`)
  }
  const runEngineOnly = (kind: Output) => {
    const script = scriptById('mathjax-script')
    f.act(() => {
      Object.defineProperty(document, 'currentScript', { configurable: true, value: script })
      try {
        window.eval(fs.readFileSync(engineFile(kind), 'utf8'))
      } finally {
        Reflect.deleteProperty(document, 'currentScript')
      }
    })
  }
  const dispatch = (type: string) => (script: HTMLScriptElement) =>
    f.act(async () => {
      script.dispatchEvent(new Event(type))
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    })
  return { ...f, mount, settle, runEngineOnly, load: dispatch('load'), fail: dispatch('error') }
}

// the page goes back to having no MathJax at all
export const clearPage = () => {
  isolatedRoots.splice(0).forEach(unmount => unmount())
  document.body.innerHTML = ''
  scripts().forEach(script => script.remove())
  Reflect.deleteProperty(window, 'MathJax')
}

export const containers = (host: HTMLElement) => host.querySelectorAll('mjx-container').length
