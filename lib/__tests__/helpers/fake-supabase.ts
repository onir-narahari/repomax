// In-memory stand-in for the Supabase admin client, covering what the PR
// impact pipeline uses: from().select/insert/upsert/delete/eq/in/order/limit/
// maybeSingle, and rpc('match_code_chunks') with a real cosine search.
// It also records the largest insert and `.in()` list, so tests can check
// that writes are batched.

type Row = Record<string, unknown>

export const db = {
  tables: {} as Record<string, Row[]>,
  maxInsertRows: 0,
  maxInList: 0,
  reset() {
    this.tables = {}
    this.maxInsertRows = 0
    this.maxInList = 0
  },
}

const table = (name: string) => (db.tables[name] ??= [])

class Query {
  private filters: Array<(r: Row) => boolean> = []
  private op: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select'
  private rows: Row[] = []
  private conflict: string[] = []
  private sort: { col: string; asc: boolean } | null = null
  private max = Infinity
  private single = false
  constructor(private name: string) {}
  select() { return this }
  insert(rows: Row | Row[]) { this.op = 'insert'; this.rows = [rows].flat(); return this }
  upsert(rows: Row | Row[], opts: { onConflict: string }) {
    this.op = 'upsert'; this.rows = [rows].flat(); this.conflict = opts.onConflict.split(','); return this
  }
  update(row: Row) { this.op = 'update'; this.rows = [row]; return this }
  delete() { this.op = 'delete'; return this }
  eq(col: string, v: unknown) { this.filters.push((r) => r[col] === v); return this }
  gte(col: string, v: string) { this.filters.push((r) => String(r[col]) >= v); return this }
  in(col: string, vs: unknown[]) {
    db.maxInList = Math.max(db.maxInList, vs.length)
    this.filters.push((r) => vs.includes(r[col])); return this
  }
  order(col: string, o: { ascending: boolean }) { this.sort = { col, asc: o.ascending }; return this }
  limit(n: number) { this.max = n; return this }
  maybeSingle() { this.single = true; return this }
  private match = (r: Row) => this.filters.every((f) => f(r))
  private exec() {
    const t = table(this.name)
    if (this.op === 'insert' || this.op === 'upsert') {
      db.maxInsertRows = Math.max(db.maxInsertRows, this.rows.length)
      for (const row of this.rows) {
        const full = { created_at: new Date().toISOString(), ...row }
        const i = this.op === 'upsert' ? t.findIndex((r) => this.conflict.every((c) => r[c] === row[c])) : -1
        if (i >= 0) t[i] = { ...t[i], ...row } // like Postgres: columns not given keep their value
        else t.push(full)
      }
      return { data: null, error: null }
    }
    if (this.op === 'update') {
      const changed = t.filter(this.match)
      db.tables[this.name] = t.map((r) => (changed.includes(r) ? { ...r, ...this.rows[0] } : r))
      return { data: changed, error: null }
    }
    if (this.op === 'delete') {
      db.tables[this.name] = t.filter((r) => !this.match(r))
      return { data: null, error: null }
    }
    let out = t.filter(this.match)
    if (this.sort) {
      const { col, asc } = this.sort
      out = [...out].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (asc ? 1 : -1))
    }
    out = out.slice(0, this.max)
    return { data: this.single ? (out[0] ?? null) : out, error: null }
  }
  then<T>(resolve: (v: ReturnType<Query['exec']>) => T) { return Promise.resolve(this.exec()).then(resolve) }
}

const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b) || 1)

const client = {
  from: (name: string) => new Query(name),
  rpc: async (_fn: string, p: { p_repo: string; p_query: number[]; p_count: number; p_exclude: string[] }) => ({
    data: table('repo_code_chunks')
      .filter((c) => c.repo === p.p_repo && !p.p_exclude.includes(c.path as string))
      .map((c) => ({ ...c, similarity: cosine(c.embedding as number[], p.p_query) }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, p.p_count),
    error: null,
  }),
}

export function createAdminClient() {
  return client
}
