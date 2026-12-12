import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { configureStore } from '@reduxjs/toolkit';
import { flushSync } from 'react-dom';
import { createRoot, Root } from 'react-dom/client';
import { Provider } from 'react-redux';
import { TextDecoder, TextEncoder } from 'util';
import room, { localLeaveRoom, updateAIGCState } from '@/store/slices/room';
import { useMessageHandler } from '@/utils/handler';
import { string2tlv } from '@/utils/utils';
import Conversation from './Conversation';

jest.mock('@volcengine/rtc', () => ({ NetworkQuality: { UNKNOWN: 0 } }));
jest.mock('@/lib/RtcClient', () => ({}));
jest.mock('@/lib/useCommon', () => ({ useScene: () => ({ botName: 'bot' }) }));

Object.assign(global, { TextDecoder, TextEncoder });

let root: Root;
afterEach(() => root.unmount());

function setup() {
  const container = document.createElement('div');
  root = createRoot(container);
  const store = configureStore({ reducer: { room } });
  let receive: (message: ArrayBuffer) => void;
  function Call() {
    receive = useMessageHandler().parser;
    return <Conversation showSubtitle={false} />;
  }
  flushSync(() =>
    root.render(
      <Provider store={store}>
        <Call />
      </Provider>
    )
  );
  const stage = (Code: unknown, ErrorInfo?: unknown) => {
    flushSync(() => receive(string2tlv(JSON.stringify({ Stage: { Code }, ErrorInfo }), 'conv')));
  };
  return { store, stage, container };
}

describe('VoiceChat task errors', () => {
  test('shows the error with subtitles off and clears it when speech resumes', () => {
    const { stage, container, store } = setup();
    stage(2);
    stage(0, { Code: 1004001, Reason: 'model unavailable' });
    expect(store.getState().room.isAIThinking).toBe(false);
    const html = container.textContent;
    expect(html).toContain('1004001');
    expect(html).toContain('model unavailable');
    expect(html).toContain('请检查当前场景');
    expect(html).not.toContain('AI 准备中');
    stage(1);
    expect(container.textContent).toContain('1004001');
    stage(3);
    expect(container.textContent).not.toContain('AI 对话出错');
    expect(store.getState().room.isAITalking).toBe(true);
  });

  test('handles missing details and clears errors on stop and leave', () => {
    const { stage, container, store } = setup();
    stage(null);
    expect(container.textContent).toContain('AI 准备中');
    stage('0', { Code: '1004001', Reason: 'Authorization: Bearer private-value' });
    expect(container.textContent).toContain('1004001');
    expect(container.textContent).not.toContain('private-value');
    stage('0');
    expect(container.textContent).toContain('AI 对话出错');
    flushSync(() => store.dispatch(updateAIGCState({ isAIGCEnable: false })));
    expect(container.textContent).not.toContain('AI 对话出错');
    stage(0);
    flushSync(() => store.dispatch(localLeaveRoom()));
    expect(container.textContent).not.toContain('AI 对话出错');
    expect(store.getState().room.aiError).toBeUndefined();
  });
});
