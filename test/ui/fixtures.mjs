// Salas sintéticas compartidas por las pruebas de la interfaz.
export const usageFixture = () => ({
  budget: 1000, total: { input: 300, cached: 50, output: 100, costUsd: 0.5 }, session: { input: 100, cached: 0, output: 20, since: 0, costUsd: 0.1 },
  byAgent: {
    a1: { name: 'Orquestador', input: 200, cached: 50, output: 60, turns: 2, costUsd: 0.4, last: { input: 100, cached: 0, output: 30, warning: false } },
    a2: { name: 'Codex', input: 100, cached: 0, output: 40, turns: 1, last: { input: 100, cached: 0, output: 40, warning: true } },
    _summary: { input: 5, cached: 0, output: 5, turns: 1 },
  },
});

export const roomFixture = (extra = {}) => ({
  id: 'r1', name: 'General', running: false, status: null, draft: null, summary: null, updatedAt: 10,
  workspace: 'C:/proyectos/mesa', extraFolders: [], tools: 'write', network: false, maxTurns: 6, profile: '', notify: true,
  allow: ['Bash(npm test)'], sensitive: [{ label: 'borrar', pattern: 'borra' }], usage: usageFixture(),
  agents: [
    { id: 'a1', name: 'Orquestador', engine: 'claude', model: '', effort: '', role: 'orchestrator', persona: 'Coordina', active: true },
    { id: 'a2', name: 'Codex', engine: 'codex', model: 'gpt', effort: 'high', role: 'member', persona: '', active: false },
  ],
  messages: [], log: [], ...extra,
});

export const approvalFixture = (extra = {}) => ({
  id: 'p1', status: 'pending', agentName: 'Codex', request: 'borrar dist', sensitive: ['borrar'], reason: 'lista sensible', at: 1000, ...extra,
});

export const summaryFixture = (id, updatedAt, extra = {}) => ({ id, name: 'Chat ' + id, updatedAt, running: false, pending: 0, ...extra });

export const configFixture = () => ({ real: false, engines: { codex: 'Codex', claude: 'Claude Code' }, efforts: ['', 'low', 'high'] });
