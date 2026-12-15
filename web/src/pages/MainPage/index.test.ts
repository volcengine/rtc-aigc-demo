import { afterEach, expect, jest, test } from '@jest/globals';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, Root } from 'react-dom/client';
import { ABORT_VISIBILITY_CHANGE } from '@/lib/useCommon';
import MainPage from './index';

const mockLeaveRoom = jest.fn();
const mockStopAgentOnUnload = jest.fn();
jest.mock('@/lib/useCommon', () => ({
  ABORT_VISIBILITY_CHANGE: 'abortVisibilityChange',
  useLeave: () => mockLeaveRoom,
  useScene: () => ({}),
  useDeviceState: () => ({}),
}));
jest.mock('@/lib/RtcClient', () => ({
  setSessionId: () => undefined,
  stopAgentOnUnload: () => mockStopAgentOnUnload(),
}));
jest.mock('@/app/index', () => ({
  Basic: { getScenes: async () => ({ SessionID: 'test', scenes: [{ scene: { id: 'test' } }] }) },
}));
jest.mock('react-redux', () => ({ useDispatch: () => () => undefined }));
jest.mock('@volcengine/rtc', () => ({ NetworkQuality: { UNKNOWN: 0 } }));
jest.mock('@/components/Header', () => () => null);
jest.mock('./Menu', () => () => null);
jest.mock('./MainArea', () => require('./MainArea/Room/ToolBar'));

let root: Root;
afterEach(() => {
  root.unmount();
  sessionStorage.removeItem(ABORT_VISIBILITY_CHANGE);
  jest.restoreAllMocks();
});

function renderPage(host: string) {
  const { hostname } = new URL(`http://${host}`);
  jest.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, host, hostname });
  const container = document.createElement('div');
  root = createRoot(container);
  flushSync(() => root.render(createElement(MainPage)));
  return container;
}

function changeVisibility(state: DocumentVisibilityState) {
  jest.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  document.dispatchEvent(new Event('visibilitychange'));
}

test.each(['localhost:3000', '127.0.0.1:3000', '[::1]:3000'])(
  'keeps the call on %s when hidden and stops the agent on pagehide',
  (host) => {
    renderPage(host);
    changeVisibility('hidden');
    changeVisibility('visible');
    expect(mockLeaveRoom).not.toHaveBeenCalled();
    expect(mockStopAgentOnUnload).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pagehide'));
    expect(mockStopAgentOnUnload).toHaveBeenCalledTimes(1);
  }
);

test('allows manual hangup on a local page', () => {
  const container = renderPage('127.0.0.1:3000');
  container.querySelector<HTMLImageElement>('img[alt="leave"]')!.click();
  expect(mockLeaveRoom).toHaveBeenCalledTimes(1);
});

test.each(['demo.example.com', 'localhost.example.com', '127.0.0.2'])(
  'leaves on %s only when hidden and visibility handling is enabled',
  (host) => {
    renderPage(host);
    changeVisibility('visible');
    sessionStorage.setItem(ABORT_VISIBILITY_CHANGE, 'true');
    changeVisibility('hidden');
    expect(mockLeaveRoom).not.toHaveBeenCalled();
    sessionStorage.removeItem(ABORT_VISIBILITY_CHANGE);
    changeVisibility('hidden');
    expect(mockLeaveRoom).toHaveBeenCalledTimes(1);
  }
);
