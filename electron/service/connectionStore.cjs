const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const DEFAULT_FILE = path.join(os.homedir(), 'AppData', 'Roaming', 'ModelDeck', 'connections.json')
const RETENTION_DAYS = 7
const MAX_RECORDS = 500
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000
const DEBOUNCE_MS = 1000

function emptyStore(now = Date.now()) {
  return {
    retentionDays: RETENTION_DAYS,
    maxRecords: MAX_RECORDS,
    lastCleanupAt: now,
    cappedByCount: false,
    records: [],
  }
}

function isValidRecord(r) {
  return Boolean(
    r
    && typeof r.id === 'string'
    && Number.isFinite(Number(r.firstSeen))
    && Number.isFinite(Number(r.lastSeen)),
  )
}

/** 连接历史持久化：仅存已断开连接，活跃连接永不落盘 */
class ConnectionStore {
  constructor(options = {}) {
    this.filePath = options.filePath || DEFAULT_FILE
    this.retentionDays = options.retentionDays || RETENTION_DAYS
    this.maxRecords = options.maxRecords || MAX_RECORDS
    this.cleanupIntervalMs = options.cleanupIntervalMs || CLEANUP_INTERVAL_MS
    this.debounceMs = options.debounceMs ?? DEBOUNCE_MS
    this.store = emptyStore()
    this.loadError = null
    this.flushTimer = null
    this.dirty = false
  }

  /** 启动加载 + 立即过期清理；损坏时备份为 .bak 并重建空结构，不阻塞启动 */
  init() {
    const now = Date.now()
    try {
      const text = fs.readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(text)
      if (!parsed || !Array.isArray(parsed.records) || !parsed.records.every(isValidRecord)) {
        throw new Error('连接历史文件格式不正确')
      }
      this.store = {
        retentionDays: this.retentionDays,
        maxRecords: this.maxRecords,
        lastCleanupAt: Number(parsed.lastCleanupAt) || now,
        cappedByCount: Boolean(parsed.cappedByCount),
        records: parsed.records.map((r) => ({
          id: String(r.id),
          caller: String(r.caller || '未知进程'),
          exePath: typeof r.exePath === 'string' ? r.exePath : '',
          pid: Number(r.pid) || 0,
          source: String(r.source || '本机'),
          firstSeen: Number(r.firstSeen),
          lastSeen: Number(r.lastSeen),
          duration: Number.isFinite(Number(r.duration))
            ? Number(r.duration)
            : Math.max(0, Number(r.lastSeen) - Number(r.firstSeen)),
          isZombie: Boolean(r.isZombie),
        })),
      }
      this.cleanup(now, false)
    } catch (err) {
      this.loadError = err?.message || '读取连接历史失败'
      try {
        if (fs.existsSync(this.filePath)) {
          const backup = `${this.filePath}.bak`
          try { fs.unlinkSync(backup) } catch {}
          fs.renameSync(this.filePath, backup)
        }
      } catch {}
      this.store = emptyStore(now)
      this.dirty = true
      // 损坏后重建的空结构立即落盘，保证 connections.json 存在且结构完整
      this.flushNow()
    }
    return this.getStats()
  }

  /** 连接断开时写入一条历史记录；不在连接存续期间反复写盘 */
  addHistory(record, now = Date.now()) {
    if (!record || typeof record.id !== 'string') return false
    const lastSeen = Number(record.lastSeen) || now
    const firstSeen = Number(record.firstSeen) || lastSeen
    const entry = {
      id: record.id,
      caller: String(record.caller || '未知进程'),
      exePath: typeof record.exePath === 'string' ? record.exePath : '',
      pid: Number(record.pid) || 0,
      source: String(record.source || '本机'),
      firstSeen,
      lastSeen,
      duration: Math.max(0, Number(record.duration) || (lastSeen - firstSeen)),
      isZombie: Boolean(record.isZombie),
    }
    if (this.store.records.some((r) => r.id === entry.id)) return false
    this.store.records.push(entry)
    this.store.records.sort((a, b) => b.lastSeen - a.lastSeen)
    this.dirty = true
    // 每次新增历史连接后：超过条数上限立即清理；否则距上次清理 > 1 小时执行清理
    if (this.store.records.length > this.maxRecords || now - this.store.lastCleanupAt > this.cleanupIntervalMs) {
      this.cleanup(now, false)
    }
    this.scheduleFlush()
    return true
  }

  getHistory() {
    return this.store.records.slice()
  }

  getStats() {
    return {
      retentionDays: this.retentionDays,
      maxRecords: this.maxRecords,
      total: this.store.records.length,
      capped: this.store.cappedByCount && this.store.records.length >= this.maxRecords,
      lastCleanupAt: this.store.lastCleanupAt,
      loadError: this.loadError,
    }
  }

  /** 先按 7 天时间淘汰，再按 500 条上限淘汰最旧；记录数变化超过 20% 立即落盘 */
  cleanup(now = Date.now(), forceFlush = true) {
    const before = this.store.records.length
    const cutoff = now - this.retentionDays * 24 * 60 * 60 * 1000
    let kept = this.store.records.filter((r) => r.lastSeen >= cutoff)
    const removedByTime = before - kept.length
    kept.sort((a, b) => b.lastSeen - a.lastSeen)
    const removedByCount = Math.max(0, kept.length - this.maxRecords)
    if (removedByCount > 0) kept = kept.slice(0, this.maxRecords)
    this.store.records = kept
    // 条数上限淘汰过记录后，只要仍保持在上限即持续标记，避免后续清理把「已保留最近 500 条」提示抹掉
    this.store.cappedByCount = removedByCount > 0
      || (this.store.cappedByCount && kept.length >= this.maxRecords)
    this.store.lastCleanupAt = now
    const removed = removedByTime + removedByCount
    if (removed > 0) {
      this.dirty = true
      if (forceFlush || (before > 0 && removed / before > 0.2)) this.flushNow()
      else this.scheduleFlush()
    }
    return { removedByTime, removedByCount, before, after: kept.length }
  }

  scheduleFlush() {
    if (this.flushTimer) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      this.flushNow()
    }, this.debounceMs)
  }

  flushNow() {
    if (!this.dirty) return true
    const dir = path.dirname(this.filePath)
    const tmp = `${this.filePath}.tmp`
    try {
      fs.mkdirSync(dir, { recursive: true })
      const payload = {
        retentionDays: this.retentionDays,
        maxRecords: this.maxRecords,
        lastCleanupAt: this.store.lastCleanupAt,
        cappedByCount: this.store.cappedByCount,
        records: this.store.records,
      }
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8')
      try {
        fs.renameSync(tmp, this.filePath)
      } catch {
        try { fs.unlinkSync(this.filePath) } catch {}
        fs.renameSync(tmp, this.filePath)
      }
      this.dirty = false
      return true
    } catch (err) {
      this.loadError = err?.message || '写入连接历史失败'
      try { fs.unlinkSync(tmp) } catch {}
      // 文件读写异常静默降级，仅在内存中维护连接记录
      return false
    }
  }

  /** 应用退出前执行一次清理并同步落盘；绝不写入活跃连接 */
  dispose() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    this.cleanup(Date.now(), false)
    this.flushNow()
  }
}

module.exports = { ConnectionStore, RETENTION_DAYS, MAX_RECORDS, DEFAULT_FILE }
