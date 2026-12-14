import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconFolder, IconDown, IconEye, IconDownload } from '@arco-design/web-react/icon';
import { Button, Modal, Popover } from '@arco-design/web-react';
import { requestPostMethod } from '@/app/base';
import RtcClient from '@/lib/RtcClient';
import type { TaskEvent } from './events';
import styles from './index.module.less';

interface Output {
  id: string;
  name: string;
  mime?: string;
  url?: string;
  status: string;
  expiresAt?: number;
}

const loadFiles = requestPostMethod({ action: 'taskFiles', apiPath: '/taskFiles' });

export default function Files({
  scene,
  revision,
  host,
}: {
  host: HTMLDivElement | null;
  scene: string;
  revision?: TaskEvent;
}) {
  const [files, setFiles] = useState<Output[]>([]);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    const next = Math.min(...files.map((file) => (file.url && file.expiresAt) || Infinity));
    if (!Number.isFinite(next)) return undefined;
    const timer = window.setTimeout(() => {
      setFiles((current) =>
        current.map((file) =>
          file.expiresAt && file.expiresAt <= Date.now()
            ? { ...file, status: 'expired', url: undefined }
            : file
        )
      );
    }, Math.min(next - Date.now(), 2147483647));
    return () => window.clearTimeout(timer);
  }, [files]);

  useEffect(() => {
    let disposed = false;
    let timer: number;
    let attempts = 0;
    const refresh = async () => {
      try {
        const response = await loadFiles({ SessionID: RtcClient.sessionId, SceneID: scene });
        const { Result } = await response.json();
        if (disposed) return;
        if (!response.ok || !Array.isArray(Result)) throw new Error();
        setFiles(Result);
        setChecked(true);
        setError(false);
        attempts += 1;
        if (attempts < 4 || (attempts < 30 && Result.some((f) => f.status === 'processing'))) {
          timer = window.setTimeout(refresh, attempts < 4 ? 2500 : 10000);
        }
      } catch {
        if (disposed) return;
        setFiles([]);
        setError(true);
      }
    };
    if (revision || retry) timer = window.setTimeout(refresh, 400);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [scene, revision, retry]);

  const [previewId, setPreviewId] = useState('');
  const preview = files.find((file) => file.id === previewId && file.url);
  const Media = preview?.mime?.startsWith('video/') ? 'video' : 'audio';
  const renderFile = (file: Output, inline: boolean) => {
    const { id, name, url, status, mime } = file;
    const media = mime?.split('/')[0];
    const canPreview = url && ['audio', 'image', 'video'].includes(media || '');
    const hint =
      status === 'expired'
        ? '文件已过期，请重新生成'
        : status === 'processing'
        ? '处理中'
        : status === 'failed'
        ? '处理失败'
        : '暂不可用';
    return (
      <div key={id} className={inline ? styles.artifactCard : styles.artifactListRow}>
        {inline && canPreview && media === 'image' && (
          <button
            type="button"
            className={styles.artifactMediaItem}
            aria-label={`预览 ${name}`}
            onClick={() => setPreviewId(id)}
          >
            <img src={url} alt={name} loading="lazy" referrerPolicy="no-referrer" />
            <span className={styles.artifactMediaHint}>预览</span>
          </button>
        )}
        <div className={styles.artifactRow}>
          <span className={styles.artifactTypeBadge}>
            {name?.split('.').pop()?.toUpperCase().slice(0, 6)}
          </span>
          <span className={styles.artifactName} title={name}>
            {name}
          </span>
          {!url ? (
            <span className={styles.artifactMeta}>{hint}</span>
          ) : (
            <>
              {canPreview && (
                <button
                  type="button"
                  aria-label={`查看 ${name}`}
                  title="预览"
                  className={styles.artifactIconAction}
                  onClick={() => setPreviewId(id)}
                >
                  <IconEye />
                </button>
              )}
              <a
                className={styles.artifactIconAction}
                href={url}
                target="_blank"
                rel="noreferrer"
                download={name}
                title="下载"
                aria-label={`下载 · ${name}`}
              >
                <IconDownload />
              </a>
            </>
          )}
        </div>
      </div>
    );
  };
  if (error)
    return (
      <div className={styles.errorRow} role="alert">
        文件查询失败
        <Button type="text" size="small" onClick={() => setRetry(retry + 1)}>
          重试
        </Button>
      </div>
    );
  if (!files.length)
    return (
      <Button type="text" size="small" onClick={() => setRetry(retry + 1)}>
        {checked ? '暂无产物，点击刷新' : '查询产物'}
      </Button>
    );
  return (
    <section className={styles.artifacts}>
      {host &&
        createPortal(
          <Popover
            trigger="click"
            position="br"
            unmountOnExit
            className={styles.artifactsPopoverPopup}
            content={
              <div className={styles.legacy}>
                <div className={styles.artifactsPopover}>
                  <div className={styles.allArtifactsBody}>
                    {files.map((f) => renderFile(f, false))}
                  </div>
                </div>
              </div>
            }
          >
            <button type="button" className={styles.artifactsPill}>
              <IconFolder />
              <span className={styles.artifactsPillLabel}>产物</span>
              <span className={styles.artifactsPillCount}>{files.length}</span>
              <IconDown />
            </button>
          </Popover>,
          host
        )}
      <div className={styles.artifactTitle}>
        产物{' '}
        <Button type="text" size="mini" onClick={() => setRetry(retry + 1)}>
          刷新
        </Button>
      </div>
      {files.map((f) => renderFile(f, true))}
      {preview && (
        <Modal
          className={styles.artifactPreviewModal}
          title={preview.name}
          visible
          onCancel={() => setPreviewId('')}
          footer={
            <a
              className={styles.artifactPreviewDownload}
              href={preview.url}
              target="_blank"
              rel="noreferrer"
              download={preview.name}
            >
              <IconDownload /> 下载
            </a>
          }
        >
          <div className={styles.artifactPreviewBody}>
            {preview.mime?.startsWith('image/') ? (
              <img src={preview.url} alt={preview.name} referrerPolicy="no-referrer" />
            ) : (
              <Media controls src={preview.url} aria-label={preview.name} />
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
