import { expect, jest, test } from '@jest/globals';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Message } from '@arco-design/web-react';
import { taskEvents } from './events';
import Progress from './Progress';

jest.mock('@arco-design/web-react', () => ({ Message: { info: () => undefined } }));
jest.mock('@arco-design/web-react/icon', () => ({ IconUp: () => null, IconDown: () => null }));

test('notifies once per finished turn with a reply and keeps every spoken request visible', () => {
  const host = document.createElement('div');
  const notify = jest.spyOn(Message, 'info');
  const root = createRoot(host);
  const events = taskEvents([
    { type: 'user.message', content: '预算' },
    { type: 'user.message', content: '场地' },
    { type: 'agent.message', content: '结果' },
  ]);
  const render = (process = false) =>
    act(() => root.render(<Progress events={[...events]} process={process} />));
  const end = { type: 'session.status_idle', stop_reason: 'end_turn' };
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  try {
    render();
    expect(host.textContent).toContain('预算');
    expect(host.textContent).toContain('场地');
    expect(Message.info).not.toHaveBeenCalled();
    events.push(...taskEvents(end));
    render();
    render(true);
    expect(Message.info).toHaveBeenCalledTimes(1);
    const prompt = { type: 'user.message', content: '核对' };
    const reply = { type: 'agent.message', content: '核对结果' };
    events.push(
      ...taskEvents([
        prompt,
        reply,
        { ...end, stop_reason: 'requires_action' },
        prompt,
        reply,
        { type: 'session.error' },
        end,
        prompt,
        reply,
        { type: 'user.interrupt' },
        end,
        prompt,
        end,
      ])
    );
    render();
    expect(Message.info).toHaveBeenCalledTimes(1);
    events.push(...taskEvents([prompt, reply, end]));
    render();
    expect(Message.info).toHaveBeenCalledTimes(2);
    events.shift();
    render();
    expect(Message.info).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    notify.mockRestore();
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  }
});
