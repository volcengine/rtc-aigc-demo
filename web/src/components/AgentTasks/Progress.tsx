import { useEffect, useMemo, useRef, useState } from 'react';
import { Message } from '@arco-design/web-react';
import { IconUp, IconDown } from '@arco-design/web-react/icon';
import { type TaskEvent, taskTurns, turnStatus } from './events';
import styles from './index.module.less';

function Reply({ event }: { event: TaskEvent }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(event.text);
      Message.success('已复制');
    } catch {
      Message.error('复制失败');
    }
  };
  return (
    <div className={styles.agentMessageCard}>
      <div className={styles.agentMessageHeader}>
        <span className={styles.agentMessageLabel}>Agent</span>
        <span className={styles.agentMessageMeta}>
          {new Date(event.at).toLocaleTimeString()}
          <button type="button" className={styles.agentMessageCopy} onClick={copy}>
            复制
          </button>
        </span>
      </div>
      <div className={styles.agentMessageContent}>{event.text}</div>
    </div>
  );
}

const labels = {
  running: '运行中',
  ended: '本轮已结束',
  unverified: '结果待核实',
  failed: '运行失败',
  interrupted: '已中断',
  'requires-action': '等待操作',
};

function Turn({
  events,
  process,
  turnNumber,
}: {
  events: TaskEvent[];
  process: boolean;
  turnNumber: number;
}) {
  const prompts = events.filter((e) => e.type === 'user.message');
  const replies = events.filter((e) => e.type === 'agent.message' && e.text);
  const errors = events.filter((e) => e.failed);
  const tools = events.filter((e) => e.type === 'agent.tool_use');
  const thinking = events.filter((e) => e.type === 'agent.thinking').length;
  const last = events.at(-1)!;
  const status = turnStatus(events);
  const running = status === 'running';
  const [expanded, setExpanded] = useState(running);
  const [now, setNow] = useState(Date.now);
  useEffect(() => setExpanded(running), [running, process]);
  useEffect(() => {
    if (!running) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  const duration = Math.max(0, Math.floor(((running ? now : last.at) - events[0].at) / 1000));
  return (
    <div className={styles.turnProcess}>
      {prompts.map((prompt, index) => (
        <div className={styles.userMessageCard} key={prompt.id || index}>
          <span className={styles.userMessageLabel}>User</span>
          <div className={styles.userMessageText}>{prompt.text}</div>
        </div>
      ))}
      <button
        type="button"
        className={process ? styles.turnHeader : styles.thinkingHeader}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <span className={[styles.turnStatusDot, styles[status]].join(' ')} />
        <span className={styles.turnStat}>第 {turnNumber} 轮</span>
        {process ? (
          <>
            <span className={[styles.turnStatusText, styles[status]].join(' ')}>
              {labels[status]}
            </span>
            <span className={styles.turnStat}>思考 {thinking}次</span>
            <span className={styles.turnStat}>工具调用 {tools.length}次</span>
            {!!errors.length && (
              <span className={styles.turnErrorStat}>异常 {errors.length}次</span>
            )}
          </>
        ) : (
          <span className={styles.thinkingTitle}>
            {running && thinking ? '思考中' : '执行过程'} · {labels[status]}
          </span>
        )}
        <span className={styles.turnDuration}>用时 {duration}s</span>
        <span className={styles.turnChevron}>{expanded ? <IconUp /> : <IconDown />}</span>
      </button>
      {expanded && (
        <div className={process ? styles.turnBody : styles.thinkingBody}>
          {events
            .filter(
              (e) =>
                !e.failed &&
                [
                  'agent.tool_use',
                  'agent.tool_result',
                  'agent.thinking',
                  'session.status_rescheduled',
                ].includes(e.type)
            )
            .map((e, i) => (
              <div key={i} className={styles.thinkingContent}>
                {e.title} {e.text}
              </div>
            ))}
          {running && !tools.length && !thinking && (
            <div className={styles.traceEmpty}>等待 Agent 执行事件…</div>
          )}
        </div>
      )}
      {errors.map((e, i) => (
        <div className={styles.errorRow} key={i}>
          {e.text || e.title}
        </div>
      ))}
      {replies.map((event, i) => (
        <Reply key={i} event={event} />
      ))}
    </div>
  );
}

export default function Progress({ events, process }: { events: TaskEvent[]; process: boolean }) {
  const turns = useMemo(() => taskTurns(events), [events]);
  const notified = useRef(new WeakSet<TaskEvent>());
  useEffect(() => {
    turns.forEach((turn, index) => {
      const end = turn.find((event) => event.endTurn);
      if (!end || notified.current.has(end) || turnStatus(turn) !== 'ended') return;
      if (!turn.some((event) => event.type === 'user.message')) return;
      if (!turn.some((event) => event.type === 'agent.message' && event.text)) return;
      notified.current.add(end);
      Message.info(`第 ${index + 1} 轮任务已结束，可在任务进度中查看回复`);
    });
  }, [turns]);
  if (!events.length) return <div className={styles.traceEmpty}>尚未收到任务事件</div>;
  return (
    <div className={process ? styles.turnList : styles.traceList}>
      {turns.map((turn, index) => (
        <Turn key={turn[0].id || index} events={turn} process={process} turnNumber={index + 1} />
      ))}
    </div>
  );
}
