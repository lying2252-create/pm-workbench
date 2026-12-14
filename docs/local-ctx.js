// 本地演示后端适配层
// 作用：GitHub Pages 只有静态托管，没有 WorkBuddy 的私有后端。
// 这里把 private/backend.js 原样跑在浏览器里，用 localStorage 充当日志/文档/原型/物料四张表，
// 用 fetch 代替服务端 HTTP 请求，从而让同一份业务逻辑在纯静态站点上可用。

import * as backend from "./backend.js";

const STORE_KEY = "pm-workbench-db-v1";

function loadAll() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || "{}") || {};
  } catch (e) {
    return {};
  }
}

function saveAll(db) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(db));
  } catch (e) {
    console.warn("[pm-workbench] 本地存储写入失败，可能是容量上限", e);
  }
}

function table(db, id) {
  if (!db[id]) db[id] = [];
  return db[id];
}

function newId() {
  return "loc" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// 平台真实返回的字段值是普通值（文本/选项/日期字符串），
// 而业务逻辑里会写成 {text}/{select}/{date} 的形式写库，这里统一降成普通值。
function plain(props) {
  const out = {};
  Object.keys(props || {}).forEach(function (k) {
    const v = props[k];
    if (v && typeof v === "object" && !Array.isArray(v)) {
      out[k] = v.date != null ? String(v.date) : v.select != null ? String(v.select) : v.text != null ? String(v.text) : String(v.name != null ? v.name : "");
    } else {
      out[k] = v;
    }
  });
  return out;
}

function cell(row, key) {
  const f = row && row.fields ? row.fields : {};
  const v = f[key];
  if (v == null) return "";
  if (typeof v === "object") {
    if (v.date != null) return String(v.date);
    if (v.text != null) return String(v.text);
    if (v.select != null) return String(v.select);
    if (v.name != null) return String(v.name);
    return JSON.stringify(v);
  }
  return String(v);
}

function hitFilter(row, filter) {
  if (!filter) return true;
  if (filter.property && typeof filter.property === "object") {
    const p = filter.property;
    const key = p.property;
    const expect = p.text && p.text.equals != null ? String(p.text.equals) : "";
    return expect === "" || cell(row, key) === expect;
  }
  if (filter.property) {
    return filter.value == null || cell(row, filter.property) === String(filter.value);
  }
  return true;
}

function sortRows(rows, sorts) {
  if (!Array.isArray(sorts) || !sorts.length) return rows;
  const out = rows.slice();
  out.sort(function (a, b) {
    for (let i = 0; i < sorts.length; i++) {
      const key = sorts[i] && sorts[i].property;
      const dir = (sorts[i] && sorts[i].direction) === "descending" ? -1 : 1;
      const va = cell(a, key);
      const vb = cell(b, key);
      if (va === vb) continue;
      return va > vb ? dir : -dir;
    }
    return 0;
  });
  return out;
}

const ctx = {
  db: {
    async query(args) {
      const db = loadAll();
      const rows = table(db, args && args.databaseId);
      let list = rows.filter(function (r) { return hitFilter(r, args && args.filter); });
      list = sortRows(list, args && args.sorts);
      const size = (args && args.pageSize) || 200;
      return { results: list.slice(0, size), hasMore: false, nextCursor: null };
    },
    async addRecord(args) {
      const db = loadAll();
      const fields = plain((args && (args.properties || args.fields)) || {});
      const row = { _id: newId(), fields: fields };
      table(db, args && args.databaseId).push(row);
      saveAll(db);
      return { result: row, id: row._id };
    },
    async updateRecord(args) {
      const db = loadAll();
      const rows = table(db, args && args.databaseId);
      for (let i = 0; i < rows.length; i++) {
        if (rows[i]._id === (args && args.recordId)) {
          rows[i].fields = Object.assign({}, rows[i].fields, plain((args && (args.properties || args.fields)) || {}));
          saveAll(db);
          return { result: rows[i], id: rows[i]._id };
        }
      }
      return { result: null };
    },
    async getRecord(args) {
      const db = loadAll();
      const rows = table(db, args && args.databaseId);
      for (let i = 0; i < rows.length; i++) {
        if (rows[i]._id === (args && args.recordId)) return { result: rows[i] };
      }
      return { result: null };
    },
  },

  http: {
    async request(args) {
      const url = args && args.url;
      if (!url) throw new Error("缺少 url");
      const res = await fetch(url, {
        method: (args && args.method) || "GET",
        headers: (args && args.headers) || {},
        body: args && args.body,
        mode: "cors",
        redirect: "follow",
      });
      const body = await res.text();
      return { status: res.status, headers: {}, body: body };
    },
  },
};

async function callTool(name, args) {
  const fn = backend[name];
  if (typeof fn !== "function") {
    return { isError: true, content: [{ type: "text", text: "未知工具：" + name }] };
  }
  try {
    const out = await fn(args || {}, ctx);
    return { structuredContent: out == null ? {} : out };
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: String((e && e.message) || e).slice(0, 200) }] };
  }
}

window.__SMART_PAGE__ = {
  workbench: {
    callTool: callTool,
    async getContext() {
      return { caller: { uid: "local-demo", name: "本地演示" }, mode: "local" };
    },
  },
};
