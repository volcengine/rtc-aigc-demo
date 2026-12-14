const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Writable, PassThrough } = require("node:stream");
const test = require("node:test");

const {
  START_ACTION,
  STOP_ACTION,
  buildStartRequest,
  createApp,
  createRuntimeScenes,
  createVoiceChatInvoker,
  loadRuntimeConfig,
  runCliAgent,
} = require("./app");

const appId = "012345678901234567890123";
const appKey = "01234567890123456789012345678901";

function sceneDefinitions() {
  return {
    default: {
      SceneConfig: { name: "Default" },
      VoiceChat: {
        Config: {
          ASRConfig: { Provider: "volcano", ProviderParams: {} },
          LLMConfig: { Mode: "ArkV3" },
          TTSConfig: { Provider: "volcano", ProviderParams: {} },
        },
        AgentConfig: {
          UserId: "voice_agent",
          EnableConversationStateCallback: false,
        },
      },
    },
    alternate: {
      SceneConfig: { name: "Alternate" },
      VoiceChat: {
        Config: {
          ASRConfig: { Provider: "volcano", ProviderParams: {} },
          LLMConfig: { Mode: "ArkV3" },
          TTSConfig: { Provider: "volcano", ProviderParams: {} },
        },
        AgentConfig: { UserId: "alternate_agent" },
      },
    },
  };
}

function cliConfig(overrides = {}) {
  return {
    appId,
    appKey,
    host: "127.0.0.1",
    port: 3001,
    endpoint: "https://rtc.volcengineapi.com",
    version: "2025-06-01",
    region: "cn-north-1",
    service: "rtc",
    env: {},
    mode: "cli",
    cliPath: "/tmp/vertc",
    projectDir: "/tmp/project",
    ...overrides,
  };
}

test("loadRuntimeConfig selects direct or CLI mode and rejects partial AK/SK", () => {
  const base = { RTC_APP_ID: appId, RTC_APP_KEY: appKey };
  assert.equal(
    loadRuntimeConfig({
      ...base,
      VOLCENGINE_ACCESS_KEY_ID: "ak",
      VOLCENGINE_SECRET_ACCESS_KEY: "sk",
    }).mode,
    "openapi"
  );
  assert.equal(
    loadRuntimeConfig({
      ...base,
      VERTC_CLI_PATH: "/tmp/vertc",
      VERTC_PROJECT_DIR: "/tmp/project",
    }).mode,
    "cli"
  );
  assert.throws(
    () => loadRuntimeConfig({ ...base, VOLCENGINE_ACCESS_KEY_ID: "ak" }),
    /必须同时配置/
  );
});

test("loadRuntimeConfig reads the optional BusinessId", () => {
  const env = {
    RTC_APP_ID: appId,
    RTC_APP_KEY: appKey,
    VERTC_CLI_PATH: "/tmp/vertc",
    VERTC_PROJECT_DIR: "/tmp/project",
  };

  assert.equal(
    loadRuntimeConfig({ ...env, VERTC_BUSINESS_ID: "vertc_cli" }).businessId,
    "vertc_cli"
  );
  assert.equal(loadRuntimeConfig(env).businessId, undefined);
});

test("loadRuntimeConfig reads the optional OpenAPI User-Agent", () => {
  const env = {
    RTC_APP_ID: appId,
    RTC_APP_KEY: appKey,
    VERTC_CLI_PATH: "/tmp/vertc",
    VERTC_PROJECT_DIR: "/tmp/project",
  };

  assert.equal(
    loadRuntimeConfig({
      ...env,
      VERTC_OPENAPI_USER_AGENT: "vertc-cli/0.1.0",
    }).openApiUserAgent,
    "vertc-cli/0.1.0"
  );
  assert.equal(loadRuntimeConfig(env).openApiUserAgent, undefined);
});

test("runtime propagates the optional BusinessId", () => {
  const config = cliConfig({ businessId: "vertc_cli" });
  const scenes = createRuntimeScenes(sceneDefinitions(), config);

  assert.equal(scenes.default.rtc.BusinessId, "vertc_cli");
  assert.equal(buildStartRequest(scenes.default, config).BusinessId, "vertc_cli");

  const configWithoutBusinessId = cliConfig();
  const scenesWithoutBusinessId = createRuntimeScenes(
    sceneDefinitions(),
    configWithoutBusinessId
  );
  assert.equal(
    buildStartRequest(scenesWithoutBusinessId.default, configWithoutBusinessId)
      .BusinessId,
    undefined
  );
});

test("scene runtime injects session identities without mutating the scene file", () => {
  const definitions = sceneDefinitions();
  const scenes = createRuntimeScenes(definitions, cliConfig());
  const request = buildStartRequest(scenes.default, cliConfig());

  assert.equal(request.AppId, appId);
  assert.equal(request.RoomId, scenes.default.rtc.RoomId);
  assert.equal(request.TaskId, scenes.default.taskId);
  assert.equal(request.AgentConfig.UserId, "voice_agent");
  assert.equal(scenes.default.scene.botName, "voice_agent");
  assert.deepEqual(request.AgentConfig.TargetUserId, [
    scenes.default.rtc.UserId,
  ]);
  assert.equal(request.AgentConfig.EnableConversationStateCallback, true);
  assert.equal(
    definitions.default.VoiceChat.AgentConfig.EnableConversationStateCallback,
    false
  );
  assert.equal(definitions.default.VoiceChat.AppId, undefined);
  assert.equal(
    definitions.default.VoiceChat.AgentConfig.TargetUserId,
    undefined
  );
  assert.equal(JSON.stringify(scenes.default.rtc).includes(appKey), false);
});

test("scene requires a persisted agent user id", () => {
  const definitions = sceneDefinitions();
  delete definitions.default.VoiceChat.AgentConfig.UserId;
  assert.throws(
    () => createRuntimeScenes(definitions, cliConfig()),
    /VoiceChat\.AgentConfig\.UserId 不能为空/
  );
});

test("CLI mode passes the runtime request through stdin", async () => {
  let invocation;
  let output = { ok: true, data: { request_id: "cloud-id" } };
  const spawnImpl = (command, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    let input = "";
    child.stdin = new Writable({
      write(chunk, _encoding, callback) {
        input += chunk.toString();
        callback();
      },
    });
    child.stdin.once("finish", () => {
      invocation = { command, args, options, body: JSON.parse(input) };
      child.stdout.end(JSON.stringify(output));
      child.emit("close", output.ok ? 0 : 1);
    });
    child.kill = () => undefined;
    return child;
  };
  const body = { AppId: appId, RoomId: "room", TaskId: "task" };
  const response = await runCliAgent(cliConfig(), STOP_ACTION, body, spawnImpl);

  assert.deepEqual(invocation.args, [
    "agent",
    "stop",
    "--runtime-request-stdin",
    "--format",
    "json",
  ]);
  assert.equal(invocation.options.cwd, "/tmp/project");
  assert.deepEqual(invocation.body, body);
  assert.equal(response.Result, "ok");
  assert.equal(response.ResponseMetadata.RequestId, "cloud-id");
  output = {
    ok: false,
    error: {
      code: "vertc.openapi.api_error",
      details: { api_code: "InvalidParameter", request_id: "cloud-error" },
      message: "private-value",
    },
  };
  const failed = await runCliAgent(cliConfig(), START_ACTION, body, spawnImpl);
  assert.equal(failed.ResponseMetadata.Error.Code, "InvalidParameter");
  assert.equal(failed.ResponseMetadata.RequestId, "cloud-error");
  assert.doesNotMatch(JSON.stringify(failed), /private-value/);
  output = { ok: true, data: {} };
  const legacy = await runCliAgent(cliConfig(), START_ACTION, body, spawnImpl);
  assert.equal(legacy.ResponseMetadata.RequestId, undefined);
});

test("direct mode signs only the allowlisted VoiceChat request", async () => {
  let request;
  const config = cliConfig({
    mode: "openapi",
    credential: { accessKeyId: "ak", secretKey: "sk" },
    openApiUserAgent: "vertc-cli/0.1.0",
  });
  const invoke = createVoiceChatInvoker(config, {
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { json: async () => ({ ResponseMetadata: {}, Result: "ok" }) };
    },
  });
  await invoke(START_ACTION, { AppId: appId, RoomId: "room", TaskId: "task" });

  assert.match(request.url, /Action=StartVoiceChat/);
  assert.match(request.options.headers.Authorization, /^HMAC-SHA256 /);
  assert.equal(request.options.headers["User-Agent"], "vertc-cli/0.1.0");
});

test("direct mode omits User-Agent when it is not configured", async () => {
  let headers;
  const config = cliConfig({
    mode: "openapi",
    credential: { accessKeyId: "ak", secretKey: "sk" },
  });
  const invoke = createVoiceChatInvoker(config, {
    fetchImpl: async (_url, options) => {
      headers = options.headers;
      return { json: async () => ({ ResponseMetadata: {}, Result: "ok" }) };
    },
  });

  await invoke(START_ACTION, { AppId: appId, RoomId: "room", TaskId: "task" });
  assert.equal(headers["User-Agent"], undefined);
});

test("scene summaries follow each file and keep private settings on the server", () => {
  const { default: builtIn, alternate } = sceneDefinitions();
  builtIn.VoiceChat.Config.LLMConfig.ModelName = "demo-model";
  const llm = alternate.VoiceChat.Config.LLMConfig;
  llm.ApiKey = "private-key";
  llm.EndPointId = "ep-test";
  const defs = {
    default: builtIn,
    "bot-a": { ...alternate, fileHash: "hash-a" },
    "bot-b": { ...alternate, fileHash: "edited" },
    "bot-c": alternate,
  };
  const config = cliConfig({
    env: { VERTC_SCENE_IMPORT_HASHES: JSON.stringify({ "bot-a": "hash-a", "bot-b": "hash-b" }) },
  });
  const scenes = createRuntimeScenes(defs, config);
  assert.equal(scenes.default.scene.source, "内置场景");
  assert.equal(scenes.default.scene.replyModel, "demo-model");
  assert.equal(scenes["bot-a"].scene.source, "云端导入");
  assert.equal(scenes["bot-a"].scene.replyModel, "接入点 ep-test");
  assert.equal(scenes["bot-b"].scene.source, "导入后已在本地修改");
  assert.equal(scenes["bot-c"].scene.source, "云端导入（修改状态未知）");
  assert.doesNotMatch(JSON.stringify(scenes["bot-a"].scene), /private-key|hash-a|LLMConfig/);
  assert.equal(buildStartRequest(scenes["bot-a"], config).Config.LLMConfig.ApiKey, "private-key");
  delete llm.EndPointId;
  llm.ModelName = "${API_KEY}";
  assert.equal(createRuntimeScenes(defs, config)["bot-a"].scene.replyModel, "未确认");
});

test("getScenes lists the CLI selection first and keeps other scenes available", async (t) => {
  const env = {};
  const app = createApp({
    config: cliConfig({ env }),
    sceneDefinitions: sceneDefinitions(),
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once("listening", resolve));

  for (const [file, expected] of [
    ["alternate", ["alternate", "default"]],
    ["default", ["default", "alternate"]],
    ["missing", ["default", "alternate"]],
  ]) {
    env.AGENT_CONFIG_PATH = `/tmp/project/server/scenes/${file}.json`;
    const response = await fetch(`http://127.0.0.1:${server.address().port}/getScenes`, {
      method: "POST",
    });
    const { Result } = await response.json();
    assert.deepEqual(Result.scenes.map(({ scene }) => scene.id), expected);
  }
});

test("HTTP surface isolates sessions and allows concurrent pages", async (t) => {
  const calls = [];
  const app = createApp({
    config: cliConfig(),
    sceneDefinitions: sceneDefinitions(),
    invokeVoiceChat: async (action, body) => {
      calls.push({ action, body });
      return { ResponseMetadata: { Action: action }, Result: "ok" };
    },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;

  const healthResponse = await fetch(`${origin}/health`, {
    headers: { Origin: "http://local-web.example" },
  });
  assert.equal(healthResponse.headers.get("access-control-allow-origin"), "*");
  const health = await healthResponse.json();
  assert.deepEqual(health, { ok: true, agentMode: "cli" });
  assert.equal((await fetch(`${origin}/sts`)).status, 404);

  const createSession = () =>
    fetch(`${origin}/getScenes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    }).then((response) => response.json());
  const invoke = (Action, SessionID, SceneID = "default") =>
    fetch(`${origin}/proxy?Action=${Action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ SessionID, SceneID }),
    }).then((response) => response.json());

  const [firstPage, secondPage, thirdPage] = await Promise.all([
    createSession(),
    createSession(),
    createSession(),
  ]);
  for (const response of [firstPage, secondPage, thirdPage]) {
    assert.equal(response.Result.scenes[0].scene.id, "default");
    assert.equal("AppKey" in response.Result.scenes[0].rtc, false);
  }
  assert.equal(
    new Set(
      [firstPage, secondPage, thirdPage].map(
        (response) => response.Result.SessionID
      )
    ).size,
    3
  );
  assert.equal(
    new Set(
      [firstPage, secondPage, thirdPage].map(
        (response) => response.Result.scenes[0].rtc.RoomId
      )
    ).size,
    3
  );

  const starts = await Promise.all([
    invoke(START_ACTION, firstPage.Result.SessionID),
    invoke(START_ACTION, secondPage.Result.SessionID),
    invoke(START_ACTION, thirdPage.Result.SessionID),
  ]);
  assert.ok(starts.every(({ Result }) => Result === "ok"));

  assert.equal(
    (
      await fetch(`${origin}/proxy?Action=${STOP_ACTION}`, {
        method: "POST",
        body: new URLSearchParams({
          SessionID: firstPage.Result.SessionID,
          SceneID: "default",
        }),
      }).then((response) => response.json())
    ).Result,
    "ok"
  );
  assert.equal(
    (await invoke(START_ACTION, firstPage.Result.SessionID, "alternate"))
      .Result,
    "ok"
  );
  const startCalls = calls.filter(({ action }) => action === START_ACTION);
  assert.equal(startCalls.length, 4);
  assert.equal(new Set(startCalls.map(({ body }) => body.RoomId)).size, 4);
  assert.equal(new Set(startCalls.map(({ body }) => body.TaskId)).size, 4);
  assert.deepEqual(
    new Set(startCalls.map(({ body }) => body.AgentConfig.UserId)),
    new Set(["voice_agent", "alternate_agent"])
  );
  assert.ok(
    startCalls.every(({ body }) => body.AgentConfig.TargetUserId.length === 1)
  );
  assert.ok(
    startCalls.every(
      ({ body }) => body.AgentConfig.EnableConversationStateCallback === true
    )
  );

  const rejected = await fetch(`${origin}/proxy?Action=DescribeInstances`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      SessionID: thirdPage.Result.SessionID,
      SceneID: "default",
    }),
  }).then((response) => response.json());
  assert.ok(rejected.ResponseMetadata.Error);

  await app.stopActiveAgents();
  assert.equal(calls.filter(({ action }) => action === STOP_ACTION).length, 4);
});

test("task files follow the active server-bound session and never a browser ID", async (t) => {
  const scenes = sceneDefinitions();
  scenes.alternate.VoiceChat.Config.ManagedAgentConfig = {
    Enable: true, Provider: "ark",
    ProviderParams: { AgentId: "a", EnvironmentId: "e", ApiKey: "${ARK_API_KEY}" },
  };
  const config = cliConfig();
  scenes.alternate.VoiceChat.Config.LLMConfig.SystemMessages = ["${PERSONA}"];
  config.env.PERSONA = "assistant";
  config.env.ARK_API_KEY = "test-key";
  const calls = [];
  let count = 0;
  let delayFile;
  const app = createApp({
    config, sceneDefinitions: scenes,
    invokeVoiceChat: async (action, body) => {
      if (action === START_ACTION) calls.push(body.Config);
      return { Result: "ok" };
    },
    ark: async (path, key, body) => {
      assert.equal(key, "test-key");
      if (path === "sessions") {
        assert.deepEqual(body, { agent: "a", environment_id: "e" });
        return { id: "sesn-" + ++count };
      }
      if (delayFile) return delayFile();
      const query = new URLSearchParams(path.split("?")[1]);
      if (!query.has("after")) return { data: [], last_id: "cursor", has_more: true };
      return { data: [{ filename: query.get("scope_id"), download_url: "javascript:bad" }] };
    },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once("listening", resolve));
  const post = async (path, SessionID, tasks, origin = "http://localhost:3000") => (await fetch(
    `http://127.0.0.1:${server.address().port}/${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ SessionID, SceneID: "alternate", session_id: "sesn-other", tasks }),
    })).json();
  const remote = (await post("getScenes", null, {}, "https://example.org")).Result;
  assert.deepEqual(remote.scenes.map(({ scene }) => scene.id), ["default"]);
  const first = (await post("getScenes")).Result;
  assert.doesNotMatch(JSON.stringify(first), /test-key|ApiKey|ARK_API_KEY/);
  const a = first.SessionID;
  const b = (await post("getScenes")).Result.SessionID;
  const start = "proxy?Action=" + START_ACTION;
  const stop = "proxy?Action=" + STOP_ACTION;
  assert.ok((await post(start, a, {}, "https://example.org")).ResponseMetadata.Error);
  await post(start, a, { enabled: false });
  assert.equal(calls[0].ManagedAgentConfig, undefined);
  assert.equal(count, 0);
  await post(stop, a);
  config.env.ARK_API_KEY = "";
  assert.ok((await post(start, a)).ResponseMetadata.Error);
  assert.equal(count, 0);
  config.env.ARK_API_KEY = "test-key";
  const receipt = await post(start, a, { trigger: "generate", persona: "${PERSONA}", AgentId: "other" });
  assert.equal(receipt.ResponseMetadata.ArkSessionId, "sesn-1");
  assert.ok(receipt.ResponseMetadata.TaskId);
  assert.doesNotMatch(JSON.stringify(receipt), /test-key|ApiKey|ARK_API_KEY/);
  assert.ok((await post("taskFiles", b)).ResponseMetadata.Error);
  assert.ok((await post("taskFiles", a, {}, "https://example.org")).ResponseMetadata.Error);
  await post(start, b);
  assert.equal(calls[1].LLMConfig.SystemMessages[0], "assistant");
  assert.match(calls[1].LLMConfig.SystemMessages[1], /收到可用文件/);
  assert.deepEqual(calls[0].LLMConfig.SystemMessages, ["assistant"]);
  assert.equal(calls[1].ManagedAgentConfig.FunctionDescription, "generate");
  assert.equal(calls[1].ManagedAgentConfig.ProviderParams.SessionId, "sesn-1");
  assert.deepEqual((await post("taskFiles", a)).Result, [{ name: "sesn-1" }]);
  assert.deepEqual((await post("taskFiles", b)).Result, [{ name: "sesn-2" }]);
  let release;
  const started = new Promise((resolve) => {
    delayFile = () => new Promise((done) => { release = done; resolve(); });
  });
  const pending = post("taskFiles", a);
  await started;
  await post(stop, a);
  assert.ok((await post("taskFiles", a)).ResponseMetadata.Error);
  await post(start, a);
  release({ data: [{ filename: "previous" }] });
  assert.ok((await pending).ResponseMetadata.Error);
  delayFile = undefined;
  assert.deepEqual((await post("taskFiles", a)).Result, [{ name: "sesn-3" }]);
  await post(stop, a);
  await post(stop, b);
});

test("an explicitly configured session is reused", async () => {
  const { bindSession } = require("./managedAgent");
  const ProviderParams = { AgentId: "a", EnvironmentId: "e", SessionId: "sesn-old", ApiKey: "test" };
  const config = { ManagedAgentConfig: { Enable: true, Provider: "ark", ProviderParams } };
  assert.equal((await bindSession(config, {}, assert.fail)).id, "sesn-old");
  ProviderParams.ApiKey = "";
  await assert.rejects(bindSession(config, {}, assert.fail), /ApiKey/);
});

test("welcome changes stay scoped to the current call", () => {
  const scenes = sceneDefinitions();
  const source = scenes.alternate.VoiceChat;
  source.Config.ManagedAgentConfig = {
    Enable: true, Provider: "ark", ProviderParams: { ApiKey: "${ARK_API_KEY}" },
  };
  source.AgentConfig.WelcomeMessage = "Hello";
  const config = cliConfig({ env: { ARK_API_KEY: "sample-key" } });
  const { alternate } = createRuntimeScenes(scenes, config);
  assert.equal(alternate.scene.tasks.welcome, "Hello");
  const changed = buildStartRequest(alternate, config, { welcome: "${ARK_API_KEY}" });
  assert.equal(changed.AgentConfig.WelcomeMessage, "${ARK_API_KEY}");
  assert.equal(buildStartRequest(alternate, config).AgentConfig.WelcomeMessage, "Hello");
});

test("voice and avatar stay configured when tasks are off", () => {
  const scenes = sceneDefinitions();
  const voice = scenes.alternate.VoiceChat.Config;
  voice.ManagedAgentConfig = { Enable: true, Provider: "ark", ProviderParams: { ApiKey: "${ARK_API_KEY}" } };
  voice.AvatarConfig = {
    Enabled: true, Provider: "vidu", ProviderParams: { AvatarId: "avatar", ApiKey: "${AVATAR_KEY}" },
  };
  voice.TTSConfig.ProviderParams = { ResourceId: "seed-icl-2.0", audio: { voice_type: "speaker" } };
  const config = cliConfig({ env: { AVATAR_KEY: "sample-key" } });
  const { alternate } = createRuntimeScenes(scenes, config);
  assert.equal(alternate.scene.isAvatarScene, true);
  assert.doesNotMatch(JSON.stringify(alternate.scene), /ApiKey|sample-key|speaker/);
  const { Config } = buildStartRequest(alternate, config, { enabled: false });
  assert.equal(Config.ManagedAgentConfig, undefined);
  assert.equal(Config.AvatarConfig.ProviderParams.ApiKey, "sample-key");
  assert.deepEqual(Config.TTSConfig, voice.TTSConfig);
});

test("an empty first page is valid but malformed file lists fail", async () => {
  const { listOutputs } = require("./managedAgent");
  const binding = { id: "sesn-test", key: "key" };
  assert.deepEqual(await listOutputs(binding, async () => null), []);
  await assert.rejects(listOutputs(binding, async () => ({})), /文件列表无效/);
  await assert.rejects(listOutputs(binding, async (path) =>
    path.includes("after=") ? null : { data: [], has_more: true, last_id: "next" }
  ), /文件列表无效/);
});

test("task files expose links only for available results", async () => {
  const { listOutputs } = require("./managedAgent");
  const url = "https://example.org/report";
  const files = await listOutputs({ id: "sesn-test", key: "key" }, async () => ({
    data: [
      { status: "active", expire_at: 1 },
      { status: "expired" },
      { status: "processing" },
      { status: "failed" },
      { status: "active", expire_at: -1 },
    ].map((file) => ({ ...file, download_url: url })),
  }));
  assert.deepEqual(files.map((file) => file.status), ["expired", "expired", "processing", "failed", "active"]);
  assert.deepEqual(files.filter((file) => file.url).map((file) => file.url), [url]);
});
