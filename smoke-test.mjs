// 本地冒烟测试：模拟浏览器环境，验证 static 演示后端各工具可用
const store = new Map();
globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const path = process.argv[2] || "./docs/local-ctx.js";
await import(path);

const wb = window.__SMART_PAGE__.workbench;
const call = (n, a) =>
  wb.callTool(n, a || {}).then((r) => {
    if (r.isError) throw new Error(n + " -> " + r.content[0].text);
    return r.structuredContent;
  });
const log = (label, v) => console.log(label, JSON.stringify(v).slice(0, 320));
const RAW = "我们是一个服饰品牌的电商团队，现在新品上架要人工整理卖点、写文案、找图，一次要两天，希望做一个新品上架助手，支持卖点提炼、文案生成、图片建议、上架检查，目标用户是商品运营和内容编辑，本期不做审批流。";

const a = await call("analyze_requirement", { text: RAW });
log("analyze:", { title: a.draft.title, goal: a.draft.goal, users: a.draft.users, scope: a.draft.scope });

const prd = await call("generate_prd", Object.assign({ rawInput: RAW, docId: "" }, a.draft, { scope: a.draft.scope }));
log("prd:", { docId: prd.docId, title: prd.title, len: (prd.markdown || "").length, ver: prd.version });

const proto = await call("generate_prototype", { name: a.draft.title, modules: a.draft.scope, style: "light" });
log("proto:", { id: proto.id, name: proto.name, ver: proto.version, htmlLen: (proto.html || "").length });

await call("save_message", { sessionId: "s1", sessionTitle: "测试会话", role: "user", content: "你好" });
await call("save_message", { sessionId: "s1", sessionTitle: "测试会话", role: "assistant", content: "已记录" });
log("sessions:", (await call("list_sessions")).items);
log("messages:", (await call("list_messages", { sessionId: "s1" })).items.map((m) => m.role + ":" + m.content));
log("docs:", (await call("list_docs")).items.map((d) => d.title + "|" + d.id + "|" + d.updatedAt));
log("doc detail:", ((await call("get_doc", { id: prd.docId })).doc || {}).title || "miss");
log("protos:", (await call("list_prototypes")).items.map((p) => p.name + " v" + p.ver + "|" + p.createdAt));
log("proto detail:", ((await call("get_prototype", { id: proto.id })).proto || {}).name || "miss");

const mats = await call("generate_materials", {
  sourceText: RAW,
  sourceType: "text",
  kinds: ["manual", "features", "whitepaper"],
  name: a.draft.title,
  modules: a.draft.scope,
});
log("materials:", (mats.items || []).map((m) => m.kind + ":" + (m.markdown || "").length), );
const mats2 = await call("generate_materials", { sourceText: "", requirement: "给新员工做一份权限配置使用手册，希望讲清楚申请、审批和回收流程，目标用户是研发同事。", sourceType: "text", sourceTypes: ["url", "file"], kinds: ["manual"] });
log("materials(requirement-only):", { n: (mats2.items || []).length, title: mats2.title, source: mats2.source });
log("mat list:", (await call("list_materials")).items.map((m) => m.kind + "|" + m.name + "|" + m.createdAt));
const first = ((await call("list_materials")).items[0] || {}).id;
log("mat detail:", (((await call("get_material", { id: first })).material) || {}).name || "miss");

const news = await call("fetch_news", { query: "AI", limit: 6 });
log("news:", { total: news.total, sources: news.sources, first: (news.items[0] || {}).title });
console.log("ALL PASS");
