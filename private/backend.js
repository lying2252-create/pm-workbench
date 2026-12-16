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
    .replace(/^(包括|包含|主要有|主要是|分为|如下)/, "")
    .replace(/(的)?(功能|能力|模块|页面|部分|需求|内容|相关)$/g, "")
    .replace(/(五个|四个|三个|两个|若干个|等)$/g, "")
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
  const stopSeg = /可查|可看|可视|可编辑|可用|能看|要用|最好|也要|还要|目标用户|用户是|用户为|版本|需求|背景|不做|非目标|范围|人工|自动|汇总|周报/;
  clauses.forEach(function (s) {
    const head = s.match(/^([\u4e00-\u9fa5A-Za-z][^，,。；;：:]{1,14})[：:]/);
    if (head && (RE.func.test(s) || /、/.test(s)) && !/纪要|会议|记录|备忘|日期|时间|背景|目标|用户|痛点|问题|现状|范围|风险|版本|非目标|不做|约束|说明/.test(head[1])) {
      found.push(cleanModuleName(head[1]));
      // 冒号前已是模块名，冒号后的内容是功能描述，不再拆词
      return;
    }
    const lp = s.match(listPattern);
    if (lp) {
      lp[1].split(/[、,，]/).forEach(function (seg) {
        const t = seg.trim().replace(/[。；;]/g, "");
        if (t.length >= 2 && t.length <= 10 && !stopSeg.test(t) && !/^[vV]?\d/.test(t)) found.push(cleanModuleName(t));
      });
    }
    let m;
    pattern.lastIndex = 0;
    while ((m = pattern.exec(s)) !== null) {
      const name = cleanModuleName(m[1]);
      if (name.length >= 2 && !stopSeg.test(name) && !/^(按|通过|根据|从|在|对|为|于|每)/.test(name) && !/(筛选|搜索|查询|导出|导入|下载|上传|编辑|删除|查看|展示)$/.test(name)) found.push(name);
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
  const isInstruction = /^(按|根据|依据|请|帮我|麻烦|生成|输出|编写|写一份|写个|出一份|整理成)/.test(firstLine) || /生成(物料|手册|清单|白皮书)|输出(物料|手册|清单|白皮书)/.test(firstLine);
  if (!isNotes && !isInstruction && firstLine.length >= 4 && firstLine.length <= 24 && !/[，,。；;：:]/.test(firstLine)) {
    return firstLine.replace(/^[#\s]*/, "");
  }
  const titled = firstLine.match(/^(.{2,16})[：:]/);
  if (!isNotes && titled) return titled[1];
  const byNoun = titleNoun(raw);
  if (byNoun) return byNoun;
  for (let i = 0; i < clauses.length; i++) {
    if (RE.func.test(clauses[i])) {
      const seg = clauses[i].split(/[：:，,；;]/)[0];
      const n = cleanModuleName(seg.slice(0, 16));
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
    const s = clauses[i];
    if (/目标用户|用户是|用户为|面向/.test(s) && !/希望|旨在|为了|以便|解决|提升|降低|减少/.test(s)) continue;
    const gm = /(?:^|[，,；;\s])目标[是为：:]\s*([^，,。；;]+)/.exec(s);
    if (gm && !/目标用户/.test(gm[0])) return cleanGoalText(gm[1]).slice(0, 80);
    if (/希望|旨在|为了|以便|解决|用于|打造|实现|让.*更|提升|降低|减少|打通/.test(s)) {
      return cleanGoalText(trimPrefix(s)).slice(0, 80);
    }
  }
  if (clauses.length) return trimPrefix(clauses[0]).slice(0, 80);
  return "待补充：用一句话说明这个需求要解决的核心问题";
}

function guessUsers(text) {
  const dict = /(产品经理|项目经理|设计师|研发|运营|管理员|销售|财务|客服|法务|采购|人事|行政|主管|审核人|审批人|商家|员工|实习生|团队负责人|业务方|管理者)/g;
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
  if (/提醒|通知|催办|消息|抄送|知会/.test(s)) return "notify";
  if (/列表|管理|订单|客户|商品|用户|任务|内容|审核|工单|记录|分组|待办|审批|项目|跟进|日程|中心/.test(s)) return "list";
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

function normProtoVersion(v) {
  let s = safeText(v, 20).trim();
  s = s.replace(/^[vV]\s*/, "");
  if (!s) return "";
  if (!/^\d+(\.\d+){0,2}([-._][0-9A-Za-z]+)?$/.test(s)) return "";
  return "v" + s;
}

function splitProtoVersion(desc) {
  const s = String(desc || "");
  const m = /^\[\[ver:([^\]\n]{1,24})\]\]\s*/.exec(s);
  if (m) return { ver: m[1], description: s.slice(m[0].length) };
  return { ver: "", description: s };
}

export async function generate_prototype(input, ctx) {
  const name = safeText(input && input.name, 60) || "产品原型";
  const modules = Array.isArray(input && input.modules) ? input.modules.map(function (m) { return safeText(m, 16); }).filter(Boolean).slice(0, 8) : [];
  const style = ["light", "pro", "warm"].indexOf(input && input.style) >= 0 ? input.style : "light";
  const sourceLabel = input && input.source === "doc" ? "需求文档" : "自由描述";
  const description = safeText(input && input.description, 2000);
  const docId = safeText(input && input.docId, 40);
  const manualVer = normProtoVersion(input && input.version);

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
      "描述": { text: manualVer ? ("[[ver:" + manualVer + "]]" + description) : description },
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
    version: manualVer,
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
      const pv = splitProtoVersion(txt(f["描述"]));
      return {
        id: rowId(r),
        name: name,
        ver: total[name] - seen[name] + 1,
        version: pv.ver,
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
  const pv = splitProtoVersion(txt(f["描述"]));
  return {
    proto: {
      id: rowId(row) || id,
      name: txt(f["名称"]),
      version: pv.ver,
      source: txt(f["来源"]),
      modules: txt(f["页面清单"]),
      description: pv.description,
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
    .replace(/^为[^，,]{2,18}?(做|搭建|建立|打造|上线|开发|实现)(一个|个)?/, "")
    .replace(/^(需求)?(目标|希望|想要|想|需要|打算|计划|要)(做|搭|建|搞|上|新增|上线|实现|开发)?(一个|个)?/, "")
    .replace(/[。；;，,、]+$/, "")
    .trim();
}

function materialContext(input) {
  const text = safeText(input && input.sourceText, 9000);
  const clauses = splitClauses(text);
  const title = safeText(input && input.title, 60) || guessTitle(text, clauses);
  const hints = Array.isArray(input && input.hintModules) ? input.hintModules : [];
  const keep = function (m) {
    return m && m.length >= 2 && m.length <= 12 && m !== title && title.indexOf(m) < 0 && m.indexOf(title) < 0;
  };
  const hintClean = [];
  hints.forEach(function (m) {
    const v = cleanModuleName(safeText(m, 16));
    if (keep(v)) hintClean.push(v);
  });
  const picked = hintClean.length ? hintClean : [];
  if (!picked.length) {
    extractModules(clauses).forEach(function (m) {
      const v = cleanModuleName(safeText(m, 16));
      if (keep(v)) picked.push(v);
    });
  }
  const scopeRaw = uniq(picked);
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

/* ---------------------------- 物料生成公共工具 ---------------------------- */

function materialMeta(c) {
  const m = /(?:^|[^A-Za-z0-9])[Vv]\s?(\d+\.\d+(?:\.\d+)?)/.exec(String(c && c.text ? c.text : ""));
  const ver = m ? "V" + m[1] : "V1.0";
  const now = new Date();
  return {
    ver: ver,
    month: now.getFullYear() + " 年 " + (now.getMonth() + 1) + " 月",
    day: now.getFullYear() + " 年 " + (now.getMonth() + 1) + " 月 " + now.getDate() + " 日",
  };
}

function materialModules(c) {
  const list = (c && c.scope && c.scope.length ? c.scope : ["概览", "列表管理", "详情", "配置"]).filter(Boolean);
  return list.slice(0, 8);
}

function cnNum(n) {
  const d = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  if (n <= 10) return d[n];
  if (n < 20) return "十" + d[n - 10];
  if (n === 20) return "二十";
  if (n < 30) return "二十" + d[n - 20];
  return String(n);
}

function figureLine(no, caption) {
  return "> 图 " + no + "　" + caption + "（线上真实环境截图）";
}

function moduleBlueprint(mod) {
  const t = classifyModule(mod);
  const ent = entityOf(mod);
  if (t === "dashboard") {
    return {
      what: "在「" + mod + "」中一屏看清关键指标与变化趋势，判断当下最该处理什么。",
      steps: [
        "点击【" + mod + "】，默认展示最近 7 天的核心指标与趋势。",
        "在顶部切换【今日】【本周】【本月】等统计周期，指标卡与图表同步刷新。",
        "将鼠标停在趋势图的某一天，查看具体数值与环比变化。",
        "发现异常后，点击指标卡进入对应明细，定位到具体记录。",
        "需要汇报时，点击右上角【导出】，按当前筛选与周期导出报表。",
      ],
      note: "指标口径写在页面右上角的【统计口径】中，对外汇报前先确认口径与时间范围一致。",
      tip: "首次使用建议先确认统计周期与数据范围，再对比不同周期的趋势变化。",
      figure: "数据看板总览",
      points: [
        ["指标概览", "展示核心指标卡的当前值与环比变化，默认展示最近 7 天数据。"],
        ["周期切换", "支持按今日、本周、本月切换统计周期，指标与图表同步刷新。"],
        ["趋势分析", "以趋势图展示关键指标随时间的变化，悬停可查看单日数值。"],
        ["异常下钻", "支持从指标卡下钻到对应明细，定位异常原因并保留上级筛选条件。"],
        ["统计口径说明", "展示各指标的统计口径与数据来源，便于汇报前核对。"],
        ["报表导出", "支持按当前筛选与统计周期导出报表，导出内容与页面展示一致。"],
        ["数据权限", "按角色控制可见的数据范围，越权数据不展示。"],
      ],
    };
  }
  if (t === "form") {
    return {
      what: "按规范填写表单并提交，避免关键信息缺失。",
      steps: [
        "点击【" + mod + "】进入表单页，带 * 的字段为必填项，其余可稍后补充。",
        "填写表单中的名称、类型、负责人与期限，描述中写清背景与期望结果。",
        "需要依据时，把文件拖到上传区或点击【上传文件】，支持 PDF 与图片。",
        "点击【提交】，提交成功后页面给出回执编号与结果提示。",
        "返回列表确认新记录已出现在顶部，随后可按流程继续跟进。",
      ],
      note: "提交后内容仍可编辑，但每次修改都会留下记录；对外沟通前建议核对一次。",
      tip: "填写中断时可直接关闭页面，系统会自动保存草稿，下次进入时自动回填。",
      figure: "表单填写页面",
      points: [
        ["表单字段", "支持填写名称、类型、负责人、期限与描述等字段，带 * 的为必填项。"],
        ["必填校验", "必填项缺失或格式错误时标红提示，无法提交并说明原因。"],
        ["附件上传", "支持上传 PDF、图片等附件作为依据，上传后可预览与删除。"],
        ["草稿保存", "支持保存草稿，下次进入时自动回填已填写内容。"],
        ["提交回执", "提交成功后给出回执编号，失败时提示具体原因。"],
        ["流程流转", "提交后按配置流转到下一环节，状态同步到列表与详情。"],
      ],
    };
  }
  if (t === "detail") {
    return {
      what: "查看一条" + ent + "的全部信息与历史进展，必要时发起下一步操作。",
      steps: [
        "在【" + mod + "】对应的列表中点击任意一行，进入" + ent + "详情。",
        "上半部分为基础信息，下半部分为进展记录，按时间倒序排列。",
        "有权限时点击【编辑】修改内容，点击【提交评审】推进到下一环节。",
        "需要归档时，点击右上角【打印】或使用浏览器打印为 PDF。",
      ],
      note: "状态变更后不可撤回，操作前确认选对了记录与目标状态。",
      tip: "进展记录保留每一次修改的操作人、时间与内容，可用于复盘与追溯。",
      figure: ent + "详情页",
      points: [
        ["基础信息展示", "展示" + ent + "的全部字段，空值统一显示为「—」。"],
        ["进展记录", "按时间倒序展示" + ent + "的进展记录，包含操作人、时间与内容。"],
        ["状态流转", "支持按流程推进" + ent + "状态，非法流转会被拦截并提示原因。"],
        ["编辑内容", "有权限时可编辑" + ent + "内容，保存后列表与详情同步刷新。"],
        ["附件与日志", "展示" + ent + "关联的附件与操作日志，支持预览与下载。"],
        ["提交评审", "支持将" + ent + "提交评审，评审结果与意见回写到详情。"],
      ],
    };
  }
  if (t === "settings") {
    return {
      what: "调整「" + mod + "」中的开关与规则，控制谁能用、谁能改、谁能管。",
      steps: [
        "点击【" + mod + "】，每一行是一项配置，右侧显示当前状态。",
        "点击开关或【编辑】调整配置，页面顶部出现未保存提示。",
        "确认无误后点击【保存】，改动立即生效。",
        "如需为成员或部门授权，在【权限配置】中按角色分别设置。",
      ],
      note: "只有管理员可以进入此页；不确定影响范围时，先在测试账号上验证。",
      tip: "所有配置变更会记入操作日志，可追溯到操作人与操作时间。",
      figure: "配置与权限",
      points: [
        ["基础配置", "支持配置名称、描述、从属关系等基础信息，保存后立即生效。"],
        ["角色权限", "按使用者、维护者、管理员等角色分层授权，可指定用户或部门。"],
        ["开关配置", "每项能力提供独立开关并显示当前状态，切换后有未保存提示。"],
        ["通知策略", "支持配置提醒方式与触发条件，可随时关闭。"],
        ["操作日志", "记录配置变更的操作人、时间与变更前后值。"],
        ["恢复默认", "支持将配置恢复为默认值，恢复前二次确认。"],
      ],
    };
  }
  if (t === "notify") {
    return {
      what: "在「" + mod + "」中接收与处理相关的提醒和消息，确保需要跟进的事项不被遗漏。",
      steps: [
        "点击【" + mod + "】，默认展示全部未读消息与待处理提醒。",
        "点击任意一条消息查看详情，可标记已读或直接进入对应业务页面。",
        "需要主动提醒他人时，点击【发起提醒】或【催办】，选择接收人与提醒方式后发送。",
        "在【提醒设置】中配置触发条件、提醒频率与接收人，保存后立即生效。",
        "在【发送记录】中查看每条提醒的发送时间、接收人与阅读状态。",
      ],
      note: "提醒会按配置的频率发送给接收人，请避免在短时间内重复催办造成打扰。",
      tip: "可先向自己或小范围试发一条提醒，确认接收人与文案无误后再正式使用。",
      figure: "消息与提醒列表",
      points: [
        ["消息列表", "展示与当前账号相关的提醒与通知，按发送时间倒序排列。"],
        ["未读标记", "未读消息以红点与加粗样式标识，阅读后自动标记为已读。"],
        ["消息详情", "点击消息查看完整内容与关联业务记录，可直接跳转处理。"],
        ["发起提醒", "支持选择接收人、填写提醒内容并立即发送提醒或催办。"],
        ["提醒规则", "支持配置触发条件、提醒频率与免打扰时段，保存后生效。"],
        ["发送记录", "记录每条提醒的发送时间、接收人与阅读状态，便于追溯。"],
        ["接收人配置", "支持按角色、部门或指定成员设置提醒接收人。"],
      ],
    };
  }
  if (t === "list") {
    return {
      what: "在「" + mod + "」中集中查看、筛选和维护" + ent + "，完成查看、新建、编辑与批量处理。",
      steps: [
        "点击【" + mod + "】，列表默认按更新时间倒序展示。",
        "在顶部搜索框输入" + ent + "名称或编号，配合状态下拉框缩小范围。",
        "点击列表右上角【新建】，填写信息并提交，新记录会出现在列表顶部。",
        "点击任意一行进入" + ent + "详情；有权限时可点击【编辑】修改内容。",
        "勾选多条记录后，可执行【批量导出】【批量删除】等批量操作。",
      ],
      note: "列表只展示当前角色权限范围内的数据，看不到其他部门的记录属于正常的权限隔离。",
      tip: "筛选条件可以组合使用；点击【重置】可一键清空条件，恢复完整列表。",
      figure: "列表与筛选",
      points: [
        ["列表展示", "以列表展示" + ent + "的名称、状态、负责人与更新时间，默认按更新时间倒序。"],
        ["关键词搜索", "支持按" + ent + "名称或编号搜索，输入关键词后实时过滤结果。"],
        ["条件筛选", "支持按状态、类型与时间范围筛选，结果数量准确并可一键重置。"],
        ["新建入口", "列表右上角提供【新建】入口，创建成功后返回列表并可立即查到。"],
        ["批量操作", "支持勾选多条" + ent + "进行批量导出、删除或状态变更。"],
        ["详情查看", "点击列表行进入" + ent + "详情，查看完整字段与历史记录。"],
        ["报表导出", "支持按当前筛选条件导出列表，导出内容与页面展示一致。"],
        ["权限隔离", "仅展示当前角色权限范围内的数据，无权限操作不展示入口。"],
        ["操作日志", "记录" + ent + "的新建、修改与删除操作，可追溯到操作人与时间。"],
      ],
    };
  }
  return {
    what: "从「" + mod + "」进入常用流程，减少在系统内的跳转次数。",
    steps: [
      "点击【" + mod + "】，卡片按使用频率排序展示。",
      "点击任意卡片进入对应流程。",
      "点击【固定】可将常用入口置顶到首页。",
      "点击【编辑】可更新卡片标题与说明，保存后立即生效。",
    ],
    note: "卡片内容会随你的使用情况调整，仅展示当前角色有权访问的入口。",
    tip: "常用入口固定在首页后，再次打开可直接进入。",
    figure: "功能入口",
    points: [
      ["入口卡片", "以卡片展示" + mod + "的常用入口，点击进入对应流程。"],
      ["搜索定位", "支持按名称搜索" + mod + "内的内容，快速定位目标。"],
      ["常用置顶", "支持将常用入口固定在首页，下次打开直接进入。"],
      ["内容维护", "支持更新卡片标题与说明，保存后立即生效。"],
      ["权限控制", "按角色控制入口的可见范围，无权限入口不展示。"],
      ["使用统计", "记录各入口的访问次数，并据此调整展示排序。"],
    ],
  };
}

function extraModulePoints(mod, text) {
  const raw = String(text || "");
  const esc = String(mod).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let m = null;
  try {
    const re = new RegExp(esc + "[^：:。；\\n]{0,6}[：:]([^。；\\n]+)");
    m = re.exec(raw);
  } catch (e) { m = null; }
  if (!m) return [];
  const seen = {};
  const out = [];
  const body = m[1].replace(/按[^，,。；;]{1,20}?(筛选|查询|搜索|排序|统计)/g, "多条件$1");
  body.split(/[、，,]/).forEach(function (seg) {
    const rawSeg = String(seg || "").trim();
    if (/^(按|以|对|通过|根据|在|每|针对)/.test(rawSeg)) return;
    if (/的/.test(rawSeg) && rawSeg.length > 6) return;
    const v = cleanModuleName(rawSeg.replace(/^(支持|包括|包含|覆盖|主要有|含|具备)/, ""));
    if (v.length < 2 || v.length > 10 || v.indexOf("：") >= 0) return;
    if (seen[v] || /^(支持|可以|能够|需要|实现|提供|质量|服务|交付|原因|时间|结果|评分|结论)$/.test(v)) return;
    seen[v] = 1;
    out.push([v, "支持在「" + mod + "」中完成" + v + "，操作结果即时反馈并留存记录。"]);
  });
  return out.slice(0, 6);
}

function modulePoints(mod, c) {
  const bp = moduleBlueprint(mod);
  const seen = {};
  const out = [];
  extraModulePoints(mod, c && c.text ? c.text : "").concat(bp.points).forEach(function (pt) {
    if (!pt || seen[pt[0]]) return;
    seen[pt[0]] = 1;
    out.push(pt);
  });
  return out;
}

/* -------------------------------- 用户使用手册 -------------------------------- */

function buildManual(c) {
  const meta = materialMeta(c);
  const mods = materialModules(c);
  const useMods = mods.slice(0, 6);
  const users = c.users || "内部员工";
  const roleList = String(users).split("、").filter(Boolean);
  const chapters = [
    { t: "一、手册说明", secs: ["（一）编写目的", "（二）适用版本与本次更新要点"] },
    { t: "二、界面与入口", secs: ["（一）登录与进入系统", "（二）" + c.title + "页面结构"] },
  ];
  useMods.forEach(function (m, i) {
    chapters.push({ t: cnNum(3 + i) + "、" + m, secs: ["（一）功能说明与入口", "（二）操作步骤", "（三）结果与注意事项"] });
  });
  chapters.push({ t: cnNum(3 + useMods.length) + "、常见问题", secs: [] });

  const L = [];
  function p(s) { L.push(s == null ? "" : s); }
  p("# " + c.title + " 用户使用手册");
  p("");
  p("**" + mods.slice(0, 6).join(" · ") + "**");
  p("");
  p("适用版本：" + meta.ver);
  p("");
  p("编制时间：" + meta.month);
  p("");
  p("本手册依据输入的需求与素材编写，界面、字段与按钮名称以实际版本为准");
  p("");
  p("文中数据均为示例数据，非真实业务数据");
  p("");
  p("## 目录");
  p("");
  chapters.forEach(function (ch) {
    p(ch.t);
    p("");
    ch.secs.forEach(function (s) { p(s); p(""); });
  });

  /* 一、手册说明 */
  p("## 一、手册说明");
  p("");
  p("### （一）编写目的");
  p("");
  p("本手册面向" + users + "，说明「" + c.title + "」的完整操作路径：从" + mods.slice(0, 3).join("、") + "等核心环节入手，帮助使用者在最短时间内完成「" + String(c.goal || "").replace(/[。；]+$/, "") + "」。");
  p("");
  p("为保障更好的体验，建议使用最新版 Chrome 浏览器，并使用管理员分配的账号登录。手册中的名称、记录与账号均为示例数据，不代表真实业务内容。");
  p("");
  p("### （二）适用版本与本次更新要点");
  p("");
  p("本手册基于适用版本 " + meta.ver + " 编写，按输入需求梳理了「" + c.title + "」的功能范围与操作步骤。各模块覆盖内容与主要使用角色如下。");
  p("");
  p("表 1-1 本手册功能范围一览");
  p("");
  p("| 模块 | 覆盖内容 | 主要使用角色 |");
  p("| --- | --- | --- |");
  mods.forEach(function (m, i) {
    const names = modulePoints(m, c).slice(0, 4).map(function (x) { return x[0]; }).join("、");
    const role = roleList.length ? roleList[i % roleList.length] : "全部角色";
    p("| " + m + " | " + names + " | " + role + " |");
  });
  p("");

  /* 二、界面与入口 */
  p("## 二、界面与入口");
  p("");
  p("### （一）登录与进入系统");
  p("");
  p("打开浏览器，输入系统地址，使用管理员分配的账号与密码登录。若忘记密码，请联系所在部门管理员重置。登录后默认进入首页，左侧为功能导航区，顶部为面包屑与账号信息区。");
  p("");
  p("### （二）" + c.title + "页面结构");
  p("");
  p("依次点击" + mods.slice(0, 2).map(function (m) { return "【" + m + "】"; }).join("、") + "进入相关模块。页面由四部分构成，各区域职责如下。");
  p("");
  p("| 区域 | 说明 |");
  p("| --- | --- |");
  p("| 左侧导航 | 按业务模块展示功能入口，支持展开与收起，当前所在模块高亮 |");
  p("| 顶部操作区 | 放置新建、筛选、导出、设置等页面级操作按钮 |");
  p("| 内容区 | 展示列表、表单、看板或详情，是日常操作的主要区域 |");
  p("| 账号与消息区 | 展示当前账号、角色与消息提醒，可进入个人中心或退出登录 |");
  p("");
  p(figureLine("2-1", c.title + "页面总览"));
  p("");

  /* 三、模块章节 */
  useMods.forEach(function (m, i) {
    const chapNo = 3 + i;
    const bp = moduleBlueprint(m);
    const pts = modulePoints(m, c).slice(0, 5);
    p("## " + cnNum(chapNo) + "、" + m);
    p("");
    p(bp.what + "本章介绍「" + m + "」的功能入口、操作步骤与注意事项。");
    p("");
    p("### （一）功能说明与入口");
    p("");
    p("「" + m + "」的核心能力包括" + pts.map(function (x) { return x[0]; }).join("、") + "等。相关操作均在该模块内完成，无需跳转到其他页面。");
    p("");
    p("入口：左侧导航【" + m + "】。有权限的账号登录后可直接看到该菜单。");
    p("");
    p("### （二）操作步骤");
    p("");
    bp.steps.forEach(function (st) { p("- " + st); });
    p("");
    p("### （三）结果与注意事项");
    p("");
    p("操作完成后，结果会即时反映在当前页面，列表、详情与统计随之同步更新；关键操作会记录操作人与操作时间，便于后续查看与追溯。");
    p("");
    p("> 注意：" + bp.note);
    p("");
    p("> 建议：" + bp.tip);
    p("");
    p(figureLine(chapNo + "-1", "「" + m + "」" + bp.figure));
    p("");
  });

  /* 常见问题 */
  const lastNo = 3 + useMods.length;
  const m0 = useMods[0] || "对应模块";
  const m1 = useMods[1] || m0;
  p("## " + cnNum(lastNo) + "、常见问题");
  p("");
  p("本章汇总使用过程中最常见的问题、可能原因与处理方式，排在前面的是优先排查项。如仍未解决，请保留截图与操作时间联系系统管理员。");
  p("");
  p("| 问题 | 排查与处理 |");
  p("| --- | --- |");
  const faq = [
    ["登录后看不到「" + m0 + "」入口", "账号未被授予该模块权限。请联系管理员在【权限配置】中为账号或所在部门授予对应的使用者权限"],
    ["「" + m0 + "」列表是空的", "先确认搜索关键词与筛选条件是否过窄；仍为空说明当前角色没有该类数据权限，请联系管理员确认"],
    ["提交时提示字段缺失或格式错误", "按提示定位到标红的字段，补全带 * 的必填项后重新提交，已填内容不会丢失"],
    ["提交成功但状态没有变化", "刷新页面或进入详情查看当前进度；流程停留超过预期时联系流程负责人"],
    ["「" + m1 + "」中的结果与预期不一致", "先确认统计周期、时间范围与统计口径，再对照明细逐条核对"],
    ["导出的内容与页面展示不一致", "确认导出时使用的筛选条件与当前页面一致，必要时重置筛选后重新导出"],
    ["页面打不开或一直处于加载中", "刷新页面或更换最新版 Chrome 浏览器；仍无法访问时联系管理员确认服务状态"],
  ];
  faq.forEach(function (r) { p("| " + r[0] + " | " + r[1] + " |"); });
  p("");
  p("本手册用于产品操作指导，示例数据不代表真实业务；功能界面以实际版本为准，如有调整请以系统内最新页面为准。");
  p("");
  return L.join("\n");
}

/* -------------------------------- 产品功能清单 -------------------------------- */

function buildFeatureList(c) {
  const meta = materialMeta(c);
  const mods = materialModules(c);
  const L = [];
  L.push("# " + c.title + "v" + meta.ver.replace(/^[vV]/, "") + "-产品功能清单");
  L.push("");
  L.push("| 产品模块 | 二级模块 | 三级模块 | 功能点 | 功能说明 |");
  L.push("| --- | --- | --- | --- | --- |");
  mods.forEach(function (m) {
    const pts = modulePoints(m, c).slice(0, 12);
    pts.forEach(function (pt, k) {
      L.push("| " + (k === 0 ? m : "") + " |  |  | " + pt[0] + " | " + String(pt[1]).replace(/\|/g, "／") + " |");
    });
  });
  L.push("");
  return L.join("\n");
}

/* -------------------------------- 产品白皮书 -------------------------------- */

function buildWhitepaper(c) {
  const meta = materialMeta(c);
  const mods = materialModules(c);
  const top = mods.slice(0, 4);
  const users = c.users || "内部员工";
  const roles = String(users).split("、").filter(Boolean);
  const r0 = roles[0] || "业务人员";
  const m0 = top[0] || "核心模块";
  const m1 = top[1] || m0;
  const goalText = String(c.goal || "").replace(/[。；]+$/, "");
  const scenes = [
    { name: m0 + "的日常办理", text: "面向" + r0 + "，每天在【" + m0 + "】中完成查看、新建与跟进等操作。统一的入口与固定的步骤，让重复性事务不再依赖聊天记录和本地表格，新人也能按路径独立完成。" },
    { name: "跨角色协同与流转", text: "当一件事需要" + roles.slice(0, 3).join("、") + "等多方参与时，各角色在【" + m0 + "】【" + m1 + "】中按权限处理各自环节，状态与结果实时同步，减少口头同步与反复确认。" },
    { name: "管理者的进度查看与异常处理", text: "管理者可通过列表、看板与详情页随时查看整体进展与异常项，发现卡点后直接下钻到具体记录并推进处理，不再依赖人工汇总周报。" },
    { name: "数据统计与汇报", text: "关键数据按统一口径在系统内沉淀，报表可按当前筛选与周期直接导出，周会与月度汇报使用同一套数据，避免多份表格口径不一致。" },
    { name: "新成员上手与培训", text: "功能入口、操作路径与注意事项沉淀在系统与手册中，新成员按岗位授权后即可在权限范围内完成操作，培训成本显著降低。" },
  ];

  const L = [];
  function p(s) { L.push(s == null ? "" : s); }
  p("# " + c.title + " 产品白皮书");
  p("");
  p("产品版本：" + meta.ver);
  p("");
  p("日　　期：" + meta.day);
  p("");
  p("## 目录");
  p("");
  p("1  产品概述");
  p("");
  p("1.1  产品定位");
  p("");
  p("1.2  核心价值");
  p("");
  p("2  产品架构");
  p("");
  p("2.1  总体架构");
  p("");
  p("2.2  分层说明");
  p("");
  p("3  核心功能");
  p("");
  mods.forEach(function (m, i) { p("3." + (i + 1) + "  " + m); p(""); });
  p("4  典型应用场景");
  p("");
  scenes.forEach(function (s, i) { p("4." + (i + 1) + "  " + s.name); p(""); });

  /* 1 产品概述 */
  p("## 1  产品概述");
  p("");
  p("### 1.1  产品定位");
  p("");
  p("「" + c.title + "」定位为面向" + users + "的一体化工作平台，围绕「" + goalText + "」构建完整的业务闭环。平台把分散在聊天、表格与个人经验中的操作收敛到统一入口，让每一项工作都有明确的路径、明确的责任人与可回溯的结果。");
  p("");
  p("平台覆盖" + mods.slice(0, 5).join("、") + "等核心场景，既服务于" + r0 + "的日常操作，也为管理者提供过程可视与结果可查的抓手。" + (c.team ? "针对多角色协作的场景，平台按角色划分可见范围与操作权限，保证各环节衔接顺畅、边界清晰。" : "平台按角色划分可见范围与操作权限，保证数据安全与职责清晰。"));
  p("");
  p("在产品理念上，「" + c.title + "」坚持" + (c.regulated ? "安全可靠、全程可控、持续演进" : "简单好用、过程透明、持续演进") + "：优先把高频、刚性的流程做顺，再通过配置与扩展逐步覆盖更多场景，避免一次性堆叠功能带来的使用负担。");
  p("");
  p("### 1.2  核心价值");
  p("");
  p("围绕「" + goalText + "」，「" + c.title + "」的价值可以从四个层面理解：让" + r0 + "用得顺、让企业用得放心、让管理者管得住、让能力可持续扩展。");
  p("");
  p("**高效便捷：把分散的操作收进一个入口**");
  p("");
  p("过去完成一件事往往要在多个表格、聊天窗口与线下文档之间来回切换，信息重复录入且容易遗漏。「" + c.title + "」把" + top.join("、") + "等高频操作收敛到统一入口，按固定的步骤引导操作，单件事的完成路径更短、重复劳动更少。");
  p("");
  p("对" + r0 + "而言，常用功能触手可及，操作结果即时反馈；对团队而言，统一的操作路径降低了沟通与交接成本，新成员也能快速上手。");
  p("");
  p("**安全可靠：权限与数据边界清晰**");
  p("");
  p("平台按角色控制可见范围与操作权限，" + r0 + "只能看到职责范围内的数据与入口；敏感操作提供二次确认与校验，避免误操作带来的数据风险。");
  p("");
  p("数据在系统内结构化沉淀，配合操作日志与权限审计，既满足日常协作需要，也为合规与审计提供依据。");
  p("");
  p("**全程可控：过程留痕、结果可度量**");
  p("");
  p("关键操作记录操作人、操作时间与变更内容，流程状态实时可见，管理者可以随时查看进展、定位卡点，而不必等到事后人工汇总。");
  p("");
  p("统一的数据口径让统计与汇报使用同一套数据，减少口径不一致导致的争议，让管理动作从经验判断转向基于事实的讨论。");
  p("");
  p("**持续演进：模块化设计支撑扩展**");
  p("");
  p("各模块按业务边界解耦，能力以配置与组件的方式组织，新增场景可以在既有框架内平滑扩展，无需推翻重建。");
  p("");
  p("平台预留与外部系统对接的标准接口，可随业务发展逐步接入更多数据与能力，保护既有投入。");
  p("");

  /* 2 产品架构 */
  p("## 2  产品架构");
  p("");
  p("### 2.1  总体架构");
  p("");
  p("「" + c.title + "」采用分层解耦、模块协同的总体架构：纵向覆盖从基础资源到业务应用的完整链路，横向贯穿权限、安全、日志与运营治理。各层之间通过标准接口通信，任一层的调整不影响其他层的稳定运行。");
  p("");
  p("在部署形态上，平台以浏览器访问为主，无需安装额外客户端；业务能力集中部署、统一升级，用户侧始终使用最新版本。");
  p("");
  p(figureLine("1", c.title + "总体架构"));
  p("");
  p("### 2.2  分层说明");
  p("");
  p("整体架构自下而上分为五层，各层职责如下。");
  p("");
  p("- **基础设施层**：提供计算、存储、网络与运行环境，保障系统稳定、弹性与可扩展。");
  p("- **数据资源层**：统一管理" + mods.slice(0, 3).join("、") + "等业务数据与操作记录，提供结构化存储、检索与统计基础。");
  p("- **业务能力层**：将" + mods.slice(0, 4).join("、") + "等业务能力封装为可复用服务，支撑多种场景组合调用。");
  p("- **交互接入层**：提供统一的 Web 管理端与消息提醒入口，按角色呈现菜单、页面与操作。");
  p("- **治理与安全层**：提供组织与角色管理、权限配置、操作日志与系统配置，贯穿各层保障安全合规。");
  p("");

  /* 3 核心功能 */
  p("## 3  核心功能");
  p("");
  p("本章按业务模块介绍「" + c.title + "」的核心能力。每个模块均从功能定位与关键能力两方面展开，覆盖" + r0 + "日常使用的主要路径。");
  p("");
  let fig = 1;
  mods.forEach(function (m, i) {
    const bp = moduleBlueprint(m);
    const pts = modulePoints(m, c).slice(0, 6);
    p("### 3." + (i + 1) + "  " + m);
    p("");
    p(bp.what + "该模块把相关操作集中在一个页面内完成，减少跨页面跳转与重复录入。");
    p("");
    p("在功能上，「" + m + "」覆盖" + pts.slice(0, 4).map(function (x) { return x[0]; }).join("、") + "等能力。" + pts.slice(0, 2).map(function (x) { return String(x[1]); }).join(""));
    p("");
    p(pts[2] ? pts.slice(2, 4).map(function (x) { return String(x[1]); }).join("") : bp.tip);
    p("");
    fig++;
    p(figureLine(String(fig), "「" + m + "」" + bp.figure));
    p("");
  });

  /* 4 典型应用场景 */
  p("## 4  典型应用场景");
  p("");
  p("围绕" + users + "的日常工作，「" + c.title + "」可覆盖从日常办理、协同流转到管理决策的多类场景。以下为典型应用方式。");
  p("");
  scenes.forEach(function (s, i) {
    p("### 4." + (i + 1) + "  " + s.name);
    p("");
    p(s.text);
    p("");
  });
  return L.join("\n");
}

function buildMaterial(kind, c) {
  if (kind === "manual") return buildManual(c);
  if (kind === "features") return buildFeatureList(c);
  return buildWhitepaper(c);
}

function materialSummary(kind, c) {
  const mods = materialModules(c);
  if (kind === "manual") return "面向 " + c.users + " 的操作手册，覆盖 " + mods.slice(0, 3).join("、") + " 等 " + mods.length + " 个模块";
  if (kind === "features") return "按产品模块归集的功能点与功能说明，共 " + mods.length + " 个模块";
  return "定位、核心价值、产品架构、核心功能与典型应用场景";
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
  const hintModules = [];
  let docFirstTitle = "";
  for (let i = 0; i < docIds.length; i++) {
    try {
      const r = await ctx.db.getRecord({ databaseId: DOCS_DB, recordId: docIds[i] });
      const row = (r && r.result !== undefined) ? r.result : r;
      const f = rowFields(row);
      if (f && txt(f["标题"])) {
        if (!docFirstTitle) docFirstTitle = txt(f["标题"]);
        const modList = txt(f["模块清单"]).split("|").map(function (x) { return x.trim(); }).filter(Boolean);
        modList.forEach(function (m) { if (hintModules.indexOf(m) < 0) hintModules.push(m); });
        docParts.push("【需求文档】" + txt(f["标题"]) + "\n目标：" + txt(f["一句话目标"]) + "\n模块：" + modList.join("、") + "\n" + txt(f["文档内容"]).slice(0, 3000));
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
        protoParts.push("【原型】" + txt(f["名称"]) + "\n页面模块：" + txt(f["页面清单"]).replace(/\|/g, "、") + "\n说明：" + splitProtoVersion(txt(f["描述"])).description.slice(0, 400));
      }
    } catch (e) { /* 读取失败的原型跳过 */ }
  }

  const warnings = [];
  const sourceUrl = safeText(input && input.sourceUrl, 1000);
  let urlText = "";
  let urlTitle = "";
  if (sourceUrl) {
    if (!/^https?:\/\//i.test(sourceUrl)) {
      warnings.push("链接需以 http:// 或 https:// 开头，已忽略该链接");
    } else {
      try {
        const res = await ctx.http.request({
          method: "GET",
          url: sourceUrl,
          headers: { accept: "text/html,application/xhtml+xml", "user-agent": UA },
        });
        if (res && res.status === 200) {
          const html = String(res.body || "");
          const tm = html.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i) || html.match(/property=["']og:title["'][^>]*content=["']([^"']{0,200})["']/i);
          urlTitle = tm ? decodeEntities(tm[1].replace(/\s+/g, " ").trim()) : "";
          const t = htmlToText(html);
          if (t.length >= 80) urlText = t.slice(0, 4000);
          else warnings.push("链接页面正文抓取不到（可能是动态渲染或需要登录），可把正文复制粘贴到素材内容里");
        } else {
          warnings.push("链接返回 " + ((res && res.status) || "异常") + "，未能读取页面内容");
        }
      } catch (e) {
        warnings.push("链接打开失败：" + safeText(e && e.message, 80) + "，可把正文复制粘贴到素材内容里");
      }
    }
  }
  const urlParts = urlText ? ["【参考链接】" + (urlTitle || sourceUrl) + "\n" + urlText] : [];

  const combined = [requirement, sourceTextRaw, urlParts.join("\n\n"), docParts.join("\n\n"), protoParts.join("\n\n")]
    .filter(Boolean)
    .join("\n\n")
    .trim();
  if (combined.length < 20) {
    return { items: [], error: "素材与需求合计太短，至少输入 20 字以上" + (warnings.length ? "；" + warnings[0] : "") };
  }
  const kindsIn = Array.isArray(input && input.kinds) ? input.kinds : [];
  const kinds = [];
  kindsIn.forEach(function (k) {
    if (MATERIAL_KINDS[k] && kinds.indexOf(k) < 0) kinds.push(k);
  });
  if (!kinds.length) return { items: [], error: "至少选择一种物料类型" };

  let baseTitle = docFirstTitle || protoFirstTitle || urlTitle || "";
  if (!baseTitle && sourceTextRaw.trim().length >= 12) baseTitle = guessTitle(sourceTextRaw, splitClauses(sourceTextRaw));
  if (!baseTitle) baseTitle = guessTitle(combined, splitClauses(combined));
  const ctxInput = Object.assign({}, input, { sourceText: combined, hintModules: hintModules });
  if (!safeText(ctxInput.title, 60)) ctxInput.title = baseTitle;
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
  return { items: items, title: c.title, source: sourceKey, folderId: folderId, warnings: warnings, urlChars: urlText.length };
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
