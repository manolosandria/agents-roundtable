// Adaptadores de CLI (Codex y Claude Code) y modo demo.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync, existsSync } from 'node:fs';

export const MESSAGE = 8000;
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function sessionIdFrom(engine, event) {
  const id = engine === 'codex' ? (event?.type === 'thread.started' ? event.thread_id : null)
    : engine === 'claude' ? event?.session_id : null;
  return typeof id === 'string' && SESSION_ID.test(id) ? id : null;
}
const MAX_OUTPUT = 1_000_000;   // por línea y para lo que se guarda
const MAX_STREAM = 32_000_000;  // total que puede emitir la CLI (stream-json incluye resultados de herramientas)
export const ENGINES = { codex: 'Codex', claude: 'Claude' };
export const SAFE_TOKEN = /^[A-Za-z0-9._:\-\[\]]{1,64}$/;
export const EFFORTS = ['', 'low', 'medium', 'high', 'xhigh'];
// La carpeta viaja en la línea de cmd.exe: sin comillas, saltos ni caracteres que cmd interprete.
export const WORKSPACE_PATH = /^[^"&|<>^%!\r\n]{1,400}$/;
const fail = (status, message) => Object.assign(new Error(message), { status });

// Con --ignore-user-config Codex no lee ~/.codex/config.toml y cae a su modelo por defecto.
// Por eso leemos el modelo y el esfuerzo configurados y los pasamos explícitamente.
export async function codexDefaults() {
  try {
    const home = process.env.CODEX_HOME || join(homedir(), '.codex');
    const toml = await readFile(join(home, 'config.toml'), 'utf8');
    const top = toml.split(/^\s*\[/m)[0];
    const pick = k => top.match(new RegExp('^\\s*' + k + '\\s*=\\s*"([^"]+)"', 'm'))?.[1];
    const model = pick('model'), effort = pick('model_reasoning_effort');
    // Sin esto, en Windows Codex bloquea hasta los comandos de lectura: hay que pasarle el sandbox ya configurado.
    const winSandbox = toml.match(/^\s*\[windows\][^\[]*?^\s*sandbox\s*=\s*"([a-z_-]+)"/m)?.[1] || '';
    return { model: model && SAFE_TOKEN.test(model) ? model : '', effort: EFFORTS.includes(effort) ? effort : '', winSandbox };
  } catch { return { model: '', effort: '', winSandbox: '' }; }
}

// Niveles de herramientas por sala:
//  none  -> solo conversación
//  read  -> leer la carpeta del proyecto
//  write -> leer y editar dentro de la carpeta; comandos: Codex dentro de su sandbox (sin red),
//           Claude solo los de la lista segura + los aprobados (lo demás se niega solo).
export const TOOL_LEVELS = ['none', 'read', 'write'];
// Reglas de permiso al estilo Claude Code: Herramienta o Herramienta(patrón). Sin caracteres que cmd.exe interprete.
export const RULE = /^[A-Za-z]{2,20}(\([A-Za-z0-9 _.:*\/\\=,@+"\-]{1,520}\))?$/;
export const CATALOG = {
  codex: { 'gpt-6.1-sol': ['low', 'medium', 'high'] },
  claude: { 'claude-sonnet-5-5': ['low', 'medium', 'high'], 'claude-opus-5-5': ['low', 'medium', 'high'] },
};
const READ_TOOLS = ['Read', 'Grep', 'Glob'];
// Reglas exactas: no se conceden --output, -L ni argumentos libres.
export const READ_GIT = ['Bash(git status)', 'Bash(git diff --no-ext-diff --no-textconv)',
  'Bash(git log --no-ext-diff --no-textconv --no-show-signature)',
  'Bash(git show --no-ext-diff --no-textconv --no-show-signature)'];
// PreToolUse: la lista de permisos de Claude no sustituye una lista cerrada.
// Exit 2 bloquea la herramienta; también se bloquea si el JSON no es válido.
export const READ_GIT_HOOK = `
const fs = require('node:fs');
const path = require('node:path');
try {
  const event = JSON.parse(fs.readFileSync(0, 'utf8'));
  const settings = JSON.parse(fs.readFileSync(path.join(__dirname, 'permissions.json'), 'utf8'));
  const commands = settings.permissions.allow.filter(r => r.startsWith('Bash(')).map(r => r.slice(5, -1));
  if (event.tool_name !== 'Bash' || !commands.includes(event.tool_input?.command)) throw Error('Comando fuera de la lista de Git de solo lectura.');
} catch {
  process.stderr.write('Solo se permiten los comandos exactos de Git de lectura, sin opciones adicionales, redirecciones ni encadenamientos.');
  process.exitCode = 2;
}
`;
// Aprobado: git local, pruebas y comprobación de sintaxis; node y npm run requieren permiso.
// Las variantes destructivas de git se bloquean aunque su subcomando esté permitido.
export const SAFE_BASH = ['Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)', 'Bash(git add:*)', 'Bash(git commit:*)', 'Bash(git branch:*)', 'Bash(git switch:*)', 'Bash(git worktree:*)', 'Bash(git stash:*)', 'Bash(git merge:*)', 'Bash(git tag:*)', 'Bash(git rev-parse:*)', 'Bash(git config --get:*)', 'Bash(git rm --cached:*)', 'Bash(ls:*)', 'Bash(dir:*)', 'Bash(node --version)', 'Bash(npm test:*)', 'Bash(node --test:*)', 'Bash(node --check:*)'];
export const HARD_DENY = ['Bash(rm:*)', 'Bash(del:*)', 'Bash(rmdir:*)', 'Bash(Remove-Item:*)', 'Bash(git push:*)', 'Bash(git reset:*)', 'Bash(git clean:*)', 'Bash(git checkout:*)', 'Bash(git branch -D:*)', 'Bash(git branch --delete:*)', 'Bash(git stash drop:*)', 'Bash(git stash clear:*)', 'Bash(git worktree remove:*)', 'Bash(git tag -d:*)', 'Bash(git switch --discard-changes:*)', 'Bash(curl:*)', 'Bash(wget:*)', 'Bash(npm install:*)', 'Bash(npm i:*)', 'Bash(pip install:*)', 'Bash(winget:*)', 'WebFetch', 'WebSearch'];
// Claude distingue ./ de // (ruta absoluta); Windows usa //c/... y conserva //C:/... como alternativa.
const dataRules = (pattern, tools = ['Read', 'Edit', 'Write']) => tools.map(tool => `${tool}(${pattern})`);
const absoluteDataPath = resolve(fileURLToPath(new URL('./data', import.meta.url))).replaceAll('\\', '/');
const appDataPath = '//' + absoluteDataPath.replace(/^([A-Za-z]):\//, (_, drive) => drive.toLowerCase() + '/').replace(/^\/+/, '');
const appDataPaths = [...new Set([appDataPath, '//' + absoluteDataPath.replace(/^\/+/, '')])];
// Solo datos internos de esta app: los adjuntos siguen legibles y otros proyectos conservan su data/.
export const DATA_DENY = appDataPaths.flatMap(path => [
  ...dataRules(path + '/profiles/**'),
  ...dataRules(path + '/archive/**'),
  ...dataRules(path + '/*.json'),
  ...dataRules(path + '/uploads/**', ['Edit', 'Write']),
]);
export function codexArgs({ model, effort, tools, winSandbox, workspace = '', extraFolders = [], network = false, images = [], session = false, sessionId = null }) {
  return ['-a', 'never',
    ...(tools === 'none' ? ['-c', 'features.shell_tool=false'] : []),
    '-c', "web_search='disabled'", '-c', 'features.apps=false', '-c', 'features.plugins=false',
    'exec', ...(workspace ? ['-C', workspace] : []), '--ignore-user-config', '--sandbox', tools === 'write' ? 'workspace-write' : 'read-only',
    ...(!session ? ['--ephemeral'] : []), '--skip-git-repo-check',
    ...(tools !== 'none' ? extraFolders.flatMap(path => ['--add-dir', path]) : []),
    ...(tools === 'write' && network === true ? ['-c', 'sandbox_workspace_write.network_access=true'] : []),
    ...(model ? ['-m', model] : []),
    ...(effort ? ['-c', 'model_reasoning_effort=' + effort] : []),
    ...(winSandbox && /^[a-z_-]{1,20}$/.test(winSandbox) ? ['-c', 'windows.sandbox=' + winSandbox] : []),
    ...(session && sessionId ? ['resume', sessionId] : []),
    ...images.flatMap(path => ['-i', path]),
    '--json', '-'];
}
// Solo un nivel; no se recorren enlaces ni el contenido de los repositorios.
export function discoverGitFolders(workspace = '', extraFolders = []) {
  const roots = [...new Set([workspace, ...extraFolders].filter(Boolean))];
  const folders = [...roots];
  for (const root of roots) {
    if (folders.length >= 20) break;
    let children;
    try { children = readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const child of children.sort((a, b) => a.name.localeCompare(b.name))) {
      if (folders.length >= 20) break;
      const path = join(root, child.name);
      if (child.isDirectory() && WORKSPACE_PATH.test(path) && existsSync(join(path, '.git')) && !folders.includes(path)) folders.push(path);
    }
  }
  return folders.slice(0, 20);
}
export function folderGitRules(rules, folders) {
  return [...new Set(folders.flatMap(path =>
    [...new Set([path, path.replaceAll('\\', '/')])].flatMap(folder =>
      rules.filter(rule => rule.startsWith('Bash(git '))
        .map(rule => rule.replace('Bash(git ', `Bash(git -C "${folder}" `)))))];
}
export function isHardDeniedRule(rule) {
  return HARD_DENY.includes(rule.replace(/^Bash\(git -C "[^"]+" /, 'Bash(git '));
}
export function claudeArgs({ model, effort, tools, allow = [], deny: deniedRules = [], workspace = '', extraFolders = [], attachmentsDir = '', task = false, session = false, sessionId = null }, mcpFile) {
  // Un encargo no hereda aprobaciones de Bash que puedan ampliar Git.
  const extra = allow.filter(r => RULE.test(r) && (!task || !/^Bash(?:\(|$)/.test(r)));
  const taskGit = [...READ_GIT, 'Bash(git rev-parse --show-toplevel)', 'Bash(git rev-parse --git-dir)'];
  const safe = task ? [...SAFE_BASH.filter(r => !r.startsWith('Bash(git ')), ...taskGit] : SAFE_BASH;
  const taskDeny = task ? [...new Set([...SAFE_BASH, ...HARD_DENY].filter(r =>
    r.startsWith('Bash(git ') && !/^Bash\(git (?:status|diff|log|show|rev-parse)(?:[: )])/.test(r)))] : [];
  // Las aprobaciones de lectura y web siguen vigentes en read; nunca habilitan
  // herramientas de escritura ni amplían la lista cerrada de Bash.
  const readExtra = extra.filter(r => /^(Read|Grep|Glob|WebFetch|WebSearch)(?:\(|$)/.test(r));
  const readTools = [...new Set([...READ_TOOLS, 'Bash', ...readExtra.map(r => r.split('(')[0])])];
  // Reutiliza las listas de Git para que permisos y bloqueos no diverjan con -C.
  // Admite tanto rutas Windows como su escritura con / desde Bash.
  const folders = tools === 'none' ? [] : discoverGitFolders(workspace, extraFolders);
  const gitRules = rules => folderGitRules(rules, folders);
  const perm = tools === 'none' ? []
    : tools === 'read' ? ['--tools', readTools.join(','), '--allowedTools', ...READ_TOOLS, ...READ_GIT, ...gitRules(READ_GIT), ...readExtra, '--permission-mode', 'dontAsk']
    // Las herramientas web solo se cargan si hay una regla WebSearch/WebFetch aprobada.
    : ['--tools', [...new Set([...READ_TOOLS, 'Edit', 'Write', 'Bash', ...extra.filter(r => /^Web(Search|Fetch)(?:\(|$)/.test(r)).map(r => r.split('(')[0])])].join(','), '--allowedTools', ...READ_TOOLS, ...safe, ...gitRules(safe), ...extra, '--permission-mode', 'acceptEdits', '--permission-prompts', 'none'];
  // Bloqueos duros para Claude salvo que la persona/orquestador haya aprobado exactamente esa regla.
  const deny = [
    ...deniedRules.filter(r => typeof r === 'string' && RULE.test(r)),
    ...gitRules(deniedRules.filter(r => typeof r === 'string' && RULE.test(r))),
    ...taskDeny, ...gitRules(taskDeny),
    ...(tools === 'write' ? [...HARD_DENY, ...gitRules(HARD_DENY)].filter(d => !extra.includes(d)) : []),
    ...(tools === 'read' ? [...HARD_DENY, ...gitRules(HARD_DENY)].filter(d => !readExtra.includes(d)) : []),
    ...(tools === 'read' || tools === 'write' ? DATA_DENY : []),
  ];
  return ['-p', ...(tools === 'none' ? ['--tools', ''] : perm),
    ...(workspace && tools !== 'none' ? ['--add-dir', workspace] : []),
    ...(tools !== 'none' ? extraFolders.flatMap(path => ['--add-dir', path]) : []),
    ...(attachmentsDir ? ['--add-dir', attachmentsDir] : []),
    '--disallowedTools', 'mcp__*', ...deny,'--strict-mcp-config', '--mcp-config', mcpFile, '--setting-sources', '',
    // stream-json + parciales: el texto llega por trozos y se ve escribir en la sala; el resultado final sigue siendo el evento "result".
    ...(session && !task ? (sessionId ? ['--resume', sessionId] : ['--session-id', randomUUID()]) : ['--no-session-persistence']), '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    ...(model ? ['--model', model] : []),
    ...(effort ? ['--effort', effort] : [])];
}

// Veinte carpetas pueden superar el límite de cmd.exe. Las listas viajan en JSON,
// que además conserva literalmente las comillas de las rutas en las reglas.
export function claudePermissionSettings(args, settingsFile) {
  const permissions = {};
  const output = [];
  for (let i = 0; i < args.length; i++) {
    const key = { '--allowedTools': 'allow', '--disallowedTools': 'deny' }[args[i]];
    if (!key) { output.push(args[i]); continue; }
    permissions[key] = [];
    while (i + 1 < args.length && !args[i + 1].startsWith('--')) permissions[key].push(args[++i]);
  }
  const settings = { permissions };
  if (args[args.indexOf('--permission-mode') + 1] === 'dontAsk') {
    const hookFile = join(dirname(settingsFile), 'read-git-hook.cjs');
    settings.hooks = { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command',
      command: `"${process.execPath.replaceAll('\\', '/')}" "${hookFile.replaceAll('\\', '/')}"` }] }] };
  }
  return { args: [...output, '--settings', settingsFile], settings };
}

export function shellEnv(profile, tools) {
  const env = { ...process.env };
  // Perfil de cuentas por sala: separa sesiones personales y laborales (cada perfil tiene su propio login).
  if (profile) { env.CODEX_HOME = profile.codex; env.CLAUDE_CONFIG_DIR = profile.claude; }
  for (const k of Object.keys(env)) if (/^(OPENAI_API_KEY|CODEX_API_KEY|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY)|CLAUDECODE|CLAUDE_CODE_ENTRYPOINT)$/i.test(k)) delete env[k];
  if (tools === 'read') {
    // status no debe refrescar el índice; tampoco ejecutar fsmonitor, pager o GPG.
    for (const k of Object.keys(env)) if (/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/i.test(k)) delete env[k];
    Object.assign(env, { GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', PAGER: 'cat',
      GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false',
      GIT_CONFIG_KEY_1: 'maintenance.auto', GIT_CONFIG_VALUE_1: 'false',
      GIT_CONFIG_KEY_2: 'gc.auto', GIT_CONFIG_VALUE_2: '0' });
  }
  return env;
}

// Entrada sin caché en input; las lecturas de caché se cuentan exclusivamente en cached.
export function normalizeUsage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  if (!['input', 'cached', 'output'].some(k => valid(value[k]))) return null;
  const out = Object.fromEntries(['input', 'cached', 'output'].map(k => [k, valid(value[k]) ? value[k] : 0]));
  if (typeof value.costUsd === 'number' && Number.isFinite(value.costUsd) && value.costUsd >= 0) out.costUsd = value.costUsd;
  return out;
}
export function usageFrom(engine, event) {
  if (!event || (engine === 'claude' ? event.type !== 'result' : event.type !== 'turn.completed')) return null;
  const u = event.usage;
  if (!u || typeof u !== 'object' || Array.isArray(u)) return null;
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  const count = n => valid(n) ? n : 0;
  if (!['input_tokens', 'output_tokens', 'cached_input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'].some(k => valid(u[k]))) return null;
  const cached = count(engine === 'claude' ? u.cache_read_input_tokens : u.cached_input_tokens);
  const input = engine === 'claude'
    ? count(u.input_tokens) + count(u.cache_creation_input_tokens)
    : Math.max(0, count(u.input_tokens) - cached);
  return normalizeUsage({ input, cached, output: count(u.output_tokens), costUsd: event.total_cost_usd });
}

const record = v => v && typeof v === 'object' && !Array.isArray(v);
const percent = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : null;
const epochMs = v => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  const ms = Math.round(v > 1e11 ? v : v * 1000);
  return ms <= 8.64e15 ? ms : null;
};
// Solo campos de telemetría conocidos; nunca se busca dentro de mensajes o resultados de herramientas.
export function limitsFrom(engine, ev, measuredAt = Date.now()) {
  if (!record(ev)) return null;
  if (engine === 'codex') {
    const value = ev.rate_limits ?? (ev.type === 'event_msg' && ev.payload?.type === 'token_count' ? ev.payload.rate_limits : null);
    if (!record(value) || (value.limit_id != null && value.limit_id !== 'codex')) return null;
    const window = v => {
      if (!record(v)) return null;
      const usedPercent = percent(v.used_percent);
      const windowMinutes = Number.isSafeInteger(v.window_minutes) && v.window_minutes > 0 ? v.window_minutes : null;
      const resetsAt = epochMs(v.resets_at);
      return usedPercent === null && windowMinutes === null && resetsAt === null ? null : { usedPercent, windowMinutes, resetsAt };
    };
    const primary = window(value.primary), secondary = window(value.secondary);
    return primary || secondary ? { primary, secondary, measuredAt, source: 'stdout' } : null;
  }
  if (engine !== 'claude' || ev.type !== 'rate_limit_event') return null;
  const value = ev.rate_limit_info;
  if (!record(value)) return null;
  const status = typeof value.status === 'string' && /^[a-z_]{1,64}$/.test(value.status) ? value.status : null;
  const slot = { five_hour: 'primary', seven_day: 'secondary' }[value.rateLimitType];
  if (slot !== 'primary' && slot !== 'secondary') return null;
  const resetsAt = epochMs(value.resetsAt);
  // utilization, cuando existe, es una fracción; no se deduce un porcentaje del estado.
  const fraction = typeof value.utilization === 'number' && value.utilization >= 0 && value.utilization <= 1 ? value.utilization * 100 : null;
  const usedPercent = percent(value.usedPercent) ?? percent(value.used_percent) ?? fraction;
  return { [slot]: { usedPercent, windowMinutes: slot === 'primary' ? 300 : 10080,
    resetsAt, status, measuredAt }, status, measuredAt };
}

export function unknownClaudeWindowShape(ev) {
  if (ev?.type !== 'rate_limit_event' || !record(ev.rate_limit_info)) return null;
  const type = ev.rate_limit_info.rateLimitType;
  return typeof type === 'string' && /^[a-z0-9_]{1,64}$/.test(type)
    && type !== 'five_hour' && type !== 'seven_day' ? { type } : null;
}

export function cliEventShape(ev) {
  if (!record(ev)) return null;
  return { type: typeof ev.type === 'string' ? ev.type.slice(0, 80) : null, keys: Object.keys(ev).slice(0, 128).map(k => k.slice(0, 80)) };
}

export function parseReply(engine, stdout) {
  if (engine === 'claude') {
    // Con stream-json hay muchas líneas; vale la última de tipo "result" (o la única, en el formato json clásico).
    const objs = stdout.trim().split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } });
    const obj = objs.findLast(o => o?.type === 'result') || objs.at(-1);
    if (!obj) throw Error('respuesta no válida');
    if (obj.is_error || obj.subtype !== 'success' || typeof obj.result !== 'string' || !obj.result.trim()) throw Error('respuesta no válida');
    return obj.result.trim().slice(0, MESSAGE);
  }
  const events = stdout.split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } });
  if (events.some(e => e?.type === 'turn.failed') || !events.some(e => e?.type === 'turn.completed')) throw Error('turno sin completar');
  const msgs = events.filter(e => e?.type === 'item.completed' && e.item?.type === 'agent_message' && typeof e.item.text === 'string' && e.item.text.trim());
  if (!msgs.length) throw Error('sin respuesta');
  return msgs.at(-1).item.text.trim().slice(0, MESSAGE);
}

// --- progreso en vivo ------------------------------------------------------
const base = p => String(p || '').split(/[\\/]/).filter(Boolean).at(-1) || '';
const clip = (s, n = 80) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
export function toolActivity(name, input = {}) {
  const file = base(input.file_path || input.path || input.notebook_path);
  switch (name) {
    case 'Read': return 'Leyendo ' + (file || 'un archivo');
    case 'Grep': return 'Buscando «' + clip(input.pattern, 40) + '»';
    case 'Glob': return 'Buscando archivos ' + clip(input.pattern, 40);
    case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit': return 'Editando ' + (file || 'un archivo');
    case 'Bash': return 'Ejecutando ' + clip(input.command, 60);
    case 'WebFetch': case 'WebSearch': return 'Consultando la web';
    default: return 'Usando ' + clip(name, 30);
  }
}
// Traduce una línea JSON de la CLI a progreso visible: { text } = borrador acumulado, { activity } = qué está haciendo.
// state guarda el borrador entre líneas. Devuelve null si la línea no aporta nada visible.
export function progressFrom(engine, ev, state) {
  if (!ev || typeof ev !== 'object') return null;
  if (engine === 'claude') {
    if (ev.type === 'stream_event') {
      const e = ev.event || {};
      if (e.type === 'message_start') { state.text = ''; return null; }
      if (e.type === 'content_block_start' && e.content_block?.type === 'thinking') return { activity: 'Pensando' };
      if (e.type === 'content_block_start' && e.content_block?.type === 'text') return { activity: 'Escribiendo' };
      if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta' && typeof e.delta.text === 'string') {
        state.text = (state.text || '') + e.delta.text; return { text: state.text };
      }
      return null;
    }
    if (ev.type === 'assistant') {
      const tool = (ev.message?.content || []).findLast(c => c?.type === 'tool_use');
      return tool ? { activity: toolActivity(tool.name, tool.input || {}) } : null;
    }
    if (ev.type === 'user') return { activity: 'Revisando resultados' };
    return null;
  }
  const item = ev.item || {};
  if (ev.type === 'turn.started') return { activity: 'Pensando' };
  if (ev.type === 'item.started' && item.type === 'command_execution') return { activity: 'Ejecutando ' + clip(item.command, 60) };
  if (ev.type === 'item.started' && item.type === 'file_change') return { activity: 'Editando ' + (item.changes || []).map(c => base(c.path)).filter(Boolean).slice(0, 3).join(', ') };
  if (ev.type === 'item.started' && item.type === 'web_search') return { activity: 'Buscando en la web' };
  if (ev.type === 'item.completed' && item.type === 'reasoning') {
    const title = String(item.text || '').split(/\r?\n/).find(l => l.trim()) || '';
    return { activity: clip(title.replace(/\*\*/g, ''), 80) || 'Pensando' };
  }
  if ((ev.type === 'item.updated' || ev.type === 'item.completed') && item.type === 'agent_message' && typeof item.text === 'string') {
    state.text = item.text; return { text: item.text, activity: 'Escribiendo' };
  }
  return null;
}

const winQuote = x => x === '' ? '""' : /[\s"]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x;

// agent: {engine, model, effort}; opts: {prompt, workspace, tools, signal, timeoutMs}
export async function invokeCLI(agent, { prompt, workspace, extraFolders = [], tools, allow = [], deny = [], network = false, attachmentsDir = '', images = [], profile = null, signal, task = false, session = false, sessionId = null, sessionKey = '', timeoutMs = 120000, onProgress = null, onLimits = null, onEventShape = null }) {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-agentes-'));
  let usage = null;
  let returnedSessionId = null;
  try {
    if (signal.aborted) throw fail(499, 'Turno cancelado.');
    // Claude busca sus sesiones por cwd: una sala sin workspace también necesita uno estable.
    let cwd = workspace || dir;
    if (!workspace && session && !task) {
      if (!/^[a-zA-Z0-9-]{1,100}$/.test(sessionKey)) throw fail(400, 'Clave de sesión inválida.');
      cwd = join(tmpdir(), 'mesa-session-' + sessionKey);
      await mkdir(cwd, { recursive: true });
    }
    if (profile) { await mkdir(profile.codex, { recursive: true }); await mkdir(profile.claude, { recursive: true }); }
    const mcpFile = join(dir, 'no-mcp.json');
    if (agent.engine === 'claude') await writeFile(mcpFile, '{"mcpServers":{}}');
    if (workspace && !WORKSPACE_PATH.test(workspace)) throw fail(400, 'Carpeta del proyecto inválida.');
    if (!Array.isArray(extraFolders) || extraFolders.length > 5 || extraFolders.some(path => typeof path !== 'string' || !WORKSPACE_PATH.test(path))) throw fail(400, 'Carpetas adicionales inválidas.');
    for (const path of [attachmentsDir, ...images]) if (path && !WORKSPACE_PATH.test(path)) throw fail(400, 'Ruta de adjunto inválida.');
    if (sessionId && !SESSION_ID.test(sessionId)) throw fail(400, 'Sesión inválida.');
    const opts = { model: agent.model, effort: agent.effort, winSandbox: agent.winSandbox, tools: workspace ? tools : 'none', allow, deny, network, workspace: workspace || '', extraFolders, attachmentsDir, images, task, session: session && !task, sessionId };
    for (const v of [opts.model, opts.effort]) if (v && !SAFE_TOKEN.test(v)) throw fail(400, 'Modelo o esfuerzo inválido.');
    let args = agent.engine === 'codex' ? codexArgs(opts) : claudeArgs(opts, mcpFile);
    if (agent.engine === 'claude') {
      const settingsFile = join(dir, 'permissions.json');
      const prepared = claudePermissionSettings(args, settingsFile);
      if (prepared.settings.hooks) await writeFile(join(dir, 'read-git-hook.cjs'), READ_GIT_HOOK);
      await writeFile(settingsFile, JSON.stringify(prepared.settings));
      args = prepared.args;
    }
    const win = process.platform === 'win32';
    // Los lanzadores .cmd de Windows necesitan cmd.exe. Todos los tokens vienen de listas fijas o pasan SAFE_TOKEN.
    const command = win ? (process.env.ComSpec || 'cmd.exe') : agent.engine;
    const launchArgs = win ? ['/d', '/s', '/c', '"' + agent.engine + ' ' + args.map(winQuote).join(' ') + '"'] : args;
    const name = ENGINES[agent.engine];
    const output = await new Promise((resolve, reject) => {
      if (signal.aborted) return reject(fail(499, 'Turno cancelado.'));
      const proc = spawn(command, launchArgs, { cwd, env: shellEnv(profile, tools), windowsHide: true, windowsVerbatimArguments: win, stdio: ['pipe', 'pipe', 'pipe'] });
      let size = 0, problem; const pieces = [];
      const stop = err => {
        if (problem) return;
        problem = err;
        if (win && proc.pid) {
          // taskkill /T mata el árbol (cmd → .cmd → node → exe); proc.kill solo mataría cmd.exe. Si falla, se reintenta una vez.
          const kill = (retry) => {
            const t = spawn('taskkill.exe', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
            const again = () => retry ? setTimeout(() => kill(false), 500) : proc.kill();
            t.on('error', again); t.on('exit', code => { if (code) again(); });
          };
          kill(true);
        }
        else proc.kill('SIGKILL');
      };
      const abort = () => stop(fail(499, 'Turno cancelado.'));
      signal.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(() => stop(fail(504, name + ' excedió ' + Math.round(timeoutMs / 1000) + ' s.')), timeoutMs);
      // Se procesa línea a línea: el progreso sale en vivo y solo se guardan las líneas que necesita parseReply,
      // así stream-json (que incluye resultados de herramientas) no llena la memoria.
      let partial = '', errSize = 0, kept = 0; const state = {};
      const keepLine = ev => agent.engine === 'claude' ? ev?.type === 'result'
        : ev?.type === 'turn.completed' || ev?.type === 'turn.failed' || (ev?.type === 'item.completed' && ev.item?.type === 'agent_message');
      const line = l => {
        if (!l.trim()) return;
        let ev = null; try { ev = JSON.parse(l); } catch {}
        usage = usageFrom(agent.engine, ev) || usage;
        returnedSessionId = sessionIdFrom(agent.engine, ev) || returnedSessionId;
        const limits = limitsFrom(agent.engine, ev);
        if (limits && onLimits) try { onLimits(agent.engine, limits); } catch {}
        if (agent.engine === 'codex' && onEventShape) {
          const shape = cliEventShape(ev);
          if (shape) try { onEventShape(shape); } catch {}
        }
        if (agent.engine === 'claude' && onEventShape) {
          const shape = unknownClaudeWindowShape(ev);
          if (shape) try { onEventShape(shape); } catch {}
        }
        if (ev === null || keepLine(ev)) {
          if ((kept += l.length) > MAX_OUTPUT) return stop(fail(502, 'La salida de ' + name + ' fue demasiado extensa.'));
          pieces.push(l);
        }
        if (onProgress && ev) { const p = progressFrom(agent.engine, ev, state); if (p) try { onProgress(p); } catch {} }
      };
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', s => {
        size += s.length;
        if (size > MAX_STREAM) return stop(fail(502, 'La salida de ' + name + ' fue demasiado extensa.'));
        const parts = (partial + s).split(/\r?\n/); partial = parts.pop();
        if (partial.length > MAX_OUTPUT) return stop(fail(502, 'La salida de ' + name + ' fue demasiado extensa.'));
        parts.forEach(line);
      });
      proc.stderr.on('data', b => { errSize += b.length; if (errSize > MAX_OUTPUT) stop(fail(502, 'La salida de ' + name + ' fue demasiado extensa.')); });
      proc.stdin.on('error', () => {});
      proc.once('error', () => { problem = fail(502, 'No pude iniciar la CLI de ' + name + '. Comprueba que esté instalada y en PATH.'); });
      proc.once('close', code => {
        clearTimeout(timer); signal.removeEventListener('abort', abort);
        line(partial);
        if (problem) reject(problem);
        else if (code !== 0) reject(fail(502, 'La CLI de ' + name + ' no completó el turno (código ' + code + '). Comprueba versión, modelo e inicio de sesión.'));
        else resolve(pieces.join('\n'));
      });
      proc.stdin.end(prompt, 'utf8');
    });
    try { return { text: parseReply(agent.engine, output), usage, sessionId: returnedSessionId }; } catch { throw fail(502, 'La CLI de ' + name + ' no devolvió una respuesta válida.'); }
  } catch (e) {
    if (usage) e.usage = usage; // un turno fallido también puede haber consumido tokens
    throw e;
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

// Demo: respuestas simuladas que ejercitan menciones, [PASO], [CONSENSO], aprobaciones y orquestador.
export function demoReply(agent, room, others, prompt = '') {
  if (prompt.includes('pide aprobación para')) return 'APROBADO — es local, reversible y dentro del proyecto.';
  const msgs = room.messages.filter(m => m.kind !== 'pass' && m.role !== 'system');
  const lastHuman = msgs.findLastIndex(m => m.role === 'human');
  const human = msgs[lastHuman]?.text || '';
  const since = msgs.slice(lastHuman + 1);
  const mine = since.filter(m => m.agentId === agent.id).length;
  const last = msgs.at(-1);
  const excerpt = last.text.replace(/\s+/g, ' ').slice(0, 90);
  const peers = others.filter(o => o.id !== agent.id && o.role !== 'orchestrator');
  if (agent.role === 'orchestrator') {
    if (mine === 0 && peers.length) return 'Reparto: ' + peers.map(p => '@' + p.name).join(' y ') + ', denme cada uno una propuesta breve sobre «' + human.slice(0, 60) + '».';
    if (since.length >= 3) return 'Resumen: tenemos dos propuestas compatibles; empezamos por la más pequeña. [CONSENSO]';
    return '[PASO]';
  }
  const decided = /^(Aprobado|Rechazado):/.test(human);
  if (mine === 0 && !decided && /borra/i.test(human)) return 'Para eso necesito borrar archivos. [APROBAR: borrar la carpeta dist]';
  if (decided && mine === 0) return 'Gracias, procedo. [CONSENSO]';
  if (mine === 0 && /permiso/i.test(human)) return 'Necesito compilar. [APROBAR: Bash(npm run build:*)]';
  if (mine >= 2) return '[PASO]';
  if (last.role !== 'human') return 'Leí a ' + last.name + ' («' + excerpt + '»). Añadiría un criterio verificable antes de seguir.';
  return 'Como ' + agent.name + (agent.persona ? ' (' + agent.persona.slice(0, 40) + ')' : '') + ', sobre «' + excerpt + '» propongo empezar por algo pequeño y verificable.';
}
