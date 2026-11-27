import * as React from 'react'

export interface RuleHandler<T = any> {
  (writer: any, processor: any, tree: PodliteDocument): (node: T, ctx: any, interator: any) => void | AstTree | PodNode
}

type createComponentParams = PodNode & { children: React.ReactNode[] } & { key: string | number }

export type JSXHelper = (
  src: string | (({}: createComponentParams, children: React.ReactNode[]) => React.ReactNode[] | React.ReactNode),
  node: PodNode | {},
  children: React.ReactNode[],
  extraProps?: {},
  ctx?: {},
) => any

export interface Plugin<T = any> {
  toAst?: RuleHandler<T>
  toAstAfter?: RuleHandler<T> // second pass
  toHtml?: RuleHandler<T>
  toJSX?: (helper: JSXHelper) => RuleHandler<T>
}

export interface Plugins {
  [name: string]: Plugin
}

interface checkFn<T> {
  (node: T, ctx: any): any
}
interface SetFn<T> {
  (check: checkFn<T>): RuleHandler<T>
}
export interface RulesStrict {
  'A<>': RuleHandler<FormattingCodeA>
  'B<>': RuleHandler<FormattingCodeB>
  'C<>': RuleHandler<FormattingCodeC>
  'D<>': RuleHandler<FormattingCodeD>
  'E<>': RuleHandler<FormattingCodeE>
  'F<>': RuleHandler<FormattingCodeF>
  'H<>': RuleHandler<FormattingCodeAny>
  'I<>': RuleHandler<FormattingCodeI>
  'J<>': RuleHandler<FormattingCodeAny>
  'K<>': RuleHandler<FormattingCodeAny>
  'R<>': RuleHandler<FormattingCodeAny>
  'T<>': RuleHandler<FormattingCodeAny>
  'V<>': RuleHandler<FormattingCodeAny>
  'N<>': RuleHandler<FormattingCodeN>
  'X<>': RuleHandler<FormattingCodeX>
  'S<>': RuleHandler<FormattingCodeS>
  'L<>': RuleHandler<FormattingCodeL>
  'W<>': RuleHandler<FormattingCodeW>
  'U<>': RuleHandler<FormattingCodeAny>
  'Z<>': RuleHandler<FormattingCodeAny>
  'O<>': RuleHandler<FormattingCodeAny>

  pod: RuleHandler<Para>
  root: RuleHandler<RootBlock>

  ':para': RuleHandler<Para>
  ':text': RuleHandler<Text>
  ':blankline': RuleHandler<BlankLine>
  ':ambient': RuleHandler<Ambient>
  ':code': RuleHandler<Code>
  ':verbatim': RuleHandler<Verbatim>
  ':list': RuleHandler<List>

  // Directives
  ':config': RuleHandler<BlockConfig>
  ':alias': RuleHandler<Alias>

  data: RuleHandler<BlockData>
  code: RuleHandler<BlockCode>
  para: RuleHandler<BlockPara>
  defn: RuleHandler<BlockDefn>
  nested: RuleHandler<BlockNested>
  output: RuleHandler<BlockOutput>
  input: RuleHandler<BlockInput>
  include: RuleHandler<BlockInclude>
  picture: RuleHandler<BlockPicture>
  image: RuleHandler<BlockImage>
  ':image': RuleHandler<Image>

  'item:block': RuleHandler<BlockItem>
  item: RuleHandler<BlockItem>

  'comment:block': RuleHandler<BlockComment>
  comment: RuleHandler<BlockComment>

  'head:block': RuleHandler<BlockHead>
  head: RuleHandler<BlockHead>

  //group type
  ':fcode': RuleHandler<FormattingCodes>

  'table:block': RuleHandler<BlockTable>
  table: RuleHandler<BlockTable>
  ':separator': RuleHandler<Separator>
  row: RuleHandler<TableRow>
  cell: RuleHandler<TableCell>

  //toc
  toc: RuleHandler<BlockToc>
  ':toc': RuleHandler<Toc>
  ':toc-list': RuleHandler<TocList>
  ':toc-item': RuleHandler<TocItem>

  markdown: RuleHandler<BlockMarkdown>
  // User-defined
  // TODO deprecate Diagram
  Diagram: RuleHandler<BlockDiagram>
  Mermaid: RuleHandler<BlockMermaid>
  // TODO deprecate Image
  Image: RuleHandler<BlockNamed>
}

export interface Rules extends RulesStrict {
  [name: string]: RuleHandler
}
export interface Position {
  line: number
  column: number
  offset: number
}
export interface Location {
  start: Position
  end: Position
}

export interface Image {
  type: 'image'
  src: string
  alt?: string
  link?: string
  // the hint a reader shows over the picture, as Markdown writes it after the address
  title?: string
  // the data URL of the =data block a data:Key source names
  dataUrl?: string
  // that =data block is covered
  dataGuarded?: boolean
  guarded?: boolean
}

// A paragraph the parser builds rather than reads: it carries its content and
// nothing else, having no place in the source to take a margin or a location from
export interface ParaBuilt {
  type: 'para'
  content: Array<Node | FormattingCodes>
}

// Table of contents
export interface Toc {
  type: 'toc'
  title?: string
  folded?: boolean
  foldedLevels?: Record<number, boolean>
  location?: Location
  caption?: BlockCaption
  // the selector the table was built by, kept so it can be built again over a
  // tree that gained blocks later; absent when the selector line holds a markup code
  selector?: string
  content: TocList
}
export interface TocList {
  type: 'toc-list'
  level: number
  content: Array<TocItem | TocList>
}

export interface TocItem {
  type: 'toc-item'
  node: PodNode | ParaBuilt
  content: Array<Node | ParaBuilt>
}

// extra definitions
export interface BlockImage extends Omit<Block, 'content'> {
  name: 'image'
  caption?: BlockCaption
  link?: string
  content: [Image, BlockCaption?]
}

export interface BlockPicture extends Omit<Block, 'content'> {
  name: 'picture'
  caption?: BlockCaption
  link?: string
  // a picture without a source keeps its caption, or nothing
  content: [Image, BlockCaption?] | [BlockCaption] | []
}

export interface BlockCaption extends Omit<Block, 'content' | 'location' | 'margin' | 'config' | 'id' | 'caption'> {
  name: 'caption'
  // the codes of one paragraph, or the paragraphs of a caption of several
  content: Array<Node> | Array<ParaBuilt>
}
export interface RootBlock extends Omit<Block, 'location'> {
  name: 'root'
  content: AstTree
  diagnostics?: Array<ParseDiagnostic>
}

// reported by the parser, not part of the document: a value that could not be
// read is dropped together with its attribute; an error is a mistake the norm
// names as one, after which the reading goes on
export interface ParseDiagnostic {
  severity: 'warning' | 'error'
  code:
    | 'value-unreadable'
    | 'directive-unreadable'
    | 'table-row-cells'
    | 'table-cell-outside-row'
    | 'table-mixed-separators'
    | 'table-source-unreadable'
    | 'table-source-empty'
    | 'table-source-deferred'
    | 'table-source-not-csv'
    | 'table-source-conflict'
    | 'table-header-invalid'
    | 'markup-code-unclosed'
    | 'markup-code-longer-run'
    | 'markup-code-foreign-closer'
    | 'markup-code-reserved'
    | 'markup-code-unsupported'
    | 'markup-code-unreadable'
    | 'markup-code-too-deep'
    | 'list-too-deep'
  message: string
  location: Location
}

/*
=begin pod :kind<export>

=head2 RecognitionEvent

What C<parse> puts in the C<recognition> list it is given: a line written as a
directive of a block whose name the parser does not know, with the kind of line, and a
directive line it could not read. The list is filled only when passed, and the tree is
the same either way.

=end pod
*/
export type RecognitionEvent =
  | {
      kind: 'unknown-directive'
      marker: 'begin' | 'for' | 'end' | 'abbreviated'
      name: string
      location: Location
    }
  | {
      kind: 'unreadable-directive'
      location: Location
    }

// pod6 definitions

export interface FormattingCodeB {
  type: 'fcode'
  name: 'B'
  content?: Array<Node>
}

export interface FormattingCodeC {
  type: 'fcode'
  name: 'C'
  content?: Array<Node>
}

export interface FormattingCodeE {
  type: 'fcode'
  name: 'E'
  content: Array<
    | {
        type: 'number'
        value: number
      }
    | {
        type: 'unicode_name'
        value: string
      }
    | {
        type: 'html_named'
        value: string
      }
  >
}
export interface FormattingCodeF {
  type: 'fcode'
  name: 'F'
  content: Array<{
    type: 'text'
    value: string
  }>
}

export interface FormattingCodeN {
  type: 'fcode'
  name: 'N'
  content?: Array<Node>
}

export interface FormattingCodeX {
  type: 'fcode'
  name: 'X'
  entry: Array<string> | null
  content?: Array<Node>
}

export interface FormattingCodeZ {
  type: 'fcode'
  name: 'Z'
  content?: Array<Node>
}

export interface FormattingCodeV {
  type: 'fcode'
  name: 'V'
  content?: Array<Node>
}

export interface FormattingCodeS {
  type: 'fcode'
  name: 'S'
  content?: Array<Node>
}

// M<text|Module :config>: the module is named after the bar; a renderer that cannot run it shows the text
export interface FormattingCodeM {
  type: 'fcode'
  name: 'M'
  module: string | null
  config: unknown
  content: Array<Node>
}

// P<text|source>: an inline picture; the node holds the picture node
export interface FormattingCodeP {
  type: 'fcode'
  name: 'P'
  content: Array<Image>
}

// Q<> and Y<> are reserved: shown as written, with the delimiters they were written with
export interface FormattingCodeReserved {
  type: 'fcode'
  name: 'Q' | 'Y'
  written: [string, string]
  content: Array<Node>
}

export interface FormattingCodeA {
  type: 'fcode'
  name: 'A'
  content: string | Text | [Text] // TODO: remove [Text] case
}

export interface FormattingCodeD {
  type: 'fcode'
  name: 'D'
  synonyms: Array<string>
  content: Array<Node>
}

export interface FormattingCodeL {
  type: 'fcode'
  name: 'L'
  meta: string | null
  config?: ConfigItem[]
  // a link the tree generated, such as a table of contents entry: the key of the
  // heading it leads to, bound apart from the names authors write
  headingRef?: string
  content: string | Text | Text[] // TODO: link content can contain other formatting codes
}

export interface FormattingCodeW {
  type: 'fcode'
  name: 'W'
  meta: string | null
  config?: ConfigItem[]
  content: Array<Node>
}

export interface FormattingCodeI {
  type: 'fcode'
  name: 'I'
  meta?: string
  content: Array<Node>
}
export interface FormattingCodeAny {
  type: 'fcode'
  name: string
  content?: Array<Node>
}

export interface Ambient {
  type: 'ambient'
  text: string // TODO: change type name to 'value'
  location: Location
  // the settings =config and =set gave text outside any block
  config?: ConfigItem[]
}

export interface Verbatim {
  type: 'verbatim'
  value: string
  guarded?: boolean
}

export interface Text {
  type: 'text'
  value: string
  guarded?: boolean
}
export interface Para {
  type: 'para'
  text: string
  margin: string
  location: Location
  // the settings =config and =set gave a paragraph written without a marker
  config?: ConfigItem[]
  content: Array<Node | FormattingCodes>
}

// The term of a definition: the parser marks it by name and gives it neither
// a margin nor a location, because it is cut out of the line the term stands on
export interface ParaTerm {
  type: 'para'
  name: 'term'
  text: string
  content: Array<Node | FormattingCodes>
}

export interface Code {
  type: 'code'
  text: string
  margin: string
  location: Location
  // the settings =config and =set gave code written without a marker
  config?: ConfigItem[]
  content: Array<Verbatim | string>
}

// blank line
export interface BlankLine {
  type: 'blankline'
}

// Special element for grouping list items
export interface List {
  type: 'list'
  level: string | number // TODO: eliminate string
  content: Array<BlockItem | BlockDefn | BlankLine | List>
  // the parser groups three kinds of list: plain items, items carrying a
  // checkbox, and the terms of a definition
  list: 'itemized' | 'task' | 'variable'
}

export interface ConfigItemKV {
  [key: string]: string | number | boolean
}
// TODO:: find this case
export interface BrokenConfigItem extends Omit<ConfigItem, 'type'> {}

export type ConfigItemType = 'boolean' | 'number' | 'string' | 'array' | 'map'

export interface ConfigItem {
  name: string
  value: boolean | string | number | Array<string | number | boolean> | ConfigItemKV
  type: ConfigItemType
  isFalse?: boolean
  // where a value the declaration does not carry came from: a =set before the
  // block or a =config default; a written attribute has no mark
  from?: 'set' | 'config'
}

//TODO: rename it to Config like Alias ?
export interface BlockConfig {
  name: string
  type: 'config'
  config: Array<ConfigItem>
  margin: string
}

export interface Alias {
  name: string
  type: 'alias'
  replacement: Array<string>
  margin: string
}

export interface Separator {
  type: 'separator'
  text: string
}
// the reader of Markdown sets it on every block it makes, so a writer can tell such a
// block from one an author wrote; no mark says nothing of where a block came from
export interface SourceFormatMark {
  sourceFormat?: 'markdown'
}

export interface Block extends SourceFormatMark {
  type: 'block'
  // HTML of Markdown inside a paragraph, a heading, a cell or a span is a part of the
  // line; anywhere else it is a block, which needs a blank line before and after it
  markdownHtml?: 'block' | 'inline'
  location: Location
  content: Array<Node>
  margin: string
  config?: Array<ConfigItem | BrokenConfigItem>
  id?: string // TODO: should it be non-optional?
  // set where the cover is declared and copied onto everything below it, so
  // content lifted out of the block still renders covered
  guarded?: boolean
  // the name the author wrote, where the tree names the block otherwise: a
  // =data-table is drawn as a table and found by its own name
  written?: string
  // on =include: the =set assignments written before it, for the block its
  // resolved content brings
  set?: ConfigItem[]
  // a :caption =set gave, read for the markup codes it holds
  caption?: BlockCaption
}

export interface BlockPod extends Block {
  name: 'pod'
}

export interface BlockData extends Block {
  name: 'data'
  // the body as written, kept when :allow has read markup codes in it
  dataText?: string
}

export interface BlockComment extends Block {
  name: 'comment'
}
export interface BlockDefn extends Block {
  //TODO: check defined list for extra fields
  name: 'defn'
}
export interface BlockItem extends Block {
  name: 'item'
  content: Array<Node>
  level: string | number // TODO: find source of string, must be number
  checked?: boolean
}

export interface BlockOutput extends Block {
  name: 'output'
}

export interface BlockInput extends Block {
  name: 'input'
}

export interface BlockInclude extends Block {
  name: 'include'
}

export interface BlockPara extends Block {
  name: 'para'
}

export interface BlockCode extends Block {
  name: 'code'
}

export interface BlockToc extends Block {
  name: 'toc'
}
export interface BlockMarkdown extends Block {
  name: 'markdown'
}
export interface BlockNested extends Block {
  name: 'nested'
}
export interface BlockHead extends Block {
  name: 'head'
  level: number | string //TODO: must be only number
  // set by the parse that read the heading, not taken from its text; a generated link
  // such as a table of contents entry finds the heading by it
  headingKey?: string
}
export interface BlockTable extends Omit<Block, 'content'> {
  name: 'table'
  content: Array<TableHead | TableSeparator | TableRow | BlankLine>
  align?: ('left' | 'center' | 'right' | null)[]
  // why text not always presents here
  text?: string
}
export interface TableCell extends SourceFormatMark {
  name: 'cell'
  type: 'block'
  content: Array<PodNode>
}
export interface TableRow extends SourceFormatMark {
  name: 'row'
  type: 'block'
  content: Array<TableCell>
}

export interface TableHead extends SourceFormatMark {
  name: 'row'
  type: 'block'
  content: Array<TableCell>
}
export interface TableSeparator {
  type: 'separator'
  text: string
}

export type BlockAny = BlockNamed

export interface BlockNamed extends Omit<Block, 'content'> {
  name: string
  // A semantic block holds whatever a block holds: the tuple of at most one
  // element that stood here described no document the parser produces, and
  // =begin DESCRIPTION with two items was already outside it.
  // RootBlock is kept for markdown chunks and included documents.
  content: Array<Node> | RootBlock
}

// TODO:deprecated
export interface BlockDiagram extends Omit<BlockNamed, 'content'> {
  name: 'Diagram'
  content: [Verbatim]
  custom?: { location: Location }
}
export interface BlockMermaid extends Omit<BlockNamed, 'content'> {
  name: 'Mermaid'
  content: [Verbatim]
  custom?: { location: Location }
}

export interface BlockFormula extends Omit<BlockNamed, 'content'> {
  name: 'formula'
  content: [Verbatim]
}

export type FormattingCodes =
  | FormattingCodeA
  | FormattingCodeC
  | FormattingCodeB
  | FormattingCodeD
  | FormattingCodeE
  | FormattingCodeF
  | FormattingCodeI
  | FormattingCodeL
  | FormattingCodeW
  | FormattingCodeN
  | FormattingCodeX
  | FormattingCodeZ
  | FormattingCodeV
  | FormattingCodeS
  | FormattingCodeM
  | FormattingCodeP
  | FormattingCodeReserved
  | FormattingCodeAny

export type PodNode =
  | Ambient //TODO: Needs move to outside of 'pod' block ?
  | BlockPod
  | BlockData
  | BlockFormula
  | BlockCode
  | BlankLine
  | BlockNested
  | BlockMarkdown
  | BlockOutput
  | BlockInput
  | BlockInclude
  | BlockPara
  | BlockHead
  | BlockComment
  | BlockDefn
  | string
  | Para
  | ParaTerm
  | ParaBuilt
  | Text
  | Code
  | BlockNamed
  | BlockAny
  | Verbatim
  | BlockTable
  | List
  | BlockConfig
  | BlockItem
  | Alias
  | BlockToc
  | BlockPicture
  // extra types
  | BlockImage
  | Image // :TODO: if it inline element, it should be in Para
  | RootBlock
  | Separator
  | BlockCaption
  // Fomatting codes
  | FormattingCodes
  | Toc
export type Node = PodNode
export type AstTree = Array<PodNode>
export type PodliteDocument = RootBlock
