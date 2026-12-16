// PM 产品工作台 · 私有后端
// 只做业务逻辑：资讯抓取、需求分析、文档生成、会话记录、原型生成

const DOCS_DB = "vQBLZ88tJxUfWpXaYdd3cX";
const CHATS_DB = "kBUj41w4QPzDw2JJlCIgD6";
const PROTOS_DB = "Tq3fMKQCYafotpFNVyr2a6";
const MATERIALS_DB = "LTkElF3zZDdGkt8XQL4rCX";

const UA = "pm-workbench/1.0";

function nowIso() {
  return new Date().toISOString();
}

function clamp(n, lo, hi) {
  const v = Number(n);
  if (!isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

function safeText(v, max) {
  return String(v == null ? "" : v).slice(0, max || 6000);
}

function decodeEntities(s) {
  return String(s || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#8217;/g, "'")
    .replace(/&#8216;/g, "'")
    .replace(/&#8220;/g, '"')
    .replace(/&#8221;/g, '"')
    .replace(/&#8211;/g, "-")
    .replace(/&#\d+;/g, "");
}

function stripHtml(s) {
  return decodeEntities(
    String(s || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

function escHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function rowFields(row) {
  const out = {};
  if (!row || typeof row !== "object") return out;
  if (row.fields && typeof row.fields === "object") return row.fields;
  Object.keys(row).forEach(function (k) {
    if (k === "_id" || k === "record_id" || k === "recordId" || k === "id") return;
    out[k] = row[k];
  });
  return out;
}

function rowId(row) {
  if (!row) return "";
  return row._id || row.record_id || row.recordId || row.id || "";
}

function txt(v) {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(txt).join("、");
  if (typeof v === "object") {
    if (v.text != null) return String(v.text);
    if (v.name != null) return String(v.name);
  }
  return String(v);
}

function dateText(v) {
  const t = txt(v);
  if (!t) return "";
  let ms;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(t)) ms = Date.parse(t.replace(" ", "T") + "Z");
  else ms = Date.parse(t);
  if (!isFinite(ms)) return t;
  const d = new Date(ms + 8 * 3600 * 1000);
  const pad = function (n) { return n < 10 ? "0" + n : String(n); };
  return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()) + " " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
}

async function queryAll(ctx, databaseId, filter, sorts, maxPages) {
  const rows = [];
  let cursor = null;
  const pages = maxPages || 5;
  for (let p = 0; p < pages; p++) {
    const args = { databaseId: databaseId, pageSize: 200 };
    if (filter) args.filter = filter;
    if (sorts) args.sorts = sorts;
    if (cursor) args.startCursor = cursor;
    const res = await ctx.db.query(args);
    const list = (res && res.results) || [];
    for (let i = 0; i < list.length; i++) rows.push(list[i]);
    if (!res || !res.hasMore || !res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return rows;
}

/* ---------------------------------- 资讯 ---------------------------------- */

function normalizeTitleKey(t) {
  return String(t || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "");
}

function newsItem(o) {
  return {
    title: safeText(o.title, 200),
    url: /^https?:\/\//.test(o.url || "") ? o.url : "",
    source: o.source || "Web",
    points: o.points || 0,
    comments: o.comments || 0,
    publishedAt: o.publishedAt || nowIso(),
    summary: safeText(o.summary, 260),
  };
}

export async function fetch_news(input, ctx) {
  const query = safeText(input && input.query, 40).trim() || "AI";
  const limit = clamp(input && input.limit, 3, 30);
  const minPoints = clamp(input && input.minPoints, 0, 500);

  function get(url) {
    return ctx.http.request({
      method: "GET",
      url: url,
      headers: { accept: "application/json", "user-agent": UA },
    });
  }

  const results = await Promise.all([
    get("https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=25&query=" + encodeURIComponent(query)).catch(function () { return null; }),
    get("https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=25&query=" + encodeURIComponent(query)).catch(function () { return null; }),
    get("https://techcrunch.com/wp-json/wp/v2/posts?per_page=8&search=" + encodeURIComponent(query)).catch(function () { return null; }),
  ]);

  const items = [];
  const sources = [];

  const hot = results[0];
  const fresh = results[1];
  let hnCount = 0;
  [hot, fresh].forEach(function (res) {
    if (!res || res.status !== 200) return;
    let data = null;
    try { data = JSON.parse(res.body); } catch (e) { return; }
    const hits = (data && data.hits) || [];
    hits.forEach(function (h) {
      const url = h.url || ("https://news.ycombinator.com/item?id=" + h.objectID);
      items.push(newsItem({
        title: h.title,
        url: url,
        source: "Hacker News",
        points: h.points || 0,
        comments: h.num_comments || 0,
        publishedAt: h.created_at,
        summary: stripHtml(h.story_text || ""),
      }));
      hnCount++;
    });
  });
  if (hnCount) sources.push({ name: "Hacker News", count: hnCount });

  const tc = results[2];
  let tcCount = 0;
  if (tc && tc.status === 200) {
    let posts = null;
    try { posts = JSON.parse(tc.body); } catch (e) { posts = null; }
    if (Array.isArray(posts)) {
      posts.forEach(function (p) {
        items.push(newsItem({
          title: stripHtml((p.title && p.title.rendered) || ""),
          url: (p.link || "").replace(/\\\//g, "/"),
          source: "TechCrunch",
          points: 0,
          comments: 0,
          publishedAt: p.date_gmt ? p.date_gmt + "Z" : nowIso(),
          summary: stripHtml((p.excerpt && p.excerpt.rendered) || ""),
        }));
        tcCount++;
      });
    }
  }
  if (tcCount) sources.push({ name: "TechCrunch", count: tcCount });

  const seen = {};
  const merged = [];
  items.forEach(function (it) {
    if (!it.title) return;
    const key = normalizeTitleKey(it.title);
    if (!key || seen[key]) return;
    if (it.points < minPoints) return;
    seen[key] = 1;
    merged.push(it);
  });

  const now = Date.now();
  function heatScore(it) {
    const t = Date.parse(it.publishedAt) || 0;
    const hours = t ? Math.max(0, (now - t) / 3600000) : 9999;
    const recency = hours < 6 ? 6 : hours < 24 ? 5 : hours < 72 ? 3.5 : hours < 168 ? 2 : hours < 720 ? 0.5 : -4;
    const heat = Math.log2(2 + (it.points || 0)) * 0.9;
    return heat + recency;
  }
  merged.sort(function (a, b) { return heatScore(b) - heatScore(a); });

  const bySource = {};
  merged.forEach(function (it) {
    if (!bySource[it.source]) bySource[it.source] = [];
    bySource[it.source].push(it);
  });
  const srcOrder = Object.keys(bySource).sort(function (a, b) { return bySource[b].length - bySource[a].length; });
  const picked = [];
  let cursor = 0;
  while (picked.length < limit) {
    let added = false;
    for (let i = 0; i < srcOrder.length; i++) {
      const bucket = bySource[srcOrder[i]];
      if (bucket[cursor]) {
        picked.push(bucket[cursor]);
        added = true;
        if (picked.length >= limit) break;
      }
    }
    if (!added) break;
    cursor++;
  }

  return {
    query: query,
    fetchedAt: nowIso(),
    sources: sources,
    total: merged.length,
    items: picked,
  };
}

/* -------------------------------- 需求分析 -------------------------------- */

const RE = {
  pain: /痛点|问题|现状|目前|手工|人工|效率低|耗时长|容易出错|不一致|沟通成本|重复|繁琐|困难|无法|缺失|滞后|对不上|漏|散在|分散|割裂|不统一|看不到|说不清/,
  goal: /希望|目标|旨在|需要实现|提升|提高|降低|减少|打通|支撑|沉淀|让.*更|实现/,
  func: /支持|可以|能够|需要|提供|实现|新增|增加|上传|导入|导出|搜索|筛选|提醒|通知|审批|统计|生成|管理|查看|配置|同步|分页|权限|关联|标记|汇总|分配|跟进/,
  role: /用户|客户|运营|管理员|销售|产品经理|设计师|研发|财务|实习生|商家|员工|市场|客服|老板|主管|审核/,
  risk: /风险|依赖|限制|合规|安全|性能|预算|周期|上线|排期|不确定|待定|外部/,
  nonGoal: /不做|暂不|本期不|后续再|非目标|不在范围/,
};

function splitClauses(text) {
  return String(text || "")
    .replace(/\r/g, "")
    .replace(/[。！？；]/g, function (m) { return m + "\n"; })
    .split("\n")
    .map(function (s) {
      return s
        .replace(/^[\s>*\-•·]+/, "")
        .replace(/^\d+[.、)）]\s*/, "")
        .replace(/[，,、]\s*$/, "")
        .trim();
    })
    .filter(function (s) { return s.length >= 3; });
}

function cleanModuleName(s) {
  return String(s || "")
    .replace(/^(关于|针对|有关|希望|需要|现在|目前)/, "")
    .replace(/^(做|搭建|建立|搞|上|加|新增|增加|实现|提供|优化|改造|升级)/, "")
    .replace(/^(一个|个)/, "")
    .replace(/(的)?(功能|能力|模块|页面|部分|需求|内容|相关)$/g, "")
    .replace(/[“”"'《》()（）]/g, "")
    .trim()
    .slice(0, 12);
}

function uniq(list) {
  const out = [];
  list.forEach(function (x) {
    const v = String(x || "").trim();
    if (!v) return;
    for (let i = 0; i < out.length; i++) {
      if (out[i] === v || out[i].indexOf(v) >= 0 || v.indexOf(out[i]) >= 0) return;
    }
    out.push(v);
  });
  return out;
}

function defaultModules(text) {
  const t = String(text || "");
  if (/小程序|App|移动端|手机|H5/i.test(t)) return ["首页", "搜索与筛选", "详情", "我的"];
  if (/落地页|官网|介绍页|推广/.test(t)) return ["首屏价值主张", "核心卖点", "客户案例", "转化入口"];
  if (/看板|数据|报表|分析|大盘/.test(t)) return ["数据概览", "趋势分析", "明细列表", "导出报表"];
  return ["概览", "列表管理", "详情", "配置"];
}

function extractModules(clauses) {
  const found = [];
  const pattern = /(?:支持|新增|增加|实现|提供|可以|能够|需要|希望)([^，,。；;：:\s、]{2,12})/g;
  const listPattern = /(?:支持|包括|覆盖|包含|具备)([^。；;]+)/;
  const stopSeg = /可查|可看|可视|可编辑|可用|能看|要用|最好|也要|还要/;
  clauses.forEach(function (s) {
    const head = s.match(/^(.{2,14})[：:]/);
    if (head && RE.func.test(s) && !/纪要|会议|记录|备忘|日期|时间|背景|目标/.test(head[1])) found.push(cleanModuleName(head[1]));
    const lp = s.match(listPattern);
    if (lp) {
      lp[1].split(/[、,，]/).forEach(function (seg) {
        const t = seg.trim().replace(/[。；;]/g, "");
        if (t.length >= 2 && t.length <= 10 && !stopSeg.test(t)) found.push(cleanModuleName(t));
      });
    }
    let m;
    pattern.lastIndex = 0;
    while ((m = pattern.exec(s)) !== null) {
      const name = cleanModuleName(m[1]);
      if (name.length >= 2 && !stopSeg.test(name)) found.push(name);
    }
    const bullet = s.match(/^([\u4e00-\u9fa5A-Za-z]{2,10})(?:页|模块|管理|列表|看板)$/);
    if (bullet) found.push(cleanModuleName(bullet[0]));
  });
  return uniq(found).slice(0, 6);
}

const TITLE_STOP = /^(导致|因为|所以|然后|如果|但是|并且|而且|还有|就是|已经|目前|现在|希望|需要|觉得|感觉|这个|那个|一个|我们|他们|经常|容易|可以|支持|包括|其中|主要|同时)/;

function titleNoun(raw) {
  const squashed = String(raw || "").replace(/(希望|想要|想|打算|需要|要)(做|搭|建|搞|上|新增|上线|开发|实现)?(一个|个)?/g, "");
  const re = /([\u4e00-\u9fa5]{2,6})(中心|系统|平台|工作台|看板|助手|工具|台账|管理|流程|手册|指南)/g;
  const cands = [];
  let m;
  while ((m = re.exec(squashed)) !== null) {
    const head = cleanModuleName(m[1]).replace(TITLE_STOP, "").replace(TITLE_STOP, "");
    if (head.length < 2) continue;
    let weight = 1;
    if (/中心|系统|平台|工作台|看板|助手/.test(m[2])) weight = 3;
    else if (/台账|工具|手册|指南/.test(m[2])) weight = 2;
    cands.push({ text: head + m[2], weight: weight, at: m.index });
  }
  if (!cands.length) return "";
  cands.sort(function (a, b) { return b.weight - a.weight || a.at - b.at; });
  return cands[0].text;
}

function guessTitle(text, clauses) {
  const raw = String(text || "");
  const firstLine = raw.split("\n").map(function (s) { return s.trim(); }).filter(Boolean)[0] || "";
  const isNotes = /纪要|会议|记录|备忘|notes?/i.test(firstLine);
  if (!isNotes && firstLine.length >= 4 && firstLine.length <= 24 && !/[，,。；;：:]/.test(firstLine)) {
    return firstLine.replace(/^[#\s]*/, "");
  }
  const titled = firstLine.match(/^(.{2,16})[：:]/);
  if (!isNotes && titled) return titled[1];
  const byNoun = titleNoun(raw);
  if (byNoun) return byNoun;
  for (let i = 0; i < clauses.length; i++) {
    if (RE.func.test(clauses[i])) {
      const n = cleanModuleName(clauses[i].slice(0, 16));
      if (n.length >= 3) return n + " 需求";
    }
  }
  const d = new Date();
  return "未命名需求 " + (d.getMonth() + 1) + "/" + d.getDate();
}

function trimPrefix(s) {
  return String(s || "").replace(/^[^：:，,。]{2,12}[：:]\s*/, "");
}

function guessGoal(clauses) {
  for (let i = 0; i < clauses.length; i++) {
    if (/目标|希望|旨在|为了|以便|让.*更|提升|降低|减少|打通/.test(clauses[i])) {
      return trimPrefix(clauses[i]).replace(/^(需求)?目标[是为：:\s]*/, "").slice(0, 80);
    }
  }
  if (clauses.length) return trimPrefix(clauses[0]).slice(0, 80);
  return "待补充：用一句话说明这个需求要解决的核心问题";
}

function guessUsers(text) {
  const dict = /(产品经理|项目经理|设计师|研发|运营|管理员|销售|财务|客服|法务|采购|人事|主管|审核人|审批人|商家|员工|实习生|团队负责人|业务方)/g;
  const raw = String(text || "");
  const set = [];
  let m;
  while ((m = dict.exec(raw)) !== null) set.push(m[1]);
  if (!set.length) return "内部员工（待确认具体角色）";
  return uniq(set).slice(0, 4).join("、");
}

export async function analyze_requirement(input) {
  const text = safeText(input && input.text, 8000);
  const clauses = splitClauses(text);
  const background = clauses.filter(function (s) { return RE.pain.test(s) && s.length >= 6; }).slice(0, 4);
  const goals = clauses.filter(function (s) { return RE.goal.test(s) && !RE.pain.test(s); }).slice(0, 3);
  const title = guessTitle(text, clauses);
  const scope = extractModules(clauses).filter(function (m) { return title.indexOf(m) < 0 && m.indexOf(title) < 0; });
  const nonGoals = clauses.filter(function (s) { return RE.nonGoal.test(s); }).map(function (s) { return s.slice(0, 40); }).slice(0, 3);
  const risks = clauses.filter(function (s) { return RE.risk.test(s); }).map(function (s) { return s.slice(0, 40); }).slice(0, 3);

  return {
    draft: {
      title: title,
      goal: cleanGoalText(guessGoal(clauses)) || title + "的日常流程",
    purpose: "把" + scope.slice(0, 3).join("、") + "收进「" + title + "」一个入口，做完有记录、事后能追溯",
      users: guessUsers(text),
      scope: scope.length ? scope : defaultModules(text),
      nonGoals: nonGoals,
      priority: /紧急|最高|P0|本周|必须/.test(text) ? "P0" : "P1",
      background: background.length ? background : (goals.length ? goals : []),
      risks: risks,
      rawInput: text.slice(0, 4000),
      clauses: clauses.length,
    },
  };
}

/* -------------------------------- 文档生成 -------------------------------- */

function buildPrd(c) {
  const day = dateText(nowIso());
  const modules = c.scope && c.scope.length ? c.scope : ["核心功能"];
  const background = c.background && c.background.length
    ? c.background
    : ["当前流程缺少统一承载工具，信息分散在聊天、表格与个人经验中，导致协同成本高。"];
  const nonGoals = c.nonGoals && c.nonGoals.length ? c.nonGoals : ["历史数据迁移", "与外部系统的深度对接（二期评估）"];
  const risks = c.risks && c.risks.length ? c.risks : ["需求细节仍需与业务方对齐，指标基线未采集"];
  const users = c.users || "内部员工";

  const lines = [];
  lines.push("# " + c.title);
  lines.push("");
  lines.push("| 项目 | 内容 |");
  lines.push("| --- | --- |");
  lines.push("| 文档版本 | v1.0 |");
  lines.push("| 需求优先级 | " + (c.priority || "P1") + " |");
  lines.push("| 目标用户 | " + users + " |");
  lines.push("| 更新时间 | " + day + " |");
  lines.push("| 当前状态 | 已确认，待评审 |");
  lines.push("");
  lines.push("## 一、需求背景");
  lines.push("");
  background.forEach(function (b) { lines.push("- " + b.replace(/[。；]$/, "") + "。"); });
  lines.push("");
  lines.push("## 二、需求目标");
  lines.push("");
  lines.push("**一句话目标**：" + c.goal);
  lines.push("");
  lines.push("| 目标 | 衡量指标 | 目标值 | 统计口径 |");
  lines.push("| --- | --- | --- | --- |");
  lines.push("| 提效 | 单次任务平均耗时 | 下降 30%（待基线确认） | 从发起到完成的时长中位数 |");
  lines.push("| 规范 | 关键信息完整率 | ≥ 95% | 必填字段填写完整的记录占比 |");
  lines.push("| 可控 | 需求按期交付率 | ≥ 80% | 按里程碑完成的模块占比 |");
  lines.push("");
  lines.push("## 三、目标用户与场景");
  lines.push("");
  lines.push("| 角色 | 典型场景 | 核心诉求 | 现状痛点 |");
  lines.push("| --- | --- | --- | --- |");
  lines.push("| " + users.split("、")[0] + " | 日常在系统内完成主要工作流 | 少跳转、少手工搬运 | 信息分散，重复录入 |");
  lines.push("| 团队负责人 | 查看整体进展与异常 | 一屏看清状态 | 需要人工汇总 |");
  lines.push("");
  lines.push("## 四、功能需求");
  lines.push("");
  modules.forEach(function (m, i) {
    const p = i === 0 ? "P0" : i === 1 ? "P0" : "P1";
    lines.push("### 4." + (i + 1) + " " + m + "（" + p + "）");
    lines.push("");
    lines.push("**功能描述**：围绕「" + m + "」提供完整可用闭环，覆盖查看、操作与结果反馈。");
    lines.push("");
    lines.push("**主流程**：");
    lines.push("1. 用户进入「" + m + "」，系统加载并展示当前数据与状态。");
    lines.push("2. 用户完成关键操作（查询 / 新建 / 编辑 / 提交）。");
    lines.push("3. 系统校验后写入，并给出明确的结果反馈与后续入口。");
    lines.push("");
    lines.push("**业务规则**：");
    lines.push("- 数据范围按用户角色过滤，越权数据不可见。");
    lines.push("- 关键字段必填并做格式校验，失败时就地提示原因。");
    lines.push("- 所有变更留痕，可追溯到操作人与时间。");
    lines.push("");
    lines.push("**验收标准**：");
    lines.push("- [ ] 正常路径：作为" + users.split("、")[0] + "，可完成「" + m + "」的核心操作，结果即时可见。");
    lines.push("- [ ] 异常路径：数据为空或接口失败时，展示空状态与重试入口，不出现白屏。");
    lines.push("- [ ] 权限路径：无权限角色访问时被拦截并提示，不泄露数据。");
    lines.push("");
  });
  lines.push("## 五、非功能需求");
  lines.push("");
  lines.push("- **性能**：首屏加载 ≤ 2s，列表操作响应 ≤ 500ms。");
  lines.push("- **兼容**：桌面端主流程可用，移动端关键页面可读可操作。");
  lines.push("- **安全**：按角色控制读写权限，敏感操作二次确认。");
  lines.push("- **可用性**：关键操作具备撤销或确认机制，避免误操作。");
  lines.push("");
  lines.push("## 六、范围与非目标");
  lines.push("");
  lines.push("**本期范围**：" + modules.join("、") + "。");
  lines.push("");
  lines.push("**非目标**：");
  nonGoals.forEach(function (n) { lines.push("- " + n); });
  lines.push("");
  lines.push("## 七、依赖与风险");
  lines.push("");
  risks.forEach(function (r) { lines.push("- " + r + "：需要在评审前与相关方对齐，明确责任人与时间点。"); });
  lines.push("- 数据口径未统一：先用临时规则上线，二期再治理。");
  lines.push("");
  lines.push("## 八、里程碑");
  lines.push("");
  lines.push("| 阶段 | 交付物 | 时间 |");
  lines.push("| --- | --- | --- |");
  lines.push("| 需求评审 | 本文档 + 原型 | 本周 |");
  lines.push("| 设计 | 交互稿 + 视觉稿 | 评审后 3 个工作日 |");
  lines.push("| 开发 | 可测试包 | 设计确认后 5 个工作日 |");
  lines.push("| 验收上线 | 灰度 → 全量 | 下周 |");
  lines.push("");
  lines.push("## 九、待确认问题");
  lines.push("");
  lines.push("1. 「" + modules[0] + "」的角色与权限边界如何划分？");
  lines.push("2. 目标指标的基线数据从哪个系统取？");
  lines.push("3. 是否需要与现有系统打通，对接方式与时间？");
  lines.push("");
  return lines.join("\n");
}

export async function generate_prd(input, ctx) {
  const scope = Array.isArray(input && input.scope) ? input.scope.map(function (s) { return safeText(s, 20); }).filter(Boolean).slice(0, 8) : [];
  const c = {
    title: safeText(input && input.title, 60) || "未命名需求",
    goal: safeText(input && input.goal, 200) || "待补充",
    users: safeText(input && input.users, 80) || "内部员工",
    scope: scope.length ? scope : defaultModules(safeText(input && input.rawInput, 4000)),
    nonGoals: Array.isArray(input && input.nonGoals) ? input.nonGoals.map(function (s) { return safeText(s, 40); }).filter(Boolean).slice(0, 6) : [],
    priority: safeText(input && input.priority, 6) || "P1",
    background: Array.isArray(input && input.background) ? input.background.map(function (s) { return safeText(s, 120); }).filter(Boolean).slice(0, 5) : [],
    risks: Array.isArray(input && input.risks) ? input.risks.map(function (s) { return safeText(s, 120); }).filter(Boolean).slice(0, 5) : [],
  };
  const markdown = buildPrd(c);
  const rawInput = safeText(input && input.rawInput, 4000);
  const properties = {
    "标题": { text: c.title },
    "状态": { select: "已生成" },
    "一句话目标": { text: c.goal },
    "目标用户": { text: c.users },
    "模块清单": { text: c.scope.join("|") },
    "确认摘要": { text: JSON.stringify(c) },
    "原始输入": { text: rawInput },
    "文档内容": { text: markdown },
    "更新时间": { date: nowIso() },
  };

  let docId = safeText(input && input.docId, 40);
  if (docId) {
    await ctx.db.updateRecord({ databaseId: DOCS_DB, recordId: docId, properties: properties });
  } else {
    const res = await ctx.db.addRecord({ databaseId: DOCS_DB, properties: properties });
    docId = rowId(res) || (res && res.id) || "";
  }

  return { docId: docId, title: c.title, markdown: markdown, modules: c.scope, updatedAt: nowIso() };
}

export async function list_docs(input, ctx) {
  const rows = await queryAll(ctx, DOCS_DB, null, [{ property: "更新时间", direction: "descending" }], 2);
  return {
    items: rows.map(function (r) {
      const f = rowFields(r);
      return {
        id: rowId(r),
        title: txt(f["标题"]),
        status: txt(f["状态"]),
        goal: txt(f["一句话目标"]),
        modules: txt(f["模块清单"]),
        updatedAt: dateText(f["更新时间"]),
      };
    }),
  };
}

export async function get_doc(input, ctx) {
  const id = safeText(input && input.id, 40);
  if (!id) return { doc: null };
  const res = await ctx.db.getRecord({ databaseId: DOCS_DB, recordId: id });
  const row = (res && res.result !== undefined) ? res.result : res;
  const f = rowFields(row);
  if (!f || !txt(f["标题"])) return { doc: null };
  let summary = {};
  try { summary = JSON.parse(txt(f["确认摘要"]) || "{}"); } catch (e) { summary = {}; }
  return {
    doc: {
      id: rowId(row) || id,
      title: txt(f["标题"]),
      status: txt(f["状态"]),
      goal: txt(f["一句话目标"]),
      users: txt(f["目标用户"]),
      modules: txt(f["模块清单"]).split("|").filter(Boolean),
      updatedAt: dateText(f["更新时间"]),
      markdown: txt(f["文档内容"]),
      summary: summary,
    },
  };
}

/* -------------------------------- 会话记录 -------------------------------- */

export async function save_message(input, ctx) {
  const sessionId = safeText(input && input.sessionId, 40) || "default";
  const role = input && input.role === "assistant" ? "助手" : "用户";
  const content = safeText(input && input.content, 6000);
  if (!content) return { id: "" };
  const res = await ctx.db.addRecord({
    databaseId: CHATS_DB,
    properties: {
      "会话ID": { text: sessionId },
      "会话标题": { text: safeText(input && input.sessionTitle, 60) || "未命名会话" },
      "角色": { select: role },
      "内容": { text: content },
      "时间": { date: nowIso() },
    },
  });
  return { id: rowId(res) || (res && res.id) || "" };
}

export async function list_messages(input, ctx) {
  const sessionId = safeText(input && input.sessionId, 40);
  if (!sessionId) return { items: [] };
  const rows = await queryAll(
    ctx,
    CHATS_DB,
    { property: { property: "会话ID", text: { equals: sessionId } } },
    [{ property: "时间", direction: "ascending" }],
    2
  );
  return {
    items: rows.map(function (r) {
      const f = rowFields(r);
      return { id: rowId(r), role: txt(f["角色"]), content: txt(f["内容"]), at: dateText(f["时间"]) };
    }),
  };
}

export async function list_sessions(input, ctx) {
  const rows = await queryAll(ctx, CHATS_DB, null, [{ property: "时间", direction: "descending" }], 3);
  const map = {};
  const order = [];
  rows.forEach(function (r) {
    const f = rowFields(r);
    const sid = txt(f["会话ID"]);
    if (!sid) return;
    if (!map[sid]) {
      map[sid] = { sessionId: sid, title: txt(f["会话标题"]) || "未命名会话", lastAt: dateText(f["时间"]), count: 0 };
      order.push(sid);
    }
    map[sid].count += 1;
  });
  return { items: order.map(function (sid) { return map[sid]; }) };
}

/* -------------------------------- 原型生成 -------------------------------- */

const THEMES = {
  light: {
    bg: "#f4f6fa", panel: "#ffffff", side: "#ffffff", ink: "#101828", sub: "#667085",
    line: "#e6e9f0", brand: "#4f46e5", brandSoft: "#eef0ff", accent: "#0ea5e9",
  },
  pro: {
    bg: "#0e1220", panel: "#161b2e", side: "#12172a", ink: "#eef2ff", sub: "#8f9ab8",
    line: "#242c47", brand: "#7c9dff", brandSoft: "#1e2745", accent: "#38bdf8",
  },
  warm: {
    bg: "#fdf7f2", panel: "#ffffff", side: "#fffaf6", ink: "#2a1e17", sub: "#8a7568",
    line: "#f0e2d6", brand: "#e0592b", brandSoft: "#fdeee6", accent: "#f59e0b",
  },
};

function classifyModule(name) {
  const s = String(name);
  if (/看板|概览|仪表|统计|分析|报表|大盘|首页|dashboard/i.test(s)) return "dashboard";
  if (/新建|创建|添加|录入|提交|发布|上传|表单|发起|申请|申请单|提报/.test(s)) return "form";
  if (/详情|详述|信息页/.test(s)) return "detail";
  if (/设置|配置|权限|账号|系统/.test(s)) return "settings";
  if (/列表|管理|订单|客户|商品|用户|任务|内容|审核|工单|记录|分组|待办|审批|项目|跟进|日程|消息|中心/.test(s)) return "list";
  return "cards";
}

function entityOf(name) {
  return String(name).replace(/(管理|列表|查询|模块|页面|页|中心)$/g, "") || "记录";
}

function protoListPage(mod) {
  const ent = entityOf(mod);
  const rows = [
    ["PRD-2401", "新版首页信息架构调整", "进行中", "李明", "今天 09:24"],
    ["PRD-2402", "订单批量导出能力", "待评审", "王倩", "今天 11:10"],
    ["PRD-2403", "客户标签体系升级", "已完成", "陈昊", "昨天 16:45"],
    ["PRD-2404", "移动端登录体验优化", "阻塞", "周然", "昨天 10:02"],
    ["PRD-2405", "数据看板指标对齐", "进行中", "李明", "前天 15:30"],
  ];
  const tagStyle = function (s) {
    if (s === "已完成") return "ok";
    if (s === "阻塞") return "danger";
    if (s === "待评审") return "warn";
    return "info";
  };
  const trs = rows.map(function (r) {
    return "<tr><td><b>" + escHtml(r[0]) + "</b></td><td>" + escHtml(r[1]) + "</td>" +
      '<td><span class="tag ' + tagStyle(r[2]) + '">' + escHtml(r[2]) + "</span></td>" +
      "<td><span class=\"avatar sm\">" + escHtml(r[3].slice(0, 1)) + "</span>" + escHtml(r[3]) + "</td>" +
      "<td class=\"sub\">" + escHtml(r[4]) + "</td>" +
      '<td class="right"><a class="link" href="#">查看</a></td></tr>';
  }).join("");

  return '<div class="page-head"><div><h1>' + escHtml(ent) + "管理</h1><p class=\"sub\">共 128 条" + escHtml(ent) + "，本周新增 9 条</p></div>" +
    '<div class="head-actions"><button class="btn ghost">导出</button><button class="btn primary">+ 新建' + escHtml(ent) + "</button></div></div>" +
    '<div class="toolbar"><input class="input" placeholder="搜索' + escHtml(ent) + '名称 / 编号" />' +
    '<select class="input"><option>全部状态</option><option>进行中</option><option>已完成</option></select>' +
    '<select class="input"><option>全部负责人</option><option>李明</option><option>王倩</option></select>' +
    '<span class="grow"></span><span class="sub">已筛选 5 / 128</span></div>' +
    '<div class="card table-card"><table><thead><tr><th>编号</th><th>名称</th><th>状态</th><th>负责人</th><th>更新时间</th><th class="right">操作</th></tr></thead><tbody>' + trs + "</tbody></table>" +
    '<div class="pager"><span class="sub">第 1 / 26 页</span><span class="grow"></span><button class="btn ghost sm">上一页</button><button class="btn ghost sm">下一页</button></div></div>';
}

function protoDashboardPage(mod) {
  const kpis = [
    ["本周新增", "128", "+12.4%"],
    ["进行中", "36", "+3"],
    ["按期完成率", "82%", "+5.1%"],
    ["阻塞事项", "4", "-2"],
  ].map(function (k) {
    return '<div class="kpi"><span class="sub">' + escHtml(k[0]) + "</span><strong>" + escHtml(k[1]) + '</strong><em>' + escHtml(k[2]) + "</em></div>";
  }).join("");
  const bars = [42, 58, 36, 74, 62, 88, 70];
  const barHtml = bars.map(function (v, i) {
    return '<div class="bar" style="height:' + v + '%"><span>周' + "一二三四五六日"[i] + "</span></div>";
  }).join("");
  return '<div class="page-head"><div><h1>' + escHtml(mod) + '</h1><p class="sub">数据更新于 3 分钟前 · 口径：按自然周统计</p></div>' +
    '<div class="head-actions"><button class="btn ghost">切换周期</button><button class="btn primary">导出报表</button></div></div>' +
    '<div class="kpis">' + kpis + "</div>" +
    '<div class="cols"><div class="card"><div class="card-head"><b>近 7 天趋势</b><span class="sub">单位：条</span></div><div class="chart">' + barHtml + "</div></div>" +
    '<div class="card"><div class="card-head"><b>动态</b><span class="sub">最近 5 条</span></div><ul class="feed">' +
    "<li><b>李明</b> 提交了《新版首页信息架构》<span class=\"sub\">09:24</span></li>" +
    "<li><b>王倩</b> 完成订单导出联调<span class=\"sub\">11:10</span></li>" +
    "<li><b>陈昊</b> 更新客户标签体系<span class=\"sub\">昨天</span></li>" +
    "<li><b>周然</b> 标记移动端登录阻塞<span class=\"sub\">昨天</span></li>" +
    "<li><b>系统</b> 同步 36 条外部数据<span class=\"sub\">前天</span></li></ul></div></div>";
}

function protoFormPage(mod) {
  const ent = entityOf(mod);
  return '<div class="page-head"><div><h1>新建' + escHtml(ent) + '</h1><p class="sub">带 * 为必填项，提交后可继续编辑</p></div></div>' +
    '<div class="card form-card"><div class="grid2">' +
    '<label class="field"><span>名称 *</span><input class="input" placeholder="请输入' + escHtml(ent) + '名称" /></label>' +
    '<label class="field"><span>类型 *</span><select class="input"><option>请选择</option><option>常规</option><option>重点</option></select></label>' +
    '<label class="field"><span>负责人</span><input class="input" placeholder="选择负责人" /></label>' +
    '<label class="field"><span>期限</span><input class="input" type="date" /></label>' +
    '<label class="field span2"><span>描述</span><textarea class="input" rows="4" placeholder="补充背景、目标与验收标准"></textarea></label>' +
    '<label class="field span2"><span>附件</span><div class="dropzone">拖拽文件到此处，或点击上传（支持 PDF / 图片）</div></label>' +
    "</div>" +
    '<div class="form-foot"><button class="btn ghost">取消</button><button class="btn primary">提交</button></div></div>';
}

function protoDetailPage(mod) {
  const ent = entityOf(mod);
  return '<div class="page-head"><div><h1>' + escHtml(ent) + '详情</h1><p class="sub">PRD-2401 · 更新于今天 09:24</p></div>' +
    '<div class="head-actions"><button class="btn ghost">编辑</button><button class="btn primary">提交评审</button></div></div>' +
    '<div class="cols"><div class="card"><div class="card-head"><b>基础信息</b><span class="tag info">进行中</span></div><div class="grid2 pad">' +
    '<div class="kv"><span>负责人</span><b>李明</b></div><div class="kv"><span>优先级</span><b>P0</b></div>' +
    '<div class="kv"><span>创建时间</span><b>2026-12-08</b></div><div class="kv"><span>预计上线</span><b>2026-12-20</b></div>' +
    '<div class="kv span2"><span>描述</span><b>本期聚焦首页信息架构与关键路径收敛，减少跳转层级。</b></div>' +
    '</div></div><div class="card"><div class="card-head"><b>进展</b></div><ul class="feed">' +
    "<li><b>需求评审通过</b><span class=\"sub\">今天 09:24</span></li>" +
    "<li><b>交互稿完成</b><span class=\"sub\">昨天 18:02</span></li>" +
    "<li><b>创建需求</b><span class=\"sub\">12-08</span></li></ul></div></div>";
}

function protoSettingsPage(mod) {
  const items = ["开启消息提醒", "允许成员自助创建", "对外分享需审批", "记录操作日志", "定期发送周报"];
  return '<div class="page-head"><div><h1>' + escHtml(mod) + '</h1><p class="sub">修改后立即生效，仅管理员可操作</p></div></div>' +
    '<div class="card form-card"><div class="switch-list">' + items.map(function (it, i) {
      return '<div class="switch-row"><div><b>' + escHtml(it) + '</b><p class="sub">影响范围：全部成员</p></div><span class="switch ' + (i % 2 === 0 ? "on" : "") + '"></span></div>';
    }).join("") + "</div></div>";
}

function protoCardsPage(mod) {
  const cards = ["快速入口", "最近访问", "常用模板", "团队协作"];
  return '<div class="page-head"><div><h1>' + escHtml(mod) + '</h1><p class="sub">按使用频率排序</p></div><div class="head-actions"><button class="btn primary">新建</button></div></div>' +
    '<div class="cards">' + cards.map(function (c, i) {
      return '<div class="card mini"><span class="tag info">' + (i + 1) + "</span><b>" + escHtml(c) + '</b><p class="sub">点击进入相关流程，支持键盘快捷操作。</p></div>';
    }).join("") + "</div>";
}

function protoPageBody(mod) {
  const type = classifyModule(mod);
  if (type === "dashboard") return protoDashboardPage(mod);
  if (type === "form") return protoFormPage(mod);
  if (type === "detail") return protoDetailPage(mod);
  if (type === "settings") return protoSettingsPage(mod);
  if (type === "list") return protoListPage(mod);
  return protoCardsPage(mod);
}

function buildPrototypeHtml(spec) {
  const theme = THEMES[spec.style] || THEMES.light;
  const modules = spec.modules && spec.modules.length ? spec.modules.slice(0, 8) : ["概览", "列表管理", "详情", "配置"];
  const nav = modules.map(function (m, i) {
    return '<button class="nav-item' + (i === 0 ? " active" : "") + '" data-page="p' + i + '">' +
      '<span class="dot"></span>' + escHtml(m) + "</button>";
  }).join("");
  const pages = modules.map(function (m, i) {
    return '<section class="page' + (i === 0 ? " active" : "") + '" id="p' + i + '">' + protoPageBody(m) + "</section>";
  }).join("");

  const css = [
    "*{box-sizing:border-box}",
    "body{margin:0;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;background:" + theme.bg + ";color:" + theme.ink + "}",
    ".app{display:flex;min-height:100vh}",
    ".side{width:212px;flex:0 0 212px;background:" + theme.side + ";border-right:1px solid " + theme.line + ";padding:18px 14px;display:flex;flex-direction:column;gap:6px}",
    ".brand{display:flex;align-items:center;gap:9px;padding:4px 8px 16px;font-weight:700;font-size:15px}",
    ".brand i{width:26px;height:26px;border-radius:8px;background:linear-gradient(135deg," + theme.brand + "," + theme.accent + ");display:inline-block}",
    ".nav-item{display:flex;align-items:center;gap:9px;width:100%;text-align:left;border:0;background:transparent;color:" + theme.sub + ";padding:9px 10px;border-radius:9px;font-size:13.5px;cursor:pointer}",
    ".nav-item:hover{background:" + theme.brandSoft + ";color:" + theme.brand + "}",
    ".nav-item.active{background:" + theme.brandSoft + ";color:" + theme.brand + ";font-weight:600}",
    ".dot{width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.6}",
    ".main{flex:1;min-width:0;display:flex;flex-direction:column}",
    ".top{display:flex;align-items:center;gap:12px;padding:12px 22px;background:" + theme.panel + ";border-bottom:1px solid " + theme.line + "}",
    ".crumb{font-size:12.5px;color:" + theme.sub + "}",
    ".top .grow{flex:1}",
    ".avatar{width:28px;height:28px;border-radius:50%;background:" + theme.brandSoft + ";color:" + theme.brand + ";display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;margin-right:6px}",
    ".avatar.sm{width:20px;height:20px;font-size:10px}",
    ".wrap{padding:22px;flex:1}",
    ".page{display:none}.page.active{display:block}",
    ".page-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:16px;flex-wrap:wrap}",
    "h1{font-size:19px;margin:0 0 4px}",
    ".sub{color:" + theme.sub + ";font-size:12.5px;margin:0}",
    ".head-actions{display:flex;gap:8px}",
    ".btn{border:1px solid " + theme.line + ";background:" + theme.panel + ";color:" + theme.ink + ";padding:7px 13px;border-radius:8px;font-size:13px;cursor:pointer}",
    ".btn.primary{background:" + theme.brand + ";border-color:" + theme.brand + ";color:#fff}",
    ".btn.sm{padding:5px 10px;font-size:12px}",
    ".toolbar{display:flex;gap:8px;align-items:center;margin-bottom:12px;flex-wrap:wrap}",
    ".input{border:1px solid " + theme.line + ";background:" + theme.panel + ";color:" + theme.ink + ";padding:7px 10px;border-radius:8px;font-size:13px;font-family:inherit;min-width:0}",
    ".grow{flex:1}",
    ".card{background:" + theme.panel + ";border:1px solid " + theme.line + ";border-radius:12px;overflow:hidden}",
    ".card-head{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid " + theme.line + ";font-size:13.5px}",
    ".table-card table{width:100%;border-collapse:collapse;font-size:13px}",
    "th{text-align:left;font-weight:600;color:" + theme.sub + ";font-size:12px;padding:10px 14px;background:" + theme.bg + "}",
    "td{padding:11px 14px;border-top:1px solid " + theme.line + "}",
    ".right{text-align:right}",
    ".link{color:" + theme.brand + ";text-decoration:none}",
    ".tag{display:inline-block;font-size:11.5px;padding:2px 8px;border-radius:20px;background:" + theme.brandSoft + ";color:" + theme.brand + "}",
    ".tag.ok{background:rgba(16,185,129,.14);color:#10b981}",
    ".tag.warn{background:rgba(245,158,11,.16);color:#d97706}",
    ".tag.danger{background:rgba(239,68,68,.14);color:#ef4444}",
    ".pager{display:flex;align-items:center;gap:8px;padding:10px 14px;border-top:1px solid " + theme.line + "}",
    ".kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:14px}",
    ".kpi{background:" + theme.panel + ";border:1px solid " + theme.line + ";border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:4px}",
    ".kpi strong{font-size:24px;line-height:1.1}",
    ".kpi em{font-style:normal;font-size:12px;color:#10b981}",
    ".cols{display:grid;grid-template-columns:1.6fr 1fr;gap:12px}",
    ".chart{display:flex;align-items:flex-end;gap:12px;height:180px;padding:16px}",
    ".bar{flex:1;background:linear-gradient(180deg," + theme.brand + "," + theme.accent + ");border-radius:8px 8px 4px 4px;position:relative;opacity:.85}",
    ".bar span{position:absolute;bottom:-20px;left:0;right:0;text-align:center;font-size:11px;color:" + theme.sub + "}",
    ".chart{margin-bottom:18px}",
    ".feed{list-style:none;margin:0;padding:6px 14px 14px}",
    ".feed li{display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px dashed " + theme.line + ";font-size:13px}",
    ".feed li:last-child{border-bottom:0}",
    ".form-card{padding:18px}",
    ".grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px}",
    ".pad{padding:14px}",
    ".field{display:flex;flex-direction:column;gap:6px;font-size:12.5px;color:" + theme.sub + "}",
    ".field .input{width:100%}",
    ".span2{grid-column:1 / -1}",
    ".form-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:18px;border-top:1px solid " + theme.line + ";padding-top:14px}",
    ".dropzone{border:1px dashed " + theme.line + ";border-radius:10px;padding:18px;text-align:center;color:" + theme.sub + ";font-size:12.5px}",
    ".kv{display:flex;flex-direction:column;gap:3px;font-size:13px}",
    ".kv span{color:" + theme.sub + ";font-size:12px}",
    ".cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}",
    ".card.mini{padding:14px;display:flex;flex-direction:column;align-items:flex-start;gap:6px}",
    ".switch-list{padding:4px 16px}",
    ".switch-row{display:flex;align-items:center;justify-content:space-between;padding:14px 0;border-bottom:1px solid " + theme.line + ";font-size:13.5px}",
    ".switch-row:last-child{border-bottom:0}",
    ".switch{width:38px;height:22px;border-radius:20px;background:" + theme.line + ";position:relative;flex:0 0 38px}",
    ".switch:after{content:'';position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:.2s}",
    ".switch.on{background:" + theme.brand + "}",
    ".switch.on:after{left:19px}",
    ".note{padding:8px 22px 12px;font-size:11.5px;color:" + theme.sub + "}",
    "@media(max-width:720px){.side{display:none}.cols{grid-template-columns:1fr}.grid2{grid-template-columns:1fr}.wrap{padding:14px}}",
  ].join("");

  const js = [
    "(function(){",
    "var items=document.querySelectorAll('.nav-item');",
    "var pages=document.querySelectorAll('.page');",
    "items.forEach(function(b){b.addEventListener('click',function(){",
    "items.forEach(function(x){x.classList.remove('active')});",
    "pages.forEach(function(p){p.classList.remove('active')});",
    "b.classList.add('active');",
    "var t=document.getElementById(b.getAttribute('data-page'));",
    "if(t){t.classList.add('active');}",
    "var crumb=document.getElementById('crumb');",
    "if(crumb){crumb.textContent=b.textContent.trim();}",
    "});});",
    "})();",
  ].join("");

  return "<!DOCTYPE html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\" />" +
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />" +
    "<title>" + escHtml(spec.name) + "</title><style>" + css + "</style></head><body>" +
    '<div class="app"><aside class="side"><div class="brand"><i></i>' + escHtml(spec.brand || "产品原型") + "</div>" + nav + "</aside>" +
    '<div class="main"><header class="top"><span class="crumb" id="crumb">' + escHtml(modules[0]) + "</span>" +
    '<span class="grow"></span><span class="sub">交互原型 · 示例数据</span><span class="avatar">PM</span></header>' +
    '<div class="wrap">' + pages + "</div>" +
    '<div class="note">' + escHtml(spec.note || "由 PM 工作台生成的高保真交互原型，左侧导航可切换页面。") + "</div>" +
    "</div></div><script>" + js + "<\/script></body></html>";
}

export async function generate_prototype(input, ctx) {
  const name = safeText(input && input.name, 60) || "产品原型";
  const modules = Array.isArray(input && input.modules) ? input.modules.map(function (m) { return safeText(m, 16); }).filter(Boolean).slice(0, 8) : [];
  const style = ["light", "pro", "warm"].indexOf(input && input.style) >= 0 ? input.style : "light";
  const sourceLabel = input && input.source === "doc" ? "需求文档" : "自由描述";
  const description = safeText(input && input.description, 2000);
  const docId = safeText(input && input.docId, 40);

  const html = buildPrototypeHtml({
    name: name,
    modules: modules.length ? modules : ["概览", "列表管理", "详情", "配置"],
    style: style,
    brand: safeText(input && input.brand, 20) || "产品原型",
    note: description ? description.slice(0, 120) : "由 PM 工作台生成的高保真交互原型，左侧导航可切换页面。",
  });

  const res = await ctx.db.addRecord({
    databaseId: PROTOS_DB,
    properties: {
      "名称": { text: name },
      "来源": { select: sourceLabel },
      "关联文档": { text: docId },
      "页面清单": { text: (modules.length ? modules : ["概览", "列表管理", "详情", "配置"]).join("|") },
      "描述": { text: description },
      "HTML内容": { text: html },
      "创建时间": { date: nowIso() },
    },
  });

  return {
    id: rowId(res) || (res && res.id) || "",
    name: name,
    html: html,
    modules: modules,
    style: style,
    source: sourceLabel,
    createdAt: nowIso(),
  };
}

export async function list_prototypes(input, ctx) {
  const rows = await queryAll(ctx, PROTOS_DB, null, [{ property: "创建时间", direction: "descending" }], 2);
  const total = {};
  rows.forEach(function (r) {
    const n = txt(rowFields(r)["名称"]) || "未命名原型";
    total[n] = (total[n] || 0) + 1;
  });
  const seen = {};
  return {
    items: rows.map(function (r) {
      const f = rowFields(r);
      const name = txt(f["名称"]) || "未命名原型";
      seen[name] = (seen[name] || 0) + 1;
      const mods = txt(f["页面清单"]).split("|").filter(Boolean);
      return {
        id: rowId(r),
        name: name,
        ver: total[name] - seen[name] + 1,
        totalVer: total[name],
        source: txt(f["来源"]),
        docId: txt(f["关联文档"]),
        modules: txt(f["页面清单"]),
        pages: mods.length,
        createdAt: dateText(f["创建时间"]),
      };
    }),
  };
}

export async function get_prototype(input, ctx) {
  const id = safeText(input && input.id, 40);
  if (!id) return { proto: null };
  const res = await ctx.db.getRecord({ databaseId: PROTOS_DB, recordId: id });
  const row = (res && res.result !== undefined) ? res.result : res;
  const f = rowFields(row);
  if (!f || !txt(f["名称"])) return { proto: null };
  return {
    proto: {
      id: rowId(row) || id,
      name: txt(f["名称"]),
      source: txt(f["来源"]),
      modules: txt(f["页面清单"]),
      description: txt(f["描述"]),
      html: txt(f["HTML内容"]),
      createdAt: dateText(f["创建时间"]),
    },
  };
}

/* -------------------------------- 交付物料 -------------------------------- */

const MATERIAL_KINDS = {
  manual: { label: "用户使用手册", opt: "使用手册", suffix: "使用手册" },
  features: { label: "功能清单", opt: "功能清单", suffix: "功能清单" },
  whitepaper: { label: "白皮书", opt: "白皮书", suffix: "白皮书" },
};

const SOURCE_LABELS = { url: "链接", file: "文件", doc: "需求文档", text: "文本" };

function htmlToText(html) {
  let s = String(html || "");
  s = s
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote|pre)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  s = decodeEntities(s).replace(/[ \t\u00a0]+/g, " ");
  const lines = s.split("\n").map(function (x) { return x.trim(); });
  const out = [];
  const seen = {};
  lines.forEach(function (l) {
    if (l.length < 6) return;
    if (seen[l]) return;
    seen[l] = 1;
    out.push(l);
  });
  return out.join("\n").slice(0, 9000);
}

export async function fetch_page(input, ctx) {
  const url = safeText(input && input.url, 600).trim();
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: "请输入以 http:// 或 https:// 开头的链接" };
  let res;
  try {
    res = await ctx.http.request({
      method: "GET",
      url: url,
      headers: { accept: "text/html,application/xhtml+xml", "user-agent": UA },
    });
  } catch (e) {
    return { ok: false, error: "链接打不开：" + safeText(e && e.message, 80) };
  }
  if (!res || res.status !== 200) return { ok: false, error: "链接返回 " + ((res && res.status) || "异常") + "，换一个公开链接试试" };
  const html = String(res.body || "");
  const tm = html.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i) || html.match(/property=["']og:title["'][^>]*content=["']([^"']{0,200})["']/i);
  const title = tm ? decodeEntities(tm[1].replace(/\s+/g, " ").trim()) : "";
  const text = htmlToText(html);
  if (text.length < 80) return { ok: false, error: "这个页面的正文抓不到（可能是动态渲染或需要登录），可以复制正文粘贴进来" };
  return { ok: true, url: url, title: title || url.replace(/^https?:\/\//, "").slice(0, 40), text: text, chars: text.length };
}

function cleanGoalText(g) {
  return String(g || "")
    .replace(/^(需求)?(目标|希望|想要|想|需要|打算|计划|要)(做|搭|建|搞|上|新增|上线|实现|开发)?(一个|个)?/, "")
    .replace(/[。；;，,、]+$/, "")
    .trim();
}

function materialContext(input) {
  const text = safeText(input && input.sourceText, 9000);
  const clauses = splitClauses(text);
  const title = safeText(input && input.title, 60) || guessTitle(text, clauses);
  const scopeRaw = extractModules(clauses).filter(function (m) {
    return m !== title && title.indexOf(m) < 0 && m.indexOf(title) < 0;
  });
  const scope = (scopeRaw.length ? scopeRaw : defaultModules(text)).slice(0, 8);
  const pains = clauses.filter(function (s) { return RE.pain.test(s); }).slice(0, 4);
  const goals = clauses.filter(function (s) { return RE.goal.test(s) && !RE.pain.test(s); }).slice(0, 3);
  return {
    title: title,
    goal: cleanGoalText(guessGoal(clauses)) || title + "的日常流程",
    purpose: "把" + scope.slice(0, 3).join("、") + "收进「" + title + "」一个入口，做完有记录、事后能追溯",
    users: guessUsers(text),
    scope: scope,
    pains: pains.length ? pains : ["现有流程依赖人工搬运与口头同步，进度与结果难以被完整记录。"],
    goals: goals,
    text: text,
    budget: /预算|成本|投入|人力|排期/.test(text),
    regulated: /合规|审计|留痕|风控|安全|隐私/.test(text),
    team: /团队|协作|跨部门|多角色|权限/.test(text),
  };
}

function manualSteps(mod) {
  const t = classifyModule(mod);
  const ent = entityOf(mod);
  if (t === "dashboard") {
    return {
      what: "在一屏里看清「" + mod + "」的关键指标与变化趋势，判断当下最该处理什么。",
      steps: [
        "打开左侧导航的「" + mod + "」，默认展示最近 7 天的数据。",
        "点顶部的时间周期（今日 / 本周 / 本月）切换统计范围，指标会同步刷新。",
        "把鼠标停在趋势图上，看某一天的具体数值与对比。",
        "发现异常后，点指标卡进入对应明细，定位到具体记录。",
      ],
      note: "指标口径写在页面右上角的「统计口径」里，对外汇报前先确认口径一致。",
    };
  }
  if (t === "form") {
    return {
      what: "按规范把一条新的「" + ent + "」录进系统，避免信息缺失。",
      steps: [
        "进入「" + mod + "」，带 * 的为必填项，其余可后补。",
        "填写名称、类型、负责人与期限；描述里写清背景与期望结果。",
        "需要附件时直接拖拽文件到上传区，支持 PDF 与图片。",
        "点「提交」，成功后页面给出回执，可在列表里继续跟进。",
      ],
      note: "提交后内容仍可编辑，但每次修改都会留下记录，对外沟通前建议核对一次。",
    };
  }
  if (t === "detail") {
    return {
      what: "查看一条「" + ent + "」的全部信息与历史进展，必要时发起下一步动作。",
      steps: [
        "在列表里点任意一行进入「" + mod + "」。",
        "上半部分是基础信息，下半部分是进展记录，按时间倒序排列。",
        "有权限时可点「编辑」修改内容，或点「提交评审」推进状态。",
        "需要留证据时，用浏览器打印为 PDF 归档。",
      ],
      note: "状态变更不可撤回，操作前确认选对了记录。",
    };
  }
  if (t === "settings") {
    return {
      what: "调整「" + mod + "」里的开关与规则，控制谁能做什么、系统怎么提醒。",
      steps: [
        "进入「" + mod + "」，每一行是一个独立开关，右侧显示当前状态。",
        "点开关切换，页面顶部出现「未保存」提示。",
        "确认无误后点「保存」，改动立即对全部成员生效。",
        "改动会记入操作日志，可追溯到操作人与时间。",
      ],
      note: "只有管理员能进入此页；不确定影响范围时，先在测试账号上验证。",
    };
  }
  if (t === "list") {
    return {
      what: "在「" + mod + "」里找到目标「" + ent + "」，并完成查看、编辑或批量处理。",
      steps: [
        "进入「" + mod + "」，默认按更新时间倒序展示。",
        "用顶部搜索框输入名称或编号，配合状态下拉框缩小范围。",
        "点行末「查看」进入详情；勾选多行可做批量操作。",
        "筛选结果可点「导出」，导出的内容与当前筛选一致。",
      ],
      note: "列表只展示你有权限的数据，看不到同事的记录属于正常的权限隔离。",
    };
  }
  return {
    what: "从「" + mod + "」进入常用流程，减少在系统里的跳转次数。",
    steps: [
      "进入「" + mod + "」，卡片按使用频率排序。",
      "点任意卡片进入对应流程。",
      "常用操作可以固定在首页，下次打开直接进入。",
    ],
    note: "卡片内容会随你的使用习惯调整。",
  };
}

function buildManual(c) {
  const day = dateText(nowIso());
  const L = [];
  L.push("# " + c.title + " 使用手册");
  L.push("");
  L.push("> 适用对象：" + c.users + "　|　版本：v1.0　|　更新于 " + day);
  L.push("");
  L.push("## 一分钟了解");
  L.push("");
  L.push("**它能帮你做什么**：" + c.purpose + "。");
  L.push("");
  L.push("这份手册按「先跑通一件事，再看全部功能」的顺序写：只有 5 分钟就看第二节，查具体操作看第三节，遇到问题看第四节。");
  L.push("");
  L.push("## 一、开始前准备");
  L.push("");
  L.push("| 你需要 | 说明 |");
  L.push("| --- | --- |");
  L.push("| 账号 | 用企业账号登录，无需单独注册 |");
  L.push("| 权限 | 按角色分配，「" + c.scope.join("」「") + "」的可见范围不同 |");
  L.push("| 数据 | 首次使用建议先确认基础数据已导入，否则列表页会是空的 |");
  L.push("| 设备 | 桌面浏览器体验最完整，手机端可完成查看与轻量操作 |");
  L.push("");
  L.push("## 二、快速上手：完成第一件事");
  L.push("");
  L.push("以「" + c.scope[0] + "」为例，大约 5 分钟可以跑通一个完整闭环。");
  L.push("");
  L.push("1. **登录后先看首页**：确认右上角显示的是你的名字与角色。");
  L.push("2. **进入「" + c.scope[0] + "」**：左侧导航第一项，默认展示你权限内的数据。");
  L.push("3. **找到或新建一条记录**：列表页右上角有「+ 新建」，带 * 的为必填项。");
  L.push("4. **提交并确认结果**：提交后页面会给出回执，记录出现在列表顶部。");
  L.push("5. **回到列表复核**：用搜索框按名称查刚建的记录，能查到就说明写入成功。");
  L.push("");
  L.push("> 小提示：任何页面都可以用浏览器刷新（⌘/Ctrl + R）恢复默认筛选，操作卡住时先刷新一次。");
  L.push("");
  L.push("## 三、功能详解");
  L.push("");
  c.scope.forEach(function (m, i) {
    const s = manualSteps(m);
    L.push("### 3." + (i + 1) + " " + m);
    L.push("");
    L.push("**这个功能解决什么**：" + s.what);
    L.push("");
    L.push("**在哪儿**：左侧导航 → " + m);
    L.push("");
    L.push("**怎么做**：");
    L.push("");
    s.steps.forEach(function (st, k) { L.push((k + 1) + ". " + st); });
    L.push("");
    L.push("**注意**：" + s.note);
    L.push("");
  });
  L.push("## 四、常见问题");
  L.push("");
  L.push("| 你遇到的问题 | 建议这样处理 |");
  L.push("| --- | --- |");
  L.push("| 列表是空的，看不到数据 | 先确认筛选条件是否过窄；仍为空说明你当前角色没有该类数据权限，联系管理员开通 |");
  L.push("| 提交失败，提示字段错误 | 按提示定位到标红的字段，必填项补全后重新提交，已填内容不会丢 |");
  L.push("| 找不到某个功能入口 | 功能按角色开放，先确认角色；若刚调整过权限，重新登录生效 |");
  L.push("| 数据看起来不对 | 先确认统计口径与时间范围，再对照明细逐条核对 |");
  L.push("| 手机上看不全 | 手机端优先保证查看与审批，复杂编辑请在桌面端完成 |");
  L.push("");
  L.push("## 五、术语表");
  L.push("");
  L.push("| 术语 | 含义 |");
  L.push("| --- | --- |");
  c.scope.slice(0, 4).forEach(function (m) {
    L.push("| " + m + " | " + manualSteps(m).what.replace(/。$/, "") + " |");
  });
  L.push("| 角色权限 | 决定你能看到哪些数据、能做哪些操作，由管理员配置 |");
  L.push("");
  L.push("## 六、需要帮助");
  L.push("");
  L.push("- 功能异常：截图并说明操作路径，发给产品负责人；");
  L.push("- 权限申请：说明角色与需要的数据范围，由管理员审批；");
  L.push("- 建议与吐槽：直接写在需求收集表里，会进入下一期规划。");
  L.push("");
  return L.join("\n");
}

function featureRows(mod) {
  const t = classifyModule(mod);
  const ent = entityOf(mod);
  let rows;
  if (t === "dashboard") {
    rows = [
      ["核心指标卡", "P0", "看关键数值与环比变化", "指标值与数据源一致，环比计算正确"],
      ["趋势图与周期切换", "P0", "按日 / 周 / 月查看走势", "切换周期后图表与数值同步刷新"],
      ["异常下钻", "P1", "从指标进入明细定位原因", "下钻后保留上级筛选条件"],
      ["报表导出", "P2", "按当前口径导出", "导出内容与页面展示一致"],
    ];
  } else if (t === "form") {
    rows = [
      ["表单字段与必填校验", "P0", "录入" + ent + "的完整信息", "必填项缺失时无法提交并标红"],
      ["草稿保存", "P1", "填写中断后下次继续", "重新进入时内容回填"],
      ["附件上传", "P1", "上传 PDF / 图片作为依据", "上传成功后可预览、可删除"],
      ["提交与回执", "P0", "提交后得到明确结果", "成功给出编号，失败给出原因"],
    ];
  } else if (t === "detail") {
    rows = [
      ["基础信息展示", "P0", "查看" + ent + "的全部字段", "字段完整、空值显示为「—」"],
      ["状态流转", "P0", "推进到下一环节", "非法流转被拦截并提示原因"],
      ["进展与操作日志", "P1", "追溯谁在什么时候改了什么", "日志按时间倒序，可看到操作人"],
      ["编辑与提交评审", "P1", "修改内容并发起评审", "修改后列表与详情同步刷新"],
    ];
  } else if (t === "settings") {
    rows = [
      ["开关项配置", "P0", "控制功能是否对成员开放", "切换后立即生效，未保存有提示"],
      ["角色与权限", "P0", "按角色区分可见范围", "越权访问被拦截"],
      ["操作日志", "P1", "追溯配置变更", "记录操作人、时间与变更前后值"],
      ["通知策略", "P2", "配置提醒方式与频率", "按配置触达，可关闭"],
    ];
  } else if (t === "list") {
    rows = [
      ["列表展示与排序", "P0", "按更新时间查看" + ent, "分页正确，排序稳定"],
      ["关键词与条件筛选", "P0", "快速定位目标记录", "筛选后结果数准确，可一键清空"],
      ["新建入口", "P0", "从列表直接创建", "创建成功后回到列表并可查到"],
      ["批量操作", "P1", "批量导出或改状态", "部分失败时逐条给出原因"],
      ["权限内数据隔离", "P0", "只看自己范围内的数据", "切换低权限账号后数据不可见"],
    ];
  } else {
    rows = [
      ["入口卡片", "P0", "从常用入口进入流程", "卡片可点击，跳转目标正确"],
      ["使用频率排序", "P2", "常用功能靠前", "排序随使用变化"],
      ["内容维护", "P1", "更新卡片标题与说明", "保存后立即生效"],
    ];
  }
  return rows.map(function (r) {
    return { name: r[0], prio: r[1], desc: r[2], accept: r[3] };
  });
}

function buildFeatureList(c) {
  const day = dateText(nowIso());
  let total = 0;
  let p0 = 0;
  c.scope.forEach(function (m) {
    featureRows(m).forEach(function (r) {
      total++;
      if (r.prio === "P0") p0++;
    });
  });
  const L = [];
  L.push("# " + c.title + " 功能清单");
  L.push("");
  L.push("> 版本：v1.0　|　共 " + total + " 项功能　|　覆盖 " + c.scope.length + " 个模块　|　P0 共 " + p0 + " 项　|　更新于 " + day);
  L.push("");
  L.push("## 总览");
  L.push("");
  L.push("| 模块 | 功能点数 | P0 | P1 | P2 | 主要使用角色 |");
  L.push("| --- | --- | --- | --- | --- | --- |");
  c.scope.forEach(function (m, i) {
    const rows = featureRows(m);
    const n = { P0: 0, P1: 0, P2: 0 };
    rows.forEach(function (r) { n[r.prio] = (n[r.prio] || 0) + 1; });
    const role = c.users.split("、")[i % Math.max(1, c.users.split("、").length)] || "全部角色";
    L.push("| " + m + " | " + rows.length + " | " + n.P0 + " | " + n.P1 + " | " + n.P2 + " | " + role + " |");
  });
  L.push("");
  L.push("> 优先级口径：P0 = 本期必须上线，缺失则流程走不通；P1 = 本期应上线，影响体验但不阻断；P2 = 可延后到下一迭代。");
  L.push("");
  L.push("## 功能明细");
  L.push("");
  c.scope.forEach(function (m, i) {
    L.push("### " + (i + 1) + ". " + m);
    L.push("");
    L.push("| 编号 | 功能点 | 优先级 | 说明 | 验收要点 |");
    L.push("| --- | --- | --- | --- | --- |");
    featureRows(m).forEach(function (r, k) {
      L.push("| F" + (i + 1) + "-" + (k + 1) + " | " + r.name + " | " + r.prio + " | " + r.desc + " | " + r.accept + " |");
    });
    L.push("");
  });
  L.push("## 按角色看功能");
  L.push("");
  L.push("| 角色 | 主要功能 |");
  L.push("| --- | --- |");
  const roles = c.users.split("、").filter(Boolean);
  const buckets = {};
  c.scope.forEach(function (m, i) {
    const role = roles[i % Math.max(1, roles.length)] || "全部角色";
    if (!buckets[role]) buckets[role] = [];
    buckets[role].push(m);
  });
  Object.keys(buckets).forEach(function (r) {
    L.push("| " + r + " | " + buckets[r].join("、") + " |");
  });
  L.push("| 管理员 | 配置、权限与操作日志 |");
  L.push("");
  L.push("## 本期不做");
  L.push("");
  L.push("- 与外部系统的深度对接（先保证内部闭环跑通，二期评估）；");
  L.push("- 自定义流程编排（当前以固定流程上线，避免配置复杂度）；");
  L.push("- 历史数据批量迁移（上线后按批次逐步导入）。");
  L.push("");
  L.push("## 变更记录");
  L.push("");
  L.push("| 版本 | 时间 | 变更内容 |");
  L.push("| --- | --- | --- |");
  L.push("| v1.0 | " + day + " | 首版，覆盖 " + c.scope.length + " 个模块共 " + total + " 项功能 |");
  L.push("");
  L.push("> 新增或调整功能点时，请同步更新本表并递增版本号，避免评审时口径不一致。");
  L.push("");
  return L.join("\n");
}

function buildWhitepaper(c) {
  const day = dateText(nowIso());
  const top = c.scope.slice(0, 4);
  const L = [];
  L.push("# " + c.title + "：从分散协作到可度量的统一流程");
  L.push("");
  L.push("> 白皮书 · 2026 年 12 月　|　面向：产品、业务与信息化负责人");
  L.push("");
  L.push("## 摘要");
  L.push("");
  L.push("本白皮书讨论一个正在被反复验证的问题：当「" + c.title + "」这类工作仍依赖聊天、表格与个人经验推进时，组织付出的隐性成本远高于账面成本。" + (c.pains[0] || "").replace(/[。；]$/, "") + "。");
  L.push("");
  L.push("我们的核心判断是：**统一入口 + 结构化留痕 + 可度量指标**，比引入更复杂的系统更能解决当下的问题。本文给出问题拆解、方法框架、能力地图与三段式落地路径，供决策与规划参考。");
  L.push("");
  L.push("## 一、问题：真实成本藏在流程缝隙里");
  L.push("");
  c.pains.slice(0, 3).forEach(function (p, i) {
    L.push("**" + (i + 1) + ". " + p.replace(/[。；]$/, "") + "**");
    L.push("");
    L.push("这类问题的共同点是：单次影响不大，但每天都在发生，累计起来就是交付延迟、返工与信任损耗。更麻烦的是它不留痕迹，事后无法复盘。");
    L.push("");
  });
  L.push("## 二、趋势：三个正在发生的变化");
  L.push("");
  L.push("1. **从「系统记录」到「过程记录」**：过去系统只存结果，现在更关注过程——谁在什么时间做了什么判断，依据是什么。留痕本身成为协作基础设施。");
  L.push("2. **从「功能齐全」到「路径最短」**：系统越堆越多，用户真正在意的是完成一件事要跳几次页面、填几次重复信息。");
  L.push("3. **从「经验驱动」到「指标驱动」**：能用指标说清价值的工具才能持续获得预算，口径与基线因此变得比功能数量更重要。");
  L.push("");
  L.push("## 三、方法：四层框架");
  L.push("");
  L.push("| 层 | 要解决的问题 | 关键动作 |");
  L.push("| --- | --- | --- |");
  L.push("| 入口层 | 人在哪儿干活 | 把分散在各处的操作收敛到一个入口，减少跳转与重复录入 |");
  L.push("| 流程层 | 一件事怎么走完 | 用固定流程约束关键节点，明确状态、责任人与超时规则 |");
  L.push("| 数据层 | 结果怎么被看见 | 结构化存储 + 统一口径，保证统计可复算 |");
  L.push("| 治理层 | 怎么持续变好 | 权限、日志、度量三件套，让改动可追溯、效果可评估 |");
  L.push("");
  L.push("四层不是并列的功能清单，而是依赖关系：入口不稳，流程跑不起来；流程不清，数据不可信；没有治理，前两层会随人员变动退化。");
  L.push("");
  L.push("## 四、能力地图");
  L.push("");
  L.push("围绕「" + c.title + "」要跑起来的能力，拆解如下：");
  L.push("");
  L.push("| 能力 | 覆盖内容 | 判断标准 |");
  L.push("| --- | --- | --- |");
  top.forEach(function (m) {
    L.push("| " + m + " | " + manualSteps(m).what.replace(/。$/, "") + " | 该能力下核心操作可在 3 步内完成 |");
  });
  L.push("| 权限与留痕 | 按角色控制可见范围，关键操作留日志 | 任意变更可追溯到人、时间与内容 |");
  L.push("| 度量 | 关键指标可看、可导出、口径统一 | 同一指标在报表与明细中一致 |");
  L.push("");
  L.push("## 五、落地路径：三个阶段的取舍");
  L.push("");
  L.push("| 阶段 | 周期 | 交付重点 | 成功标志 |");
  L.push("| --- | --- | --- | --- |");
  L.push("| 一 · 跑通 | 2–4 周 | 核心流程上线，先覆盖 " + (top[0] || "主流程") + " 与 " + (top[1] || "配套能力") + " | 有一批真实业务在系统里完成闭环 |");
  L.push("| 二 · 规范 | 4–6 周 | 补齐权限、留痕与统计口径，沉淀操作规范 | 数据可用于周会汇报，争议能用记录说清 |");
  L.push("| 三 · 提效 | 6–8 周 | 自动化提醒、批量处理、与周边系统对接 | 单件事耗时下降，人工汇总工作显著减少 |");
  L.push("");
  L.push("值得强调的是顺序：很多项目在第一阶段就追求「大而全」，结果流程没跑通，指标也无从谈起。先窄后宽，比一步到位更容易成功。");
  L.push("");
  L.push("## 六、如何衡量成效");
  L.push("");
  L.push("| 指标 | 定义 | 建议目标 |");
  L.push("| --- | --- | --- |");
  L.push("| 闭环率 | 在系统内完成全部环节的占比 | ≥ 90% |");
  L.push("| 平均处理时长 | 从发起到结束的时长中位数 | 下降 30%（以首月为基线） |");
  L.push("| 信息完整率 | 必填字段完整的记录占比 | ≥ 95% |");
  L.push("| 返工率 | 因信息缺失被退回的比例 | 下降 50% |");
  L.push("");
  L.push("指标要在上线前采集基线，否则「提升了多少」只能靠感觉。基线缺失是这类项目最常见的遗憾。");
  L.push("");
  L.push("## 七、三个常见误区");
  L.push("");
  L.push("- **把工具当答案**：流程本身没想清楚，换系统只是把混乱搬了个地方。");
  L.push("- **追求全量上线**：一次性替换所有旧习惯，阻力最大、反馈最慢，通常以回滚收场。");
  L.push("- **忽略数据口径**：同一指标两套算法，越用越不信任，最后回到人工汇总。");
  L.push("");
  L.push("## 八、结语");
  L.push("");
  L.push("「" + c.title + "」的价值不在于功能多少，而在于让每一次协作都留下可复用的记录。" + (c.regulated ? "在合规与审计要求趋严的环境下，这种留痕能力还会从「体验改进」升级为「必要条件」。" : "当记录足够完整，管理动作就能从经验判断转向基于事实的讨论。"));
  L.push("");
  L.push("## 关于本白皮书");
  L.push("");
  L.push("本文基于「" + c.title + "」的需求背景与业务输入整理，示例数据仅用于说明方法。引用请注明来源，指标目标需结合组织实际基线调整。");
  L.push("");
  L.push("_更新于 " + day + "_");
  L.push("");
  return L.join("\n");
}

function buildMaterial(kind, c) {
  if (kind === "manual") return buildManual(c);
  if (kind === "features") return buildFeatureList(c);
  return buildWhitepaper(c);
}

function materialSummary(kind, c) {
  if (kind === "manual") return "面向 " + c.users + " 的操作指南，覆盖 " + c.scope.length + " 个功能与常见问题";
  if (kind === "features") return "共 " + c.scope.length + " 个模块的功能点与验收要点，含优先级与角色分工";
  return "从问题、方法到落地路径与度量指标的完整论述";
}

function parseSourceAddr(v) {
  const s = String(v || "");
  if (!s) return {};
  if (s.charAt(0) !== "{") return { url: s };
  try {
    const o = JSON.parse(s);
    return o && typeof o === "object" ? o : { url: s };
  } catch (e) {
    return { url: s };
  }
}

function protoFolderId(docId, protoId) {
  return safeText(docId, 40) || safeText(protoId, 40);
}

export async function generate_materials(input, ctx) {
  const sourceTextRaw = safeText(input && input.sourceText, 9000);
  const requirement = safeText(input && input.requirement, 2000);
  const docIds = Array.isArray(input && input.docIds) ? input.docIds.map(function (x) { return safeText(x, 40); }).filter(Boolean).slice(0, 8) : [];
  const protoIds = Array.isArray(input && input.protoIds) ? input.protoIds.map(function (x) { return safeText(x, 40); }).filter(Boolean).slice(0, 8) : [];

  const docParts = [];
  let docFirstTitle = "";
  for (let i = 0; i < docIds.length; i++) {
    try {
      const r = await ctx.db.getRecord({ databaseId: DOCS_DB, recordId: docIds[i] });
      const row = (r && r.result !== undefined) ? r.result : r;
      const f = rowFields(row);
      if (f && txt(f["标题"])) {
        if (!docFirstTitle) docFirstTitle = txt(f["标题"]);
        docParts.push("【需求文档】" + txt(f["标题"]) + "\n目标：" + txt(f["一句话目标"]) + "\n模块：" + txt(f["模块清单"]).replace(/\|/g, "、") + "\n" + txt(f["文档内容"]).slice(0, 3000));
      }
    } catch (e) { /* 读取失败的文档跳过 */ }
  }
  const protoParts = [];
  let protoFirstTitle = "";
  for (let i = 0; i < protoIds.length; i++) {
    try {
      const r = await ctx.db.getRecord({ databaseId: PROTOS_DB, recordId: protoIds[i] });
      const row = (r && r.result !== undefined) ? r.result : r;
      const f = rowFields(row);
      if (f && txt(f["名称"])) {
        if (!protoFirstTitle) protoFirstTitle = txt(f["名称"]).replace(/\s*·\s*原型\s*$/, "");
        protoParts.push("【原型】" + txt(f["名称"]) + "\n页面模块：" + txt(f["页面清单"]).replace(/\|/g, "、") + "\n说明：" + txt(f["描述"]).slice(0, 400));
      }
    } catch (e) { /* 读取失败的原型跳过 */ }
  }

  const combined = [requirement, sourceTextRaw, docParts.join("\n\n"), protoParts.join("\n\n")]
    .filter(Boolean)
    .join("\n\n")
    .trim();
  if (combined.length < 20) return { items: [], error: "素材与需求合计太短，至少输入 20 字以上" };
  const kindsIn = Array.isArray(input && input.kinds) ? input.kinds : [];
  const kinds = [];
  kindsIn.forEach(function (k) {
    if (MATERIAL_KINDS[k] && kinds.indexOf(k) < 0) kinds.push(k);
  });
  if (!kinds.length) return { items: [], error: "至少选择一种物料类型" };

  const ctxInput = Object.assign({}, input, { sourceText: combined });
  if (!safeText(ctxInput.title, 60) && (docFirstTitle || protoFirstTitle)) ctxInput.title = docFirstTitle || protoFirstTitle;
  const c = materialContext(ctxInput);
  const typeKeys = Array.isArray(input && input.sourceTypes) && input.sourceTypes.length
    ? input.sourceTypes
    : (input && input.sourceType ? [input.sourceType] : []);
  const sourceLabels = [];
  typeKeys.forEach(function (k) {
    const label = SOURCE_LABELS[safeText(k, 10)];
    if (label && sourceLabels.indexOf(label) < 0) sourceLabels.push(label);
  });
  if (docIds.length && sourceLabels.indexOf("需求文档") < 0) sourceLabels.push("需求文档");
  if (protoIds.length && !sourceLabels.length) sourceLabels.push("文本");
  const sourceKey = sourceLabels[0] || "文本";
  const sourceUrl = safeText(input && input.sourceUrl, 1000);

  const folderId = safeText(input && input.folderId, 40) || docIds[0] || "";
  const linkMeta = {};
  if (sourceUrl) linkMeta.url = sourceUrl;
  if (folderId) linkMeta.folderId = folderId;
  if (docIds.length) linkMeta.docId = docIds[0];
  if (protoIds.length) linkMeta.protoIds = protoIds;
  const addrValue = (folderId || docIds.length || protoIds.length) ? JSON.stringify(linkMeta) : sourceUrl;

  const items = [];
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    const meta = MATERIAL_KINDS[kind];
    const markdown = buildMaterial(kind, c);
    const name = c.title + " · " + meta.suffix;
    const summary = materialSummary(kind, c);
    const res = await ctx.db.addRecord({
      databaseId: MATERIALS_DB,
      properties: {
        "名称": { text: name },
        "类型": { select: meta.opt || meta.label },
        "来源": { select: sourceKey },
        "来源地址": { text: addrValue },
        "摘要": { text: summary },
        "内容": { text: markdown },
        "创建时间": { date: nowIso() },
      },
    });
    items.push({
      id: rowId(res) || (res && res.id) || "",
      kind: kind,
      label: meta.label,
      name: name,
      summary: summary,
      markdown: markdown,
      createdAt: nowIso(),
      folderId: folderId,
      docId: docIds[0] || "",
      protoIds: protoIds.slice(),
    });
  }
  return { items: items, title: c.title, source: sourceKey, folderId: folderId };
}

export async function list_materials(input, ctx) {
  let rows;
  try {
    rows = await queryAll(ctx, MATERIALS_DB, null, [{ property: "创建时间", direction: "descending" }], 2);
  } catch (e1) {
    try {
      rows = await queryAll(ctx, MATERIALS_DB, null, null, 2);
    } catch (e2) {
      return { items: [], error: String((e2 && e2.message) || e2).slice(0, 160) };
    }
  }
  const items = rows.map(function (r) {
    const f = rowFields(r);
    const meta = parseSourceAddr(txt(f["来源地址"]));
    return {
      id: rowId(r),
      name: txt(f["名称"]),
      kind: txt(f["类型"]),
      source: txt(f["来源"]),
      sourceUrl: meta.url || "",
      folderId: meta.folderId || "",
      docId: meta.docId || "",
      protoIds: Array.isArray(meta.protoIds) ? meta.protoIds : [],
      summary: txt(f["摘要"]),
      createdAt: dateText(f["创建时间"]),
    };
  });
  items.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  return { items: items };
}

export async function get_material(input, ctx) {
  const id = safeText(input && input.id, 40);
  if (!id) return { material: null };
  const res = await ctx.db.getRecord({ databaseId: MATERIALS_DB, recordId: id });
  const row = (res && res.result !== undefined) ? res.result : res;
  const f = rowFields(row);
  if (!f || !txt(f["名称"])) return { material: null };
  const meta = parseSourceAddr(txt(f["来源地址"]));
  return {
    material: {
      id: rowId(row) || id,
      name: txt(f["名称"]),
      kind: txt(f["类型"]),
      source: txt(f["来源"]),
      sourceUrl: meta.url || "",
      folderId: meta.folderId || "",
      docId: meta.docId || "",
      protoIds: Array.isArray(meta.protoIds) ? meta.protoIds : [],
      summary: txt(f["摘要"]),
      markdown: txt(f["内容"]),
      createdAt: dateText(f["创建时间"]),
    },
  };
}
