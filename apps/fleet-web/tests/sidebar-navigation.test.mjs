import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
// Execute the actual component navigation functions with isolated state and effects.
const source = readFileSync(new URL('../apps/fleet-web-fe/src/components/NetworkSidebar.vue', import.meta.url), 'utf8');
const code = source.slice(source.indexOf('function navigate('), source.indexOf('\n}', source.indexOf('function activate(')) + 2)
  .replace(/target: \{[^}]+\}/, 'target').replace('node: TreeNode', 'node');
function fixture(mobile, current) {
  const calls = [];
  const activate = new Function('narrow', 'selected', 'hideInspector', 'select', 'openDevice', 'focusKey', `${code}; return activate;`)(
    { value: mobile }, { value: current }, () => calls.push('hide'), () => calls.push('select'), () => calls.push('device'), {});
  return { calls, activate };
}
const target = { deviceId: 'd', sessionId: 's', agentId: 1 };
const agent = { type: 'agent', key: 'a', deviceId: 'd', sessionId: 's', agent: { id: 1 } };
for (const mobile of [true, false]) {
  test(`agent navigation mobile=${mobile}`, () => {
    const f = fixture(mobile); f.activate(agent);
    assert.deepEqual(f.calls, mobile ? ['hide', 'select'] : ['select']);
  });
  test(`same conversation mobile=${mobile}`, () => {
    const f = fixture(mobile, target); f.activate(agent); assert.deepEqual(f.calls, ['select']);
  });
  test(`session navigation mobile=${mobile}`, () => {
    const f = fixture(mobile); f.activate({ type: 'session', deviceId: 'd', session: { id: 's', agents: [{ id: 1, kind: 'root' }] } });
    assert.deepEqual(f.calls, mobile ? ['hide', 'select'] : ['select']);
  });
}
test('device and empty session do not close inspector', () => {
  const f = fixture(true); f.activate({ type: 'device', device: { id: 'd' } });
  f.activate({ type: 'session', session: { agents: [] } }); assert.deepEqual(f.calls, ['device']);
});
