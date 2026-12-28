"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.UsageService = exports.UNKNOWN_HISTORY_NOTE = exports.PARSE_ERROR_NOTE = exports.UNKNOWN_HISTORY_LABEL = exports.PARSE_ERROR_LABEL = exports.UNKNOWN_HISTORY_MODEL = exports.PARSE_ERROR_MODEL = void 0;
exports.displayUsageModel = displayUsageModel;
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
/** 特殊模型标记：请求体解析失败 / 历史记录无法追溯 */
exports.PARSE_ERROR_MODEL = '__parse_error__';
exports.UNKNOWN_HISTORY_MODEL = '__unknown__';
exports.PARSE_ERROR_LABEL = '解析失败';
exports.UNKNOWN_HISTORY_LABEL = '未知（历史）';
exports.PARSE_ERROR_NOTE = '请求体解析失败，无法识别模型，点击查看明细';
exports.UNKNOWN_HISTORY_NOTE = '历史记录，无法追溯模型名';
function displayUsageModel(model) {
    if (model === exports.PARSE_ERROR_MODEL)
        return exports.PARSE_ERROR_LABEL;
    if (model === exports.UNKNOWN_HISTORY_MODEL || !model || !String(model).trim())
        return exports.UNKNOWN_HISTORY_LABEL;
    return String(model).trim();
}
const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_FIRST_READ_BYTES = 50 * 1024 * 1024;
const FIRST_READ_TAIL_BYTES = 5 * 1024 * 1024;
const LARGE_LOG_BYTES = 200 * 1024 * 1024;
const PARSE_BUDGET_MS = 100;
const WRITE_DEBOUNCE_MS = 500;
const CORRELATE_WINDOW_MS = 5000;
const INFERENCE_PATHS = new Set(['/api/generate', '/api/chat']);
const METRICS_URL = 'http://127.0.0.1:11434/metrics';
function classifyResult(status, doneReason) {
    if (status !== null && status >= 400)
        return 'failed';
    if (doneReason === 'length')
        return 'truncated';
    if (doneReason === 'stop' || status === 200)
        return 'success';
    return 'failed';
}
function computeCacheHitRate(cached, prompt) {
    if (cached === null || prompt === null || prompt <= 0)
        return null;
    return Math.round((cached / prompt) * 1000) / 10;
}
function computeTtftMs(loadNs, promptEvalNs) {
    if (loadNs === null && promptEvalNs === null)
        return null;
    const total = (loadNs || 0) + (promptEvalNs || 0);
    return total > 0 ? Math.round((total / 1e6) * 100) / 100 : null;
}
/** 从原始请求体立即解析 model 字段；解析失败返回 null */
function parseModelFromBody(rawBody) {
    if (typeof rawBody !== 'string' || !rawBody.trim())
        return null;
    try {
        const parsed = JSON.parse(rawBody);
        if (!parsed || typeof parsed !== 'object')
            return null;
        const m = parsed.model;
        if (typeof m !== 'string' || !m.trim())
            return null;
        return m.trim();
    }
    catch {
        return null;
    }
}
function safeToken(v) {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}
function bodySnippet(rawBody) {
    if (typeof rawBody !== 'string' || !rawBody.trim())
        return null;
    return rawBody.trim().slice(0, 200);
}
function resolveObservedModel(call) {
    const fromField = typeof call.model === 'string' ? call.model.trim() : '';
    const model = fromField || parseModelFromBody(call.rawBody);
    if (model)
        return { model, rawBodySnippet: null, modelNote: null };
    return {
        model: exports.PARSE_ERROR_MODEL,
        rawBodySnippet: bodySnippet(call.rawBody),
        modelNote: exports.PARSE_ERROR_NOTE,
    };
}
function normalizeRecord(r) {
    const status = typeof r.status === 'number' ? r.status : null;
    const doneReason = typeof r.doneReason === 'string' ? r.doneReason : null;
    const modelRaw = typeof r.model === 'string' ? r.model.trim() : '';
    const model = modelRaw
        ? (modelRaw === exports.PARSE_ERROR_LABEL ? exports.PARSE_ERROR_MODEL : modelRaw === exports.UNKNOWN_HISTORY_LABEL ? exports.UNKNOWN_HISTORY_MODEL : modelRaw)
        : exports.UNKNOWN_HISTORY_MODEL;
    const promptTokens = safeToken(r.promptTokens);
    const outputTokens = safeToken(r.outputTokens);
    const totalTokens = safeToken(r.totalTokens) || promptTokens + outputTokens;
    return {
        ...r,
        model,
        promptTokens,
        outputTokens,
        totalTokens,
        rawBodySnippet: typeof r.rawBodySnippet === 'string' ? r.rawBodySnippet.slice(0, 200) : null,
        modelNote: typeof r.modelNote === 'string' && r.modelNote
            ? r.modelNote
            : (model === exports.UNKNOWN_HISTORY_MODEL ? exports.UNKNOWN_HISTORY_NOTE : null),
        ttftMs: typeof r.ttftMs === 'number' && Number.isFinite(r.ttftMs) ? r.ttftMs : null,
        loadDurationMs: typeof r.loadDurationMs === 'number' && Number.isFinite(r.loadDurationMs) ? r.loadDurationMs : null,
        cacheHitRate: typeof r.cacheHitRate === 'number' && Number.isFinite(r.cacheHitRate) ? r.cacheHitRate : null,
        avgInputTokens: typeof r.avgInputTokens === 'number' && Number.isFinite(r.avgInputTokens) ? r.avgInputTokens : null,
        doneReason,
        result: r.result === 'success' || r.result === 'truncated' || r.result === 'failed'
            ? r.result
            : classifyResult(status, doneReason),
        source: r.source === 'observed' || r.source === 'both' || r.source === 'metrics' ? r.source : 'log',
    };
}
function electronModule() {
    try {
        return require('electron');
    }
    catch {
        return null;
    }
}
function appDataDir() {
    const electron = electronModule();
    try {
        if (electron?.app?.getPath)
            return electron.app.getPath('appData');
    }
    catch { }
    return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
}
function emptyState() {
    return {
        version: 1,
        customLogPath: null,
        logPath: null,
        offset: 0,
        partialLine: '',
        records: [],
        dailyIndex: {},
        lastParsedAt: null,
        lastCleanupAt: 0,
        lastWriteBytes: 0,
        truncatedNotice: false,
    };
}
function parseSlogTime(value) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
}
function parseGinTime(dateStr, timeStr) {
    const [y, mo, d] = dateStr.split('/').map(Number);
    const [h, mi, s] = timeStr.split(':').map(Number);
    if (!y || !mo || !d)
        return null;
    const dt = new Date(y, mo - 1, d, h || 0, mi || 0, s || 0);
    return Number.isFinite(dt.getTime()) ? dt.getTime() : null;
}
function parseDurationMs(raw) {
    const s = String(raw || '').trim();
    const m = s.match(/^([\d.]+)\s*(ns|us|µs|ms|s|m)(?:[a-z]*)$/i);
    if (!m)
        return null;
    const v = Number(m[1]);
    if (!Number.isFinite(v))
        return null;
    switch (m[2].toLowerCase()) {
        case 'ns': return v / 1e6;
        case 'us':
        case 'µs': return v / 1000;
        case 'ms': return v;
        case 's': return v * 1000;
        case 'm': return v * 60 * 1000;
        default: return null;
    }
}
function extractKeyValue(line, key) {
    const m = line.match(new RegExp(`(?:^|\\s)${key}=("(?:[^"\\\\]|\\\\.)*"|\\S+)`));
    if (!m)
        return null;
    let v = m[1];
    if (v.startsWith('"') && v.endsWith('"'))
        v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    return v;
}
function numberOrNull(v) {
    if (v === null || v === '')
        return null;
    const n = Number(v.replace(/[^\d.eE+-]/g, ''));
    return Number.isFinite(n) ? n : null;
}
function csvCell(v) {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function bucketStart(at, range) {
    const d = new Date(at);
    if (range.unit === 'hour') {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()).getTime();
    }
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}
function bucketLabel(start, range) {
    const d = new Date(start);
    const p = (n) => String(n).padStart(2, '0');
    return range.unit === 'hour'
        ? `${p(d.getHours())}:00`
        : `${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function rangeCutoff(range, now) {
    return range.unit === 'hour'
        ? now - range.value * 60 * 60 * 1000
        : now - range.value * 24 * 60 * 60 * 1000;
}
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const COMPARISON_CACHE_MS = 5 * 60 * 1000;
function round1(v) {
    return Math.round(v * 10) / 10;
}
function rowCachedTokens(r) {
    if (r.cachedTokens !== null && r.cachedTokens !== undefined && Number.isFinite(r.cachedTokens)) {
        return Math.max(0, r.cachedTokens);
    }
    if (r.cacheHitRate !== null && r.promptTokens !== null && r.promptTokens > 0) {
        return Math.max(0, (r.cacheHitRate / 100) * r.promptTokens);
    }
    return null;
}
/** 统一聚合器：所有必需字段均来自真实记录，缺失时保留 null 供界面显示「—」 */
function aggregateUsageRows(rows) {
    let promptTokens = null;
    let outputTokens = null;
    let cachedTokens = null;
    let cacheDenominator = 0;
    let cachedWeightedSum = 0;
    let maxDurationMs = null;
    const speeds = [];
    const ttfts = [];
    const inputs = [];
    let successCount = 0;
    let truncatedCount = 0;
    let failedCount = 0;
    for (const r of rows) {
        if (r.promptTokens !== null)
            promptTokens = (promptTokens || 0) + r.promptTokens;
        if (r.outputTokens !== null)
            outputTokens = (outputTokens || 0) + r.outputTokens;
        const cached = rowCachedTokens(r);
        if (cached !== null)
            cachedTokens = (cachedTokens || 0) + cached;
        if (r.cacheHitRate !== null && r.promptTokens !== null && r.promptTokens > 0) {
            cacheDenominator += r.promptTokens;
            cachedWeightedSum += cached !== null ? cached : (r.cacheHitRate / 100) * r.promptTokens;
        }
        const dur = r.durationMs !== null && Number.isFinite(r.durationMs)
            ? r.durationMs
            : (r.generationDurationMs !== null && r.generationDurationMs !== undefined && Number.isFinite(r.generationDurationMs)
                ? r.generationDurationMs
                : null);
        if (dur !== null)
            maxDurationMs = maxDurationMs === null ? dur : Math.max(maxDurationMs, dur);
        if (r.speed !== null)
            speeds.push(r.speed);
        if (r.ttftMs !== null)
            ttfts.push(r.ttftMs);
        if (r.avgInputTokens !== null)
            inputs.push(r.avgInputTokens);
        if (r.result === 'truncated')
            truncatedCount++;
        else if (r.result === 'failed')
            failedCount++;
        else
            successCount++;
    }
    const totalTokens = promptTokens !== null || outputTokens !== null
        ? (promptTokens || 0) + (outputTokens || 0)
        : null;
    return {
        requestCount: rows.length,
        promptTokens,
        outputTokens,
        totalTokens,
        avgSpeed: speeds.length > 0 ? round1(speeds.reduce((a, b) => a + b, 0) / speeds.length) : null,
        avgTtftMs: ttfts.length > 0 ? Math.round((ttfts.reduce((a, b) => a + b, 0) / ttfts.length) * 100) / 100 : null,
        avgInputTokens: inputs.length > 0 ? Math.round(inputs.reduce((a, b) => a + b, 0) / inputs.length) : null,
        maxDurationMs,
        cacheHitRate: cacheDenominator > 0 ? round1((cachedWeightedSum / cacheDenominator) * 100) : null,
        cachedTokens,
        cacheMissTokens: cachedTokens !== null && promptTokens !== null ? Math.max(0, promptTokens - cachedTokens) : null,
        successCount,
        truncatedCount,
        failedCount,
    };
}
function toDeltaMetrics(a) {
    return {
        requestCount: a.requestCount,
        totalTokens: a.totalTokens,
        avgSpeed: a.avgSpeed,
        avgTtftMs: a.avgTtftMs,
        maxDurationMs: a.maxDurationMs,
        cacheHitRate: a.cacheHitRate,
        cachedTokens: a.cachedTokens,
    };
}
class UsageService {
    state = emptyState();
    storageFile;
    legacyFile;
    configFile;
    logPathHint;
    ioExecutor;
    onWriteError;
    db = null;
    pendingDbOps = [];
    dbCleanupCutoff = null;
    nextId = 1;
    persistTimer = null;
    writing = Promise.resolve();
    initialized = false;
    consecutiveTimeouts = 0;
    lastError = null;
    lastLogSizeBytes = 0;
    residentModels = new Set();
    deletedModels = new Set();
    metricsEnabled = false;
    metricsActive = false;
    prevMetrics = new Map();
    comparisonCache = new Map();
    callerAttribution = null;
    /** 近期 slog 行中的模型名，供 GIN 行与历史空模型记录回填 */
    recentSlogModels = [];
    /** 本次会话启动时刻：加载耗时仅统计会话内点击加载产生的真实记录 */
    sessionStartedAt = Date.now();
    constructor(options) {
        this.storageFile = options?.storageFile || path.join(appDataDir(), 'ModelDeck', 'usage-stats.sqlite');
        this.legacyFile = path.join(appDataDir(), 'ModelDeck', 'usage-stats.json');
        this.configFile = options?.configFile || path.join(os.homedir(), '.modeldeck', 'config.json');
        this.logPathHint = options?.logPathHint || null;
        this.ioExecutor = options?.ioExecutor || ((fn) => fn());
        this.onWriteError = options?.onWriteError || null;
    }
    setLogPathHint(hint) {
        this.logPathHint = hint;
    }
    /** 常驻模型集合（resident = 1，应用重启后自动加载） */
    getResidentModels() {
        return [...this.residentModels];
    }
    /** 已删除模型集合：仅用于消耗分布标注「已删除」，不删除用量历史 */
    getDeletedModels() {
        return [...this.deletedModels];
    }
    async setModelResident(rawName, resident) {
        const name = String(rawName || '').trim();
        if (!name)
            return { ok: false, error: '缺少模型名称' };
        if (!this.db)
            return { ok: false, error: '配置数据库未就绪' };
        try {
            await this.persistNow();
            const buf = this.db.setModelResident(name, resident, Date.now());
            if (buf)
                await this.writeAtomic(buf);
            if (resident)
                this.residentModels.add(name);
            else
                this.residentModels.delete(name);
            return { ok: true };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : '保存常驻配置失败' };
        }
    }
    /** 清除 model_config 记录并登记已删除标记；保留用量明细、GPU 历史与连接记录 */
    async markModelDeleted(rawName) {
        const name = String(rawName || '').trim();
        if (!name)
            return { ok: false, error: '缺少模型名称' };
        if (!this.db)
            return { ok: false, error: '配置数据库未就绪' };
        try {
            await this.persistNow();
            const buf = this.db.markModelDeleted(name, Date.now());
            if (buf)
                await this.writeAtomic(buf);
            this.residentModels.delete(name);
            this.deletedModels.add(name);
            return { ok: true };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : '登记删除状态失败' };
        }
    }
    /** 注入主进程实时调用方归属：与连接记录共用排除规则，仅剩一个活跃调用进程时归属该进程 */
    setCallerAttribution(provider) {
        this.callerAttribution = provider;
    }
    async init() {
        if (this.initialized)
            return;
        this.initialized = true;
        await this.loadDatabase();
        if (!this.state.customLogPath) {
            this.state.logPath = await this.detectLogPath();
        }
        else {
            this.state.logPath = this.state.customLogPath;
        }
        this.nextId = this.state.records.reduce((max, r) => Math.max(max, r.id), 0) + 1;
        await this.backfillUnknownModels();
        this.runCleanup();
        await this.refresh();
    }
    /** 从关联日志回填历史空模型记录；无法回填的标记 __unknown__ 供前端显示「未知（历史）」 */
    async backfillUnknownModels() {
        const targets = this.state.records.filter((r) => r.model === exports.UNKNOWN_HISTORY_MODEL);
        if (targets.length === 0 || !this.state.logPath) {
            if (targets.length > 0)
                this.schedulePersist();
            return;
        }
        const stamps = [];
        const candidates = [this.state.logPath];
        try {
            const dir = path.dirname(this.state.logPath);
            const base = path.basename(this.state.logPath);
            const entries = await fs.promises.readdir(dir);
            for (const name of entries) {
                if (name.startsWith(`${base.replace(/\.log$/i, '')}-`) && name.endsWith('.log')) {
                    candidates.push(path.join(dir, name));
                }
            }
        }
        catch { }
        const minAt = Math.min(...targets.map((r) => r.at)) - 10000;
        const maxAt = Math.max(...targets.map((r) => r.at)) + 10000;
        for (const lp of candidates) {
            try {
                const text = await fs.promises.readFile(lp, 'utf8');
                for (const line of text.split(/\r?\n/)) {
                    if (!/eval_count=|prompt_eval_count=|eval_duration=/.test(line))
                        continue;
                    const timeRaw = extractKeyValue(line, 'time');
                    const at = timeRaw ? parseSlogTime(timeRaw) : null;
                    const model = extractKeyValue(line, 'model');
                    if (at === null || !model || at < minAt || at > maxAt)
                        continue;
                    stamps.push({ at, model: model.replace(/^"|"$/g, '').trim() });
                }
            }
            catch { }
        }
        if (stamps.length > 0)
            this.recentSlogModels = stamps;
        let filled = 0;
        for (const r of targets) {
            const before = { ...r };
            const hit = stamps.find((s) => Math.abs(s.at - r.at) <= 5000);
            if (hit) {
                r.model = hit.model;
                r.modelNote = null;
                filled++;
            }
            else if (!r.modelNote) {
                r.modelNote = exports.UNKNOWN_HISTORY_NOTE;
            }
            this.pendingDbOps.push({ before, after: { ...r } });
        }
        if (targets.length > 0)
            this.schedulePersist();
    }
    async loadDatabase() {
        try {
            const { UsageDatabase } = require('./usageDb.cjs');
            this.db = new UsageDatabase(this.storageFile);
            let rows = await this.db.open();
            const schemaBuf = this.db.exportBuffer();
            if (schemaBuf)
                await this.writeAtomic(schemaBuf);
            this.residentModels = new Set(this.db.loadModelConfigs());
            this.deletedModels = new Set(this.db.loadDeletedModels());
            const meta = this.db.loadMeta();
            // 旧版 JSON 存储迁移到 SQLite（一次性）
            if (rows.length === 0 && !meta.migrated && fs.existsSync(this.legacyFile)) {
                try {
                    const raw = await fs.promises.readFile(this.legacyFile, 'utf8');
                    const parsed = JSON.parse(raw);
                    if (Array.isArray(parsed.records) && parsed.records.length > 0) {
                        const legacy = parsed.records
                            .filter((r) => r && typeof r.id === 'number' && typeof r.at === 'number')
                            .map((r) => normalizeRecord(r));
                        const buf = this.db.importRecords(legacy);
                        if (buf)
                            await this.writeAtomic(buf);
                        rows = this.db.loadRecords();
                    }
                    meta.migrated = '1';
                    if (typeof parsed.customLogPath === 'string')
                        meta.custom_log_path = parsed.customLogPath;
                    if (typeof parsed.offset === 'number')
                        meta.log_offset = String(parsed.offset);
                    if (typeof parsed.partialLine === 'string')
                        meta.partial_line = parsed.partialLine;
                    if (typeof parsed.lastParsedAt === 'number')
                        meta.last_parsed_at = String(parsed.lastParsedAt);
                    if (typeof parsed.truncatedNotice === 'boolean')
                        meta.truncated_notice = parsed.truncatedNotice ? '1' : '0';
                    const mbuf = this.db.updateMeta(meta);
                    if (mbuf)
                        await this.writeAtomic(mbuf);
                }
                catch { }
            }
            const normalized = rows.map((r) => normalizeRecord(r));
            for (let i = 0; i < rows.length; i++) {
                const before = rows[i];
                const after = normalized[i];
                if (before.model !== after.model || before.promptTokens !== after.promptTokens
                    || before.outputTokens !== after.outputTokens || before.totalTokens !== after.totalTokens) {
                    this.pendingDbOps.push({ before, after: { ...after } });
                }
            }
            this.state = {
                ...emptyState(),
                records: normalized,
                customLogPath: meta.custom_log_path || null,
                offset: Number(meta.log_offset) || 0,
                partialLine: meta.partial_line || '',
                lastParsedAt: meta.last_parsed_at ? Number(meta.last_parsed_at) : null,
                lastCleanupAt: meta.last_cleanup_at ? Number(meta.last_cleanup_at) : 0,
                truncatedNotice: meta.truncated_notice === '1',
            };
        }
        catch {
            // 数据库损坏：备份为 .bak 并重建空库，不阻塞启动
            try {
                if (fs.existsSync(this.storageFile)) {
                    await fs.promises.copyFile(this.storageFile, `${this.storageFile}.bak`);
                }
            }
            catch { }
            const { UsageDatabase } = require('./usageDb.cjs');
            this.db = new UsageDatabase(this.storageFile);
            await this.db.open();
            this.state = emptyState();
            await this.persistNow();
        }
    }
    async detectLogPath() {
        const candidates = [];
        if (this.state.customLogPath)
            candidates.push(this.state.customLogPath);
        if (process.env.OLLAMA_LOG_PATH)
            candidates.push(process.env.OLLAMA_LOG_PATH);
        const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
        candidates.push(path.join(localAppData, 'Ollama', 'server.log'));
        candidates.push(path.join(os.homedir(), '.ollama', 'logs', 'server.log'));
        if (this.logPathHint) {
            candidates.push(this.logPathHint);
            candidates.push(path.join(path.dirname(this.logPathHint), 'logs', 'server.log'));
        }
        for (const c of candidates) {
            try {
                const st = await fs.promises.stat(c);
                if (st.isFile())
                    return c;
            }
            catch { }
        }
        return null;
    }
    /** 请求进入时立即解析 model 并写入记录（不延迟到响应完成）；token 暂无时记 0 */
    recordApiStart(input) {
        const resolved = resolveObservedModel(input || {});
        const at = typeof input?.at === 'number' && Number.isFinite(input.at) ? input.at : Date.now();
        const record = {
            id: this.nextId++,
            at,
            model: resolved.model,
            caller: input?.caller || 'ModelDeck',
            endpoint: input?.endpoint || '/api/generate',
            promptTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            cachedTokens: null,
            generationDurationMs: null,
            loadDurationMs: null,
            speed: null,
            ttftMs: null,
            cacheHitRate: null,
            avgInputTokens: null,
            durationMs: null,
            status: null,
            doneReason: null,
            result: 'failed',
            source: 'observed',
            rawBodySnippet: resolved.rawBodySnippet,
            modelNote: resolved.modelNote,
        };
        this.state.records.push(record);
        this.pendingDbOps.push({ before: null, after: { ...record } });
        this.schedulePersist();
        return record;
    }
    /** 主进程真实响应观测：仅登记 Ollama 实际返回的指标，绝不生成占位值 */
    recordApiCall(call) {
        if (!call)
            return;
        const resolved = resolveObservedModel(call);
        const at = typeof call.at === 'number' && Number.isFinite(call.at) ? call.at : Date.now();
        // 优先更新请求进入时创建的记录，避免重复计数
        let match = this.state.records.find((r) => r.source === 'observed' &&
            r.endpoint === call.endpoint &&
            Math.abs(r.at - at) <= CORRELATE_WINDOW_MS);
        // 与日志 GIN 行关联：5s 内同路径的日志请求只保留一条
        if (!match) {
            match = this.state.records.find((r) => r.source === 'log' &&
                r.endpoint === call.endpoint &&
                Math.abs(r.at - at) <= CORRELATE_WINDOW_MS);
        }
        const promptTokens = safeToken(call.promptTokens);
        const outputTokens = safeToken(call.outputTokens);
        const totalTokens = promptTokens + outputTokens;
        const cachedTokens = call.cacheHitRate !== null && call.cacheHitRate !== undefined && promptTokens > 0
            ? Math.round((call.cacheHitRate / 100) * promptTokens)
            : null;
        if (match) {
            const before = { ...match };
            if (resolved.model !== exports.PARSE_ERROR_MODEL) {
                match.model = resolved.model;
                match.modelNote = null;
                match.rawBodySnippet = null;
            }
            else if (match.model !== exports.PARSE_ERROR_MODEL && match.model !== exports.UNKNOWN_HISTORY_MODEL) {
                // 请求进入时已成功识别模型，勿因响应解析问题覆盖
            }
            else {
                match.model = exports.PARSE_ERROR_MODEL;
                match.modelNote = resolved.modelNote;
                match.rawBodySnippet = resolved.rawBodySnippet;
            }
            match.promptTokens = promptTokens;
            match.outputTokens = outputTokens;
            match.totalTokens = totalTokens;
            match.cachedTokens = cachedTokens;
            match.speed = call.speed;
            if (call.ttftMs !== undefined)
                match.ttftMs = call.ttftMs ?? null;
            if (call.cacheHitRate !== undefined)
                match.cacheHitRate = call.cacheHitRate ?? null;
            if (call.avgInputTokens !== undefined)
                match.avgInputTokens = call.avgInputTokens ?? null;
            else
                match.avgInputTokens = promptTokens || null;
            if (call.doneReason !== undefined)
                match.doneReason = call.doneReason ?? null;
            match.result = classifyResult(call.status, match.doneReason);
            match.source = match.source === 'log' ? 'both' : 'observed';
            if (call.generationDurationMs !== undefined)
                match.generationDurationMs = call.generationDurationMs ?? null;
            if (call.loadDurationMs !== undefined)
                match.loadDurationMs = call.loadDurationMs ?? null;
            match.durationMs = call.durationMs;
            match.status = call.status;
            if (call.caller)
                match.caller = call.caller;
            this.pendingDbOps.push({ before, after: { ...match } });
            this.schedulePersist();
            return;
        }
        const record = {
            id: this.nextId++,
            at,
            model: resolved.model,
            caller: call.caller || 'ModelDeck',
            endpoint: call.endpoint,
            promptTokens,
            outputTokens,
            totalTokens,
            cachedTokens,
            generationDurationMs: call.generationDurationMs ?? null,
            loadDurationMs: call.loadDurationMs ?? null,
            speed: call.speed,
            ttftMs: call.ttftMs ?? null,
            cacheHitRate: call.cacheHitRate ?? null,
            avgInputTokens: call.avgInputTokens ?? (promptTokens || null),
            durationMs: call.durationMs,
            status: call.status,
            doneReason: call.doneReason ?? null,
            result: classifyResult(call.status, call.doneReason ?? null),
            source: 'observed',
            rawBodySnippet: resolved.rawBodySnippet,
            modelNote: resolved.modelNote,
        };
        this.state.records.push(record);
        this.pendingDbOps.push({ before: null, after: { ...record } });
        this.schedulePersist();
    }
    async refresh() {
        try {
            // 优先级 1：Ollama /metrics（Prometheus 文本，需启用 metrics）
            this.metricsActive = await this.scrapeMetrics();
            // 优先级 2：降级解析 Ollama 服务端日志
            if (!this.metricsActive) {
                if (!this.state.logPath)
                    this.state.logPath = await this.detectLogPath();
                if (this.state.logPath) {
                    // readIncremental 内部已对每次文件 IO 走 ioExecutor，切勿在外层再包一层导致队列自锁
                    await this.readIncremental(PARSE_BUDGET_MS);
                }
            }
            if (Date.now() - this.state.lastCleanupAt > CLEANUP_INTERVAL_MS)
                this.runCleanup();
            this.lastError = null;
        }
        catch (err) {
            this.lastError = err?.message || '用量解析失败';
            // 异常仅记录到内存错误态，不抛出、不影响其他模块
        }
        return this.getStatus();
    }
    /** 解析 /metrics 中 ollama_* 计数器的增量，按模型生成真实聚合记录；不可用时返回 false */
    async scrapeMetrics() {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1500);
        try {
            const res = await fetch(METRICS_URL, { signal: controller.signal });
            if (!res.ok || res.status !== 200) {
                this.metricsEnabled = false;
                this.metricsActive = false;
                return false;
            }
            const text = await res.text();
            if (!text.includes('ollama_')) {
                this.metricsEnabled = false;
                this.metricsActive = false;
                return false;
            }
            this.metricsEnabled = true;
            const samples = new Map();
            const models = new Set();
            for (const line of text.split(/\r?\n/)) {
                if (!line || line.startsWith('#'))
                    continue;
                const m = line.trim().match(/^(ollama_[a-zA-Z0-9_]+)(?:\{([^}]*)\})?\s+([\d.eE+-]+)$/);
                if (!m)
                    continue;
                const [, name, labelsRaw, valueRaw] = m;
                const value = Number(valueRaw);
                if (!Number.isFinite(value))
                    continue;
                let model = null;
                if (labelsRaw) {
                    const labelMatch = labelsRaw.match(/(?:^|,)\s*model="([^"]*)"/);
                    if (labelMatch)
                        model = labelMatch[1];
                }
                const key = model ? `${name}::${model}` : name;
                samples.set(key, value);
                if (model)
                    models.add(model);
            }
            if (samples.size === 0) {
                this.metricsActive = false;
                return false;
            }
            const delta = (name, model) => {
                const key = model ? `${name}::${model}` : name;
                const cur = samples.get(key);
                if (cur === undefined)
                    return null;
                const prev = this.prevMetrics.get(key);
                this.prevMetrics.set(key, cur);
                if (prev === undefined)
                    return null;
                return cur >= prev ? cur - prev : null;
            };
            const at = Date.now();
            let added = 0;
            const targets = models.size > 0 ? [...models] : [null];
            for (const model of targets) {
                const requests = delta('ollama_requests_total', model) ?? delta('ollama_request_duration_seconds_count', model);
                const prompt = delta('ollama_prompt_eval_count_total', model);
                const cached = delta('ollama_prompt_eval_cached_count_total', model);
                const output = delta('ollama_eval_count_total', model);
                const evalSec = delta('ollama_eval_duration_seconds_sum', model);
                const promptSec = delta('ollama_prompt_eval_duration_seconds_sum', model);
                const loadSec = delta('ollama_load_duration_seconds_sum', model);
                const reqCount = requests !== null ? Math.round(requests) : (prompt !== null || output !== null ? 1 : 0);
                if (reqCount <= 0 && prompt === null && output === null)
                    continue;
                const promptTokens = prompt !== null ? Math.round(prompt) : null;
                const outputTokens = output !== null ? Math.round(output) : null;
                const ttftMs = (loadSec !== null || promptSec !== null)
                    ? Math.round(((loadSec || 0) + (promptSec || 0)) * 1000 * 100) / 100
                    : null;
                const speed = outputTokens !== null && evalSec !== null && evalSec > 0
                    ? Math.round((outputTokens / evalSec) * 10) / 10
                    : null;
                for (let i = 0; i < Math.min(reqCount || 1, 500); i++) {
                    const pTokens = promptTokens !== null && reqCount > 1 ? Math.floor(promptTokens / reqCount) : promptTokens;
                    const oTokens = outputTokens !== null && reqCount > 1 ? Math.floor(outputTokens / reqCount) : outputTokens;
                    this.pushRecord({
                        at,
                        model: model || exports.UNKNOWN_HISTORY_MODEL,
                        caller: 'metrics',
                        endpoint: '/metrics',
                        promptTokens: safeToken(pTokens),
                        outputTokens: safeToken(oTokens),
                        totalTokens: safeToken(pTokens) + safeToken(oTokens),
                        modelNote: model ? null : exports.UNKNOWN_HISTORY_NOTE,
                        speed,
                        ttftMs,
                        cacheHitRate: computeCacheHitRate(cached !== null && reqCount > 1 ? Math.floor(cached / reqCount) : cached, promptTokens),
                        avgInputTokens: promptTokens,
                        durationMs: evalSec !== null ? evalSec * 1000 : null,
                        status: 200,
                        doneReason: 'stop',
                        result: 'success',
                        source: 'metrics',
                    });
                    added++;
                }
            }
            this.state.lastParsedAt = at;
            if (added > 0)
                this.schedulePersist();
            this.metricsActive = samples.size > 0;
            return this.metricsActive;
        }
        catch {
            this.metricsEnabled = false;
            this.metricsActive = false;
            return false;
        }
        finally {
            clearTimeout(timer);
        }
    }
    async readIncremental(budgetMs) {
        const lp = this.state.logPath;
        if (!lp)
            return;
        const st = await this.ioExecutor(() => fs.promises.stat(lp));
        if (!st.isFile())
            return;
        this.lastLogSizeBytes = st.size;
        let start = this.state.offset;
        if (st.size < start) {
            start = 0;
            this.state.offset = 0;
            this.state.partialLine = '';
        }
        if (start === 0 && st.size > MAX_FIRST_READ_BYTES) {
            start = st.size - FIRST_READ_TAIL_BYTES;
            this.state.truncatedNotice = true;
        }
        if (st.size === start)
            return;
        const deadline = Date.now() + budgetMs;
        const handle = await this.ioExecutor(() => fs.promises.open(lp, 'r'));
        let timedOut = false;
        try {
            let pos = start;
            let pending = this.state.partialLine;
            while (pos < st.size) {
                if (Date.now() >= deadline) {
                    timedOut = true;
                    break;
                }
                const want = Math.min(256 * 1024, st.size - pos);
                const buf = Buffer.allocUnsafe(want);
                const { bytesRead } = await this.ioExecutor(() => handle.read(buf, 0, want, pos));
                if (bytesRead <= 0)
                    break;
                pos += bytesRead;
                const chunk = pending + buf.subarray(0, bytesRead).toString('utf8');
                const lines = chunk.split(/\r?\n/);
                pending = lines.pop() || '';
                if (pending.length > 1024 * 1024)
                    pending = '';
                for (const line of lines)
                    this.parseLine(line);
                this.state.offset = pos;
                this.state.partialLine = pending;
            }
            if (!timedOut && pos >= st.size) {
                this.state.offset = pos;
                if (pending.trim())
                    this.parseLine(pending);
                this.state.partialLine = '';
                this.consecutiveTimeouts = 0;
                this.state.lastParsedAt = Date.now();
                this.schedulePersist();
            }
        }
        finally {
            await this.ioExecutor(() => handle.close());
        }
        if (timedOut) {
            this.consecutiveTimeouts++;
            this.state.lastParsedAt = Date.now();
            this.schedulePersist();
        }
    }
    parseLine(line) {
        const s = line.trim();
        if (!s)
            return;
        // 1) GIN 请求行：[GIN] 2026/12/27 - 09:40:48 | 200 | 1.23s | 127.0.0.1 | POST "/api/generate"
        const gin = s.match(/^\[GIN\]\s+(\d{4}\/\d{2}\/\d{2})\s+-\s+(\d{2}:\d{2}:\d{2})\s+\|\s+(\d{3})\s+\|\s+([^|]+)\|\s+(\S+)\s+\|\s+(\w+)\s+"([^"]+)"/);
        if (gin) {
            const [, dateStr, timeStr, statusRaw, durRaw, ip, method, reqPath] = gin;
            const at = parseGinTime(dateStr, timeStr);
            if (at === null || !INFERENCE_PATHS.has(reqPath) || method.toUpperCase() !== 'POST')
                return;
            // 若已有主进程观测记录在同一时间窗内，则只建立关联不重复插入
            const observed = this.state.records.find((r) => r.source === 'observed' &&
                r.endpoint === reqPath &&
                Math.abs(r.at - at) <= CORRELATE_WINDOW_MS);
            const status = Number(statusRaw);
            if (observed) {
                observed.source = 'both';
                observed.status = status;
                observed.result = classifyResult(status, observed.doneReason);
                observed.durationMs = parseDurationMs(durRaw);
                observed.caller = ip;
                this.schedulePersist();
                return;
            }
            // 尝试从关联 slog 行回填模型名；无法追溯时标记 __unknown__
            const backfill = this.recentSlogModels.find((s) => Math.abs(s.at - at) <= 5000);
            this.pushRecord({
                at,
                model: backfill ? backfill.model : exports.UNKNOWN_HISTORY_MODEL,
                caller: ip,
                endpoint: reqPath,
                promptTokens: 0,
                outputTokens: 0,
                totalTokens: 0,
                speed: null,
                ttftMs: null,
                cacheHitRate: null,
                avgInputTokens: null,
                durationMs: parseDurationMs(durRaw),
                status,
                doneReason: null,
                result: classifyResult(status, null),
                source: 'log',
                modelNote: backfill ? null : exports.UNKNOWN_HISTORY_NOTE,
            });
            return;
        }
        // 2) slog 结构化行（含 eval_count 等真实统计，取决于 Ollama 日志级别）
        if (!/eval_count=|prompt_eval_count=|eval_duration=/.test(s))
            return;
        const timeRaw = extractKeyValue(s, 'time');
        const at = timeRaw ? parseSlogTime(timeRaw) : Date.now();
        if (at === null)
            return;
        const promptTokens = numberOrNull(extractKeyValue(s, 'prompt_eval_count'));
        const promptCached = numberOrNull(extractKeyValue(s, 'prompt_eval_cached_count'));
        const outputTokens = numberOrNull(extractKeyValue(s, 'eval_count'));
        const evalNs = numberOrNull(extractKeyValue(s, 'eval_duration'));
        const loadNs = numberOrNull(extractKeyValue(s, 'load_duration'));
        const promptEvalNs = numberOrNull(extractKeyValue(s, 'prompt_eval_duration'));
        const doneReasonRaw = extractKeyValue(s, 'done_reason');
        const doneReason = doneReasonRaw ? doneReasonRaw.replace(/^"|"$/g, '') : null;
        const status = 200;
        const speed = outputTokens !== null && evalNs && evalNs > 0
            ? Math.round((outputTokens / (evalNs / 1e9)) * 10) / 10
            : null;
        const model = extractKeyValue(s, 'model');
        const modelName = model ? model.replace(/^"|"$/g, '').trim() : exports.UNKNOWN_HISTORY_MODEL;
        if (modelName !== exports.UNKNOWN_HISTORY_MODEL) {
            this.recentSlogModels.push({ at, model: modelName });
            if (this.recentSlogModels.length > 200)
                this.recentSlogModels.splice(0, this.recentSlogModels.length - 200);
        }
        const totalNs = numberOrNull(extractKeyValue(s, 'total_duration'));
        this.pushRecord({
            at,
            model: modelName,
            caller: extractKeyValue(s, 'remote_ip') || extractKeyValue(s, 'client') || '127.0.0.1',
            endpoint: extractKeyValue(s, 'path') || '/api/generate',
            promptTokens: safeToken(promptTokens),
            outputTokens: safeToken(outputTokens),
            totalTokens: safeToken(promptTokens) + safeToken(outputTokens),
            cachedTokens: promptCached,
            modelNote: modelName === exports.UNKNOWN_HISTORY_MODEL ? exports.UNKNOWN_HISTORY_NOTE : null,
            generationDurationMs: evalNs !== null ? evalNs / 1e6 : null,
            loadDurationMs: loadNs !== null ? loadNs / 1e6 : null,
            speed,
            ttftMs: computeTtftMs(loadNs, promptEvalNs),
            cacheHitRate: computeCacheHitRate(promptCached, promptTokens),
            avgInputTokens: promptTokens,
            durationMs: totalNs !== null ? totalNs / 1e6 : null,
            status,
            doneReason,
            result: classifyResult(status, doneReason),
            source: 'log',
        });
    }
    pushRecord(data) {
        const record = { id: this.nextId++, ...data };
        this.state.records.push(record);
        this.pendingDbOps.push({ before: null, after: { ...record } });
        this.schedulePersist();
    }
    runCleanup() {
        const cutoff = Date.now() - RETENTION_MS;
        const before = this.state.records.length;
        this.state.records = this.state.records.filter((r) => r.at >= cutoff);
        this.state.lastCleanupAt = Date.now();
        // 待清理的增量操作会与记录操作一并落盘，避免聚合表残留过期桶
        this.dbCleanupCutoff = this.dbCleanupCutoff === null ? cutoff : Math.min(this.dbCleanupCutoff, cutoff);
        if (this.state.records.length !== before || this.dbCleanupCutoff !== null)
            this.schedulePersist();
    }
    schedulePersist() {
        if (this.persistTimer)
            clearTimeout(this.persistTimer);
        this.persistTimer = setTimeout(() => {
            this.persistTimer = null;
            void this.persistNow();
        }, WRITE_DEBOUNCE_MS);
    }
    async writeAtomic(buf) {
        await fs.promises.mkdir(path.dirname(this.storageFile), { recursive: true });
        const tmp = `${this.storageFile}.tmp`;
        await fs.promises.writeFile(tmp, buf);
        await fs.promises.rename(tmp, this.storageFile);
        this.state.lastWriteBytes = buf.byteLength;
    }
    async persistNow() {
        this.writing = this.writing.then(async () => {
            try {
                if (!this.db)
                    return;
                const ops = this.pendingDbOps.splice(0, this.pendingDbOps.length);
                const cutoff = this.dbCleanupCutoff;
                this.dbCleanupCutoff = null;
                await this.ioExecutor(async () => {
                    let buf = this.db.applyOps(ops);
                    if (cutoff !== null) {
                        const cleaned = this.db.cleanup(cutoff);
                        if (cleaned)
                            buf = cleaned;
                    }
                    const metaBuf = this.db.updateMeta({
                        custom_log_path: this.state.customLogPath,
                        log_offset: this.state.offset,
                        partial_line: this.state.partialLine,
                        last_parsed_at: this.state.lastParsedAt,
                        last_cleanup_at: this.state.lastCleanupAt,
                        truncated_notice: this.state.truncatedNotice ? '1' : '0',
                        migrated: '1',
                    });
                    if (metaBuf)
                        buf = metaBuf;
                    if (buf)
                        await this.writeAtomic(buf);
                });
            }
            catch (err) {
                // 落盘失败：恢复未提交的增量操作并向上抛出 toast 提示，不阻塞应用其他模块
                this.pendingDbOps = [...this.pendingDbOps.slice(-4000)];
                const message = err instanceof Error ? err.message : '未知错误';
                try {
                    this.onWriteError?.(`用量数据库写入失败：${message}`);
                }
                catch { }
            }
        });
        await this.writing;
    }
    async dispose() {
        this.runCleanup();
        if (this.persistTimer) {
            clearTimeout(this.persistTimer);
            this.persistTimer = null;
        }
        await this.persistNow();
        if (this.db) {
            try {
                this.db.close();
            }
            catch { }
            this.db = null;
        }
    }
    getStatus() {
        const hasSource = this.metricsActive || Boolean(this.state.logPath);
        const source = this.metricsActive ? 'metrics' : (this.state.logPath ? 'log' : 'none');
        const pollIntervalMs = this.consecutiveTimeouts >= 6 ? 120000 : this.consecutiveTimeouts >= 3 ? 30000 : 12000;
        return {
            hasSource,
            source,
            metricsEnabled: this.metricsEnabled,
            logPath: this.state.logPath,
            logSizeMB: hasSource ? Math.round((this.lastLogSizeBytes / (1024 * 1024)) * 10) / 10 : null,
            recordCount: this.state.records.length,
            lastParsedAt: this.state.lastParsedAt,
            truncatedLogNotice: this.state.truncatedNotice,
            largeLogNotice: this.lastLogSizeBytes > LARGE_LOG_BYTES,
            pollIntervalMs,
            error: this.lastError,
        };
    }
    inRange(range, now = Date.now()) {
        const cutoff = rangeCutoff(range, now);
        return this.state.records.filter((r) => r.at >= cutoff && r.at <= now + 60 * 1000);
    }
    /** 环比聚合：近 30 天比 7 天均值，其余按天/时对比上一完整周期；结果缓存 5 分钟 */
    computeComparison(range, now) {
        const key = `${range.unit}:${range.value}`;
        const cached = this.comparisonCache.get(key);
        if (cached && now - cached.at < COMPARISON_CACHE_MS)
            return cached.value;
        const end = bucketStart(now, range);
        let currentRows;
        let previousRows;
        let label;
        let averageBy7 = false;
        if (range.unit === 'day' && range.value >= 30) {
            currentRows = this.state.records.filter((r) => r.at >= end - 7 * DAY_MS && r.at < end);
            previousRows = this.state.records.filter((r) => r.at >= end - 14 * DAY_MS && r.at < end - 7 * DAY_MS);
            label = '前 7 天均值';
            averageBy7 = true;
        }
        else if (range.unit === 'day') {
            currentRows = this.state.records.filter((r) => r.at >= end - DAY_MS && r.at < end);
            previousRows = this.state.records.filter((r) => r.at >= end - 2 * DAY_MS && r.at < end - DAY_MS);
            label = '昨日';
        }
        else {
            currentRows = this.state.records.filter((r) => r.at >= end - HOUR_MS && r.at < end);
            previousRows = this.state.records.filter((r) => r.at >= end - 2 * HOUR_MS && r.at < end - HOUR_MS);
            label = '上一小时';
        }
        let value = null;
        if (previousRows.length > 0) {
            let current = toDeltaMetrics(aggregateUsageRows(currentRows));
            let previous = toDeltaMetrics(aggregateUsageRows(previousRows));
            if (averageBy7) {
                const scaled = (d) => ({
                    ...d,
                    requestCount: round1(d.requestCount / 7),
                    totalTokens: d.totalTokens === null ? null : Math.round(d.totalTokens / 7),
                    cachedTokens: d.cachedTokens === null ? null : Math.round(d.cachedTokens / 7),
                });
                current = scaled(current);
                previous = scaled(previous);
            }
            value = { label, current, previous };
        }
        this.comparisonCache.set(key, { at: now, value });
        return value;
    }
    getSummary(range) {
        const rows = this.inRange(range);
        const agg = aggregateUsageRows(rows);
        // 时间范围内每一天 / 每一小时均生成刻度；无数据刻度 requests=0，供图表显示占位点
        const now = Date.now();
        const endAt = bucketStart(now, range);
        const starts = [];
        for (const d = new Date(bucketStart(rangeCutoff(range, now), range)); d.getTime() <= endAt;) {
            starts.push(d.getTime());
            if (range.unit === 'hour')
                d.setHours(d.getHours() + 1);
            else
                d.setDate(d.getDate() + 1);
        }
        const activeStarts = new Set(starts.slice(-range.value));
        const grouped = new Map();
        for (const start of activeStarts)
            grouped.set(start, []);
        for (const r of rows) {
            const start = bucketStart(r.at, range);
            const list = grouped.get(start);
            if (list)
                list.push(r);
        }
        const buckets = [...grouped.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([start, list]) => {
            const b = aggregateUsageRows(list);
            return {
                key: bucketLabel(start, range),
                start,
                requests: b.requestCount,
                tokens: b.totalTokens,
                promptTokens: b.promptTokens,
                outputTokens: b.outputTokens,
                speed: b.avgSpeed,
                ttftMs: b.avgTtftMs,
                maxDurationMs: b.maxDurationMs,
                cacheHitTokens: b.cachedTokens,
                cacheMissTokens: b.cacheMissTokens,
                successCount: b.successCount,
                truncatedCount: b.truncatedCount,
                failedCount: b.failedCount,
            };
        });
        return {
            ok: true, range,
            requestCount: agg.requestCount,
            totalTokens: agg.totalTokens,
            promptTokens: agg.promptTokens,
            outputTokens: agg.outputTokens,
            avgSpeed: agg.avgSpeed,
            avgTtftMs: agg.avgTtftMs,
            avgInputTokens: agg.avgInputTokens,
            maxDurationMs: agg.maxDurationMs,
            cacheHitRate: agg.cacheHitRate,
            cachedTokens: agg.cachedTokens,
            cacheMissTokens: agg.cacheMissTokens,
            successCount: agg.successCount,
            truncatedCount: agg.truncatedCount,
            failedCount: agg.failedCount,
            comparison: this.computeComparison(range, now),
            buckets,
        };
    }
    getRecords(range, page, pageSize) {
        const rows = this.inRange(range).sort((a, b) => b.at - a.at);
        const safePage = Math.max(1, Math.floor(page) || 1);
        const safeSize = Math.max(1, Math.min(100, Math.floor(pageSize) || 30));
        const start = (safePage - 1) * safeSize;
        return { ok: true, total: rows.length, records: rows.slice(start, start + safeSize) };
    }
    /** 近 7 天按模型三项聚合（速度 / 首字延迟 / 缓存命中），与用量统计栏共用同一次查询 */
    buildModelMetrics7d() {
        const last7 = this.inRange({ unit: 'day', value: 7 });
        const m7 = new Map();
        for (const r of last7) {
            const key = displayUsageModel(r.model);
            let item = m7.get(key);
            if (!item) {
                item = { requests: 0, speeds: [], ttfts: [], cachedSum: 0, cachedPairs: 0 };
                m7.set(key, item);
            }
            item.requests++;
            if (r.speed !== null)
                item.speeds.push(r.speed);
            if (r.ttftMs !== null)
                item.ttfts.push(r.ttftMs);
            if (r.cacheHitRate !== null && r.promptTokens !== null && r.promptTokens > 0) {
                item.cachedSum += (r.cacheHitRate / 100) * r.promptTokens;
                item.cachedPairs += r.promptTokens;
            }
        }
        const out = {};
        for (const [name, m] of m7.entries()) {
            out[name] = {
                avgSpeed: m.speeds.length > 0
                    ? Math.round((m.speeds.reduce((a, b) => a + b, 0) / m.speeds.length) * 10) / 10
                    : null,
                avgTtftMs: m.ttfts.length > 0
                    ? Math.round((m.ttfts.reduce((a, b) => a + b, 0) / m.ttfts.length) * 100) / 100
                    : null,
                cacheHitRate: m.cachedPairs > 0
                    ? Math.round((m.cachedSum / m.cachedPairs) * 1000) / 10
                    : null,
                requests: m.requests,
            };
        }
        return out;
    }
    getGroupStats(range, by) {
        const rows = this.inRange(range);
        const modelMetrics7d = this.buildModelMetrics7d();
        if (by === 'caller' && this.callerAttribution) {
            const attribution = this.callerAttribution();
            const agg = aggregateUsageRows(rows);
            return {
                ok: true, by,
                items: rows.length > 0 ? [{
                        name: attribution,
                        requests: agg.requestCount,
                        tokens: agg.totalTokens,
                        avgSpeed: agg.avgSpeed,
                        cacheHitRate: agg.cacheHitRate,
                        cachedTokens: agg.cachedTokens,
                        maxDurationMs: agg.maxDurationMs,
                    }] : [],
                totalRequests: rows.length,
                totalTokens: agg.totalTokens,
                modelMetrics7d,
                deletedModels: [...this.deletedModels],
            };
        }
        const grouped = new Map();
        for (const r of rows) {
            const key = by === 'model'
                ? displayUsageModel(r.model)
                : (r.caller || '未知调用方');
            let list = grouped.get(key);
            if (!list) {
                list = [];
                grouped.set(key, list);
            }
            list.push(r);
        }
        const totalAgg = aggregateUsageRows(rows);
        // 「解析失败」排在最后，「未知（历史）」次之，真实模型按用量降序
        const specialRank = (name) => name === exports.PARSE_ERROR_LABEL ? 2 : name === exports.UNKNOWN_HISTORY_LABEL ? 1 : 0;
        const items = [...grouped.entries()]
            .map(([name, list]) => {
            const agg = aggregateUsageRows(list);
            return {
                name,
                requests: agg.requestCount,
                tokens: agg.totalTokens,
                avgSpeed: agg.avgSpeed,
                cacheHitRate: agg.cacheHitRate,
                cachedTokens: agg.cachedTokens,
                maxDurationMs: agg.maxDurationMs,
            };
        })
            .sort((a, b) => specialRank(a.name) - specialRank(b.name)
            || b.requests - a.requests || (b.tokens || 0) - (a.tokens || 0) || a.name.localeCompare(b.name));
        return { ok: true, by, items, totalRequests: rows.length, totalTokens: totalAgg.totalTokens, modelMetrics7d, deletedModels: [...this.deletedModels] };
    }
    /** 单模型累计运行统计（详情抽屉用）；缺失字段返回 null 由界面显示「—」 */
    getModelStats(modelName) {
        const name = String(modelName || '').trim();
        const rows = this.state.records.filter((r) => r.model === name);
        let totalTokens = null;
        const speeds = [];
        const ttfts = [];
        let latest = null;
        let latestLoadDurationMs = null;
        let latestLoadAt = 0;
        for (const r of rows) {
            if (r.totalTokens !== null)
                totalTokens = (totalTokens || 0) + r.totalTokens;
            if (r.speed !== null)
                speeds.push(r.speed);
            if (r.ttftMs !== null)
                ttfts.push(r.ttftMs);
            if (!latest || r.at > latest.at || (r.at === latest.at && r.id > latest.id))
                latest = r;
            // 仅采用本次会话内实际加载操作记录的耗时，历史日志与 0 值不作为加载耗时
            if (r.source !== 'log' && r.at >= this.sessionStartedAt
                && typeof r.loadDurationMs === 'number' && Number.isFinite(r.loadDurationMs) && r.loadDurationMs > 0
                && r.at >= latestLoadAt) {
                latestLoadDurationMs = r.loadDurationMs;
                latestLoadAt = r.at;
            }
        }
        const usedTokens = latest && (latest.promptTokens !== null || latest.outputTokens !== null)
            ? (latest.promptTokens || 0) + (latest.outputTokens || 0)
            : null;
        return {
            ok: true,
            requests: rows.length,
            totalTokens,
            avgSpeed: speeds.length > 0
                ? Math.round((speeds.reduce((a, b) => a + b, 0) / speeds.length) * 10) / 10
                : null,
            avgTtftMs: ttfts.length > 0
                ? Math.round((ttfts.reduce((a, b) => a + b, 0) / ttfts.length) * 100) / 100
                : null,
            lastLoadDurationSec: latestLoadDurationMs !== null
                ? Math.round((latestLoadDurationMs / 1000) * 100) / 100
                : null,
            lastContextUsedTokens: usedTokens,
            lastAt: latest?.at ?? null,
        };
    }
    exportCsv(range) {
        const rows = this.inRange(range).sort((a, b) => b.at - a.at);
        const header = ['时间', '模型', '调用方', '接口', '输入 Token', '输出 Token', '总 Token', '缓存命中 Token', '速度 (t/s)', '首字延迟 (ms)', '缓存命中 (%)', '生成耗时 (ms)', '总耗时 (ms)', '状态', '结束原因', '结果', '来源', '说明', '原始请求体片段'];
        const lines = [header.map(csvCell).join(',')];
        for (const r of rows) {
            const time = new Date(r.at).toLocaleString('zh-CN', { hour12: false });
            lines.push([
                time, displayUsageModel(r.model), r.caller, r.endpoint,
                r.promptTokens, r.outputTokens, r.totalTokens, r.cachedTokens ?? null,
                r.speed, r.ttftMs, r.cacheHitRate,
                r.generationDurationMs !== null && r.generationDurationMs !== undefined ? Math.round(r.generationDurationMs) : null,
                r.durationMs !== null ? Math.round(r.durationMs) : null,
                r.status, r.doneReason, r.result, r.source,
                r.modelNote ?? null, r.rawBodySnippet ?? null,
            ].map(csvCell).join(','));
        }
        const d = new Date();
        const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
        // UTF-8 BOM 确保 Excel 直接打开中文不乱码
        return { ok: true, csv: `\uFEFF${lines.join('\r\n')}`, fileName: `modeldeck-usage-${stamp}.csv` };
    }
    async setLogPath(filePath) {
        let chosen = filePath && filePath.trim() ? filePath.trim() : null;
        if (!chosen) {
            const electron = electronModule();
            if (!electron?.dialog)
                return { ok: false, error: '文件选择器仅可在桌面程序中使用' };
            const res = await electron.dialog.showOpenDialog({
                title: '指定 Ollama 服务日志路径',
                properties: ['openFile'],
                filters: [{ name: '日志文件', extensions: ['log', 'txt'] }, { name: '所有文件', extensions: ['*'] }],
            });
            if (res.canceled)
                return { ok: false, error: '已取消选择' };
            chosen = res.filePaths[0] || null;
        }
        if (!chosen)
            return { ok: false, error: '未选择有效路径' };
        try {
            const st = await fs.promises.stat(chosen);
            if (!st.isFile())
                return { ok: false, error: '所选路径不是文件' };
        }
        catch {
            return { ok: false, error: '无法读取所选日志文件' };
        }
        this.metricsActive = false;
        this.state.customLogPath = chosen;
        this.state.logPath = chosen;
        this.state.offset = 0;
        this.state.partialLine = '';
        this.state.truncatedNotice = false;
        this.consecutiveTimeouts = 0;
        await this.persistNow();
        await this.refresh();
        return { ok: true, path: chosen };
    }
    openLogDir() {
        const lp = this.state.logPath;
        if (!lp)
            return { ok: false, error: '未找到日志文件' };
        const electron = electronModule();
        if (!electron?.shell)
            return { ok: false, error: '仅可在桌面程序中打开目录' };
        electron.shell.showItemInFolder(lp);
        return { ok: true };
    }
}
exports.UsageService = UsageService;
