export interface TaskSettings {
  enabled: boolean;
  trigger: string;
  waiting: string;
  persona?: string;
  welcome?: string;
  reuseSession?: boolean;
  custom?: boolean;
  textInput: boolean;
}

export interface TaskEvent {
  id?: string;
  sessionId?: string;
  type: string;
  at: number;
  title: string;
  text: string;
  failed: boolean;
  requiresAction?: boolean;
  endTurn?: boolean;
}

const titles: Record<string, string> = {
  'user.message': '任务要求',
  'agent.thinking': '思考中',
  'agent.message': '助手回复',
  'agent.tool_use': '调用工具',
  'agent.tool_result': '工具执行完成',
  'user.interrupt': '任务已中断',
  'session.status_running': '任务执行中',
  'session.thread_status_running': '当前步骤执行中',
  'session.status_idle': '任务已结束',
  'session.thread_status_idle': '当前步骤已结束',
  'session.status_terminated': '任务已中断',
  'session.deleted': '会话已删除',
  'session.status_rescheduled': '任务重新排队',
  'session.error': '任务出错',
  'agent.error': '任务出错',
};

function readText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(readText).filter(Boolean).join('\n');
  if (
    content &&
    typeof content === 'object' &&
    'text' in content &&
    typeof content.text === 'string'
  ) {
    return content.text;
  }
  return '';
}

export function taskEvents(payload: unknown, parentSession?: string, depth = 0): TaskEvent[] {
  if (!payload || depth > 6) return [];
  if (typeof payload === 'string') {
    try {
      return taskEvents(JSON.parse(payload), parentSession, depth + 1);
    } catch {
      return [];
    }
  }
  if (Array.isArray(payload))
    return payload.flatMap((item) => taskEvents(item, parentSession, depth + 1));
  if (typeof payload !== 'object') return [];
  const e = payload as Record<string, any>;
  const session = e.session_id ?? e.SessionId ?? e.SessionID;
  const sessionId = typeof session === 'string' && session ? session : parentSession;
  const type = e.type ?? e.Type ?? e.EventType ?? e.event;
  if (
    !type ||
    typeof type === 'object' ||
    type === 'notice' ||
    type === 'maev' ||
    type === 'ForwardMAMsgToUser' ||
    type === 'ForwardMAMsgToUserNotice'
  ) {
    return taskEvents(
      e.events ??
        e.Events ??
        e.data ??
        e.Data ??
        e.payload ??
        e.Payload ??
        e.content ??
        e.Content ??
        e.Event ??
        e.event,
      sessionId,
      depth + 1
    );
  }
  if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(titles, type)) return [];
  const reason = e.stop_reason ?? e.StopReason;
  const stop =
    type === 'session.status_idle' &&
    (typeof reason === 'string' ? reason : reason?.type ?? reason?.Type);
  const error = e.error ?? e.Error;
  const retry = error?.retry_status ?? error?.RetryStatus;
  const retrying = type === 'session.error' && (retry?.type ?? retry?.Type) === 'retrying';
  if (retrying)
    return taskEvents({ type: 'session.status_rescheduled', id: e.id ?? e.Id }, sessionId);
  const failed =
    stop === 'retries_exhausted' ||
    type.endsWith('.error') ||
    e.is_error === true ||
    e.IsError === true;
  const id = e.id ?? e.Id;
  const content =
    type === 'agent.tool_use'
      ? e.name ?? e.Name
      : error?.message ?? error?.Message ?? e.content ?? e.Content ?? e.message ?? e.Message;
  const text =
    type === 'agent.thinking' || type === 'agent.tool_result'
      ? ''
      : readText(content).slice(0, 8000);
  return [
    {
      type,
      at: Date.now(),
      sessionId,
      id: typeof id === 'string' ? `${sessionId ?? ''}/${type}/${id}` : undefined,
      title: failed ? '任务出错' : stop === 'requires_action' ? '等待操作' : titles[type],
      text:
        type === 'agent.message'
          ? text.replace(/!?\[([^\]]*)\]\(\/mnt\/session\/outputs\/[^)]+\)/g, '$1').trim()
          : text,
      failed,
      requiresAction: stop === 'requires_action',
      endTurn: stop === 'end_turn',
    },
  ];
}

export function taskTurns(events: TaskEvent[]) {
  const turns: TaskEvent[][] = [];
  const sessions = new Set(events.map((event) => event.sessionId).filter(Boolean));
  const defaultSession = sessions.size === 1 ? [...sessions][0] : undefined;
  const current = new Map<string | undefined, { events: TaskEvent[]; finished: boolean }>();
  for (const event of events) {
    const session = event.sessionId ?? defaultSession;
    let turn = current.get(session);
    if (
      !turn ||
      (turn.finished && ['user.message', 'session.status_running'].includes(event.type))
    ) {
      turn = { events: [], finished: false };
      current.set(session, turn);
      turns.push(turn.events);
    }
    turn.events.push(event);
    if (
      [
        'session.status_idle',
        'session.status_terminated',
        'session.deleted',
        'user.interrupt',
      ].includes(event.type)
    )
      turn.finished = true;
  }
  return turns;
}

export function turnStatus(events: TaskEvent[]) {
  let idle: TaskEvent | undefined;
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    if (event.failed) return 'failed';
    if (event.requiresAction) return 'requires-action';
    if (event.type === 'session.status_idle') idle ??= event;
    if (['user.interrupt', 'session.status_terminated', 'session.deleted'].includes(event.type))
      return 'interrupted';
    if (event.type === 'session.status_running') break;
  }
  if (!idle) return 'running';
  return idle.endTurn ? 'ended' : 'unverified';
}
