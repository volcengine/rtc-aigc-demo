import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { Spin, Tag } from '@arco-design/web-react';
import { IconLeft, IconRight } from '@arco-design/web-react/icon';
import { RootState } from '@/store';
import { useScene } from '@/lib/useCommon';
import { useIsMobile } from '@/utils/utils';
import FullScreenCard from '@/components/FullScreenCard';
import UserTag from '@/components/UserTag';
import CameraArea from '@/pages/MainPage/MainArea/Room/CameraArea';
import MobileToolBar from '@/pages/Mobile/MobileToolBar';
import Composer from './Composer';
import Files from './Files';
import Progress from './Progress';
import styles from './index.module.less';

function useSplit() {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [ratio, setRatio] = useState(() => {
    try {
      return Number(localStorage.getItem('managedAgentSplit')) || 38;
    } catch {
      return 38;
    }
  });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  const clamp = (value: number) => Math.min(70, Math.max(30, value));
  const percent =
    width >= 500 ? Math.min(100 - 28000 / width, Math.max(22000 / width, clamp(ratio))) : 38;
  const resize = (val: number) => {
    setRatio(clamp(val));
    try {
      localStorage.setItem('managedAgentSplit', String(clamp(val)));
    } catch {}
  };
  return { root, percent, resize, stacked: width > 0 && width < 500 };
}

export default function AgentTasks() {
  const {
    taskEvents,
    isAIGCEnable,
    isAIReady,
    msgHistory,
    localUser,
    isShowSubtitle,
    isFullScreen,
  } = useSelector((state: RootState) => state.room);
  const { id, name, isAvatarScene, botName } = useScene();
  const mobile = useIsMobile();
  const { root, percent, resize, stacked } = useSplit();
  const narrow = mobile || stacked;
  const [expanded, setExpanded] = useState(false);
  const [process, setProcess] = useState(false);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const active = taskEvents.length > 0;
  useEffect(() => {
    if (active) setExpanded(true);
  }, [active]);
  useEffect(() => {
    if (left.current) left.current.scrollTop = left.current.scrollHeight;
  }, [msgHistory, expanded, isShowSubtitle]);
  useEffect(() => {
    if (right.current && follow.current) right.current.scrollTop = right.current.scrollHeight;
  }, [taskEvents, expanded, process]);
  const split = expanded && !narrow;
  return (
    <div
      className={[styles.stage, styles.legacy, narrow ? styles.small : ''].join(' ')}
      style={{ '--left': split ? `${percent}%` : '100%' } as React.CSSProperties}
    >
      {mobile && (
        <>
          <div className={styles.mobilePlayer} id="mobile-local-player" />
          <MobileToolBar />
        </>
      )}
      {(isAvatarScene || isFullScreen) && <FullScreenCard />}
      <div className={styles.heading}>
        {isShowSubtitle && !mobile && <UserTag name={name || ''} />}
        <div ref={setHost} />
      </div>
      <div
        ref={root}
        className={[
          styles.root,
          expanded ? styles.expanded : styles.collapsed,
          narrow ? styles.mobile : '',
        ].join(' ')}
      >
        {!mobile && <CameraArea className={styles.camera} />}
        <div
          ref={left}
          className={styles.leftColumn}
          style={{ flexBasis: split ? `${percent}%` : undefined }}
        >
          {!isAIReady && !active && (
            <div className={styles.readying}>
              <Spin size={16} />
              AI 准备中, 请稍候
            </div>
          )}
          {isShowSubtitle &&
            msgHistory.map(({ user, value, isInterrupted }, i) => {
              if (user === localUser.userId)
                return (
                  <div key={i} className={[styles.row, styles.userRow].join(' ')}>
                    <div className={styles.userBubble}>{value}</div>
                  </div>
                );
              if (user !== botName && !user.includes('voiceChat_')) return null;
              return (
                <div key={i} className={[styles.row, styles.agentRow].join(' ')}>
                  <div className={styles.agentLabel}>Agent</div>
                  <div className={styles.agentText}>{value}</div>
                  {isInterrupted && <Tag className={styles.interruptTag}>已打断</Tag>}
                </div>
              );
            })}
        </div>
        {split && (
          <div
            className={styles.splitHandle}
            style={{ left: `calc(${percent}% + 10px)` }}
            role="separator"
            aria-orientation="vertical"
            aria-label="调整左右区域宽度"
            aria-valuenow={Math.round(percent)}
            tabIndex={0}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const rect = root.current!.getBoundingClientRect();
              resize((100 * (e.clientX - rect.left - 10)) / rect.width);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
                resize(percent + (e.key === 'ArrowRight' ? 2 : -2));
            }}
          >
            <span className={styles.splitGrip} />
          </div>
        )}
        {!expanded && (
          <button type="button" className={styles.expandButton} onClick={() => setExpanded(true)}>
            <IconLeft />
            <span className={styles.expandText}>任务进度</span>
          </button>
        )}
        <aside className={styles.rightColumn} aria-label="任务进度">
          <div className={styles.traceHeader}>
            <span className={styles.traceTitle}>任务进度</span>
            <div className={styles.traceActions}>
              <div className={styles.modeSwitch} role="group" aria-label="执行过程渲染方式">
                {['对话式', '方舟式'].map((label, i) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={process === !!i}
                    className={process === !!i ? styles.modeActive : ''}
                    onClick={() => setProcess(!!i)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={styles.traceToggle}
                onClick={() => setExpanded(false)}
              >
                收起
                <IconRight />
              </button>
            </div>
          </div>
          <div
            ref={right}
            className={styles.traceScroll}
            role="log"
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 50;
            }}
          >
            <Progress events={taskEvents} process={process} />
            {(active || expanded) && isAIGCEnable && (
              <Files scene={id} revision={taskEvents.at(-1)} host={host} />
            )}
          </div>
        </aside>
      </div>
      <Composer />
      <div className={styles.declare}>AI生成内容由大模型生成，不能完全保障真实</div>
    </div>
  );
}
