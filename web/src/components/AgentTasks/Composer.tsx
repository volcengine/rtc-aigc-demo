import { useEffect, useRef, useState } from 'react';
import { Message } from '@arco-design/web-react';
import { IconImage, IconSend } from '@arco-design/web-react/icon';
import { useScene } from '@/lib/useCommon';
import RtcClient from '@/lib/RtcClient';
import { COMMAND, INTERRUPT_PRIORITY } from '@/utils/handler';
import KeyboardIcon from './KeyboardIcon';
import AudioController from '@/pages/MainPage/MainArea/Room/AudioController';
import ToolBar from '@/pages/MainPage/MainArea/Room/ToolBar';
import styles from './index.module.less';

async function fragments(file: File) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, bitmap.width * scale);
  canvas.height = Math.max(1, bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas
    .toDataURL('image/jpeg', 0.82)
    .split(',')[1]
    .match(/.{1,49152}/g)!;
}

export default function Composer() {
  const { botName, isVision, tasks } = useScene();
  const [draft, setDraft] = useState('');
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [preview, setPreview] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (expanded) input.current?.focus();
  }, [expanded]);
  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const send = async () => {
    if (busy || (!draft.trim() && !file)) return;
    const engine = RtcClient.engine;
    setBusy(true);
    try {
      const parts = file ? await fragments(file) : [''];
      const group = Date.now();
      const sendPart = async (index: number): Promise<void> => {
        const part = parts[index];
        if (!RtcClient.getAgentEnabled() || engine !== RtcClient.engine) return;
        const more = index < parts.length - 1;
        await RtcClient.commandAgent({
          agentName: botName,
          command: COMMAND.EXTERNAL_TEXT_TO_LLM,
          interruptMode: INTERRUPT_PRIORITY.HIGH,
          message: more ? '' : draft.trim() || '请描述这张图片',
          image: part
            ? {
                Action: 'insert',
                GroupID: group,
                ImageType: 'base64',
                Images: [part],
                Total: parts.length,
                ImageID: 1,
                IsPartial: more,
                ...(parts.length > 1 && { FragmentID: index + 1 }),
              }
            : undefined,
        });
        if (more) {
          await new Promise((resolve) => {
            window.setTimeout(resolve, 16);
          });
          await sendPart(index + 1);
        }
      };
      await sendPart(0);
      setDraft('');
      setFile(undefined);
    } catch {
      Message.error('发送失败，请检查图片或通话状态');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.bottomDock}>
      {expanded && (
        <div className={styles.dockComposer}>
          {file && (
            <div className={styles.pendingImages}>
              <div>
                <img src={preview} alt={file.name} />
                <button type="button" aria-label="移除图片" onClick={() => setFile(undefined)}>
                  ×
                </button>
              </div>
            </div>
          )}
          <div className={styles.composerRow}>
            <textarea
              ref={input}
              rows={1}
              placeholder="输入消息，Enter 发送"
              aria-label="任务内容"
              value={draft}
              disabled={busy}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <button
              type="button"
              aria-label="发送"
              title="发送"
              className={styles.sendButton}
              disabled={busy || (!draft.trim() && !file)}
              onClick={send}
            >
              <IconSend />
            </button>
          </div>
        </div>
      )}
      <AudioController className={styles.dockStatus} />
      <ToolBar className={styles.dockToolbar}>
        {tasks?.textInput && (
          <>
            <input
              hidden
              ref={upload}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const image = e.target.files?.[0];
                e.target.value = '';
                if (image) {
                  setFile(image);
                  setExpanded(true);
                }
              }}
            />
            <button
              type="button"
              disabled={!isVision || busy}
              aria-label="发送图片"
              title={isVision ? '发送图片' : '当前模型不支持视觉理解'}
              className={styles.dockAction}
              onClick={() => upload.current?.click()}
            >
              <IconImage />
            </button>
            <button
              type="button"
              aria-label="文字输入"
              title="文字输入"
              aria-expanded={expanded}
              className={[styles.dockAction, expanded ? styles.dockActionActive : ''].join(' ')}
              onClick={() => setExpanded(!expanded)}
            >
              <KeyboardIcon />
            </button>
          </>
        )}
      </ToolBar>
    </div>
  );
}
