// 本地 SQLite 用量存储（sql.js / WASM，无原生编译）：
// 明细表 records + 按小时/按天增量聚合表，写入时增量更新，查询无需全表扫描。
// 保留 90 天；仅主进程访问，渲染层不直读文件。
const fs = require('node:fs')
const path = require('node:path')
const initSqlJs = require('sql.js')

const SCHEMA = `
CREATE TABLE IF NOT EXISTS records (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  model TEXT,
  caller TEXT NOT NULL,
  endpoint TEXT,
  prompt_tokens INTEGER,
  output_tokens INTEGER,
  total_tokens INTEGER,
  cached_tokens INTEGER,
  speed REAL,
  ttft_ms REAL,
  cache_hit_rate REAL,
  avg_input_tokens INTEGER,
  generation_duration_ms REAL,
  duration_ms REAL,
  status INTEGER,
  done_reason TEXT,
  result TEXT,
  source TEXT,
  load_duration_ms REAL,
  raw_body_snippet TEXT,
  model_note TEXT
);
CREATE INDEX IF NOT EXISTS idx_records_at ON records(at);
CREATE INDEX IF NOT EXISTS idx_records_model ON records(model);
CREATE TABLE IF NOT EXISTS hourly_aggregate (
  bucket_start INTEGER PRIMARY KEY,
  requests INTEGER NOT NULL,
  tokens INTEGER NOT NULL,
  speed_sum REAL NOT NULL,
  speed_count INTEGER NOT NULL,
  ttft_sum REAL NOT NULL,
  ttft_count INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS daily_aggregate (
  bucket_start INTEGER PRIMARY KEY,
  requests INTEGER NOT NULL,
  tokens INTEGER NOT NULL,
  speed_sum REAL NOT NULL,
  speed_count INTEGER NOT NULL,
  ttft_sum REAL NOT NULL,
  ttft_count INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS model_config (
  model_name TEXT PRIMARY KEY,
  resident INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS deleted_models (
  model_name TEXT PRIMARY KEY,
  at INTEGER
);
`

const COLUMNS = [
  ['id', 'id'], ['at', 'at'], ['model', 'model'], ['caller', 'caller'], ['endpoint', 'endpoint'],
  ['promptTokens', 'prompt_tokens'], ['outputTokens', 'output_tokens'], ['totalTokens', 'total_tokens'],
  ['cachedTokens', 'cached_tokens'], ['speed', 'speed'], ['ttftMs', 'ttft_ms'],
  ['cacheHitRate', 'cache_hit_rate'], ['avgInputTokens', 'avg_input_tokens'],
  ['generationDurationMs', 'generation_duration_ms'], ['durationMs', 'duration_ms'],
  ['status', 'status'], ['doneReason', 'done_reason'], ['result', 'result'], ['source', 'source'],
  ['loadDurationMs', 'load_duration_ms'],
  ['rawBodySnippet', 'raw_body_snippet'], ['modelNote', 'model_note'],
]

function toRow(r) {
  return COLUMNS.map(([key]) => {
    const v = r[key]
    return v === undefined ? null : v
  })
}

function fromRow(row) {
  const out = {}
  for (let i = 0; i < COLUMNS.length; i++) out[COLUMNS[i][0]] = row[i]
  return out
}

const INSERT_SQL = `INSERT OR REPLACE INTO records (${COLUMNS.map(([, c]) => c).join(',')}) VALUES (${COLUMNS.map(() => '?').join(',')})`

function bucketStart(at, unit) {
  const d = new Date(at)
  return unit === 'hour'
    ? new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()).getTime()
    : new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function applyAggregateDelta(db, record, sign) {
  if (!record) return
  const tokens = record.totalTokens === null || record.totalTokens === undefined ? 0 : record.totalTokens
  const speed = record.speed === null || record.speed === undefined ? null : record.speed
  const ttft = record.ttftMs === null || record.ttftMs === undefined ? null : record.ttftMs
  const delta = [sign, sign * tokens, speed !== null ? sign * speed : 0, speed !== null ? sign : 0, ttft !== null ? sign * ttft : 0, ttft !== null ? sign : 0]
  for (const [table, unit] of [['hourly_aggregate', 'hour'], ['daily_aggregate', 'day']]) {
    const key = bucketStart(record.at, unit)
    if (sign < 0) {
      // 撤销旧值时只更新已有桶，避免插入负数聚合行
      db.run(
        `UPDATE ${table} SET
           requests = MAX(0, requests + ?),
           tokens = MAX(0, tokens + ?),
           speed_sum = speed_sum + ?,
           speed_count = MAX(0, speed_count + ?),
           ttft_sum = ttft_sum + ?,
           ttft_count = MAX(0, ttft_count + ?)
         WHERE bucket_start = ?`,
        [...delta, key],
      )
    } else {
      db.run(
        `INSERT INTO ${table} (bucket_start, requests, tokens, speed_sum, speed_count, ttft_sum, ttft_count)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(bucket_start) DO UPDATE SET
           requests = requests + excluded.requests,
           tokens = tokens + excluded.tokens,
           speed_sum = speed_sum + excluded.speed_sum,
           speed_count = speed_count + excluded.speed_count,
           ttft_sum = ttft_sum + excluded.ttft_sum,
           ttft_count = ttft_count + excluded.ttft_count`,
        [key, ...delta],
      )
    }
  }
}

class UsageDatabase {
  constructor(dbFile) {
    this.dbFile = dbFile
    this.db = null
  }

  async open() {
    const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm')
    const SQL = await initSqlJs({ locateFile: () => wasmPath })
    try {
      const buf = await fs.promises.readFile(this.dbFile)
      this.db = new SQL.Database(buf)
    } catch {
      this.db = new SQL.Database()
    }
    this.db.run(SCHEMA)
    // 旧版 SQLite 库补齐新增列，保证 SELECT * 列序与 COLUMNS 一致
    const cols = this.db.exec('PRAGMA table_info(records)')[0]?.values || []
    if (!cols.some((c) => c[1] === 'load_duration_ms')) {
      this.db.run('ALTER TABLE records ADD COLUMN load_duration_ms REAL')
    }
    if (!cols.some((c) => c[1] === 'raw_body_snippet')) {
      this.db.run('ALTER TABLE records ADD COLUMN raw_body_snippet TEXT')
    }
    if (!cols.some((c) => c[1] === 'model_note')) {
      this.db.run('ALTER TABLE records ADD COLUMN model_note TEXT')
    }
    return this.loadRecords()
  }

  loadRecords() {
    const stmt = this.db.prepare('SELECT * FROM records ORDER BY at ASC, id ASC')
    const rows = []
    while (stmt.step()) rows.push(fromRow(stmt.get()))
    stmt.free()
    return rows
  }

  loadMeta() {
    const out = {}
    const stmt = this.db.prepare('SELECT key, value FROM meta')
    while (stmt.step()) {
      const [k, v] = stmt.get()
      out[k] = v
    }
    stmt.free()
    return out
  }

  updateMeta(meta) {
    if (!meta) return null
    this.db.run('BEGIN TRANSACTION')
    try {
      for (const [key, value] of Object.entries(meta)) {
        this.db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [key, value === null || value === undefined ? null : String(value)])
      }
      this.db.run('COMMIT')
    } catch (err) {
      try { this.db.run('ROLLBACK') } catch {}
      throw err
    }
    return Buffer.from(this.db.export())
  }

  /** 按增量操作刷新明细与聚合表，返回可原子落盘的 Buffer */
  applyOps(ops) {
    if (!ops || ops.length === 0) return null
    this.db.run('BEGIN TRANSACTION')
    try {
      for (const op of ops) {
        if (op.before) {
          applyAggregateDelta(this.db, op.before, -1)
          this.db.run('DELETE FROM records WHERE id = ?', [op.before.id])
        }
        if (op.after) {
          this.db.run(INSERT_SQL, toRow(op.after))
          applyAggregateDelta(this.db, op.after, 1)
        }
      }
      this.db.run('COMMIT')
    } catch (err) {
      try { this.db.run('ROLLBACK') } catch {}
      throw err
    }
    return Buffer.from(this.db.export())
  }

  /** 清理 90 天之前数据，同时清理两张聚合表 */
  cleanup(cutoff) {
    this.db.run('BEGIN TRANSACTION')
    try {
      this.db.run('DELETE FROM records WHERE at < ?', [cutoff])
      this.db.run('DELETE FROM hourly_aggregate WHERE bucket_start < ?', [cutoff])
      this.db.run('DELETE FROM daily_aggregate WHERE bucket_start < ?', [cutoff])
      this.db.run('COMMIT')
    } catch (err) {
      try { this.db.run('ROLLBACK') } catch {}
      throw err
    }
    return Buffer.from(this.db.export())
  }

  /** 从旧版 JSON 迁移历史记录（一次性） */
  importRecords(records) {
    if (!Array.isArray(records) || records.length === 0) return null
    this.db.run('BEGIN TRANSACTION')
    try {
      for (const r of records) {
        if (!r || typeof r.id !== 'number' || typeof r.at !== 'number') continue
        this.db.run(INSERT_SQL, toRow(r))
        applyAggregateDelta(this.db, r, 1)
      }
      this.db.run('COMMIT')
    } catch (err) {
      try { this.db.run('ROLLBACK') } catch {}
      throw err
    }
    return Buffer.from(this.db.export())
  }

  /** 新表首次创建时立即落盘，避免下次启动前配置丢失 */
  exportBuffer() {
    return this.db ? Buffer.from(this.db.export()) : null
  }

  loadModelConfigs() {
    const out = []
    if (!this.db) return out
    const stmt = this.db.prepare('SELECT model_name, resident FROM model_config WHERE resident = 1')
    while (stmt.step()) {
      const [name, resident] = stmt.get()
      if (typeof name === 'string' && Number(resident) === 1) out.push(name)
    }
    stmt.free()
    return out
  }

  loadDeletedModels() {
    const out = []
    if (!this.db) return out
    const stmt = this.db.prepare('SELECT model_name FROM deleted_models')
    while (stmt.step()) {
      const [name] = stmt.get()
      if (typeof name === 'string') out.push(name)
    }
    stmt.free()
    return out
  }

  setModelResident(name, resident, now = Date.now()) {
    if (!this.db) return null
    this.db.run('BEGIN TRANSACTION')
    try {
      this.db.run(
        'INSERT OR REPLACE INTO model_config (model_name, resident, updated_at) VALUES (?, ?, ?)',
        [name, resident ? 1 : 0, now],
      )
      this.db.run('COMMIT')
    } catch (err) {
      try { this.db.run('ROLLBACK') } catch {}
      throw err
    }
    return Buffer.from(this.db.export())
  }

  /** 删除模型：清除 model_config 记录，同时登记已删除标记供消耗分布展示 */
  markModelDeleted(name, now = Date.now()) {
    if (!this.db) return null
    this.db.run('BEGIN TRANSACTION')
    try {
      this.db.run('DELETE FROM model_config WHERE model_name = ?', [name])
      this.db.run('INSERT OR REPLACE INTO deleted_models (model_name, at) VALUES (?, ?)', [name, now])
      this.db.run('COMMIT')
    } catch (err) {
      try { this.db.run('ROLLBACK') } catch {}
      throw err
    }
    return Buffer.from(this.db.export())
  }

  close() {
    if (this.db) { this.db.close(); this.db = null }
  }
}

module.exports = { UsageDatabase }
