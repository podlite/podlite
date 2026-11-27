import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { execFileSync } from 'child_process'
import { runQuery } from '../src/query'
import { podlite } from '../src/index'

let dir = ''
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'podlite-data-table-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

const write = (name: string, text: string): string => {
  const file = path.join(dir, name)
  fs.writeFileSync(file, `=begin pod\n${text}\n=end pod\n`)
  return file
}
const count = (file: string, selector: string) =>
  runQuery({ selector, files: [file], format: 'podlite', failOnEmpty: false, quiet: true }).matchCount
const dataTable = "=begin data-table :id<grid> :caption<Grid> :mime-type('text/csv')\na,b\n1,2\n=end data-table"

describe('the selector of a =data-table', () => {
  it('finds it by data-table, and table and code no longer find it', () => {
    const file = write(
      'doc.podlite',
      `${dataTable}\n\n=for table\nx | y\n\n=begin data-table :mime-type('text/plain')\nraw\n=end data-table\n`,
    )
    expect(count(file, 'data-table')).toBe(2)
    expect(count(file, 'table')).toBe(1)
    expect(count(file, 'code')).toBe(0)
    expect(count(file, 'table, data-table')).toBe(3)
  })

  it('places a copy with =include in the same document', () => {
    expect(count(write('doc.podlite', `${dataTable}\n\n=include data-table\n`), 'data-table')).toBe(2)
  })

  it('brings it from another file, and =set before the directive reaches the copy', () => {
    // a caption written on the block would win over =set
    write(
      'part.podlite',
      "=begin data-table :id<grid> :mime-type('text/csv')\na,b\n1,2\n=end data-table\n\nA paragraph of the part.\n",
    )
    const main = write('main.podlite', '=set :caption<Assigned>\n=include file:./part.podlite | data-table\n\nAfter.\n')
    expect(count(main, 'data-table')).toBe(1)
    expect(count(main, 'data-table[ :caption<Assigned> ]')).toBe(1)
  })

  it('passes =set on when a selection by table finds nothing', () => {
    write('part.podlite', `${dataTable}\n`)
    const main = write(
      'main.podlite',
      '=set :caption<Assigned>\n=include file:./part.podlite | table\n\n=para After.\n',
    )
    expect(count(main, 'table')).toBe(0)
    expect(count(main, 'para[ :caption<Assigned> ]')).toBe(1)
  })

  it('gives a copy placed in the same document the =set before the directive', () => {
    const plain = "=begin data-table :id<grid> :mime-type('text/csv')\na,b\n1,2\n=end data-table"
    const file = write('doc.podlite', `${plain}\n\n=set :caption<Assigned>\n=include data-table\n`)
    expect(count(file, 'data-table')).toBe(2)
    expect(count(file, 'data-table[ :caption<Assigned> ]')).toBe(1)
  })

  it('takes =config by data-table and by table as before', () => {
    const plain = "=begin data-table :id<grid> :mime-type('text/csv')\na,b\n1,2\n=end data-table"
    for (const name of ['data-table', 'table']) {
      const p = podlite({ importPlugins: true })
      const html = String(
        p.toHtml(
          p.toAst(p.parse(`=begin pod\n=config ${name} :caption<Configured>\n${plain}\n=end pod\n`, { podMode: 1 })),
        ),
      )
      expect(html).toContain('Configured')
    }
  })

  it('lists it in a table of contents by data-table', () => {
    const p = podlite({ importPlugins: true })
    const text = `=begin pod\n=toc data-table\n\n${dataTable}\n=end pod\n`
    const html = String(p.toHtml(p.toAst(p.parse(text, { podMode: 1 }))))
    expect(html).toMatch(/<li class="toc-item">[\s\S]*?Grid/)
  })

  it('is found by podlite test', () => {
    const file = path.join(dir, 't.podlite')
    fs.writeFileSync(
      file,
      `=begin test :id<grid-found>\n=begin fixture\n${dataTable}\n=end fixture\n=for assert\ndata-table[ :id<grid> ]\n=end test\n`,
    )
    const bin = path.join(__dirname, '..', 'bin', 'podlite.js')
    const out = execFileSync('node', [bin, 'test', file], { encoding: 'utf-8' })
    expect(out).toContain('1 passed')
  })
})
