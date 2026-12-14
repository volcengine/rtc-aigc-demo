const fetch = require("node-fetch");

const api = "https://ark.cn-beijing.volces.com/api/v3";

async function request(path, key, body) {
  try {
    const response = await fetch(`${api}/${path}`, {
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
      redirect: "error",
      timeout: 15000,
    });
    if (response.ok) return await response.json();
    console.error("Ark request failed", response.status);
  } catch {
    throw new Error("方舟请求失败，请检查网络和响应格式");
  }
  throw new Error("方舟请求失败，请检查权限和资源配置");
}

function taskSettings({ ManagedAgentConfig: agent, LLMConfig: llm }, welcome) {
  if (agent?.Enable !== true) return undefined;
  return {
    enabled: true,
    welcome,
    reuseSession: Boolean(agent.ProviderParams?.SessionId),
    trigger: agent.FunctionDescription || "",
    waiting: agent.ComfortWords || "",
    persona: llm?.SystemMessages?.[0],
    textInput: Boolean(llm),
  };
}

async function bindSession(config, settings, ark = request, defaults = {}) {
  const agent = config.ManagedAgentConfig;
  if (!agent) return;
  const params = agent.ProviderParams;
  if (agent.Provider !== "ark" || ![params?.AgentId, params?.EnvironmentId, params?.ApiKey]
    .every((value) => typeof value === "string" && value.trim())) {
    throw new Error("请检查方舟 AgentId、EnvironmentId 和 ApiKey 配置");
  }
  if (settings) {
    for (const [key, field] of [["trigger", "FunctionDescription"], ["waiting", "ComfortWords"]]) {
      if (typeof settings[key] === "string" && settings[key] !== defaults[key]) {
        agent[field] = settings[key].trim() || undefined;
      }
    }
    if (typeof settings.persona === "string" && settings.persona !== defaults.persona && config.LLMConfig) {
      const [, ...rest] = config.LLMConfig.SystemMessages || [];
      config.LLMConfig.SystemMessages = [settings.persona.trim(), ...rest].filter(Boolean);
    }
  }
  const llm = config.LLMConfig;
  if (llm?.Mode === "ArkV3" && (llm.SystemMessages == null || Array.isArray(llm.SystemMessages))) {
    llm.SystemMessages = [
      ...(llm.SystemMessages || []),
      "满足任务触发条件时调用托管智能体，传递前文需求和当前执行指令。根据实际任务事件报告进度。收到可用文件后才能说文件已生成，缺少结果时请用户查看任务进度。",
    ];
  }
  if (!params.SessionId) {
    const session = await ark("sessions", params.ApiKey, {
      agent: params.AgentId,
      environment_id: params.EnvironmentId,
    });
    params.SessionId = session?.id;
  }
  if (!/^sesn-[\w-]+$/.test(params.SessionId)) throw new Error("方舟会话 ID 无效");
  return { id: params.SessionId, key: params.ApiKey };
}

async function listOutputs(binding, ark = request) {
  const query = new URLSearchParams({ purpose: "agent", scope_id: binding.id, limit: "100" });
  const files = [];
  for (let page = 0; page < 10; page++) {
    const result = await ark(`files?${query}`, binding.key);
    if (page === 0 && result === null) return [];
    if (!Array.isArray(result?.data)) throw new Error("方舟文件列表无效");
    for (const file of result.data) {
      const expiresAt = file.expire_at > 0 ? file.expire_at * 1000 : undefined;
      const status = expiresAt && expiresAt <= Date.now() ? "expired" : file.status;
      files.push({
        id: file.id,
        name: file.filename,
        mime: file.mime_type,
        status,
        expiresAt,
        url: status === "active" && /^https:\/\//i.test(file.download_url) ? file.download_url : undefined,
      });
    }
    if (!result.has_more || !result.last_id) break;
    query.set("after", result.last_id);
  }
  return files;
}

module.exports = { taskSettings, bindSession, listOutputs };
