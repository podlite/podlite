import { podlitePluggable, blockNameOf, validatePodliteAst } from '../src'

const grid = (text: string): any => {
  const p = podlitePluggable()
  const tree = p.toAst(p.parse(`=begin pod\n${text}\n=end pod\n`, { podMode: 1 }))
  const find = (node: any): any => {
    if (Array.isArray(node)) return node.map(find).find(Boolean)
    if (!node || typeof node !== 'object') return undefined
    if ((node.config || []).some((c: any) => c.name === 'id' && c.value === 'grid')) return node
    return node.content && typeof node.content === 'object' ? find(node.content) : undefined
  }
  return find(tree)
}

describe('a =data-table keeps the name its author wrote', () => {
  it.each([
    ['a table read from its body', "=begin data-table :id<grid> :mime-type('text/csv')\na,b\n1,2\n=end data-table"],
    ['an empty CSV body', "=begin data-table :id<grid> :mime-type('text/csv')\n=end data-table"],
    ['an empty :columns', "=begin data-table :id<grid> :mime-type('text/csv') :columns<>\na,b\n1,2\n=end data-table"],
    ['a body that is no table', "=begin data-table :id<grid> :mime-type('text/plain')\nraw\n=end data-table"],
    ['a broken CSV body', "=begin data-table :id<grid> :mime-type('text/csv')\n\"a,b\n=end data-table"],
    ['a data: source that is missing', '=for data-table :id<grid> :src<data:none>\n'],
    [
      'a source given twice',
      "=begin data :key<d> :mime-type('text/csv')\na\n=end data\n\n=begin data-table :id<grid> :src<data:d> :mime-type('text/csv')\nb\n=end data-table",
    ],
    [
      'a :rename of a column the source lacks',
      "=begin data-table :id<grid> :mime-type('text/csv') :rename{zz=>'Z'}\na\n1\n=end data-table",
    ],
    ['a file source left for later', '=for data-table :id<grid> :src<file:./t.csv>\n'],
    ['a remote source left for later', '=for data-table :id<grid> :src<https://x.test/t.csv>\n'],
    ['a path source left for later', '=for data-table :id<grid> :src<t.csv>\n'],
  ])('on %s', (_, text) => {
    const node = grid(text)
    expect(node).toBeDefined()
    expect(node.written).toBe('data-table')
    expect(blockNameOf(node, undefined)).toBe('data-table')
    expect(JSON.parse(JSON.stringify(node)).written).toBe('data-table')
  })

  it('is a tree the schema accepts', () => {
    const p = podlitePluggable()
    const tree = p.toAst(
      p.parse("=begin pod\n=begin data-table :id<grid> :mime-type('text/csv')\na,b\n1,2\n=end data-table\n=end pod\n", {
        podMode: 1,
      }),
    )
    expect(validatePodliteAst(tree)).toEqual([])
  })

  it('leaves a =table without the field', () => {
    const node = grid('=for table :id<grid>\na | b\n')
    expect(node.written).toBeUndefined()
    expect(blockNameOf(node, undefined)).toBe('table')
  })
})
