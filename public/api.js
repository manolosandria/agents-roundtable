export function createApi(fetch) {
  return async function call(method, path, body, signal) {
    const headers = body ? { 'Content-Type': 'application/json' } : {};
    const response = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal });
    const reply = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(reply.error || 'Error ' + response.status);
    return reply;
  };
}

const roomPath = id => '/api/rooms/' + id;

const roomRoutes = call => ({
  config: () => call('GET', '/api/config'),
  limits: () => call('GET', '/api/limits'),
  list: () => call('GET', '/api/rooms'),
  get: id => call('GET', roomPath(id)),
  create: name => call('POST', '/api/rooms', { name }),
  patch: (id, patch) => call('PATCH', roomPath(id), patch),
  remove: id => call('DELETE', roomPath(id)),
});

const activityRoutes = call => ({
  addAgent: (id, agent) => call('POST', roomPath(id) + '/agents', agent),
  patchAgent: (id, agentId, patch) => call('PATCH', `${roomPath(id)}/agents/${agentId}`, patch),
  removeAgent: (id, agentId) => call('DELETE', `${roomPath(id)}/agents/${agentId}`),
  post: (id, message) => call('POST', roomPath(id) + '/messages', message),
  compact: id => call('POST', roomPath(id) + '/compact', {}),
  reset: (id, keepSummary) => call('POST', roomPath(id) + '/reset', { keepSummary }),
  upload: (id, file, signal) => call('POST', roomPath(id) + '/attachments', file, signal),
  stop: id => call('POST', roomPath(id) + '/stop'),
  decide: (id, approvalId, approve, note) => call('POST', `${roomPath(id)}/approvals/${approvalId}`, { approve, note }),
});

export const createRoomApi = call => ({ ...roomRoutes(call), ...activityRoutes(call) });
