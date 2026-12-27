"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OllamaService = void 0;
exports.setOllamaCommandQueue = setOllamaCommandQueue;
const net = require('node:net');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { shell } = require('electron');
const PS_EXE = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const RUN_KEY = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const APP_PATHS_KEY = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\ollama.exe';
const ENV_KEYS = [
    'OLLAMA_HOST', 'OLLAMA_MODELS', 'OLLAMA_NUM_PARALLEL', 'OLLAMA_KEEP_ALIVE',
    'OLLAMA_CONTEXT_LENGTH', 'OLLAMA_FLASH_ATTENTION', 'OLLAMA_KV_CACHE_TYPE',
    'OLLAMA_VULKAN', 'OLLAMA_IGPU_ENABLE',
];
const WATCHED_ENV_KEYS = ['OLLAMA_HOST', 'OLLAMA_MODELS', 'OLLAMA_NUM_PARALLEL', 'OLLAMA_KEEP_ALIVE'];
const START_TIMEOUT_MS = 30 * 1000;
let externalCommandQueue = (fn) => fn();
function setOllamaCommandQueue(queue) {
    externalCommandQueue = queue;
}
function runCommand(file, args, timeoutMs = 8000) {
    return externalCommandQueue(() => new Promise((resolve, reject) => {
        let child;
        try {
            child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        }
        catch (err) {
            reject(err);
            return;
        }
        let stdout = '';
        let stderr = '';
        let done = false;
        const timer = setTimeout(() => {
            if (done)
                return;
            done = true;
            try {
                child.kill('SIGKILL');
            }
            catch { }
            reject(new Error('系统命令执行超时'));
        }, timeoutMs);
        child.stdout.on('data', (d) => { stdout += d.toString(); });
        child.stderr.on('data', (d) => { stderr += d.toString(); });
        child.on('error', (err) => {
            if (done)
                return;
            done = true;
            clearTimeout(timer);
            reject(err);
        });
        child.on('close', (code) => {
            if (done)
                return;
            done = true;
            clearTimeout(timer);
            if (code === 0)
                resolve(stdout);
            else
                reject(new Error(stderr.trim().slice(-400) || `命令退出码 ${code}`));
        });
    }));
}
function runPs(script, timeoutMs = 8000) {
    return runCommand(PS_EXE, [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-WindowStyle', 'Hidden', '-Command', script,
    ], timeoutMs);
}
function psQuote(value) {
    return "'" + String(value).replace(/'/g, "''") + "'";
}
function parseJsonOrNull(text) {
    try {
        const trimmed = String(text || '').trim();
        if (!trimmed)
            return null;
        return JSON.parse(trimmed);
    }
    catch {
        return null;
    }
}
function tcpProbe(port, timeoutMs = 1000) {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (ok) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            try {
                socket.destroy();
            }
            catch { }
            resolve(ok);
        };
        const socket = net.createConnection({ host: '127.0.0.1', port });
        const timer = setTimeout(() => finish(false), timeoutMs);
        socket.once('connect', () => finish(true));
        socket.once('error', () => finish(false));
        socket.once('timeout', () => finish(false));
        socket.setTimeout(timeoutMs);
    });
}
function httpVersion(port, timeoutMs = 2000) {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (version) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            try {
                req.destroy();
            }
            catch { }
            resolve(version);
        };
        const req = http.get({ host: '127.0.0.1', port, path: '/api/version', timeout: timeoutMs }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => {
                if (res.statusCode !== 200) {
                    finish(null);
                    return;
                }
                const parsed = parseJsonOrNull(body);
                finish(parsed && typeof parsed.version === 'string' ? parsed.version : null);
            });
        });
        const timer = setTimeout(() => finish(null), timeoutMs);
        req.on('timeout', () => finish(null));
        req.on('error', () => finish(null));
    });
}
function parseWmiDate(raw) {
    const s = String(raw || '').trim();
    if (!s)
        return null;
    const epoch = s.match(/^\/Date\((\d+)\)[\/+]/);
    if (epoch) {
        const t = Number(epoch[1]);
        return Number.isFinite(t) ? t : null;
    }
    const slash = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{1,2}):(\d{1,2})/);
    if (slash) {
        const d = new Date(Number(slash[1]), Number(slash[2]) - 1, Number(slash[3]), Number(slash[4]), Number(slash[5]), Number(slash[6]));
        return Number.isFinite(d.getTime()) ? d.getTime() : null;
    }
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/);
    if (iso) {
        const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), Number(iso[4]), Number(iso[5]), Number(iso[6]));
        return Number.isFinite(d.getTime()) ? d.getTime() : null;
    }
    const dmtf = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/);
    if (dmtf) {
        const d = new Date(Number(dmtf[1]), Number(dmtf[2]) - 1, Number(dmtf[3]), Number(dmtf[4]), Number(dmtf[5]), Number(dmtf[6]));
        return Number.isFinite(d.getTime()) ? d.getTime() : null;
    }
    return null;
}
function stripQuotes(value) {
    return String(value || '').trim().replace(/^"|"$/g, '').trim();
}
function homePath(p) {
    if (!p)
        return '—';
    const home = os.homedir();
    if (!home)
        return p;
    const norm = p.replace(/\//g, '\\');
    const h = home.replace(/\//g, '\\');
    if (norm.toLowerCase().startsWith(h.toLowerCase() + '\\'))
        return '~' + norm.slice(h.length);
    return p;
}
class OllamaService {
    port;
    state = 'stopped';
    lastError = null;
    startingSince = null;
    lastCheckedAt = 0;
    cachedProcess = null;
    processCheckedAt = 0;
    cachedEnv = {};
    envCheckedAt = 0;
    cachedAutoStart = { enabled: false, entries: [], canModify: true };
    cachedTrayEntries = null;
    trayCheckedAt = 0;
    modelDirSizeCache = new Map();
    serviceStartRequested = false;
    onStateChange;
    constructor(options) {
        this.port = options?.port || 11434;
    }
    dispose() {
        // 仅清理自身缓存/状态；绝不停止 Ollama 进程（共享服务）
        this.onStateChange = undefined;
    }
    async readUserOllamaEnv() {
        const now = Date.now();
        if (now - this.envCheckedAt < 60 * 1000)
            return { ...this.cachedEnv };
        const result = {};
        for (const k of ENV_KEYS)
            result[k] = null;
        try {
            const script = "$e = Get-ItemProperty 'HKCU:\\Environment' -ErrorAction Stop; " +
                "$o = [ordered]@{}; foreach ($p in $e.PSObject.Properties) { if ($p.Name -like 'OLLAMA_*') { $o[$p.Name] = [string]$p.Value } }; " +
                '$o | ConvertTo-Json -Compress';
            const parsed = parseJsonOrNull(await runPs(script));
            if (parsed && typeof parsed === 'object') {
                for (const [k, v] of Object.entries(parsed)) {
                    if (k.startsWith('OLLAMA_'))
                        result[k] = v === null ? null : String(v);
                }
            }
        }
        catch { }
        this.cachedEnv = result;
        this.envCheckedAt = now;
        return { ...result };
    }
    async probeProcess(force = false) {
        const now = Date.now();
        if (!force && now - this.processCheckedAt < 1500)
            return this.cachedProcess;
        this.processCheckedAt = now;
        try {
            const stdout = await runCommand(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe'), ['/fo', 'csv', '/nh']);
            const pids = [];
            for (const line of String(stdout || '').split(/\r?\n/)) {
                const m = line.match(/^"([^"]+)","(\d+)"/);
                if (!m)
                    continue;
                const name = m[1].toLowerCase();
                if (name === 'ollama.exe' || name === 'ollama app.exe' || name === 'llama-server.exe') {
                    const pid = Number(m[2]);
                    if (pid > 0)
                        pids.push(pid);
                }
            }
            if (pids.length === 0) {
                this.cachedProcess = null;
                return null;
            }
            // 优先选 ollama.exe；否则取第一个
            const script = '$ids = @(' + pids.join(',') + '); ' +
                '$res = foreach ($id in $ids) { try { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction Stop; ' +
                '[pscustomobject]@{ pid = $id; name = [string]$p.Name; path = [string]$p.ExecutablePath; created = $p.CreationDate.ToString(\'yyyyMMddHHmmss\'); mem = [double]$p.WorkingSetSize } } catch {} }; ' +
                '$res | ConvertTo-Json -Compress';
            const parsed = parseJsonOrNull(await runPs(script));
            const items = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
            const primary = items.find((x) => String(x.name || '').toLowerCase() === 'ollama.exe') || items[0];
            if (!primary) {
                this.cachedProcess = null;
                return null;
            }
            const info = {
                pid: Number(primary.pid),
                executablePath: primary.path ? String(primary.path) : null,
                startedAt: parseWmiDate(primary.created),
                memoryMB: primary.mem > 0 ? Math.round((primary.mem / (1024 * 1024)) * 10) / 10 : null,
            };
            this.cachedProcess = info;
            return info;
        }
        catch {
            return this.cachedProcess;
        }
    }
    serviceCheckedAt = 0;
    cachedServiceMode = 'absent';
    async resolveInstallPathFromRegistry() {
        try {
            const script = "try { $k = Get-ItemProperty " + psQuote(APP_PATHS_KEY) + " -ErrorAction Stop; [string]$k.PSObject.Properties['(default)'].Value } catch { '' }";
            const out = (await runPs(script)).trim();
            return stripQuotes(out) || null;
        }
        catch {
            return null;
        }
    }
    async resolveOllamaExecutable() {
        const candidates = [];
        const cached = await this.probeProcess(true);
        if (cached?.executablePath && fs.existsSync(cached.executablePath))
            candidates.push(cached.executablePath);
        const regPath = await this.resolveInstallPathFromRegistry();
        if (regPath && fs.existsSync(regPath))
            candidates.push(regPath);
        const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
        candidates.push('C:\\Program Files\\Ollama\\ollama app.exe', 'C:\\Program Files\\Ollama\\ollama.exe', path.join(localAppData, 'Programs', 'Ollama', 'ollama app.exe'), path.join(localAppData, 'Programs', 'Ollama', 'ollama.exe'), 
        // 本机既有部署目录（与 start-llm.ps1 一致），避免注册表/默认路径缺失时误报未安装
        'D:\\Ollama\\app\\ollama.exe', path.resolve(__dirname, '..', '..', '..', 'app', 'ollama.exe'));
        for (const c of candidates) {
            try {
                if (c && fs.existsSync(c))
                    return c;
            }
            catch { }
        }
        return null;
    }
    deriveInstallDir(exe) {
        if (!exe)
            return null;
        let dir = path.dirname(exe);
        if (path.basename(dir).toLowerCase() === 'app')
            dir = path.dirname(dir);
        return dir;
    }
    async detectServiceStatus() {
        if (Date.now() - this.serviceCheckedAt < 10 * 1000)
            return this.cachedServiceMode;
        this.serviceCheckedAt = Date.now();
        try {
            const out = await runCommand(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'sc.exe'), ['query', 'Ollama']);
            this.cachedServiceMode = /SERVICE_NAME:\s*Ollama/i.test(out) ? 'service' : 'absent';
        }
        catch {
            this.cachedServiceMode = 'absent';
        }
        return this.cachedServiceMode;
    }
    /** 检测注册表 Run 项（HKCU/HKLM）与启动文件夹快捷方式，供启动方式判定与自启开关共用 */
    async detectRunAndStartupEntries() {
        const entries = [];
        const notes = [];
        // 方式一：注册表 Run 项（HKCU + HKLM）
        try {
            const script = '$roots = @("HKCU:\\' + RUN_KEY + '", "HKLM:\\' + RUN_KEY + '"); ' +
                '$res = foreach ($r in $roots) { try { $p = Get-ItemProperty $r -ErrorAction Stop; ' +
                'foreach ($n in $p.PSObject.Properties.Name) { if ($n -notlike "PS*") { ' +
                '[pscustomobject]@{ root = ($r -split ":")[0]; name = $n; command = [string]$p.$n } } } } catch {} }; ' +
                '$res | ConvertTo-Json -Compress';
            const parsed = parseJsonOrNull(await runPs(script));
            const items = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
            for (const item of items) {
                const command = String(item.command || '');
                if (/ollama/i.test(command)) {
                    const root = String(item.root || '').toUpperCase();
                    entries.push({
                        method: root === 'HKLM' ? 'registry_hklm' : 'registry_hkcu',
                        valueName: String(item.name || ''),
                        command,
                        requiresAdmin: root === 'HKLM',
                    });
                }
            }
        }
        catch { }
        // 方式二：启动文件夹快捷方式
        const startupDirs = [
            path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'),
            'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\StartUp',
        ];
        for (const dir of startupDirs) {
            let files = [];
            try {
                files = (await fs.promises.readdir(dir)).filter((f) => /\.lnk$/i.test(f));
            }
            catch { }
            for (const file of files) {
                const full = path.join(dir, file);
                try {
                    const script = '$s = (New-Object -ComObject WScript.Shell).CreateShortcut(' + psQuote(full) + '); [string]$s.TargetPath';
                    const target = (await runPs(script)).trim();
                    if (/ollama/i.test(target)) {
                        entries.push({ method: 'startup_folder', targetPath: target, requiresAdmin: dir.startsWith('C:\\ProgramData') });
                        notes.push('通过启动文件夹快捷方式启用：' + dir);
                    }
                }
                catch { }
            }
        }
        return { entries, notes };
    }
    async getAutoStart() {
        const { entries, notes } = await this.detectRunAndStartupEntries();
        const executable = await this.resolveOllamaExecutable();
        this.cachedTrayEntries = entries;
        this.trayCheckedAt = Date.now();
        // 方式三：Windows 服务
        try {
            const out = await runCommand(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'sc.exe'), ['query', 'Ollama']);
            if (/SERVICE_NAME:\s*Ollama/i.test(out) && /(AUTO_START|DELAYED_AUTO_START)/i.test(out)) {
                entries.push({ method: 'windows_service', valueName: 'Ollama', requiresAdmin: true });
                notes.push('通过 Windows 服务启用，需在服务管理器中修改');
            }
        }
        catch { }
        let canModify = true;
        let blockingReason;
        if (entries.length === 0 && !executable) {
            canModify = false;
            blockingReason = '未找到 Ollama 安装路径';
        }
        else if (entries.length > 0) {
            const hasAdminEntry = entries.some((e) => e.requiresAdmin);
            if (hasAdminEntry) {
                canModify = false;
                blockingReason = '该启动项对所有用户生效或由系统服务管理，需管理员权限修改';
            }
        }
        const result = { enabled: entries.length > 0, entries, canModify, blockingReason, notes };
        this.cachedAutoStart = result;
        return result;
    }
    async setAutoStart(enable) {
        // 修改自启项后强制下次重新检测，避免启动方式判定使用旧缓存
        this.cachedTrayEntries = null;
        this.trayCheckedAt = 0;
        const current = await this.getAutoStart();
        if (enable) {
            if (current.enabled)
                return { success: true, autoStart: current };
            const exe = await this.resolveOllamaExecutable();
            if (!exe)
                return { success: false, error: '未找到 ollama.exe，请确认 Ollama 已安装' };
            const quoted = '"' + exe + '"';
            if (quoted.length > 260)
                return { success: false, error: 'Ollama 可执行文件路径超过 260 字符，无法写入启动项' };
            const setScript = 'Set-ItemProperty -Path ' + psQuote('HKCU:\\' + RUN_KEY) +
                ' -Name ' + psQuote('Ollama') + ' -Value ' + psQuote(quoted) + ' -Type String -ErrorAction Stop';
            try {
                await runPs(setScript);
            }
            catch (err) {
                return { success: false, error: err?.message || '写入注册表失败' };
            }
            // 写入后回读校验（不得仅凭命令返回码判断成功）
            const readScript = "[string](Get-ItemProperty -Path " + psQuote('HKCU:\\' + RUN_KEY) +
                " -ErrorAction SilentlyContinue).PSObject.Properties['Ollama'].Value";
            let actual = '';
            try {
                actual = stripQuotes(await runPs(readScript));
            }
            catch { }
            if (!actual || !/ollama/i.test(actual) || actual.toLowerCase() !== exe.toLowerCase()) {
                return {
                    success: false,
                    error: '注册表写入被系统或安全软件拦截，请在安全软件中允许本应用修改启动项，或手动在任务管理器中设置',
                };
            }
            return { success: true, autoStart: await this.getAutoStart() };
        }
        // 关闭：仅删除 HKCU 中指向 ollama 的值
        const hkcu = current.entries.filter((e) => e.method === 'registry_hkcu' && e.valueName && /ollama/i.test(e.command || ''));
        if (hkcu.length === 0) {
            if (current.enabled) {
                return { success: false, error: '当前自启项不在 HKCU 启动项中，需在对应位置分别关闭', autoStart: current };
            }
            return { success: true, autoStart: current };
        }
        for (const entry of hkcu) {
            const verifyScript = '[string](Get-ItemProperty -Path ' + psQuote('HKCU:\\' + RUN_KEY) +
                ' -Name ' + psQuote(entry.valueName) + ' -ErrorAction SilentlyContinue).' + psQuote(entry.valueName);
            let data = '';
            try {
                data = await runPs(verifyScript);
            }
            catch { }
            if (!/ollama/i.test(data)) {
                return { success: false, error: '启动项内容已变化或不属于 Ollama，已取消删除以防误删其他程序' };
            }
            const delScript = 'Remove-ItemProperty -Path ' + psQuote('HKCU:\\' + RUN_KEY) +
                ' -Name ' + psQuote(entry.valueName) + ' -ErrorAction Stop';
            try {
                await runPs(delScript);
            }
            catch (err) {
                return { success: false, error: err?.message || '删除启动项失败' };
            }
            const after = await runPs(verifyScript);
            if (after.trim()) {
                return { success: false, error: '删除后回读仍存在该启动项，可能被系统或安全软件拦截' };
            }
        }
        const remaining = await this.getAutoStart();
        if (remaining.enabled) {
            return { success: false, error: '还有其他自启方式生效，需在对应位置分别关闭', autoStart: remaining };
        }
        return { success: true, autoStart: remaining };
    }
    /** 按需计算模型存储目录中 .bin / .gguf 文件总大小；仅展开折叠区、重新检测、重新计算时调用 */
    async calculateModelDirSize(force = false) {
        const env = await this.readUserOllamaEnv();
        const dir = env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models');
        const cached = this.modelDirSizeCache.get(dir);
        if (cached && !force) {
            return { ok: true, dir, sizeGB: cached.sizeGB, partialPermission: cached.partialPermission, measuredAt: cached.at };
        }
        try {
            const rootStat = await fs.promises.stat(dir);
            if (!rootStat.isDirectory()) {
                return { ok: false, dir, sizeGB: null, partialPermission: false, notFound: true, error: '目录不存在' };
            }
        }
        catch {
            return { ok: false, dir, sizeGB: null, partialPermission: false, notFound: true, error: '目录不存在' };
        }
        const deadline = Date.now() + 10 * 1000;
        let totalBytes = 0;
        let partialPermission = false;
        const stack = [dir];
        while (stack.length > 0) {
            if (Date.now() > deadline) {
                return { ok: false, dir, sizeGB: null, partialPermission, timedOut: true, error: '统计超时' };
            }
            const current = stack.pop();
            let entries;
            try {
                entries = await fs.promises.readdir(current, { withFileTypes: true });
            }
            catch (err) {
                if (err?.code === 'EACCES' || err?.code === 'EPERM')
                    partialPermission = true;
                continue;
            }
            for (const e of entries) {
                if (Date.now() > deadline) {
                    return { ok: false, dir, sizeGB: null, partialPermission, timedOut: true, error: '统计超时' };
                }
                const full = path.join(current, e.name);
                if (e.isDirectory()) {
                    stack.push(full);
                    continue;
                }
                if (!e.isFile() || !/\.(bin|gguf)$/i.test(e.name))
                    continue;
                try {
                    totalBytes += (await fs.promises.stat(full)).size;
                }
                catch (err) {
                    if (err?.code === 'EACCES' || err?.code === 'EPERM')
                        partialPermission = true;
                }
            }
        }
        const sizeGB = Math.round((totalBytes / 1024 ** 3) * 10) / 10;
        const measuredAt = Date.now();
        this.modelDirSizeCache.set(dir, { sizeGB, partialPermission, at: measuredAt });
        return { ok: true, dir, sizeGB, partialPermission, measuredAt };
    }
    buildStatus(state, proc, env, version, launchMode, error) {
        const listenAddress = env.OLLAMA_HOST && !env.OLLAMA_HOST.startsWith('0.0.0.0')
            ? env.OLLAMA_HOST
            : `127.0.0.1:${this.port}`;
        const modelDir = env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models');
        const cachedSize = this.modelDirSizeCache.get(modelDir);
        const status = {
            state,
            pid: proc?.pid ?? null,
            executablePath: proc?.executablePath ?? null,
            startedAt: proc?.startedAt ?? null,
            memoryMB: proc?.memoryMB ?? null,
            listenAddress,
            version,
            installDir: this.deriveInstallDir(proc?.executablePath ?? null),
            launchMode,
            autoStart: this.cachedAutoStart,
            envVars: Object.fromEntries(ENV_KEYS.map((k) => [k, env[k] ?? null])),
            modelDir,
            modelDirSizeMB: cachedSize ? cachedSize.sizeGB * 1024 : null,
            lastError: error,
            lastCheckedAt: Date.now(),
        };
        this.lastCheckedAt = status.lastCheckedAt;
        this.state = state;
        if (this.onStateChange) {
            try {
                this.onStateChange(status);
            }
            catch { }
        }
        return status;
    }
    async getStatus(force = false) {
        const [env, proc] = await Promise.all([this.readUserOllamaEnv(), this.probeProcess(!force)]);
        const tcpOk = await tcpProbe(this.port, 1000);
        const version = tcpOk ? await httpVersion(this.port, 2000) : null;
        const isStarting = this.startingSince !== null && Date.now() - this.startingSince < START_TIMEOUT_MS;
        let state;
        let error = this.lastError;
        if (tcpOk && version) {
            state = 'running';
            error = null;
            this.startingSince = null;
            this.serviceStartRequested = false;
        }
        else if (isStarting) {
            state = 'starting';
        }
        else if (this.state === 'starting_failed' && !force) {
            state = 'starting_failed';
        }
        else if (tcpOk && !version) {
            state = 'unreachable';
            error = `端口 ${this.port} 有响应，但 /api/version 请求超时或非 200`;
        }
        else if (!proc) {
            state = 'stopped';
            error = null;
        }
        else {
            state = 'unreachable';
            error = `检测到 Ollama 进程（PID ${proc.pid}），但端口 ${this.port} 无响应`;
        }
        // 启动方式判定优先级：托盘自启配置 > Windows 服务 > 已获取进程信息（手动启动） > 未知
        let trayEntries;
        if (this.cachedTrayEntries && Date.now() - this.trayCheckedAt < 30 * 1000) {
            trayEntries = this.cachedTrayEntries;
        }
        else {
            trayEntries = (await this.detectRunAndStartupEntries()).entries;
            this.cachedTrayEntries = trayEntries;
            this.trayCheckedAt = Date.now();
        }
        let launchMode;
        if (trayEntries.length > 0)
            launchMode = 'tray';
        else if ((await this.detectServiceStatus()) === 'service')
            launchMode = 'service';
        else if (proc && proc.pid !== null && Number.isFinite(proc.pid))
            launchMode = 'manual';
        else
            launchMode = 'unknown';
        return this.buildStatus(state, proc, env, version, launchMode, error);
    }
    async checkNow() {
        return this.getStatus(true);
    }
    async start() {
        const before = await this.getStatus(true);
        if (before.state === 'running')
            return { ok: true, status: before };
        const exe = await this.resolveOllamaExecutable();
        if (!exe) {
            const status = this.buildStatus('starting_failed', null, await this.readUserOllamaEnv(), null, 'unknown', '未找到 ollama.exe，请确认 Ollama 已安装');
            return { ok: false, error: '未找到 ollama.exe，请确认 Ollama 已安装', status };
        }
        this.startingSince = Date.now();
        this.lastError = null;
        this.state = 'starting';
        this.serviceStartRequested = true;
        this.emitStarting();
        try {
            const userEnv = await this.readUserOllamaEnv();
            const env = { ...process.env };
            for (const [k, v] of Object.entries(userEnv)) {
                if (k.startsWith('OLLAMA_') && v)
                    env[k] = v;
            }
            const isApp = /ollama app\.exe$/i.test(exe);
            const args = isApp ? [] : ['serve'];
            const child = spawn(exe, args, { detached: true, windowsHide: true, stdio: 'ignore', env });
            child.unref();
            child.on('error', () => { });
        }
        catch (err) {
            const msg = `无法启动 Ollama（${exe}）：${err?.message || '进程创建失败'}`;
            const status = this.buildStatus('starting_failed', null, await this.readUserOllamaEnv(), null, 'unknown', msg);
            return { ok: false, error: msg, status };
        }
        // 每 500ms TCP 探测，连续成功 2 次视为就绪，最多 30s
        let consecutive = 0;
        const deadline = this.startingSince + START_TIMEOUT_MS;
        while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 500));
            consecutive = (await tcpProbe(this.port, 1000)) ? consecutive + 1 : 0;
            if (consecutive >= 2) {
                // 清理服务重启期间被外部托盘程序拉起的空白 Ollama WebView 窗口（仅隐藏，不终止托盘/服务）
                void this.hideStrayOllamaGuiWindow();
                for (const delay of [2500, 6000, 12000]) {
                    const timer = setTimeout(() => { void this.hideStrayOllamaGuiWindow(); }, delay);
                    timer.unref();
                }
                const status = await this.getStatus(true);
                return { ok: true, status };
            }
        }
        const msg = `等待 127.0.0.1:${this.port} 就绪超时（30s），请检查 Ollama 日志或手动启动 ${exe}`;
        const status = this.buildStatus('starting_failed', null, await this.readUserOllamaEnv(), null, 'unknown', msg);
        return { ok: false, error: msg, status };
    }
    /** 隐藏外部 Ollama 托盘（ollama app.exe）在服务重启期间弹出的空白 WebView 窗口；不终止托盘与服务 */
    async hideStrayOllamaGuiWindow() {
        if (process.platform !== 'win32')
            return;
        const cs = [
            'using System;',
            'using System.Runtime.InteropServices;',
            'using System.Text;',
            'public static class ModelDeckOllamaWindowHelper {',
            '  public delegate bool EnumProc(IntPtr h, IntPtr l);',
            '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);',
            '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);',
            '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);',
            '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);',
            '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);',
            '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);',
            '  public static int HideBlankOllamaWindow() {',
            '    int n = 0;',
            '    EnumWindows((h, l) => {',
            '      if (!IsWindowVisible(h)) return true;',
            '      var t = new StringBuilder(256); GetWindowText(h, t, 256);',
            '      var c = new StringBuilder(256); GetClassName(h, c, 256);',
            '      if (!t.ToString().Trim().Equals("Ollama", StringComparison.OrdinalIgnoreCase)) return true;',
            '      if (!c.ToString().Equals("webview", StringComparison.OrdinalIgnoreCase)) return true;',
            '      uint pid; GetWindowThreadProcessId(h, out pid);',
            '      try {',
            '        var p = System.Diagnostics.Process.GetProcessById((int)pid);',
            '        if (p.ProcessName.Equals("ollama app", StringComparison.OrdinalIgnoreCase) && ShowWindow(h, 0)) n++;',
            '      } catch {}',
            '      return true;',
            '    }, IntPtr.Zero);',
            '    return n;',
            '  }',
            '}',
        ].join('\n');
        const b64 = Buffer.from(cs, 'utf8').toString('base64');
        const script = "$c=[Convert]::FromBase64String('" + b64 +
            "'); Add-Type -TypeDefinition ([Text.Encoding]::UTF8.GetString($c)) -ErrorAction SilentlyContinue; " +
            '[ModelDeckOllamaWindowHelper]::HideBlankOllamaWindow()';
        try {
            await runPs(script, 6000);
        }
        catch { }
    }
    emitStarting() {
        if (!this.onStateChange)
            return;
        const status = {
            state: 'starting',
            pid: null,
            executablePath: null,
            startedAt: null,
            memoryMB: null,
            listenAddress: `127.0.0.1:${this.port}`,
            version: null,
            installDir: null,
            launchMode: 'unknown',
            autoStart: this.cachedAutoStart,
            envVars: Object.fromEntries(WATCHED_ENV_KEYS.map((k) => [k, null])),
            modelDir: null,
            modelDirSizeMB: null,
            lastError: null,
            lastCheckedAt: Date.now(),
        };
        try {
            this.onStateChange(status);
        }
        catch { }
    }
    async listOllamaPids() {
        try {
            const stdout = await runCommand(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe'), ['/fo', 'csv', '/nh']);
            const pids = [];
            for (const line of String(stdout || '').split(/\r?\n/)) {
                const m = line.match(/^"([^"]+)","(\d+)"/);
                if (!m)
                    continue;
                const name = m[1].toLowerCase();
                if (name === 'ollama.exe' || name === 'ollama app.exe' || name === 'llama-server.exe') {
                    const pid = Number(m[2]);
                    if (pid > 0)
                        pids.push(pid);
                }
            }
            return pids;
        }
        catch {
            return [];
        }
    }
    async stop() {
        const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
        let pids = await this.listOllamaPids();
        for (const pid of pids) {
            try {
                await runCommand(taskkill, ['/PID', String(pid), '/T']);
            }
            catch { }
        }
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline) {
            if (!(await tcpProbe(this.port, 300)))
                break;
            await new Promise((r) => setTimeout(r, 250));
        }
        for (let round = 0; round < 2; round++) {
            pids = await this.listOllamaPids();
            if (pids.length === 0 && !(await tcpProbe(this.port, 500)))
                break;
            for (const pid of pids) {
                try {
                    await runCommand(taskkill, ['/PID', String(pid), '/T', '/F']);
                }
                catch { }
            }
            await new Promise((r) => setTimeout(r, 400));
        }
        this.startingSince = null;
        this.serviceStartRequested = false;
        this.lastError = null;
        const status = await this.getStatus(true);
        const error = status.state === 'stopped'
            ? undefined
            : `停止后端口 ${this.port} 仍有响应（PID ${status.pid ?? '未知'}），可能被其他应用重新拉起，请关闭其他 Ollama 客户端后重试`;
        return { ok: status.state === 'stopped', error, status };
    }
    async restart() {
        const stopped = await this.stop();
        if (!stopped.ok && stopped.error)
            return stopped;
        return this.start();
    }
    /** 收集 Ollama server 日志（含 Windows 轮转文件 server-N.log），按修改时间倒序 */
    async collectLogFiles() {
        const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
        const dirs = [
            path.join(localAppData, 'Ollama'),
            path.join(os.homedir(), '.ollama', 'logs'),
            'D:\\Ollama\\logs',
            'D:\\Ollama',
        ];
        const env = await this.readUserOllamaEnv();
        if (env.OLLAMA_MODELS) {
            dirs.unshift(path.join(path.dirname(env.OLLAMA_MODELS), 'logs'));
        }
        const out = [];
        const seen = new Set();
        for (const dir of dirs) {
            let names = [];
            try {
                names = fs.readdirSync(dir);
            }
            catch {
                continue;
            }
            for (const name of names) {
                if (!/^server(?:-\d+)?\.log$/i.test(name))
                    continue;
                const full = path.join(dir, name);
                if (seen.has(full.toLowerCase()))
                    continue;
                seen.add(full.toLowerCase());
                try {
                    const st = fs.statSync(full);
                    if (!st.isFile())
                        continue;
                    out.push({ path: full, size: st.size, mtime: st.mtimeMs });
                }
                catch { }
            }
        }
        return out.sort((a, b) => b.mtime - a.mtime || b.size - a.size);
    }
    /** 读取最近有内容的真实日志尾部，供应用内日志抽屉展示，不伪造任何内容 */
    async readLog() {
        const files = await this.collectLogFiles();
        if (files.length === 0) {
            return { ok: false, path: null, lines: [], truncated: false, size: 0, mtime: null,
                error: '未找到 Ollama 日志文件，请确认 Ollama 已安装或检查 %LOCALAPPDATA%\\Ollama\\server.log' };
        }
        // server.log 常为 0 字节（轮转后新建），优先选最近一次实际写入内容的文件
        const chosen = files.find((f) => f.size > 0) || files[0];
        try {
            const content = fs.readFileSync(chosen.path, 'utf8');
            const all = content.replace(/\r\n/g, '\n').split('\n');
            if (all.length > 1 && all[all.length - 1] === '')
                all.pop();
            const maxLines = 200;
            const truncated = all.length > maxLines;
            const lines = truncated ? all.slice(-maxLines) : all;
            return { ok: true, path: chosen.path, lines, truncated, size: chosen.size, mtime: chosen.mtime };
        }
        catch (err) {
            return { ok: false, path: chosen.path, lines: [], truncated: false, size: chosen.size, mtime: chosen.mtime,
                error: `无法读取日志文件：${err?.message || err}` };
        }
    }
    async openLog() {
        const files = await this.collectLogFiles();
        if (files.length === 0) {
            return { ok: false, error: '未找到 Ollama 日志文件，请确认 Ollama 已安装或检查 %LOCALAPPDATA%\\Ollama\\server.log' };
        }
        const chosen = files.find((f) => f.size > 0) || files[0];
        try {
            const err = await shell.openPath(chosen.path);
            if (err)
                return { ok: false, error: `无法打开日志文件：${err}` };
            return { ok: true, path: chosen.path };
        }
        catch (err) {
            return { ok: false, error: err?.message || '无法打开日志文件' };
        }
    }
    async openInstallDir() {
        const dir = this.deriveInstallDir(await this.resolveOllamaExecutable());
        if (!dir || !fs.existsSync(dir)) {
            return { ok: false, error: '未找到 Ollama 安装目录' };
        }
        try {
            const err = await shell.openPath(dir);
            if (err)
                return { ok: false, error: `无法打开安装目录：${err}` };
            return { ok: true, path: dir };
        }
        catch (err) {
            return { ok: false, error: err?.message || '无法打开安装目录' };
        }
    }
    async openServicesMsc() {
        try {
            const child = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'mmc.exe'), ['services.msc'], {
                detached: true, windowsHide: true, stdio: 'ignore',
            });
            child.unref();
            child.on('error', () => { });
            return { ok: true };
        }
        catch (err) {
            return { ok: false, error: err?.message || '无法打开服务管理器' };
        }
    }
}
exports.OllamaService = OllamaService;
