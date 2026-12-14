import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../orchestrator.mjs';
import { codexArgs, claudeArgs, sessionIdFrom, SESSION_ID } from '../engines.mjs';

const signal = () => new AbortController().signal;
const setup = () => {
  const store = new Store(null, { real: true });
  const room = store.createRoom({});
  return { store, room, agent: room.agents[1] };
};
const turn = (s, r, a, sig = signal()) => s.reply(r, a, 'ignored full prompt', sig, { turn: true });

test('CLI sessions: explicit ids, first invocation persists, tasks remain ephemeral', () => {
  const id = randomUUID();
  assert.equal(sessionIdFrom('codex', { type: 'thread.started', thread_id: id }), id);
  assert.equal(sessionIdFrom('codex', { type: 'item.completed', thread_id: id }), null);
  assert.equal(sessionIdFrom('claude', { type: 'system', session_id: id }), id);
  assert.equal(sessionIdFrom('claude', { session_id: 'bad & command' }), null);
  for (const engine of ['codex', 'claude']) {
    const args = opts => engine === 'codex' ? codexArgs(opts) : claudeArgs(opts, 'mcp.json');
    const ephemeral = engine === 'codex' ? '--ephemeral' : '--no-session-persistence';
    assert.ok(args({ tools: 'none' }).includes(ephemeral));
    const first = args({ tools: 'none', session: true });
    assert.ok(!first.includes(ephemeral));
    if (engine === 'claude') assert.match(first[first.indexOf('--session-id') + 1], SESSION_ID);
    const next = args({ tools: 'none', session: true, sessionId: id });
    assert.equal(next[next.indexOf(engine === 'codex' ? 'resume' : '--resume') + 1], id);
    assert.ok(!next.includes('--last'));
  }
});

test('normal turns store session metadata and send only later history on resume', async () => {
  const { store, room, agent } = setup();
  const calls = [], id = randomUUID();
  store.callCLI = async (a, opts) => { calls.push(opts); return { text: 'ok', sessionId: id }; };
  store.push(room, { role: 'human', text: 'OLD_HISTORY_' + 'x'.repeat(5000) });
  await turn(store, room, agent);
  assert.equal(calls[0].sessionId, null);
  assert.equal(calls[0].session, true);
  assert.match(calls[0].prompt, /OLD_HISTORY/);
  assert.equal(room.sessions[agent.id].id, id);
  assert.equal(room.sessions[agent.id].engine, 'codex');
  assert.equal(room.sessions[agent.id].lastMsgId, room.messages.at(-1).id);
  store.push(room, { role: 'human', text: 'NEW_HISTORY' });
  await turn(store, room, agent);
  assert.equal(calls[1].sessionId, id);
  assert.equal(calls[1].sessionKey, calls[0].sessionKey);
  assert.doesNotMatch(calls[1].prompt, /OLD_HISTORY/);
  assert.match(calls[1].prompt, /NEW_HISTORY/);
  assert.match(calls[1].prompt, /Estado del turno/);
  assert.ok(calls[1].prompt.length < calls[0].prompt.length);
});

test('model, engine, effort, persona and profile changes invalidate sessions', async () => {
  for (const patch of [{ model: 'other-model' }, { engine: 'claude' }, { effort: 'high' }, { persona: 'Other role' }]) {
    const { store, room, agent } = setup();
    store.callCLI = async () => ({ text: 'ok', sessionId: randomUUID() });
    store.push(room, { role: 'human', text: 'initial' });
    await turn(store, room, agent);
    store.updateAgent(room.id, agent.id, patch);
    assert.equal(room.sessions[agent.id], undefined);
    store.callCLI = async (a, opts) => { assert.equal(opts.sessionId, null); return { text: 'ok' }; };
    await turn(store, room, agent);
  }
  const { store, room, agent } = setup();
  room.sessions[agent.id] = { id: randomUUID() };
  await store.updateRoom(room.id, { profile: 'work' });
  assert.deepEqual(room.sessions, {});
});

test('resume failure retries once with complete history and a new session; both usages count', async () => {
  const { store, room, agent } = setup();
  const oldId = randomUUID(), newId = randomUUID();
  store.push(room, { role: 'human', text: 'OLD_CONTEXT' });
  store.callCLI = async () => ({ text: 'ok', sessionId: oldId });
  await turn(store, room, agent);
  store.push(room, { role: 'human', text: 'NEW_CONTEXT' });
  let count = 0;
  store.callCLI = async (a, opts) => {
    if (++count === 1) {
      assert.equal(opts.sessionId, oldId);
      assert.doesNotMatch(opts.prompt, /OLD_CONTEXT/);
      throw Object.assign(Error('resume failed'), { usage: { input: 5 } });
    }
    assert.equal(opts.sessionId, null);
    assert.equal(opts.session, true);
    assert.match(opts.prompt, /OLD_CONTEXT/);
    assert.match(opts.prompt, /NEW_CONTEXT/);
    return { text: 'recovered', sessionId: newId, usage: { input: 10 } };
  };
  assert.equal(await turn(store, room, agent), 'recovered');
  assert.equal(count, 2);
  assert.equal(room.sessions[agent.id].id, newId);
  assert.equal(room.usage.total.input, 15);
  count = 0;
  store.callCLI = async () => { count++; throw Error('failed again'); };
  await assert.rejects(turn(store, room, agent), /failed again/);
  assert.equal(count, 2);
  assert.equal(room.sessions[agent.id], undefined);
});

test('tasks and approval checks neither reuse nor overwrite normal sessions', async () => {
  const { store, room, agent } = setup();
  const existing = { id: randomUUID() };
  room.sessions[agent.id] = existing;
  store.callCLI = async (a, opts) => {
    assert.equal(opts.session, false);
    assert.equal(opts.sessionId, null);
    return { text: 'ok', sessionId: randomUUID() };
  };
  await store.reply(room, agent, 'approval check', signal());
  await store.reply(room, agent, 'task', signal(), { task: true });
  assert.equal(room.sessions[agent.id], existing);
});

test('compression and history reset discard all CLI sessions', async () => {
  const { store, room, agent } = setup();
  store.real = false;
  room.sessions[agent.id] = { id: randomUUID() };
  for (let i = 0; i < 12; i++) store.push(room, { role: 'human', text: 'compress me ' + i });
  assert.ok((await store.compact(room.id)).compacted > 0);
  assert.deepEqual(room.sessions, {});
  room.sessions[agent.id] = { id: randomUUID() };
  store.archiveDir = await mkdtemp(join(tmpdir(), 'mesa-session-reset-'));
  await store.reset(room.id);
  assert.deepEqual(room.sessions, {});
});

test('cancelled resume clears the id without retrying', async () => {
  const { store, room, agent } = setup();
  store.push(room, { role: 'human', text: 'hello' });
  store.callCLI = async () => ({ text: 'ok', sessionId: randomUUID() });
  await turn(store, room, agent);
  let count = 0;
  store.callCLI = async () => { count++; throw Object.assign(Error('cancelled'), { status: 499 }); };
  await assert.rejects(turn(store, room, agent), /cancelled/);
  assert.equal(count, 1);
  assert.equal(room.sessions[agent.id], undefined);
});
