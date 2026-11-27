/**
 * @jest-environment jsdom
 */
import { clearPage, containers, isolated, scriptById } from './stand'

type Convert = (latex: string) => Promise<HTMLElement>

// each case runs the MathJax bundle; under a full parallel run that alone nears the default limit
jest.setTimeout(20000)

afterEach(clearPage)

// the first formula puts the script on the page; the bundle runs, the load event has not come yet
const engineWithoutLoad = async () => {
  const f = isolated()
  const first = f.mount(f.React.createElement(f.mathJax.Tex2SVGWithProvider, { latex: 'x' }))
  const script = scriptById('mathjax-script')
  f.runEngineOnly('svg')
  await f.settle(() => typeof window.MathJax.tex2svgPromise === 'function', 'the converter')
  return { f, first, script }
}

// counts the calls of the converter for each formula; a call `answer` gives a promise for answers with it
const countCalls = (answer: (latex: string, call: number) => Promise<HTMLElement> | null = () => null) => {
  const engine = window.MathJax
  const convert: Convert = engine.tex2svgPromise
  const calls = new Map<string, number>()
  engine.tex2svgPromise = (latex: string) => {
    const call = (calls.get(latex) ?? 0) + 1
    calls.set(latex, call)
    return answer(latex, call) ?? convert(latex)
  }
  return (latex: string) => calls.get(latex) ?? 0
}

const flush = (f: ReturnType<typeof isolated>) =>
  f.act(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  })

it('draws an SVG formula whose effect restarted while it waited for MathJax', async () => {
  const { f, first, script } = await engineWithoutLoad()
  let release = () => {}
  const held = new Promise<void>(resolve => (release = resolve))
  const convert: Convert = window.MathJax.tex2svgPromise
  const calls = countCalls(latex => (latex === 'y' ? held.then(() => convert(latex)) : null))
  const second = f.mount(f.React.createElement(f.mathJax.Tex2SVGWithProvider, { latex: 'y' }))
  await f.settle(() => calls('y') === 1, 'the second formula waiting for MathJax')
  await f.load(script)
  release()
  await f.settle(() => containers(first.host) === 1, 'the first formula')
  await flush(f)
  expect(containers(first.host)).toBe(1)
  expect(containers(second.host)).toBe(1)
})

it('draws an SVG formula after a lookup of the engine failed', async () => {
  const { f, script } = await engineWithoutLoad()
  const engine = window.MathJax
  const convert = engine.tex2svgPromise
  const ready = engine.loader.ready
  Reflect.deleteProperty(engine, 'tex2svgPromise')
  engine.loader.ready = () => Promise.reject(new Error('lookup failed'))
  const place = f.mount(f.React.createElement(f.mathJax.Tex2SVGWithProvider, { latex: 'z' }))
  await f.settle(() => place.host.textContent === 'z', 'the source of the formula')
  engine.tex2svgPromise = convert
  engine.loader.ready = ready
  const calls = countCalls()
  await f.load(script)
  await f.settle(() => calls('z') === 1, 'the formula converted')
  await flush(f)
  expect(calls('z')).toBe(1)
  expect(containers(place.host)).toBe(1)
})

it('draws an SVG formula again in the place where it failed before', async () => {
  const { f, script } = await engineWithoutLoad()
  await f.load(script)
  countCalls((latex, call) => (latex === 'a' && call === 1 ? Promise.reject(new Error('conversion failed')) : null))
  const formula = (latex: string) => f.React.createElement(f.mathJax.Tex2SVGWithProvider, { latex, key: 'one' })
  const place = f.mount(formula('a'))
  await f.settle(() => place.host.textContent === 'a', 'the source of the failing formula')
  place.rerender(formula('b'))
  await f.settle(() => containers(place.host) === 1, 'the next formula')
  place.rerender(formula('a'))
  await f.settle(() => containers(place.host) === 1, 'the formula again')
  expect(containers(place.host)).toBe(1)
})

it('keeps the new SVG formula when a cancelled pass fails late', async () => {
  const { f, script } = await engineWithoutLoad()
  let fail = (error: Error) => {}
  const late = new Promise<HTMLElement>((_, reject) => (fail = reject))
  const calls = countCalls((latex, call) => (latex === 'w' && call === 1 ? late : null))
  const place = f.mount(f.React.createElement(f.mathJax.Tex2SVGWithProvider, { latex: 'w' }))
  await f.settle(() => calls('w') === 1, 'the first conversion')
  await f.load(script)
  await f.settle(() => containers(place.host) === 1, 'the formula of the second pass')
  expect(containers(place.host)).toBe(1)
  await f.act(async () => {
    fail(new Error('conversion failed'))
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  })
  expect(containers(place.host)).toBe(1)
})

it('does not draw a drawn SVG formula again when the script state changes', async () => {
  const { f, script } = await engineWithoutLoad()
  const calls = countCalls()
  const place = f.mount(f.React.createElement(f.mathJax.Tex2SVGWithProvider, { latex: 'v' }))
  await f.settle(() => containers(place.host) === 1, 'the formula')
  expect(calls('v')).toBe(1)
  for (const change of [f.load, f.fail, f.load]) {
    await change(script)
    await flush(f)
    expect(calls('v')).toBe(1)
  }
  expect(containers(place.host)).toBe(1)
})

it('does not convert an SVG formula MathJax threw on again when the script state changes', async () => {
  const { f, script } = await engineWithoutLoad()
  const calls = countCalls(latex => (latex === 'q' ? Promise.reject(new Error('conversion failed')) : null))
  const place = f.mount(f.React.createElement(f.mathJax.Tex2SVGWithProvider, { latex: 'q' }))
  await f.settle(() => place.host.textContent === 'q', 'the source of the formula')
  expect(calls('q')).toBe(1)
  for (const change of [f.load, f.fail, f.load]) {
    await change(script)
    await flush(f)
    expect(calls('q')).toBe(1)
  }
})
