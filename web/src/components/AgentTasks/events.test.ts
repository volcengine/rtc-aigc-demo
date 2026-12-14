import { expect, jest, test } from '@jest/globals';
import reducer, {
  appendTasks,
  localLeaveRoom,
  updateScene,
  updateTaskSettings,
} from '@/store/slices/room';
import { taskEvents, taskTurns, turnStatus } from './events';

jest.mock('@volcengine/rtc', () => ({ NetworkQuality: { UNKNOWN: 0 } }));
jest.mock('@/lib/RtcClient', () => ({ __esModule: true, default: {} }));

test('reads nested notices and hides reasoning and unknown payloads', () => {
  const events = taskEvents({
    Type: 'notice',
    Event: 'ForwardMAMsgToUser',
    Data: JSON.stringify({
      events: [
        { type: 'agent.thinking', content: 'private' },
        { type: 'agent.tool_use', name: 'search', input: 'private' },
        { type: 'agent.message', content: [{ text: '完成' }] },
        { type: 'session.error', error: { message: '失败' } },
      ],
    }),
  });
  expect(events.map((item) => item.text)).toEqual(['', 'search', '完成', '失败']);
  expect(events[3].failed).toBe(true);
  expect(taskEvents(['invalid', { type: 'other' }, null])).toEqual([]);
});

test('keeps tool output private and renders file labels alongside public links', () => {
  const events = taskEvents([
    { type: 'agent.tool_result', content: 'stdout' },
    {
      type: 'agent.message',
      content: '![攻略](/mnt/session/outputs/next.png) [规则](https://example.org)',
    },
  ]);
  expect(events.map((event) => event.text)).toEqual(['', '攻略 [规则](https://example.org)']);
});

test('scopes tasks to enabled calls and clears progress on leave or scene change', () => {
  const initial = reducer(undefined, { type: 'init' });
  const event = appendTasks(taskEvents({ type: 'agent.message', id: '1', content: 'ok' }));
  const call = { ...initial, isJoined: true, scene: 'chat' };
  expect(reducer(call, event).taskEvents).toEqual([]);
  const scene = {
    id: 'chat',
    botName: 'assistant',
    isScreenMode: false,
    isVision: false,
    isInterruptMode: false,
    isAvatarScene: false,
    avatarBgUrl: '',
    tasks: { enabled: true, trigger: '', waiting: '', textInput: true },
  };
  const disabled = { ...scene, tasks: { ...scene.tasks, enabled: false } };
  expect(reducer({ ...call, sceneConfigMap: { chat: disabled } }, event).taskEvents).toEqual([]);
  const running = reducer({ ...call, sceneConfigMap: { chat: scene } }, event);
  expect(reducer(running, event).taskEvents).toHaveLength(1);
  expect(reducer(running, updateScene('other')).taskEvents).toEqual([]);
  expect(reducer(running, localLeaveRoom()).taskEvents).toEqual([]);
});

test('distinguishes interruptions, retries and pending actions from completion', () => {
  const events = taskEvents([
    { type: 'user.interrupt' },
    { type: 'session.status_terminated' },
    { type: 'session.status_idle', stop_reason: { type: 'requires_action' } },
    { Type: 'session.status_idle', StopReason: { Type: 'retries_exhausted' } },
    { type: 'agent.tool_result', is_error: true },
    {
      Event: 'ForwardMAMsgToUserNotice',
      Content: { Type: 'session.error', Error: { Message: '超时' } },
    },
  ]);
  expect(events.map((e) => e.title)).toEqual([
    '任务已中断',
    '任务已中断',
    '等待操作',
    '任务出错',
    '任务出错',
    '任务出错',
  ]);
  expect(events.slice(3).every((event) => event.failed)).toBe(true);
  expect(events[5].text).toBe('超时');
});

test('restores the configured persona after a call', () => {
  const tasks = { enabled: true, trigger: 'run', waiting: '', welcome: 'Hello', textInput: true };
  const scene = {
    id: 'test',
    botName: 'assistant',
    isVision: true,
    isScreenMode: false,
    isInterruptMode: false,
    isAvatarScene: false,
    avatarBgUrl: '',
    tasks,
  };
  const room = {
    ...reducer(undefined, { type: 'init' }),
    scene: 'test',
    sceneConfigMap: { test: scene },
  };
  const updated = reducer(room, updateTaskSettings({ ...tasks, enabled: false, welcome: 'Hi' }));
  expect(updated.sceneConfigMap.test.tasks?.welcome).toBe('Hi');
  expect(reducer(updated, localLeaveRoom()).sceneConfigMap.test.tasks).toEqual(tasks);
});

test('groups repeated tasks and keeps terminal status after late messages', () => {
  const turns = taskTurns(
    taskEvents([
      { type: 'session.status_running' },
      { type: 'user.message', content: 'first' },
      { type: 'session.status_idle' },
      { type: 'agent.message', content: 'done' },
      { type: 'session.status_running' },
      { type: 'user.message', content: 'second' },
      { type: 'session.status_idle', stop_reason: { type: 'requires_action' } },
      { type: 'session.thread_status_idle' },
      { type: 'user.message', content: 'third' },
      { type: 'user.interrupt' },
    ])
  );
  expect(turns.map(turnStatus)).toEqual(['unverified', 'requires-action', 'interrupted']);
  expect(turns.map((t) => t.length)).toEqual([4, 4, 2]);
});

test('keeps interleaved replies and retries with their own sessions', () => {
  const events = taskEvents([
    { SessionId: 'a', Data: JSON.stringify({ type: 'user.message', id: '1', content: 'A' }) },
    { session_id: 'b', type: 'user.message', id: '1', content: 'B' },
    { session_id: 'a', type: 'session.error', error: { retry_status: { type: 'retrying' } } },
    { session_id: 'a', type: 'agent.message', content: 'result A' },
    { session_id: 'b', type: 'agent.message', content: 'result B' },
    { session_id: 'b', type: 'session.status_idle', stop_reason: 'requires_action' },
    { session_id: 'a', type: 'session.status_idle', stop_reason: 'end_turn' },
  ]);
  const turns = taskTurns(events);
  expect(events[0].id).not.toEqual(events[1].id);
  expect(turns.map((t) => t.map((e) => e.text))).toEqual([
    ['A', '', 'result A', ''],
    ['B', 'result B', ''],
  ]);
  expect(turns.map(turnStatus)).toEqual(['ended', 'requires-action']);
});

test('only uses the single bound session for unlabelled events', () => {
  const events = taskEvents([
    { type: 'user.message', session_id: 'a', content: 'A' },
    { type: 'agent.message', content: 'reply' },
  ]);
  expect(taskTurns(events)).toEqual([events]);
  const b = taskEvents({ type: 'user.message', session_id: 'b', content: 'B' });
  expect(taskTurns([events[0], ...b, events[1]])).toEqual([[events[0]], b, [events[1]]]);
});

test('keeps follow-ups together until the current turn ends', () => {
  const turns = taskTurns(
    taskEvents([
      { type: 'user.message', content: 'A' },
      { type: 'user.message', content: 'B' },
      { type: 'agent.message', content: 'result A' },
      { type: 'agent.message', content: 'result B' },
      { type: 'session.status_idle', stop_reason: 'end_turn' },
      { type: 'user.message', content: 'C' },
    ])
  );
  expect(turns.map((t) => t.map((e) => e.text))).toEqual([
    ['A', 'B', 'result A', 'result B', ''],
    ['C'],
  ]);
});

test('idle distinguishes normal turn end from unknown states and preserves failures', () => {
  const idle = { type: 'session.status_idle' };
  const end = { ...idle, stop_reason: { type: 'end_turn' } };
  expect(turnStatus(taskEvents(idle))).toBe('unverified');
  expect(turnStatus(taskEvents({ ...idle, stop_reason: 'unknown' }))).toBe('unverified');
  expect(turnStatus(taskEvents(end))).toBe('ended');
  expect(turnStatus(taskEvents({ Type: idle.type, StopReason: { Type: 'end_turn' } }))).toBe(
    'ended'
  );
  expect(turnStatus(taskEvents([{ type: 'session.error' }, end]))).toBe('failed');
  expect(turnStatus(taskEvents([{ type: 'user.interrupt' }, idle]))).toBe('interrupted');
  expect(turnStatus(taskEvents({ type: 'session.thread_status_idle' }))).toBe('running');
});

test('a retrying event can recover when the current turn ends normally', () => {
  const retry = { type: 'session.error', error: { retry_status: { type: 'retrying' } } };
  expect(turnStatus(taskEvents(retry))).toBe('running');
  expect(
    turnStatus(taskEvents([retry, { type: 'session.status_idle', stop_reason: 'end_turn' }]))
  ).toBe('ended');
});
