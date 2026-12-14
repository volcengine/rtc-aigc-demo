import { useState } from 'react';
import { Button, Drawer, Input, Switch } from '@arco-design/web-react';
import { useDispatch, useSelector } from 'react-redux';
import type { RootState } from '@/store';
import { updateScene, updateTaskSettings } from '@/store/slices/room';
import CheckScene from '../AiChangeCard/CheckScene';
import styles from './settings.module.less';
import type { TaskSettings } from './events';

const presets = [
  ['工作生活', '面向办公与任务执行，支持多步骤任务与文件产出'],
  ['游戏攻略', '面向游戏问答、攻略整理与玩法咨询'],
  ['电商导购', '面向商品推荐、选购建议与导购咨询'],
  ['氛围助手', '面向情感陪伴与氛围互动，支持情绪回应和陪伴对话'],
];

function PersonaField({
  title,
  value,
  onChange,
}: {
  title: string;
  value: string;
  onChange: (val: string) => void;
}) {
  return (
    <label className={styles.card}>
      <span data-text={title} className={styles.caption}>
        {title}
      </span>
      <Input.TextArea aria-label={title} autoSize value={value} onChange={onChange} />
    </label>
  );
}

export default function Settings({ value }: { value: TaskSettings }) {
  const { scene, sceneConfigMap } = useSelector((state: RootState) => state.room);
  const choices = Object.values(sceneConfigMap).filter((item) => item.tasks);
  const dispatch = useDispatch();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(scene);
  const [draft, setDraft] = useState(value);
  const custom = draft.custom ?? !presets.some(([name]) => name === sceneConfigMap[selected]?.name);
  const current = sceneConfigMap[selected];
  const select = (id: string, reset = false) => {
    const item = sceneConfigMap[id];
    if (!item?.tasks) return;
    setSelected(id);
    const original = item.initialTasks || item.tasks;
    setDraft(
      reset
        ? { ...item.tasks, custom: false, trigger: original.trigger, waiting: original.waiting }
        : item.tasks
    );
  };
  const apply = () => {
    if (selected !== scene) dispatch(updateScene(selected));
    dispatch(
      updateTaskSettings({
        ...draft,
        trigger:
          draft.trigger.trim() ||
          (custom ? '' : current.initialTasks?.trigger || current.tasks?.trigger || ''),
      })
    );
    setOpen(false);
  };
  return (
    <>
      <Button
        className={styles.button}
        onClick={() => {
          select(scene);
          setOpen(true);
        }}
      >
        <span className={styles['button-text']}>修改 AI 人设</span>
      </Button>
      <Drawer
        width="min(940px, 100vw)"
        title={null}
        className={styles.container}
        visible={open}
        onCancel={() => setOpen(false)}
        unmountOnExit
        footer={
          <div className={styles.footer}>
            <div className={styles.suffix}>AI 配置修改后，退出房间将不再保存该配置方案</div>
            <Button className={styles.cancel} onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button className={styles.confirm} onClick={apply}>
              确定
            </Button>
          </div>
        }
      >
        <div className={styles.title}>
          选择你所需要的<span className={styles['special-text']}> AI 人设</span>
        </div>
        <div className={styles['sub-title']}>
          我们已为您配置好对应人设的基本参数，您也可以根据自己的需求进行自定义设置
        </div>
        <div className={styles.scenes}>
          {choices.map((item) => (
            <CheckScene
              key={item.id}
              icon={item.icon}
              title={item.name}
              checked={item.id === selected}
              onClick={() => select(item.id)}
            />
          ))}
        </div>
        <div className={styles.configuration}>
          {draft.persona !== undefined && (
            <PersonaField
              title="系统 Prompt"
              value={draft.persona}
              onChange={(persona) => setDraft({ ...draft, persona })}
            />
          )}
          <PersonaField
            title="欢迎语"
            value={draft.welcome || ''}
            onChange={(welcome) => setDraft({ ...draft, welcome })}
          />
          <section className={[styles.root, styles.legacy].join(' ')}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitleWrap}>
                <span className={styles.sectionTitle}>Managed Agent</span>
                <span className={styles.sectionHint}>
                  启用后，语音助手会在满足调用条件时将任务交给 Managed Agent
                </span>
              </div>
              <div className={styles.enableRow}>
                <Switch
                  aria-label="启用 Managed Agent"
                  checked={draft.enabled}
                  onChange={(enabled) => setDraft({ ...draft, enabled })}
                />
                <span className={styles.enableLabel}>{draft.enabled ? '已启用' : '未启用'}</span>
              </div>
            </div>
            <div className={styles.presetRow}>
              {presets.map(([name, desc]) => {
                const item = choices.find((s) => s.name === name);
                const active = !custom && current?.name === name;
                return (
                  <button
                    type="button"
                    key={name}
                    disabled={!item}
                    aria-pressed={active}
                    className={[
                      styles.presetCard,
                      active ? styles.presetSelected : '',
                      item ? '' : styles.presetDisabled,
                    ].join(' ')}
                    onClick={() => item && select(item.id, true)}
                  >
                    <span className={styles.presetName}>
                      {name}
                      {!item && <span className={styles.presetBadge}>暂未开放</span>}
                    </span>
                    <span className={styles.presetDesc}>{desc}</span>
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={custom}
                className={[styles.presetCard, custom ? styles.presetSelected : ''].join(' ')}
                onClick={() => {
                  if (!custom) setDraft({ ...draft, custom: true, waiting: '', trigger: '' });
                }}
              >
                <span className={styles.presetName}>自定义</span>
                <span className={styles.presetDesc}>
                  使用服务端绑定的智能体，编辑调用条件和提示语
                </span>
              </button>
            </div>
            <div className={styles.customForm}>
              <div className={styles.fields}>
                {['AgentId', 'EnvironmentId', 'SessionId', 'ApiKey'].map((label) => (
                  <label className={styles.field} key={label}>
                    <span className={styles.label}>{label}</span>
                    <input
                      disabled
                      placeholder={
                        label === 'SessionId'
                          ? draft.reuseSession
                            ? '使用服务端指定会话'
                            : '新建会话'
                          : label === 'ApiKey'
                          ? '由服务端注入'
                          : '由服务端场景配置'
                      }
                    />
                  </label>
                ))}
              </div>
              <div className={styles.textFields}>
                <label className={styles.field}>
                  <span className={styles.label}>ComfortWords</span>
                  <input
                    value={draft.waiting}
                    placeholder="开始执行任务时的提示语"
                    onChange={(e) => setDraft({ ...draft, waiting: e.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>
                    FunctionDescription{!custom && current?.tasks?.trigger && '（必填）'}
                  </span>
                  <textarea
                    rows={3}
                    value={draft.trigger}
                    placeholder="描述何时调用智能体执行任务"
                    onChange={(e) => setDraft({ ...draft, trigger: e.target.value })}
                  />
                  {!custom && !draft.trigger.trim() && current?.tasks?.trigger && (
                    <span className={styles.fieldHint}>留空将使用当前场景的调用条件</span>
                  )}
                </label>
              </div>
            </div>
          </section>
          <div className={styles.textInfo}>点击文字即可进行内容修改</div>
        </div>
      </Drawer>
    </>
  );
}
