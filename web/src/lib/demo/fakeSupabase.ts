// In-memory stand-in for the Supabase client used when NEXT_PUBLIC_DEMO_MODE=1.
//
// It emulates the subset of the PostgREST query builder this app actually uses
// (select with `alias:table!fk(cols)` / `table(cols)` / `table(count)` embeds,
// eq/neq/in/is/gt/gte/lt/lte/contains/match/ilike, order, limit, range,
// single/maybeSingle, `{ count: "exact", head: true }`) over the fictional demo
// dataset, plus the handful of read RPCs the public pages call. Every write,
// sign-in and upload is refused with a Turkish "demo" error, so the demo can't
// accept user content and never talks to a real backend.

import { demoTables, demoRpc, type Row } from "./dataset";

export const DEMO_WRITE_MESSAGE =
  "Bu bir demo sürümüdür: içerik ekleme, düzenleme ve hesap işlemleri kapalıdır.";

type PgError = { message: string; code: string; details?: string; hint?: string };
type Result = { data: unknown; error: PgError | null; count?: number | null; status: number };

const demoError = (): PgError => ({ message: DEMO_WRITE_MESSAGE, code: "DEMO_READ_ONLY" });

// Primary key per table (default "id").
const PK: Record<string, string> = { cities: "code" };
// Reverse relations that are one-to-one (UNIQUE fk) — PostgREST returns an object.
const ONE_TO_ONE = new Set(["review_responses.review_id", "fact_responses.fact_id"]);

const singular = (t: string) => (t.endsWith("ies") ? t.slice(0, -3) + "y" : t.replace(/s$/, ""));

interface Relation {
  kind: "one" | "many";
  target: string;
  localCol: string;
  foreignCol: string;
}

function hasColumn(table: string, col: string): boolean {
  const rows = demoTables[table] ?? [];
  return rows.some((r) => col in r) || (rows.length === 0 && col.endsWith("_id"));
}

function resolveRelation(base: string, target: string, fk?: string): Relation {
  if (fk) {
    const stem = fk.replace(/_fkey$/, "");
    for (const owner of [base, target]) {
      if (stem.startsWith(owner + "_")) {
        const col = stem.slice(owner.length + 1);
        if (owner === base && owner !== target) {
          return { kind: "one", target, localCol: col, foreignCol: PK[target] ?? "id" };
        }
        return {
          kind: ONE_TO_ONE.has(`${target}.${col}`) ? "one" : "many",
          target,
          localCol: PK[base] ?? "id",
          foreignCol: col,
        };
      }
    }
  }
  const fwd = `${singular(target)}_id`;
  if (hasColumn(base, fwd)) return { kind: "one", target, localCol: fwd, foreignCol: PK[target] ?? "id" };
  const rev = `${singular(base)}_id`;
  return { kind: "many", target, localCol: PK[base] ?? "id", foreignCol: rev };
}

// ── select-string parsing ──────────────────────────────────────────────
interface Field {
  kind: "star" | "col" | "embed";
  name: string; // column, or embed alias (defaults to target table)
  target?: string;
  fk?: string;
  inner?: Field[];
  countOnly?: boolean;
}

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function parseSelect(s: string): Field[] {
  return splitTop(s.replace(/\s+/g, " ")).map((part): Field => {
    if (part === "*") return { kind: "star", name: "*" };
    const m = part.match(/^(?:([\w]+):)?([\w]+)(?:!([\w]+))?\((.*)\)$/);
    if (m) {
      const [, alias, target, fk, inner] = m;
      const innerTrim = inner.trim();
      return {
        kind: "embed",
        name: alias ?? target,
        target,
        fk,
        countOnly: innerTrim === "count",
        inner: innerTrim === "count" ? [] : parseSelect(innerTrim || "*"),
      };
    }
    return { kind: "col", name: part.replace(/^.*:/, "") };
  });
}

function project(table: string, row: Row, fields: Field[]): Row {
  const out: Row = {};
  for (const f of fields) {
    if (f.kind === "star") Object.assign(out, row);
    else if (f.kind === "col") out[f.name] = row[f.name] ?? null;
    else {
      const rel = resolveRelation(table, f.target!, f.fk);
      const rows = (demoTables[rel.target] ?? []).filter(
        (r) => r[rel.foreignCol] != null && r[rel.foreignCol] === row[rel.localCol],
      );
      if (f.countOnly) out[f.name] = [{ count: rows.length }];
      else if (rel.kind === "one") out[f.name] = rows[0] ? project(rel.target, rows[0], f.inner!) : null;
      else out[f.name] = rows.map((r) => project(rel.target, r, f.inner!));
    }
  }
  return out;
}

// ── comparison helpers ─────────────────────────────────────────────────
function cmp(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return String(a).localeCompare(String(b), "tr");
}

function likeToRegex(pattern: string): RegExp {
  const esc = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".");
  return new RegExp(`^${esc}$`, "i");
}

type Pred = (r: Row) => boolean;

class QueryBuilder implements PromiseLike<Result> {
  private preds: Pred[] = [];
  private orders: Array<{ col: string; asc: boolean; nullsFirst?: boolean }> = [];
  private from = 0;
  private to: number | null = null;
  private mode: "many" | "single" | "maybeSingle" = "many";
  private fields: Field[] = [{ kind: "star", name: "*" }];
  private countMode = false;
  private head = false;
  private write = false;

  constructor(private table: string) {}

  select(columns = "*", opts?: { count?: string; head?: boolean }) {
    this.fields = parseSelect(columns);
    this.countMode = !!opts?.count;
    this.head = !!opts?.head;
    return this;
  }
  // Writes: chainable, always refused.
  insert() { this.write = true; return this; }
  update() { this.write = true; return this; }
  upsert() { this.write = true; return this; }
  delete() { this.write = true; return this; }

  eq(col: string, v: unknown) { this.preds.push((r) => r[col] === v); return this; }
  neq(col: string, v: unknown) { this.preds.push((r) => r[col] !== v); return this; }
  gt(col: string, v: unknown) { this.preds.push((r) => r[col] != null && cmp(r[col], v) > 0); return this; }
  gte(col: string, v: unknown) { this.preds.push((r) => r[col] != null && cmp(r[col], v) >= 0); return this; }
  lt(col: string, v: unknown) { this.preds.push((r) => r[col] != null && cmp(r[col], v) < 0); return this; }
  lte(col: string, v: unknown) { this.preds.push((r) => r[col] != null && cmp(r[col], v) <= 0); return this; }
  in(col: string, vs: readonly unknown[]) { this.preds.push((r) => vs.includes(r[col])); return this; }
  is(col: string, v: unknown) { this.preds.push((r) => (r[col] ?? null) === v); return this; }
  ilike(col: string, p: string) { const re = likeToRegex(p); this.preds.push((r) => re.test(String(r[col] ?? ""))); return this; }
  like(col: string, p: string) { return this.ilike(col, p); }
  contains(col: string, vs: unknown[]) {
    this.preds.push((r) => Array.isArray(r[col]) && vs.every((v) => (r[col] as unknown[]).includes(v)));
    return this;
  }
  match(obj: Record<string, unknown>) { for (const [k, v] of Object.entries(obj)) this.eq(k, v); return this; }
  not(col: string, op: string, v: unknown) {
    const p = new QueryBuilder(this.table);
    (p as unknown as Record<string, (c: string, x: unknown) => QueryBuilder>)[op]?.(col, v);
    const inner = p.preds[0] ?? (() => false);
    this.preds.push((r) => !inner(r));
    return this;
  }
  or() { return this; } // unused by the app; accept and ignore
  filter(col: string, op: string, v: unknown) {
    const fn = (this as unknown as Record<string, (c: string, x: unknown) => QueryBuilder>)[op];
    return fn ? fn.call(this, col, v) : this;
  }
  order(col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.orders.push({ col, asc: opts?.ascending ?? true, nullsFirst: opts?.nullsFirst });
    return this;
  }
  limit(n: number) { this.to = this.from + n - 1; return this; }
  range(a: number, b: number) { this.from = a; this.to = b; return this; }
  single() { this.mode = "single"; return this; }
  maybeSingle() { this.mode = "maybeSingle"; return this; }
  abortSignal() { return this; }
  returns() { return this; }

  private run(): Result {
    if (this.write) return { data: null, error: demoError(), status: 403 };
    let rows = (demoTables[this.table] ?? []).filter((r) => this.preds.every((p) => p(r)));
    const count = rows.length;
    if (this.orders.length) {
      rows = [...rows].sort((a, b) => {
        for (const o of this.orders) {
          const av = a[o.col] ?? null;
          const bv = b[o.col] ?? null;
          if (av === bv) continue;
          const nullsFirst = o.nullsFirst ?? !o.asc;
          if (av === null) return nullsFirst ? -1 : 1;
          if (bv === null) return nullsFirst ? 1 : -1;
          const c = cmp(av, bv);
          if (c !== 0) return o.asc ? c : -c;
        }
        return 0;
      });
    }
    rows = rows.slice(this.from, this.to == null ? undefined : this.to + 1);
    if (this.head) return { data: null, error: null, count, status: 200 };
    const data = rows.map((r) => project(this.table, r, this.fields));
    if (this.mode === "single" || this.mode === "maybeSingle") {
      if (data.length === 1) return { data: data[0], error: null, count: this.countMode ? count : null, status: 200 };
      if (data.length === 0 && this.mode === "maybeSingle") return { data: null, error: null, status: 200 };
      return {
        data: null,
        error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
        status: 406,
      };
    }
    return { data, error: null, count: this.countMode ? count : null, status: 200 };
  }

  then<A = Result, B = never>(
    onfulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve()
      .then(() => this.run())
      .then(onfulfilled, onrejected);
  }
}

class RpcCall implements PromiseLike<Result> {
  private mode: "many" | "single" | "maybeSingle" = "many";
  constructor(private name: string, private args: Record<string, unknown>) {}
  single() { this.mode = "single"; return this; }
  maybeSingle() { this.mode = "maybeSingle"; return this; }
  private run(): Result {
    const fn = demoRpc[this.name];
    if (!fn) return { data: null, error: demoError(), status: 403 };
    const data = fn(this.args ?? {});
    if (this.mode !== "many" && Array.isArray(data)) {
      return { data: data[0] ?? null, error: null, status: 200 };
    }
    return { data, error: null, status: 200 };
  }
  then<A = Result, B = never>(
    onfulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve()
      .then(() => this.run())
      .then(onfulfilled, onrejected);
  }
}

// ── auth / storage stubs ───────────────────────────────────────────────
const authErr = { message: DEMO_WRITE_MESSAGE, name: "AuthApiError", status: 403 };
const auth = {
  getUser: async () => ({ data: { user: null }, error: null }),
  getSession: async () => ({ data: { session: null }, error: null }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  signOut: async () => ({ error: null }),
  signInWithPassword: async () => ({ data: { user: null, session: null }, error: authErr }),
  signUp: async () => ({ data: { user: null, session: null }, error: authErr }),
  signInWithOtp: async () => ({ data: { user: null, session: null }, error: authErr }),
  signInWithOAuth: async () => ({ data: { provider: null, url: null }, error: authErr }),
  resetPasswordForEmail: async () => ({ data: null, error: authErr }),
  updateUser: async () => ({ data: { user: null }, error: authErr }),
  verifyOtp: async () => ({ data: { user: null, session: null }, error: authErr }),
  refreshSession: async () => ({ data: { user: null, session: null }, error: null }),
  exchangeCodeForSession: async () => ({ data: { user: null, session: null }, error: authErr }),
};

const storage = {
  from: () => ({
    upload: async () => ({ data: null, error: authErr }),
    remove: async () => ({ data: [], error: null }),
    list: async () => ({ data: [], error: null }),
    createSignedUrl: async () => ({ data: null, error: authErr }),
    getPublicUrl: (path: string) => ({ data: { publicUrl: `/demo/${path}` } }),
  }),
};

export function createDemoSupabaseClient() {
  return {
    from: (table: string) => new QueryBuilder(table),
    rpc: (name: string, args: Record<string, unknown> = {}) => new RpcCall(name, args),
    auth,
    storage,
    channel: () => ({ on() { return this; }, subscribe() { return this; }, unsubscribe() {} }),
    removeChannel: async () => "ok",
  };
}
