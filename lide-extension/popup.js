const PAGE_SIZE = 50;
const NAME_BATCH = 40;
const REACTION_ORDER = ["heart", "angry", "laugh", "cry"];
const REACTION_LABELS = {
  heart: "Srdíčko",
  angry: "Naštvaný",
  laugh: "Smích",
  cry: "Smutek",
};

const COLUMNS = [
  "id",
  "parent_id",
  "root_id",
  "level",
  "name",
  "created",
  "heart",
  "angry",
  "laugh",
  "cry",
  "content",
];

const ui = {};
let current = null;
let dismissed = null;
let loadGeneration = 0;

mount();
watchNavigation();
syncToUrl();

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "toggle-panel") togglePanel();
});

function mount() {
  const pageStyle = document.createElement("style");
  pageStyle.textContent = "html.lide-diskuze-open { margin-right: 480px !important; }";
  document.documentElement.append(pageStyle);

  const host = document.createElement("aside");
  host.id = "lide-diskuze-host";
  host.hidden = true;
  const shadow = host.attachShadow({ mode: "open" });
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = chrome.runtime.getURL("panel.css");
  const panel = document.createElement("div");
  panel.className = "panel";
  panel.innerHTML = `
    <header>
      <p class="brand">Lidé.cz</p>
      <h1>Diskuze</h1>
      <p id="article" class="article"></p>
      <button id="close" class="close" type="button" aria-label="Zavřít">×</button>
    </header>
    <p id="status" class="status">Načítám diskusi…</p>
    <section id="report" hidden>
      <div class="metrics">
        <div class="metric">
          <strong id="comment-count">0</strong>
          <span>komentářů</span>
        </div>
        <div class="metric">
          <strong id="people-count">0</strong>
          <span>komentujících</span>
        </div>
        <div class="metric">
          <p class="when"><b>OD</b><span id="date-from">—</span></p>
          <p class="when"><b>DO</b><span id="date-to">—</span></p>
        </div>
      </div>
      <h2>Top 5 přispěvatelů</h2>
      <ol id="top-names"></ol>
      <h2>Nejsilnější komentář podle reakce</h2>
      <div id="reactions"></div>
      <div class="actions">
        <button id="export" class="primary" type="button">Stáhnout Excel se všemi komentáři</button>
        <button id="reload" class="text" type="button">Načíst znovu</button>
      </div>
    </section>
  `;
  shadow.append(link, panel);
  document.documentElement.append(host);

  ui.host = host;
  ui.status = shadow.querySelector("#status");
  ui.report = shadow.querySelector("#report");
  ui.article = shadow.querySelector("#article");
  ui.exportButton = shadow.querySelector("#export");
  ui.reloadButton = shadow.querySelector("#reload");
  ui.commentCount = shadow.querySelector("#comment-count");
  ui.peopleCount = shadow.querySelector("#people-count");
  ui.dateFrom = shadow.querySelector("#date-from");
  ui.dateTo = shadow.querySelector("#date-to");
  ui.names = shadow.querySelector("#top-names");
  ui.reactions = shadow.querySelector("#reactions");

  shadow.querySelector("#close").addEventListener("click", closePanel);
  ui.reloadButton.addEventListener("click", () => {
    if (!current?.canonical) return;
    load(current.canonical, location.href, { refresh: true });
  });
  ui.exportButton.addEventListener("click", () => {
    if (!current?.rows?.length) return;
    const blob = rowsToXlsx(orderRows(current.rows));
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(blob);
    anchor.download = fileName(current.canonical);
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
  });
}

function watchNavigation() {
  let last = location.href;
  const notify = () => {
    if (location.href === last) return;
    last = location.href;
    syncToUrl();
  };
  window.addEventListener("popstate", notify);
  setInterval(notify, 500);
}

async function syncToUrl() {
  const canonical = canonicalFromUrl(location.href);
  if (!canonical) {
    dismissed = null;
    setOpen(false);
    return;
  }
  if (dismissed === canonical) {
    setOpen(false);
    return;
  }
  setOpen(true);
  ui.article.textContent = canonical;
  if (current?.canonical === canonical && current.rows?.length) {
    render(current);
    return;
  }
  try {
    const cached = await readCache(canonical);
    if (canonicalFromUrl(location.href) !== canonical || dismissed === canonical) return;
    if (cached?.rows?.length) {
      current = cached;
      render(cached);
      return;
    }
  } catch {
    // Když cache selže, načte se diskuze znovu.
  }
  load(canonical, location.href, { refresh: false }).catch((error) => {
    showMessage(error.message || String(error), true);
  });
}

function togglePanel() {
  const canonical = canonicalFromUrl(location.href);
  if (!canonical) return;
  if (!ui.host.hidden) {
    closePanel();
    return;
  }
  dismissed = null;
  syncToUrl();
}

function closePanel() {
  dismissed = canonicalFromUrl(location.href);
  setOpen(false);
}

function setOpen(open) {
  ui.host.hidden = !open;
  document.documentElement.classList.toggle("lide-diskuze-open", open);
}

async function load(canonical, pageUrl, { refresh }) {
  const generation = ++loadGeneration;
  ui.report.hidden = true;
  ui.exportButton.disabled = true;
  showMessage("Načítám diskusi…");
  if (refresh) await chrome.storage.session.remove(cacheKey(canonical));

  const html = await fetchText(pageUrl);
  const discussionId = extractDiscussionId(html, canonical);
  if (!discussionId) throw new Error("Na stránce jsem nenašel id diskuze.");
  if (generation !== loadGeneration) return;
  const title = html.match(/<title>(.*?)<\/title>/)?.[1] || canonical;
  ui.article.textContent = decodeTitle(title);

  const rows = [];
  const seen = new Set();
  let after = null;
  let total = null;

  while (true) {
    const data = await gql("https://www.lide.cz/api/diskuze", COMMENTS_QUERY, {
      discussionId,
      after,
      first: PAGE_SIZE,
      sort: ["CREATED_DATE_ASC", "ID_ASC"],
    });
    const connection = data.comments;
    total = connection.totalCount;
    const edges = connection.edges || [];
    for (const edge of edges) {
      const node = edge.node;
      if (!node || seen.has(node.id)) continue;
      seen.add(node.id);
      rows.push(toRow(node));
    }
    if (generation !== loadGeneration) return;
    showMessage(`Načítám komentáře… ${rows.length.toLocaleString("cs-CZ")} / ${Number(total).toLocaleString("cs-CZ")}`);
    const nextCursor = connection.pageInfo?.endCursor;
    if (!connection.pageInfo?.hasNextPage || edges.length === 0 || nextCursor === after) break;
    after = nextCursor;
    await delay(120);
  }

  if (generation !== loadGeneration) return;
  await fillNames(rows);
  if (generation !== loadGeneration) return;
  const snapshot = {
    canonical,
    pageUrl,
    title: ui.article.textContent,
    total,
    rows,
  };
  current = snapshot;
  try {
    await writeCache(canonical, snapshot);
  } catch {
    // Souhrn se ukáže i když se cache nevejde.
  }
  render(snapshot);
}

function render(snapshot) {
  const rows = snapshot.rows;
  ui.commentCount.textContent = rows.length.toLocaleString("cs-CZ");
  ui.peopleCount.textContent = uniquePeople(rows).toLocaleString("cs-CZ");
  const range = commentRange(rows);
  ui.dateFrom.textContent = range.from;
  ui.dateTo.textContent = range.to;
  ui.article.textContent = snapshot.title || snapshot.canonical;

  const names = ui.names;
  names.replaceChildren();
  for (const person of topContributors(rows)) {
    const item = document.createElement("li");
    const who = document.createElement("span");
    who.className = "name";
    who.textContent = person.name;
    const count = document.createElement("span");
    count.className = "count";
    count.textContent = person.count.toLocaleString("cs-CZ");
    item.append(who, count);
    names.append(item);
  }

  const reactions = ui.reactions;
  reactions.replaceChildren();
  for (const hit of topReactions(rows)) {
    const card = document.createElement("article");
    card.className = "reaction";
    const header = document.createElement("header");
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = REACTION_LABELS[hit.type] || hit.type;
    const count = document.createElement("strong");
    count.textContent = hit.count.toLocaleString("cs-CZ");
    header.append(tag, count);
    const who = document.createElement("p");
    who.className = "who";
    who.textContent = hit.row.name || "(bez jména)";
    const snip = document.createElement("p");
    snip.className = "snip";
    snip.textContent = hit.row.content;
    card.append(header, who, snip);
    reactions.append(card);
  }

  ui.status.hidden = true;
  ui.report.hidden = false;
  ui.exportButton.disabled = rows.length === 0;
}

function showMessage(text, isError = false) {
  ui.status.hidden = false;
  ui.status.textContent = text;
  ui.status.classList.toggle("error", isError);
}

function commentRange(rows) {
  const times = rows.map((row) => row.created).filter(Boolean).sort();
  if (!times.length) return { from: "—", to: "—" };
  return { from: formatShort(times[0]), to: formatShort(times[times.length - 1]) };
}

function formatShort(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Prague",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type) => parts.find((part) => part.type === type)?.value || "";
  return `${value("day")}.${value("month")}.${value("year")} ${value("hour")}:${value("minute")}`;
}

function canonicalFromUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== "www.lide.cz" && parsed.hostname !== "lide.cz") return null;
    if (!parsed.pathname.startsWith("/diskuze/")) return null;
    const rest = decodeURIComponent(parsed.pathname.slice("/diskuze/".length)).replace(/\/+$/, "");
    return rest || null;
  } catch {
    return null;
  }
}

function extractDiscussionId(html, canonical) {
  const pattern = /discussionId\\?":\\?"(RGlzY3Vzc2lvbk5vZGU6[^"\\]+)/g;
  const escaped = canonical.replaceAll("/", "\\/");
  let match;
  let fallback = null;
  while ((match = pattern.exec(html))) {
    fallback ||= match[1];
    const before = html.slice(Math.max(0, match.index - 4000), match.index);
    if (before.includes(canonical) || before.includes(escaped)) return match[1];
  }
  return fallback;
}

function decodeTitle(title) {
  const box = document.createElement("textarea");
  box.innerHTML = title;
  return box.value.replace(/\s+/g, " ").trim();
}

function toRow(node) {
  const reactions = {};
  for (const item of node.reactionsCount || []) {
    const name = item?.reactionType?.name;
    if (name) reactions[name] = item.count || 0;
  }
  return {
    id: node.id,
    parentId: node.parentComment?.id || null,
    rootId: null,
    level: node.level ?? null,
    userId: node.user?.id || null,
    name: null,
    created: node.createdDate || "",
    heart: reactions.heart || 0,
    angry: reactions.angry || 0,
    laugh: reactions.laugh || 0,
    cry: reactions.cry || 0,
    reactions,
    content: (node.content || "").replace(/\s+/g, " ").trim(),
  };
}

async function fillNames(rows) {
  const ids = [...new Set(rows.map((row) => row.userId).filter(Boolean))];
  const names = new Map();
  for (let index = 0; index < ids.length; index += NAME_BATCH) {
    const data = await gql("https://www.lide.cz/api/lide", NAMES_QUERY, {
      ids: ids.slice(index, index + NAME_BATCH),
    });
    for (const node of data.nodes || []) {
      if (node?.id) names.set(node.id, node.name || "");
    }
    await delay(80);
  }
  for (const row of rows) row.name = names.get(row.userId) || "(bez jména)";
}

function uniquePeople(rows) {
  return new Set(rows.map((row) => row.userId).filter(Boolean)).size;
}

function topContributors(rows) {
  const counts = new Map();
  for (const row of rows) {
    const key = row.userId || row.name || "(bez jména)";
    const item = counts.get(key) || { name: row.name || "(bez jména)", count: 0 };
    item.count += 1;
    if (row.name) item.name = row.name;
    counts.set(key, item);
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "cs"))
    .slice(0, 5);
}

function topReactions(rows) {
  const best = new Map();
  for (const row of rows) {
    for (const [type, count] of Object.entries(row.reactions || {})) {
      if (!count) continue;
      const current = best.get(type);
      if (!current || count > current.count || (count === current.count && row.created > current.row.created)) {
        best.set(type, { type, count, row });
      }
    }
  }
  return [...best.values()].sort((a, b) => reactionRank(a.type) - reactionRank(b.type));
}

function reactionRank(type) {
  const index = REACTION_ORDER.indexOf(type);
  return index === -1 ? REACTION_ORDER.length : index;
}

function orderRows(rows) {
  const parents = new Map(rows.map((row) => [row.id, row.parentId]));
  for (const row of rows) row.rootId = rootOf(row.id, parents);
  const threadCreated = new Map();
  for (const row of rows) {
    if (!row.parentId) threadCreated.set(row.id, row.created || "");
  }
  return rows.slice().sort((a, b) => {
    const threadA = threadCreated.get(a.rootId) || a.created || "";
    const threadB = threadCreated.get(b.rootId) || b.created || "";
    return (
      threadA.localeCompare(threadB) ||
      (a.rootId || "").localeCompare(b.rootId || "") ||
      (a.created || "").localeCompare(b.created || "") ||
      a.id.localeCompare(b.id)
    );
  });
}

function rootOf(id, parents) {
  const seen = new Set();
  while (parents.get(id) && !seen.has(id)) {
    seen.add(id);
    id = parents.get(id);
  }
  return id;
}

function fileName(canonical) {
  const id = canonical.match(/(\d{5,})/)?.[1] || "diskuze";
  return `komentare-${id}.xlsx`;
}

function cacheKey(canonical) {
  return `discussion:${canonical}`;
}

async function readCache(canonical) {
  const data = await chrome.storage.session.get(cacheKey(canonical));
  return data[cacheKey(canonical)] || null;
}

async function writeCache(canonical, snapshot) {
  await chrome.storage.session.set({ [cacheKey(canonical)]: snapshot });
}

async function fetchText(url) {
  const response = await fetch(url, { credentials: "omit" });
  if (!response.ok) throw new Error(`Stránka vrátila HTTP ${response.status}.`);
  return response.text();
}

async function gql(endpoint, query, variables) {
  const response = await fetch(endpoint, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) throw new Error(`API vrátilo HTTP ${response.status}.`);
  const body = await response.json();
  if (body.errors?.length) throw new Error(body.errors[0].message || "GraphQL chyba.");
  return body.data;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const COMMENTS_QUERY = `
query DiscussionPage(
  $discussionId: ID!
  $after: String
  $first: Int!
  $sort: [CommentNodeSortEnum]!
) {
  comments(
    discussionId: $discussionId
    after: $after
    first: $first
    sort: $sort
    status_nin: [DELETED]
  ) {
    totalCount
    pageInfo { hasNextPage endCursor }
    edges {
      node {
        id
        content
        level
        createdDate
        parentComment { id }
        user { id }
        reactionsCount { count reactionType { name } }
      }
    }
  }
}`;

const NAMES_QUERY = `
query($ids: [GlobalID!]!) {
  nodes(ids: $ids) {
    ... on UserNode { id name }
  }
}`;

function rowsToXlsx(rows) {
  const header = COLUMNS;
  const body = rows.map((row) => [
    row.id,
    row.parentId || "",
    row.rootId || "",
    row.level ?? "",
    row.name || "",
    formatPrague(row.created),
    row.heart,
    row.angry,
    row.laugh,
    row.cry,
    row.content.slice(0, 32767),
  ]);
  return zipStore([
    { name: "[Content_Types].xml", data: contentTypesXml() },
    { name: "_rels/.rels", data: rootRelsXml() },
    { name: "xl/workbook.xml", data: workbookXml() },
    { name: "xl/_rels/workbook.xml.rels", data: workbookRelsXml() },
    { name: "xl/styles.xml", data: stylesXml() },
    { name: "xl/worksheets/sheet1.xml", data: sheetXml(header, body) },
  ]);
}

function formatPrague(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Prague",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function sheetXml(header, body) {
  const lastRow = body.length + 1;
  const rows = [header, ...body]
    .map((values, rowIndex) => {
      const cells = values
        .map((value, columnIndex) => cellXml(columnIndex, rowIndex + 1, value, rowIndex === 0))
        .join("");
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:K${lastRow}"/>
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <cols>
    <col min="1" max="3" width="34" customWidth="1"/>
    <col min="4" max="4" width="8" customWidth="1"/>
    <col min="5" max="5" width="24" customWidth="1"/>
    <col min="6" max="6" width="20" customWidth="1"/>
    <col min="7" max="10" width="10" customWidth="1"/>
    <col min="11" max="11" width="80" customWidth="1"/>
  </cols>
  <sheetData>${rows}</sheetData>
  <autoFilter ref="A1:K${lastRow}"/>
</worksheet>`;
}

function cellXml(columnIndex, rowNumber, value, isHeader) {
  const ref = `${columnLetter(columnIndex)}${rowNumber}`;
  if (!isHeader && typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
  const style = isHeader ? ` s="1"` : columnIndex === 10 ? ` s="2"` : "";
  return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

function columnLetter(index) {
  let n = index + 1;
  let letters = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function xmlEscape(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function contentTypesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;
}

function rootRelsXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;
}

function workbookXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Komentáře" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;
}

function workbookRelsXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
}

function stylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
  </cellXfs>
</styleSheet>`;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipStore(files) {
  const encoder = new TextEncoder();
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.data);
    const crc = crc32(data);
    const local = pack([
      u32(0x04034b50),
      u16(20),
      u16(0),
      u16(0),
      u16(time),
      u16(date),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(name.length),
      u16(0),
    ]);
    parts.push(local, name, data);
    central.push(
      pack([
        u32(0x02014b50),
        u16(20),
        u16(20),
        u16(0),
        u16(0),
        u16(time),
        u16(date),
        u32(crc),
        u32(data.length),
        u32(data.length),
        u16(name.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
      ]),
      name,
    );
    offset += local.length + name.length + data.length;
  }

  const centralBytes = concatBytes(central);
  const eocd = pack([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(files.length),
    u16(files.length),
    u32(centralBytes.length),
    u32(offset),
    u16(0),
  ]);
  return new Blob([...parts, centralBytes, eocd], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

function u16(value) {
  return new Uint8Array([value & 255, (value >> 8) & 255]);
}

function u32(value) {
  return new Uint8Array([value & 255, (value >> 8) & 255, (value >> 16) & 255, (value >>> 24) & 255]);
}

function pack(parts) {
  return concatBytes(parts);
}

function concatBytes(parts) {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
