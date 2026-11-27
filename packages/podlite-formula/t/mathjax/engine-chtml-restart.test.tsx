/**
 * @jest-environment jsdom
 */
import { clearPage, containers, isolated, scriptById } from './stand'

type Convert = (latex: string, options: object) => HTMLElement

// each case runs the MathJax bundle; under a full parallel run that alone nears the default limit
jest.setTimeout(20000)

afterEach(clearPage)

// the first formula puts the script on the page; the bundle runs, the load event has not come yet
const engineWithoutLoad = async () => {
  const f = isolated()
  const first = f.mount(f.React.createElement(f.mathJax.Tex2ChtmlWithProvider, { latex: 'x' }))
  const script = scriptById('mathjax-script')
  f.runEngineOnly('chtml')
  await f.settle(() => typeof window.MathJax.tex2chtml === 'function', 'the converter')
  return { f, first, script }
}

// counts the calls of the converter for each formula; a call `throwing` picks throws
const countCalls = (throwing: (latex: string, call: number) => boolean = () => false) => {
  const engine = window.MathJax
  const convert: Convert = engine.tex2chtml
  const calls = new Map<string, number>()
  engine.tex2chtml = (latex: string, options: object) => {
    const call = (calls.get(latex) ?? 0) + 1
    calls.set(latex, call)
    if (throwing(latex, call)) throw new Error('conversion failed')
    return convert(latex, options)
  }
  return (latex: string) => calls.get(latex) ?? 0
}

const queueDone = (f: ReturnType<typeof isolated>) =>
  f.act(async () => {
    await window.MathJax.startup.promise
  })

it('draws a CHTML formula whose effect restarted while it waited in the MathJax queue', async () => {
  const { f, first, script } = await engineWithoutLoad()
  let release = () => {}
  const held = new Promise<void>(resolve => (release = resolve))
  const startup = window.MathJax.startup
  startup.promise = startup.promise.then(() => held)
  const holding = startup.promise
  const second = f.mount(f.React.createElement(f.mathJax.Tex2ChtmlWithProvider, { latex: 'y' }))
  await f.settle(() => startup.promise !== holding, 'the second formula in the queue')
  await f.load(script)
  release()
  await f.settle(() => containers(first.host) === 1, 'the first formula')
  await queueDone(f)
  expect(containers(first.host)).toBe(1)
  expect(containers(second.host)).toBe(1)
})

it('draws a CHTML formula after a lookup of the engine failed', async () => {
  const { f, script } = await engineWithoutLoad()
  const engine = window.MathJax
  const convert = engine.tex2chtml
  const ready = engine.loader.ready
  Reflect.deleteProperty(engine, 'tex2chtml')
  engine.loader.ready = () => Promise.reject(new Error('lookup failed'))
  const place = f.mount(f.React.createElement(f.mathJax.Tex2ChtmlWithProvider, { latex: 'z' }))
  await f.settle(() => place.host.textContent === 'z', 'the source of the formula')
  engine.tex2chtml = convert
  engine.loader.ready = ready
  const calls = countCalls()
  await f.load(script)
  await queueDone(f)
  await f.settle(() => calls('z') === 1, 'the formula converted')
  await queueDone(f)
  expect(calls('z')).toBe(1)
  expect(containers(place.host)).toBe(1)
})

it('draws a CHTML formula again in the place where it failed before', async () => {
  const { f, script } = await engineWithoutLoad()
  await f.load(script)
  countCalls((latex, call) => latex === 'a' && call === 1)
  const formula = (latex: string) => f.React.createElement(f.mathJax.Tex2ChtmlWithProvider, { latex, key: 'one' })
  const place = f.mount(formula('a'))
  await f.settle(() => place.host.textContent === 'a', 'the source of the failing formula')
  place.rerender(formula('b'))
  await f.settle(() => containers(place.host) === 1, 'the next formula')
  place.rerender(formula('a'))
  await queueDone(f)
  await f.settle(() => containers(place.host) === 1, 'the formula again')
  expect(containers(place.host)).toBe(1)
})

it('draws a CHTML formula whose cancelled pass threw', async () => {
  const { f, script } = await engineWithoutLoad()
  // the script finishes loading while the first conversion is still running
  const calls = countCalls((latex, call) => {
    if (latex !== 'w' || call !== 1) return false
    f.flushSync(() => script.dispatchEvent(new Event('load')))
    return true
  })
  const place = f.mount(f.React.createElement(f.mathJax.Tex2ChtmlWithProvider, { latex: 'w' }))
  await f.settle(() => calls('w') >= 1, 'the first conversion')
  await queueDone(f)
  await f.settle(() => calls('w') === 2, 'the second conversion')
  await queueDone(f)
  expect(containers(place.host)).toBe(1)
})

it('does not draw a drawn CHTML formula again when the script state changes', async () => {
  const { f, script } = await engineWithoutLoad()
  const calls = countCalls()
  const place = f.mount(f.React.createElement(f.mathJax.Tex2ChtmlWithProvider, { latex: 'v' }))
  await f.settle(() => containers(place.host) === 1, 'the formula')
  expect(calls('v')).toBe(1)
  for (const change of [f.load, f.fail, f.load]) {
    await change(script)
    await queueDone(f)
    expect(calls('v')).toBe(1)
  }
  expect(containers(place.host)).toBe(1)
})

it('does not convert a CHTML formula MathJax threw on again when the script state changes', async () => {
  const { f, script } = await engineWithoutLoad()
  const calls = countCalls(latex => latex === 'q')
  const place = f.mount(f.React.createElement(f.mathJax.Tex2ChtmlWithProvider, { latex: 'q' }))
  await f.settle(() => place.host.textContent === 'q', 'the source of the formula')
  expect(calls('q')).toBe(1)
  for (const change of [f.load, f.fail, f.load]) {
    await change(script)
    await queueDone(f)
    expect(calls('q')).toBe(1)
  }
})
