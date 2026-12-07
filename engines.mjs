// Adaptadores de CLI (Codex y Claude Code) y modo demo.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MESSAGE = 8000;
const MAX_OUTPUT = 1_000_000;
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
export const RULE = /^[A-Za-z]{2,20}(\([A-Za-z0-9 _.:*\/\\=,@+\-]{1,120}\))?$/;
export const CATALOG = {
  codex: { 'gpt-6.1-sol': ['low', 'medium', 'high'] },
  claude: { 'claude-sonnet-5-5': ['low', 'medium', 'high'], 'claude-opus-5-5': ['low', 'medium', 'high'] },
};
const READ_TOOLS = ['Read', 'Grep', 'Glob'];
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
export function codexArgs({ model, effort, tools, winSandbox, workspace = '', network = false, images = [] }) {
  return ['-a', 'never',
    ...(tools === 'none' ? ['-c', 'features.shell_tool=false'] : []),
    '-c', "web_search='disabled'", '-c', 'features.apps=false', '-c', 'features.plugins=false',
    'exec', ...(workspace ? ['-C', workspace] : []), '--ignore-user-config', '--sandbox', tools === 'write' ? 'workspace-write' : 'read-only', '--ephemeral', '--skip-git-repo-check',
    ...(tools === 'write' && network === true ? ['-c', 'sandbox_workspace_write.network_access=true'] : []),
    ...(model ? ['-m', model] : []),
    ...(effort ? ['-c', 'model_reasoning_effort=' + effort] : []),
    ...(winSandbox && /^[a-z_-]{1,20}$/.test(winSandbox) ? ['-c', 'windows.sandbox=' + winSandbox] : []),
    ...images.flatMap(path => ['-i', path]),
    '--json', '-'];
}
export function claudeArgs({ model, effort, tools, allow = [], workspace = '', attachmentsDir = '' }, mcpFile) {
  const extra = allow.filter(r => RULE.test(r));
  const perm = tools === 'none' ? []
    : tools === 'read' ? ['--tools', READ_TOOLS.join(','), '--allowedTools', ...READ_TOOLS, ...extra.filter(r => !r.startsWith('Bash')), '--permission-mode', 'dontAsk']
    : ['--tools', [...READ_TOOLS, 'Edit', 'Write', 'Bash'].join(','), '--allowedTools', ...READ_TOOLS, ...SAFE_BASH, ...extra, '--permission-mode', 'acceptEdits', '--permission-prompts', 'none'];
  // Bloqueos duros para Claude salvo que la persona/orquestador haya aprobado exactamente esa regla.
  const deny = [
    ...(tools === 'write' ? HARD_DENY.filter(d => !extra.includes(d)) : []),
    ...(tools === 'read' || tools === 'write' ? DATA_DENY : []),
  ];
  return ['-p', ...(tools === 'none' ? ['--tools', ''] : perm),
    ...(workspace && tools !== 'none' ? ['--add-dir', workspace] : []),
    ...(attachmentsDir ? ['--add-dir', attachmentsDir] : []),
    '--disallowedTools', 'mcp__*', ...deny,'--strict-mcp-config', '--mcp-config', mcpFile, '--setting-sources', '',
    '--no-session-persistence', '--output-format', 'json',
    ...(model ? ['--model', model] : []),
    ...(effort ? ['--effort', effort] : [])];
}

function shellEnv(profile) {
  const env = { ...process.env };
  // Perfil de cuentas por sala: separa sesiones personales y laborales (cada perfil tiene su propio login).
  if (profile) { env.CODEX_HOME = profile.codex; env.CLAUDE_CONFIG_DIR = profile.claude; }
  for (const k of Object.keys(env)) if (/^(OPENAI_API_KEY|CODEX_API_KEY|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY)|CLAUDECODE|CLAUDE_CODE_ENTRYPOINT)$/i.test(k)) delete env[k];
  return env;
}

export function parseReply(engine, stdout) {
  if (engine === 'claude') {
    const obj = JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).at(-1));
    if (obj.is_error || obj.subtype !== 'success' || typeof obj.result !== 'string' || !obj.result.trim()) throw Error('respuesta no válida');
    return obj.result.trim().slice(0, MESSAGE);
  }
  const events = stdout.split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } });
  if (events.some(e => e?.type === 'turn.failed') || !events.some(e => e?.type === 'turn.completed')) throw Error('turno sin completar');
  const msgs = events.filter(e => e?.type === 'item.completed' && e.item?.type === 'agent_message' && typeof e.item.text === 'string' && e.item.text.trim());
  if (!msgs.length) throw Error('sin respuesta');
  return msgs.at(-1).item.text.trim().slice(0, MESSAGE);
}

const winQuote = x => x === '' ? '""' : /[\s"]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x;

// agent: {engine, model, effort}; opts: {prompt, workspace, tools, signal, timeoutMs}
export async function invokeCLI(agent, { prompt, workspace, tools, allow = [], network = false, attachmentsDir = '', images = [], profile = null, signal, timeoutMs = 120000 }) {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-agentes-'));
  try {
    if (signal.aborted) throw fail(499, 'Turno cancelado.');
    if (profile) { await mkdir(profile.codex, { recursive: true }); await mkdir(profile.claude, { recursive: true }); }
    const mcpFile = join(dir, 'no-mcp.json');
    if (agent.engine === 'claude') await writeFile(mcpFile, '{"mcpServers":{}}');
    if (workspace && !WORKSPACE_PATH.test(workspace)) throw fail(400, 'Carpeta del proyecto inválida.');
    for (const path of [attachmentsDir, ...images]) if (path && !WORKSPACE_PATH.test(path)) throw fail(400, 'Ruta de adjunto inválida.');
    const opts = { model: agent.model, effort: agent.effort, winSandbox: agent.winSandbox, tools: workspace ? tools : 'none', allow, network, workspace: workspace || '', attachmentsDir, images };
    for (const v of [opts.model, opts.effort]) if (v && !SAFE_TOKEN.test(v)) throw fail(400, 'Modelo o esfuerzo inválido.');
    const args = agent.engine === 'codex' ? codexArgs(opts) : claudeArgs(opts, mcpFile);
    const win = process.platform === 'win32';
    // Los lanzadores .cmd de Windows necesitan cmd.exe. Todos los tokens vienen de listas fijas o pasan SAFE_TOKEN.
    const command = win ? (process.env.ComSpec || 'cmd.exe') : agent.engine;
    const launchArgs = win ? ['/d', '/s', '/c', '"' + agent.engine + ' ' + args.map(winQuote).join(' ') + '"'] : args;
    const name = ENGINES[agent.engine];
    const output = await new Promise((resolve, reject) => {
      if (signal.aborted) return reject(fail(499, 'Turno cancelado.'));
      const proc = spawn(command, launchArgs, { cwd: workspace || dir, env: shellEnv(profile), windowsHide: true, windowsVerbatimArguments: win, stdio: ['pipe', 'pipe', 'pipe'] });
      let size = 0, problem; const pieces = [];
      const stop = err => {
        if (problem) return;
        problem = err;
        if (win && proc.pid) { const t = spawn('taskkill.exe', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); t.on('error', () => proc.kill()); t.on('exit', code => { if (code) proc.kill(); }); }
        else proc.kill('SIGKILL');
      };
      const abort = () => stop(fail(499, 'Turno cancelado.'));
      signal.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(() => stop(fail(504, name + ' excedió ' + Math.round(timeoutMs / 1000) + ' s.')), timeoutMs);
      const collect = (b, keep) => { size += b.length; if (size > MAX_OUTPUT) stop(fail(502, 'La salida de ' + name + ' fue demasiado extensa.')); else if (keep) pieces.push(b); };
      proc.stdout.on('data', b => collect(b, true)); proc.stderr.on('data', b => collect(b, false));
      proc.stdin.on('error', () => {});
      proc.once('error', () => { problem = fail(502, 'No pude iniciar la CLI de ' + name + '. Comprueba que esté instalada y en PATH.'); });
      proc.once('close', code => {
        clearTimeout(timer); signal.removeEventListener('abort', abort);
        if (problem) reject(problem);
        else if (code !== 0) reject(fail(502, 'La CLI de ' + name + ' no completó el turno (código ' + code + '). Comprueba versión, modelo e inicio de sesión.'));
        else resolve(Buffer.concat(pieces).toString('utf8'));
      });
      proc.stdin.end(prompt, 'utf8');
    });
    try { return parseReply(agent.engine, output); } catch { throw fail(502, 'La CLI de ' + name + ' no devolvió una respuesta válida.'); }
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
