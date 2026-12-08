// Metafora.jsx: the Metafora panel for After Effects.
// Pull = bring design updates from Claude into native layers. Push = send your After Effects edits back to the design.
// Run it with File > Scripts > Run Script File, or from the bridge (metafora_launch.jsx). Needs designSync.jsx next to it.

// Metafora: one self-contained panel. In the ScriptUI Panels folder it docks; with File > Scripts > Run Script File it floats.
// The merged build (build/build.py) puts designSync.jsx and pushPatch.jsx in front of this code; there are no other files to install.
if (this instanceof Panel) { $.global.__mfPanel = this; }
function mfDefaultDir() { var f = new Folder(Folder.myDocuments.fsName + "/Metafora/current"); return f.fsName; }
var MF_DEFAULT_DIR = mfDefaultDir();
var MF_SYNC = designSync;

var MF_W = 336;
// Palette from the Metafora design (Main.dc.html). Chip fills are the design's translucent tints pre-blended onto the card colour.
var MF_C = {
    bg: [0.137, 0.137, 0.137, 1], card: [0.173, 0.173, 0.173, 1], deep: [0.114, 0.114, 0.114, 1], line: [0.227, 0.227, 0.227, 1],
    text: [0.9, 0.9, 0.9, 1], muted: [0.66, 0.66, 0.66, 1], dim: [0.56, 0.56, 0.56, 1], white: [1, 1, 1, 1],
    blue: [0.216, 0.557, 0.941, 1], blueText: [0.353, 0.643, 0.961, 1], blueSoft: [0.549, 0.753, 1, 1], ink: [0.05, 0.1, 0.17, 1],
    green: [0.357, 0.769, 0.541, 1], amber: [0.949, 0.761, 0.42, 1], off: [0.29, 0.29, 0.29, 1], box: [0.478, 0.478, 0.478, 1]
};
var MF_CHIP = {
    Changed: { bg: [0.18, 0.243, 0.31, 1], fg: [0.549, 0.753, 1, 1] }, Edited: { bg: [0.18, 0.243, 0.31, 1], fg: [0.549, 0.753, 1, 1] },
    New: { bg: [0.204, 0.267, 0.231, 1], fg: [0.498, 0.831, 0.627, 1] }, Restored: { bg: [0.204, 0.267, 0.231, 1], fg: [0.498, 0.831, 0.627, 1] },
    Removed: { bg: [0.294, 0.231, 0.231, 1], fg: [0.949, 0.627, 0.627, 1] }, Conflict: { bg: [0.298, 0.267, 0.212, 1], fg: [0.949, 0.761, 0.42, 1] },
    Animated: { bg: [0.22, 0.22, 0.22, 1], fg: [0.784, 0.784, 0.784, 1] }
};
var MF_VERSION = "0.53";
// Keep one state object across re-runs of this file, so an already open window keeps working.
var MF = $.global.__MF = $.global.__MF || { win: null, tab: "pull", pullRows: [], pushRows: [], pushData: null };
MF.logEntries = MF.logEntries || [];
if (MF.removeOn === undefined) { MF.removeOn = false; }
if (!MF.pushMode) { MF.pushMode = "update"; }
if (!MF.dir) { MF.dir = app.settings.haveSetting("Metafora", "dir") ? app.settings.getSetting("Metafora", "dir") : MF_DEFAULT_DIR; }

function mfPen(g, c, wd) { return g.newPen(g.PenType.SOLID_COLOR, c, wd || 1); }
function mfBrush(g, c) { return g.newBrush(g.BrushType.SOLID_COLOR, c); }
function mfFg(el, c) { try { el.graphics.foregroundColor = mfPen(el.graphics, c); } catch (e) { } }
function mfFont(style, size) { return ScriptUI.newFont("Helvetica", style, size); }
// Redraw a drawn control. Skip controls inside a hidden tab: toggling .visible on them would make them show through the active tab.
function mfTabOf(el) {
    var p = el.parent;
    while (p) { if (p === MF.pullG) { return "pull"; } if (p === MF.pushG) { return "push"; } if (p === MF.logG) { return "log"; } if (p === MF.chatG) { return "chat"; } p = p.parent; }
    return "";
}
function mfRedraw(el) {
    try { var t = mfTabOf(el); if (t && t !== MF.tab) { return; } el.visible = false; el.visible = true; } catch (e) { }
}
function mfRedrawTree(g) {
    for (var i = 0; i < g.children.length; i++) {
        var c = g.children[i];
        if (c.mfDraw || c.mfKind) { mfRedraw(c); }
        if (c.children && c.children.length) { mfRedrawTree(c); }
    }
}

function mfFill(g, W, H, c) { g.newPath(); g.rectPath(0, 0, W, H); g.fillPath(mfBrush(g, c)); }
function mfRR(g, x, y, w, h, r, c) {
    var br = mfBrush(g, c); r = Math.min(r, w / 2, h / 2);
    g.newPath(); g.rectPath(x + r, y, w - 2 * r, h); g.fillPath(br);
    g.newPath(); g.rectPath(x, y + r, w, h - 2 * r); g.fillPath(br);
    g.newPath(); g.ellipsePath(x, y, 2 * r, 2 * r); g.fillPath(br);
    g.newPath(); g.ellipsePath(x + w - 2 * r, y, 2 * r, 2 * r); g.fillPath(br);
    g.newPath(); g.ellipsePath(x, y + h - 2 * r, 2 * r, 2 * r); g.fillPath(br);
    g.newPath(); g.ellipsePath(x + w - 2 * r, y + h - 2 * r, 2 * r, 2 * r); g.fillPath(br);
}
function mfTW(g, s, f) { return g.measureString(s, f).width; }
function mfStrAt(g, s, c, x, yMid, f) { var ms = g.measureString(s, f); g.drawString(s, mfPen(g, c), x, yMid - ms.height / 2, f); }
function mfFit(g, s, f, maxW) {
    if (maxW <= 0) { return ""; }
    if (mfTW(g, s, f) <= maxW) { return s; }
    while (s.length > 1 && mfTW(g, s + "…", f) > maxW) { s = s.substring(0, s.length - 1); }
    return s + "…";
}
function mfLine(g, pts, c, wd) {
    g.newPath(); g.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) { if (pts[i] === null) { i++; g.moveTo(pts[i][0], pts[i][1]); } else { g.lineTo(pts[i][0], pts[i][1]); } }
    g.strokePath(mfPen(g, c, wd));
}

// A drawing surface: a button whose look comes from draw(g, W, H, el). Clicks go to onClick if given.
function mfSurface(parent, w, h, draw, onClick) {
    var b = parent.add("button", undefined, "");
    b.preferredSize = [w, h]; b.mfDraw = draw;
    b.onDraw = function () { this.mfDraw(this.graphics, this.size.width, this.size.height, this); };
    if (onClick) { b.onClick = function () { onClick(this); }; }
    return b;
}

function mfLog(msg, dir) {
    var d = new Date();
    function z(n) { return n < 10 ? "0" + n : "" + n; }
    MF.logEntries.unshift({ time: z(d.getHours()) + ":" + z(d.getMinutes()), dir: dir || "•", text: msg });
    if (MF.logEntries.length > 40) { MF.logEntries.pop(); }
    if (MF.logList) { mfRenderLog(); }
}
function mfStatus(msg) { MF.status.text = msg; }
function mfSetMsg(tab, msg) { MF[tab + "Msg"] = msg; if (MF.tab === tab) { MF.status.text = msg; } }

// Buttons: primary (blue), ghost (outlined) and seg (segmented control half).
function mfBtn(parent, label, w, h, kind, onClick) {
    var b = parent.add("button", undefined, label);
    b.preferredSize = [w, h]; b.mfLabel = label; b.mfKind = kind; b.mfOn = false;
    b.onDraw = function () {
        var g = this.graphics, W = this.size.width, H = this.size.height, f = mfFont("BOLD", 12), fg = MF_C.text, k = this.mfKind;
        mfFill(g, W, H, k === "seg" ? MF_C.deep : MF_C.bg);
        if (k === "primary") {
            if (this.mfDone) { mfRR(g, 0, 0, W, H, 4, MF_C.green); fg = MF_C.ink; }
            else if (this.mfDisabled) { mfRR(g, 0, 0, W, H, 4, [0.227, 0.227, 0.227, 1]); fg = MF_C.muted; }
            else { mfRR(g, 0, 0, W, H, 4, MF_C.blue); fg = MF_C.ink; }
        } else if (k === "seg") {
            if (this.mfOn) { mfRR(g, 2, 2, W - 4, H - 4, 3, MF_C.blue); fg = MF_C.ink; } else { fg = [0.85, 0.85, 0.85, 1]; }
            f = mfFont("BOLD", 11);
        } else {
            mfRR(g, 0, 0, W, H, 4, [0.267, 0.267, 0.267, 1]); mfRR(g, 1, 1, W - 2, H - 2, 3, MF_C.bg);
            if (this.mfDisabled) { fg = MF_C.muted; }
        }
        var ms = g.measureString(this.mfLabel, f);
        g.drawString(this.mfLabel, mfPen(g, fg), (W - ms.width) / 2, (H - ms.height) / 2, f);
    };
    b.onClick = function () { if (!this.mfDisabled) { onClick(); } };
    return b;
}
function mfSetLabel(b, label) { b.mfLabel = label; mfRedraw(b); }

function mfText(parent, text, color, w, bold, trunc) {
    var t = parent.add("statictext", undefined, text, trunc ? { truncate: "end" } : undefined);
    if (w) { t.preferredSize.width = w; }
    t.graphics.font = mfFont(bold ? "BOLD" : "REGULAR", 11);
    mfFg(t, color);
    return t;
}
function mfHint(parent, text) {
    var t = parent.add("statictext", undefined, text, { multiline: true });
    t.preferredSize = [MF_W, 40]; t.graphics.font = mfFont("REGULAR", 11); mfFg(t, MF_C.dim);
    return t;
}

function mfFindComp(name) {
    for (var i = 1; i <= app.project.numItems; i++) {
        var it = app.project.item(i);
        if (it instanceof CompItem && (it.comment === "claude-design:" + name || it.name === name)) { return it; }
    }
    return null;
}
function mfDir() { return String(MF.dir).replace(/\/+$/, ""); }

// ---- chrome: header, link bar, tabs, footer ---------------------------------------------------------
function mfDrawBrand(g, W, H) {
    mfFill(g, W, H, MF_C.bg);
    var o = 0, s = 22 / 32, y0 = (H - 22) / 2;
    function P(x, y) { return [o + 2 + x * s, y0 + y * s]; }
    mfLine(g, [P(27, 10), P(6, 10), null, P(11.5, 4.5), P(6, 10), P(11.5, 15.5)], MF_C.blueSoft, 2.2);
    mfLine(g, [P(5, 22), P(26, 22), null, P(20.5, 16.5), P(26, 22), P(20.5, 27.5)], MF_C.blue, 2.2);
    mfStrAt(g, "Metafora", MF_C.white, 32, H / 2, mfFont("BOLD", 15));
}
function mfDrawState(g, W, H) {
    mfFill(g, W, H, MF_C.bg);
    var s = MF.linked ? "Linked" : "Not linked", f = mfFont("REGULAR", 11), tw = mfTW(g, s, f), x = W - 6 - tw;
    mfStrAt(g, s, MF_C.muted, x, H / 2, f);
    g.newPath(); g.ellipsePath(x - 12, H / 2 - 3, 6, 6); g.fillPath(mfBrush(g, MF.linked ? MF_C.green : MF_C.amber));
}
function mfDrawGear(g, W, H) {
    mfFill(g, W, H, MF_C.bg);
    var c = [0.78, 0.78, 0.78, 1], x0 = (W - 15) / 2, y0 = (H - 15) / 2;
    mfLine(g, [[x0, y0 + 4], [x0 + 15, y0 + 4], null, [x0, y0 + 11], [x0 + 15, y0 + 11]], c, 1.4);
    g.newPath(); g.ellipsePath(x0 + 9, y0 + 2, 4, 4); g.fillPath(mfBrush(g, c));
    g.newPath(); g.ellipsePath(x0 + 3, y0 + 9, 4, 4); g.fillPath(mfBrush(g, c));
}
function mfDrawLink(g, W, H) {
    mfFill(g, W, H, MF_C.bg); mfRR(g, 0, 0, W, H, 4, MF_C.card);
    var fb = mfFont("BOLD", 11), fr = mfFont("REGULAR", 11), a = MF.linkDesign || "No design", b = MF.linkComp || "no comp yet", x = 10;
    mfStrAt(g, a, MF_C.white, x, H / 2, fb); x += mfTW(g, a, fb) + 12;
    mfLine(g, [[x, H / 2 - 2], [x + 11, H / 2 - 2], null, [x + 8, H / 2 - 5], [x + 11, H / 2 - 2], [x + 8, H / 2 + 1], null, [x + 11, H / 2 + 3], [x, H / 2 + 3], null, [x + 3, H / 2], [x, H / 2 + 3], [x + 3, H / 2 + 6]], MF_C.blueText, 1.2);
    x += 24;
    var lay = "", lw = 0;
    if (MF.linkLayers) { lay = MF.linkLayers + " layer"; if (MF.linkLayers !== 1) { lay += "s"; } lw = mfTW(g, lay, fr) + 10; }
    mfStrAt(g, mfFit(g, b, fb, W - x - lw - 10), MF_C.white, x, H / 2, fb);
    if (lay) { mfStrAt(g, lay, MF_C.muted, W - 10 - mfTW(g, lay, fr), H / 2, fr); }
}
function mfTabCount(k) { var n = MF.tabCount ? MF.tabCount[k] : 0; return n || 0; }
function mfDrawTab(g, W, H, el) {
    mfFill(g, W, H, MF_C.bg);
    var on = (MF.tab === el.mfKey), f = mfFont("BOLD", 12), n = mfTabCount(el.mfKey), cs = n ? "" + n : "", pw = cs ? mfTW(g, cs, mfFont("REGULAR", 10)) + 12 : 0;
    var tw = mfTW(g, el.mfLabelText, f), total = tw + (cs ? 5 + pw : 0), x = (W - total) / 2;
    g.newPath(); g.rectPath(0, H - 1, W, 1); g.fillPath(mfBrush(g, MF_C.line));
    if (on) { g.newPath(); g.rectPath(0, H - 2, W, 2); g.fillPath(mfBrush(g, MF_C.blue)); }
    mfStrAt(g, el.mfLabelText, on ? MF_C.white : MF_C.muted, x, H / 2 - 1, f);
    if (cs) { mfRR(g, x + tw + 5, H / 2 - 9, pw, 16, 8, [0.212, 0.212, 0.212, 1]); mfStrAt(g, cs, [0.85, 0.85, 0.85, 1], x + tw + 5 + 6, H / 2 - 1, mfFont("REGULAR", 10)); }
}
function mfDrawFoot(g, W, H) {
    mfFill(g, W, H, MF_C.deep);
    var f = mfFont("REGULAR", 11);
    mfStrAt(g, MF.footer || "", MF_C.dim, 10, H / 2, f);
    var r = "Auto-sync off"; mfStrAt(g, r, MF_C.dim, W - 10 - mfTW(g, r, f), H / 2, f);
}
function mfChrome() {
    var k, n = 0;
    if (!MF.win) { return; }
    for (k in MF.tabs) { if (MF.tabs.hasOwnProperty(k)) { mfRedraw(MF.tabs[k]); } }
    mfRedraw(MF.stateS); mfRedraw(MF.linkS); mfRedraw(MF.footS);
}

// ---- list rendering ------------------------------------------------------------------------------
function mfClear(g) { while (g.children.length) { g.remove(g.children[0]); } }
function mfDrawRow(g, W, H, el) {
    var row = el.mfRow, chip = MF_CHIP[row.status] || MF_CHIP.Changed;
    mfFill(g, W, H, MF_C.bg); mfRR(g, 0, 0, W, H, 4, MF_C.card);
    var y = (H - 14) / 2;
    if (row.noCheck) { mfRR(g, 10, y, 14, 14, 3, [0.227, 0.227, 0.227, 1]); mfRR(g, 11.5, y + 1.5, 11, 11, 2, MF_C.card); }
    else if (row.checked) { mfRR(g, 10, y, 14, 14, 3, MF_C.blue); mfLine(g, [[13.5, y + 7.3], [16.3, y + 10], [20.8, y + 4.4]], MF_C.ink, 1.8); }
    else { mfRR(g, 10, y, 14, 14, 3, MF_C.box); mfRR(g, 11.5, y + 1.5, 11, 11, 2, MF_C.card); }
    var fb = mfFont("BOLD", 12), fr = mfFont("REGULAR", 11), fc = mfFont("BOLD", 10);
    var cw = mfTW(g, row.status, fc) + 14, cx = W - 10 - cw;
    mfRR(g, cx, (H - 17) / 2, cw, 17, 8.5, chip.bg); mfStrAt(g, row.status, chip.fg, cx + 7, H / 2, fc);
    var name = mfFit(g, row.label, fb, 112), nx = 32;
    mfStrAt(g, name, MF_C.text, nx, H / 2, fb);
    var dx = nx + mfTW(g, name, fb) + 8;
    mfStrAt(g, mfFit(g, row.desc, fr, cx - 8 - dx), MF_C.muted, dx, H / 2, fr);
}
function mfRender(container, rows, onChange) {
    mfClear(container);
    for (var i = 0; i < rows.length; i++) {
        (function (row) {
            var s = mfSurface(container, MF_W, 34, mfDrawRow, function (el) { if (row.noCheck) { return; } row.checked = !row.checked; mfRedraw(el); if (onChange) { onChange(); } });
            s.mfRow = row; s.alignment = ["fill", "top"];
        })(rows[i]);
    }
    MF.win.layout.layout(true);
    mfChrome();
}
function mfCount(rows) { var n = 0; for (var i = 0; i < rows.length; i++) { if (rows[i].checked && !rows[i].noCheck) { n++; } } return n; }
function mfPlural(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }

function mfRenderLog() {
    mfClear(MF.logList);
    if (!MF.logEntries.length) { mfHint(MF.logList, "No activity yet."); }
    for (var i = 0; i < MF.logEntries.length && i < 9; i++) {
        var s = mfSurface(MF.logList, MF_W, 28, function (g, W, H, el) {
            var e = el.mfEntry, f = mfFont("REGULAR", 11);
            mfFill(g, W, H, MF_C.bg); g.newPath(); g.rectPath(0, H - 1, W, 1); g.fillPath(mfBrush(g, [0.18, 0.18, 0.18, 1]));
            mfStrAt(g, e.time, MF_C.dim, 0, H / 2, f); mfStrAt(g, e.dir, MF_C.blueText, 44, H / 2, mfFont("BOLD", 12));
            mfStrAt(g, mfFit(g, e.text, mfFont("REGULAR", 12), W - 66), MF_C.text, 62, H / 2, mfFont("REGULAR", 12));
        });
        s.mfEntry = MF.logEntries[i]; s.alignment = ["fill", "top"];
    }
    if (MF.win) { MF.win.layout.layout(true); mfChrome(); }
}

// ---- pull ------------------------------------------------------------------------------------------
function mfPullCheck() {
    var dir = mfDir(), scene = ds_loadJson(dir + "/scene.json");
    if (!scene) { mfSetMsg("pull", "No scene.json in " + dir); MF.pullRows = []; MF.linked = false; MF.linkDesign = ""; MF.linkComp = ""; MF.tabCount.pull = 0; mfRender(MF.pullList, MF.pullRows); mfPullButton(); mfChrome(); return; }
    var comp = mfFindComp(scene.name), rows = [], existing = {}, hashes = {}, i, id;
    MF.linkDesign = scene.title || scene.name; MF.linkComp = comp ? comp.name : ""; MF.linkLayers = comp ? comp.numLayers : 0; MF.linked = !!comp;
    if (MF.linkDesign === MF.linkComp) { MF.linkDesign = "Claude design"; }
    var conflict = {}, syBy = {};
    if (comp) {
        for (i = 1; i <= comp.numLayers; i++) {
            var ly = comp.layer(i);
            if (ly.comment && ly.comment.indexOf("cd:") === 0) { var pr = ly.comment.substring(3).split("@@"); existing[pr[0]] = ly; hashes[pr[0]] = pr.length > 1 ? pr[1] : ""; }
        }
        var base = ds_loadJson(dir + "/" + scene.name + ".baseline.json");
        if (base) { var d = ds_diff(base, ds_snapshot(comp)); for (i = 0; i < d.changes.length; i++) { conflict[d.changes[i].id] = true; } }
    }
    var sy = ds_loadJson(dir + "/" + scene.name + ".synced.json");
    if (sy && sy.nodes) { for (i = 0; i < sy.nodes.length; i++) { syBy[sy.nodes[i].id] = sy.nodes[i]; } }
    var ctx = { sceneDir: dir }, ids = {};
    for (i = 0; i < scene.nodes.length; i++) {
        var node = scene.nodes[i]; ids[node.id] = true;
        var label = node.name + (node.type === "text" ? " (text)" : "");
        if (!existing[node.id]) { rows.push({ id: node.id, label: label, desc: ds_describeNodes(null, node), status: "New", checked: true }); continue; }
        if (existing[node.id].name.indexOf("[removed] ") === 0) { rows.push({ id: node.id, label: label, desc: "Back in the design", status: "Restored", checked: true }); continue; }
        if (hashes[node.id] === ds_nodeHash(ctx, node)) { continue; }
        var cf = !!conflict[node.id];
        rows.push({ id: node.id, label: label, desc: ds_describeNodes(syBy[node.id], node), status: cf ? "Conflict" : "Changed", checked: !cf });
    }
    for (id in existing) {
        if (!existing.hasOwnProperty(id) || id.indexOf("|") !== -1 || ids[id] || existing[id].name.indexOf("[removed]") === 0) { continue; }
        rows.push({ id: id, label: existing[id].name, desc: "Deleted in the design", status: "Removed", checked: MF.removeOn });
    }
    MF.pullRows = rows; MF.pullScene = scene;
    MF.tabCount.pull = rows.length;
    mfSetMsg("pull", rows.length ? "Claude has " + mfPlural(rows.length, "change") + " for " + scene.name : scene.name + " is up to date");
    mfRender(MF.pullList, rows, mfPullButton);
    mfPullButton(); mfChrome();
}
function mfPullButton() {
    var n = mfCount(MF.pullRows);
    MF.pullBtn.mfDisabled = (n === 0); MF.pullBtn.mfDone = false;
    var pl = "Up to date";
    if (n) { pl = "Pull " + mfPlural(n, "change"); } else if (MF.pullRows.length) { pl = "Select changes"; }
    mfSetLabel(MF.pullBtn, pl);
}
function mfPullApply() {
    var scene = MF.pullScene; if (!scene) { return; }
    var only = [], rem = [], i;
    for (i = 0; i < MF.pullRows.length; i++) { var r = MF.pullRows[i]; if (!r.checked) { continue; } if (r.status === "Removed") { rem.push(r.id); } else { only.push(r.id); } }
    var res;
    try { res = JSON.parse(MF_SYNC({ scenePath: mfDir() + "/scene.json", compName: scene.name, onlyIds: only, removeIds: rem })); }
    catch (e) { mfLog("Pull failed: " + e.toString()); mfStatus("Pull failed: " + e.toString()); return; }
    var msg = "Pulled " + mfPlural(res.created + res.updated, "layer") + " (" + res.created + " new)" + (res.skippedAnimatedProps ? ", " + res.skippedAnimatedProps + " keyframed kept" : "") + (res.errors.length ? ", " + res.errors.length + " errors" : "");
    if (res.disabled || res.removed) { msg += ", " + mfPlural((res.disabled || 0) + (res.removed || 0), "layer") + " marked removed"; }
    mfLog(msg + (res.errors.length ? ": " + res.errors[0] : ""), "←");
    mfPullCheck(); mfPushCheck();
    mfSetMsg("pull", msg);
    MF.pullBtn.mfDone = true; mfSetLabel(MF.pullBtn, "Pulled");
}
function mfPullAll() {
    var scene = MF.pullScene; if (!scene) { return; }
    if (!confirm("Re-pull everything from the design?\n\nThis overwrites static edits you made in After Effects. Keyframes and expressions are kept.")) { return; }
    var res;
    try { res = JSON.parse(MF_SYNC({ scenePath: mfDir() + "/scene.json", compName: scene.name, force: true })); }
    catch (e) { mfLog("Re-pull failed: " + e.toString()); mfSetMsg("pull", "Re-pull failed: " + e.toString()); return; }
    var msg = "Re-pulled " + mfPlural(res.created + res.updated, "layer") + (res.errors.length ? ", " + res.errors.length + " errors" : "");
    mfLog(msg, "←"); mfPullCheck(); mfPushCheck(); mfSetMsg("pull", msg);
}
function mfToggleRemove() {
    MF.removeOn = !MF.removeOn;
    for (var i = 0; i < MF.pullRows.length; i++) { if (MF.pullRows[i].status === "Removed") { MF.pullRows[i].checked = MF.removeOn; } }
    mfRedraw(MF.switchS); mfRender(MF.pullList, MF.pullRows, mfPullButton); mfPullButton();
}

// ---- push ------------------------------------------------------------------------------------------
function mfPushCheck() {
    var dir = mfDir(), scene = ds_loadJson(dir + "/scene.json");
    if (!scene) { mfSetMsg("push", "No scene.json in " + dir); return; }
    var comp = mfFindComp(scene.name), base = ds_loadJson(dir + "/" + scene.name + ".baseline.json");
    if (!comp || !base) { MF.pushRows = []; MF.tabCount.push = 0; mfSetMsg("push", "Pull this design first so Metafora has something to compare against."); mfRender(MF.pushList, MF.pushRows); mfPushButton(); mfChrome(); return; }
    var cur = ds_snapshot(comp), d = ds_diff(base, cur), rows = [], i;
    for (i = 0; i < d.changes.length; i++) {
        var c = d.changes[i];
        rows.push({ id: c.id, label: c.element + (c.role === "text" ? " (text)" : ""), desc: ds_describeProps(c.props), status: "Edited", checked: true });
    }
    for (i = 0; i < d.skipped.length; i++) { rows.push({ id: d.skipped[i].id, label: ds_elementOf(d.skipped[i].id), desc: d.skipped[i].why, status: "Animated", checked: false, noCheck: true }); }
    MF.pushRows = rows; MF.pushData = { diff: d, cur: cur, base: base, comp: scene.name };
    MF.tabCount.push = d.changes.length;
    var tot = comp.numLayers; MF.footer = tot + " layers · " + Math.max(0, tot - d.changes.length) + " in sync · " + d.changes.length + " modified";
    mfSetMsg("push", d.changes.length ? "After Effects has " + mfPlural(d.changes.length, "edit") + " since the last sync" : "No edits in After Effects since the last sync");
    mfRender(MF.pushList, rows, mfPushButton);
    mfPushButton(); mfChrome();
}
function mfPushButton() {
    var n = mfCount(MF.pushRows);
    MF.pushBtn.mfDisabled = (n === 0); MF.pushBtn.mfDone = false;
    var ql = "Nothing to push";
    if (n) { ql = (MF.pushMode === "chat") ? "Save " + mfPlural(n, "edit") + " for Claude" : "Push " + mfPlural(n, "edit") + " to the design"; }
    else if (MF.pushRows.length) { ql = "Select edits"; }
    mfSetLabel(MF.pushBtn, ql);
}
function mfPushApply() {
    var pd = MF.pushData; if (!pd) { return; }
    var dir = mfDir(), sel = {}, picked = [], i;
    for (i = 0; i < MF.pushRows.length; i++) { if (MF.pushRows[i].checked && !MF.pushRows[i].noCheck) { sel[MF.pushRows[i].id] = true; } }
    for (i = 0; i < pd.diff.changes.length; i++) { if (sel[pd.diff.changes[i].id]) { picked.push(pd.diff.changes[i]); } }
    if (!picked.length) { return; }
    ds_saveJson(dir + "/push_changes.json", { changes: picked, skipped: pd.diff.skipped });
    var design = new File(dir + "/design.html"), note = "", acceptedN = 0;
    if (design.exists && MF.pushMode !== "chat") {
        var rep = null;
        try {
            design.encoding = "UTF-8"; design.open("r"); var src = design.read(); design.close();
            var pr = pp_patch(src, { changes: picked, skipped: pd.diff.skipped });
            design.encoding = "UTF-8"; design.open("w"); design.write(pr.html); design.close();
            rep = pr.report;
        } catch (e) { rep = null; note = "could not patch design.html (" + e.toString() + ")"; }
        if (rep) {
            var okEl = {}, k;
            for (k = 0; k < rep.applied.length; k++) { okEl[rep.applied[k].element] = true; }
            var textFail = {};
            for (k = 0; k < rep.skipped.length; k++) { if (rep.skipped[k].element && String(rep.skipped[k].why).indexOf("text not replaced") === 0) { textFail[rep.skipped[k].element] = true; } }
            for (i = 0; i < picked.length; i++) {
                var pc = picked[i], p = pc.props, textOnlyMove = (pc.role === "text" && pc.hasBox && !(p.text !== undefined || p.fill !== undefined || p.fontSize !== undefined));
                if (textFail[pc.element] && p.text !== undefined) { continue; }
                if (okEl[pc.element] && !textOnlyMove) { pd.base.layers[pc.id] = pd.cur.layers[pc.id]; acceptedN++; }
            }
            if (acceptedN) { ds_saveJson(dir + "/" + pd.comp + ".baseline.json", pd.base); }
            note = acceptedN + " written to design.html";
            if (acceptedN < picked.length) {
                var why = "the box layer carries the move";
                if (rep.skipped.length) { why = rep.skipped[0].why; }
                note += ", " + (picked.length - acceptedN) + " not applied (" + why + ")";
            }
        }
    } else { note = "saved push_changes.json, ask Claude to apply it to the design"; }
    var msg = "Push: " + note;
    mfLog(msg, "→"); mfPushCheck(); mfSetMsg("push", msg);
    if (MF.pushMode !== "chat" && acceptedN) { MF.pushBtn.mfDone = true; mfSetLabel(MF.pushBtn, "Sent"); }
}

// ---- window ----------------------------------------------------------------------------------------
// ---- chat ------------------------------------------------------------------------------------------
var MF_MODEL = "claude-sonnet-5-5";
var MF_SYSTEM = "You are Claude inside the Metafora panel in Adobe After Effects. The user's comp was built from an HTML design. Answer briefly. " +
    "When the user asks you to change layers, reply with one short sentence and then a fenced block tagged metafora-actions containing a JSON array of edits, e.g.\n```metafora-actions\n[{\"layer\":\"Title\",\"prop\":\"position\",\"value\":[540,300]}]\n```\n" +
    "Allowed props: position [x,y], scale [x,y] in percent, rotation degrees, opacity 0-100, text (string, text layers only), fill (hex like #FF6600, shape layers only). " +
    "Use the exact layer names from the context. Never invent layers. Only propose edits when asked.";

function mfKey() { return app.settings.haveSetting("Metafora", "apiKey") ? app.settings.getSetting("Metafora", "apiKey") : ""; }
function mfJsonString(o) { return JSON.stringify(o); }

function mfContext() {
    var comp = app.project.activeItem;
    if (!(comp instanceof CompItem)) { return "No composition is active."; }
    var out = ["Comp: " + comp.name + " " + comp.width + "x" + comp.height], i, L, sel = {};
    for (i = 0; i < comp.selectedLayers.length; i++) { sel[comp.selectedLayers[i].index] = true; }
    for (i = 1; i <= comp.numLayers && i <= 60; i++) {
        L = comp.layer(i);
        var line = i + ". " + L.name + (sel[i] ? " [selected]" : "");
        try {
            var t = L.property("ADBE Transform Group");
            var p = t.property("ADBE Position").value;
            line += " pos=" + Math.round(p[0]) + "," + Math.round(p[1]) + " opacity=" + Math.round(t.property("ADBE Opacity").value) + " rot=" + Math.round(t.property("ADBE Rotate Z").value);
        } catch (e) { }
        if (L.property("ADBE Text Properties")) { try { line += " text=\"" + L.property("ADBE Text Properties").property("ADBE Text Document").value.text.replace(/[\r\n]+/g, " / ").substr(0, 60) + "\""; } catch (e2) { } }
        out.push(line);
    }
    return out.join("\n");
}

function mfChatAdd(who, text) {
    MF.chatLog += (MF.chatLog ? "\n\n" : "") + who + ":  " + text;
    MF.chatOut.text = MF.chatLog;
}

function mfApiCall(messages) {
    var key = mfKey();
    if (!key) { return { error: "Add your Anthropic API key first (Set key)." }; }
    var tmp = Folder.temp.fsName, reqF = new File(tmp + "/metafora_req.json"), hdrF = new File(tmp + "/metafora_hdr.txt"), resF = new File(tmp + "/metafora_res.json");
    var body = { model: MF_MODEL, max_tokens: 1024, system: MF_SYSTEM + "\n\nCurrent state:\n" + mfContext(), messages: messages };
    reqF.encoding = "UTF-8"; reqF.open("w"); reqF.write(mfJsonString(body)); reqF.close();
    hdrF.open("w"); hdrF.write("x-api-key: " + key + "\nanthropic-version: 2023-06-01\ncontent-type: application/json\n"); hdrF.close();
    try { system.callSystem('chmod 600 "' + hdrF.fsName + '"'); } catch (e) { }
    if (resF.exists) { resF.remove(); }
    try { system.callSystem('/usr/bin/curl -sS --max-time 120 -H @"' + hdrF.fsName + '" --data-binary @"' + reqF.fsName + '" -o "' + resF.fsName + '" https://api.anthropic.com/v1/messages 2>&1'); } catch (e2) { }
    hdrF.remove(); reqF.remove();
    if (!resF.exists) { return { error: "No response. Check that Preferences > Scripting & Expressions > 'Allow Scripts to Write Files and Access Network' is on, and that you're online." }; }
    resF.encoding = "UTF-8"; resF.open("r"); var raw = resF.read(); resF.close(); resF.remove();
    var r; try { r = JSON.parse(raw); } catch (e3) { return { error: "Bad response: " + raw.substr(0, 160) }; }
    if (r.error) { return { error: (r.error.message || "API error") }; }
    var txt = "", i; for (i = 0; i < r.content.length; i++) { if (r.content[i].type === "text") { txt += r.content[i].text; } }
    return { text: txt };
}

function mfParseActions(text) {
    var m = /```metafora-actions\s*([\s\S]*?)```/.exec(text);
    if (!m) { return null; }
    try { var a = JSON.parse(m[1]); return (a instanceof Array) ? a : null; } catch (e) { return null; }
}
function mfStripActions(text) { return text.replace(/```metafora-actions[\s\S]*?```/, "").replace(/^\s+|\s+$/g, ""); }

function mfFindProp(grp, matchName) {
    var i, p, f;
    for (i = 1; i <= grp.numProperties; i++) {
        p = grp.property(i);
        if (p.matchName === matchName) { return p; }
        if (p.numProperties && p.numProperties > 0) { f = mfFindProp(p, matchName); if (f) { return f; } }
    }
    return null;
}
function mfHex(h) {
    var m = /^#?([0-9a-fA-F]{6})$/.exec(String(h)); if (!m) { return null; }
    return [parseInt(m[1].substr(0, 2), 16) / 255, parseInt(m[1].substr(2, 2), 16) / 255, parseInt(m[1].substr(4, 2), 16) / 255];
}
function mfLayerByName(comp, name) {
    for (var i = 1; i <= comp.numLayers; i++) { if (comp.layer(i).name === name) { return comp.layer(i); } }
    return null;
}
// A lookup table, not a nested ternary: After Effects' ExtendScript evaluated the nested ternary wrongly (position resolved to Rotate Z).
var MF_PROPS = { position: "ADBE Position", scale: "ADBE Scale", rotation: "ADBE Rotate Z", opacity: "ADBE Opacity" };
function mfApplyActions(actions) {
    var comp = app.project.activeItem, done = 0, fails = [], i;
    if (!(comp instanceof CompItem)) { return { done: 0, fails: ["No active comp"] }; }
    app.beginUndoGroup("Metafora chat edits");
    for (i = 0; i < actions.length; i++) {
        var a = actions[i], L = mfLayerByName(comp, a.layer), tag = a.layer + "." + a.prop;
        try {
            if (!L) { fails.push(tag + ": no such layer"); continue; }
            var tr = L.property("ADBE Transform Group"), p;
            if (a.prop === "position" || a.prop === "scale" || a.prop === "rotation" || a.prop === "opacity") {
                p = tr.property(MF_PROPS[a.prop]);
                if (p.numKeys > 0 || p.expressionEnabled) { fails.push(tag + ": animated, skipped"); continue; }
                if (a.prop === "position" && p.dimensionsSeparated !== undefined && p.dimensionsSeparated) {
                    var px = tr.property("ADBE Position_0"), py = tr.property("ADBE Position_1");
                    if (!(a.value instanceof Array) || a.value.length < 2) { fails.push(tag + ": needs [x,y]"); continue; }
                    if (px.numKeys > 0 || py.numKeys > 0) { fails.push(tag + ": animated, skipped"); continue; }
                    px.setValue(a.value[0]); py.setValue(a.value[1]); done++; continue;
                }
                if (a.prop === "opacity" || a.prop === "rotation") { if (typeof a.value !== "number") { fails.push(tag + ": needs a number"); continue; } p.setValue(a.value); }
                else { if (!(a.value instanceof Array) || a.value.length < 2) { fails.push(tag + ": needs [x,y]"); continue; } var cur = p.value, nx = Number(a.value[0]), ny = Number(a.value[1]);
                    if (isNaN(nx) || isNaN(ny)) { fails.push(tag + ": needs numbers"); continue; }
                    try { p.setValue([nx, ny]); }
                    catch (e3) { p.setValue([nx, ny, (cur.length > 2 ? cur[2] : 0)]); } }
            } else if (a.prop === "text") {
                var tp = L.property("ADBE Text Properties"); if (!tp) { fails.push(tag + ": not a text layer"); continue; }
                var dp = tp.property("ADBE Text Document"); if (dp.numKeys > 0) { fails.push(tag + ": animated, skipped"); continue; }
                var td = dp.value; td.text = String(a.value).replace(/\n/g, "\r"); dp.setValue(td);
            } else if (a.prop === "fill") {
                var c = mfHex(a.value); if (!c) { fails.push(tag + ": bad color"); continue; }
                var tpp = L.property("ADBE Text Properties");
                if (tpp) { var tdp = tpp.property("ADBE Text Document"); if (tdp.numKeys > 0) { fails.push(tag + ": animated, skipped"); continue; } var tdv = tdp.value; tdv.fillColor = c; tdp.setValue(tdv); done++; continue; }
                var root = L.property("ADBE Root Vectors Group"); var fp = root ? mfFindProp(root, "ADBE Vector Fill Color") : null;
                if (!fp) { fails.push(tag + ": no fill found"); continue; }
                if (fp.numKeys > 0) { fails.push(tag + ": animated, skipped"); continue; }
                fp.setValue([c[0], c[1], c[2], 1]);
            } else { fails.push(tag + ": unsupported property"); continue; }
            done++;
        } catch (e) { fails.push(tag + ": " + e.toString()); }
    }
    app.endUndoGroup();
    return { done: done, fails: fails };
}

function mfChatSend() {
    var txt = MF.chatIn.text.replace(/^\s+|\s+$/g, "");
    if (!txt) { return; }
    MF.chatIn.text = "";
    mfChatAdd("You", txt);
    MF.chatMsgs.push({ role: "user", content: txt });
    if (MF.chatMsgs.length > 12) { MF.chatMsgs.splice(0, MF.chatMsgs.length - 12); }
    mfStatus("Claude is thinking…"); MF.win.update();
    var r = mfApiCall(MF.chatMsgs);
    if (r.error) { MF.chatMsgs.pop(); mfChatAdd("Metafora", r.error); mfStatus(r.error); mfLog("Chat error: " + r.error, "•"); return; }
    MF.chatMsgs.push({ role: "assistant", content: r.text });
    var acts = mfParseActions(r.text);
    mfChatAdd("Claude", mfStripActions(r.text) || "(no text)");
    MF.pendingActions = acts && acts.length ? acts : null;
    if (MF.pendingActions) {
        var lines = []; for (var i = 0; i < acts.length; i++) { lines.push(acts[i].layer + " → " + acts[i].prop + " = " + JSON.stringify(acts[i].value)); }
        mfChatAdd("Proposed", lines.join("\n"));
    }
    MF.chatApply.mfDisabled = !MF.pendingActions; var applyLbl = "No edits proposed";
    if (MF.pendingActions) { applyLbl = "Apply " + mfPlural(MF.pendingActions.length, "edit"); }
    mfSetLabel(MF.chatApply, applyLbl);
    mfStatus("Ready");
}
function mfChatApplyNow() {
    if (!MF.pendingActions) { return; }
    var res = mfApplyActions(MF.pendingActions), n = MF.pendingActions.length;
    MF.pendingActions = null; MF.chatApply.mfDisabled = true; mfSetLabel(MF.chatApply, "No edits proposed");
    var msg = "Applied " + res.done + " of " + n + (res.fails.length ? ". Skipped: " + res.fails.join("; ") : "");
    mfChatAdd("Metafora", msg); mfLog(msg, "•"); mfStatus(msg);
}
function mfSetKey() {
    var d = new Window("dialog", "Anthropic API key");
    d.orientation = "column"; d.alignChildren = ["fill", "top"];
    d.add("statictext", undefined, "Stored in After Effects preferences on this Mac.");
    var e = d.add("edittext", undefined, ""); e.preferredSize.width = 320;
    var g = d.add("group"); g.alignment = "right"; g.add("button", undefined, "Cancel", { name: "cancel" }); g.add("button", undefined, "Save", { name: "ok" });
    if (d.show() === 1 && e.text) { app.settings.saveSetting("Metafora", "apiKey", e.text.replace(/\s+/g, "")); mfStatus("API key saved"); }
}
function mfBuildChat(stack) {
    MF.chatLog = ""; MF.chatMsgs = []; MF.pendingActions = null;
    MF.chatG = stack.add("group"); MF.chatG.orientation = "column"; MF.chatG.alignChildren = ["fill", "top"]; MF.chatG.spacing = 8;
    MF.chatOut = MF.chatG.add("edittext", undefined, "Ask Claude about this comp, or tell it what to change. Example: move the Title down 40 px.", { multiline: true, readonly: true, scrollable: true });
    MF.chatOut.preferredSize = [MF_W, 150]; MF.chatOut.graphics.font = mfFont("REGULAR", 11);
    MF.chatIn = MF.chatG.add("edittext", undefined, "", { multiline: true, enterKeySignalsOnChange: true });
    MF.chatIn.preferredSize = [MF_W, 44]; MF.chatIn.graphics.font = mfFont("REGULAR", 12);
    MF.chatIn.onChange = function () { /* Return sends via the button; keeps multi-line safe */ };
    var row = MF.chatG.add("group"); row.orientation = "row";
    mfBtn(row, "Send", 86, 32, "primary", mfChatSend);
    MF.chatApply = mfBtn(row, "No edits proposed", 150, 32, "ghost", mfChatApplyNow); MF.chatApply.mfDisabled = true;
    mfBtn(row, "Set key", 90, 32, "ghost", mfSetKey);
}

function mfShowTab(t) {
    MF.tab = t;
    MF.pullG.visible = (t === "pull"); MF.pushG.visible = (t === "push"); MF.logG.visible = (t === "log"); MF.chatG.visible = (t === "chat");
    if (t === "pull") { mfPullCheck(); } else if (t === "push") { mfPushCheck(); } else if (t === "log") { mfRenderLog(); }
    var sm = "";
    if (t === "pull" || t === "push") { sm = MF[t + "Msg"] || ""; }
    else if (t === "chat" && !mfKey()) { sm = "Add your Anthropic API key in Settings to chat."; }
    MF.status.text = sm;
    mfChrome();
    var cur = MF.logG;
    if (t === "pull") { cur = MF.pullG; } else if (t === "push") { cur = MF.pushG; } else if (t === "chat") { cur = MF.chatG; }
    mfRedrawTree(cur);
}

function mfSettings() {
    var d = new Window("dialog", "Metafora settings");
    d.orientation = "column"; d.alignChildren = ["fill", "top"]; d.margins = 16; d.spacing = 10;
    d.add("statictext", undefined, "Design folder (scene.json and design.html)");
    var r = d.add("group"); r.orientation = "row";
    var e = r.add("edittext", undefined, MF.dir); e.preferredSize = [300, 24];
    var br = r.add("button", undefined, "Browse…");
    br.onClick = function () { var f = Folder.selectDialog("Folder with the design (scene.json, design.html)"); if (f) { e.text = f.fsName; } };
    var k = d.add("group"); k.orientation = "row"; k.alignChildren = ["left", "center"];
    k.add("statictext", undefined, mfKey() ? "Anthropic API key: saved" : "Anthropic API key: not set");
    var kb = k.add("button", undefined, mfKey() ? "Change key…" : "Set key…");
    kb.onClick = function () { mfSetKey(); };
    var g = d.add("group"); g.alignment = "right"; g.add("button", undefined, "Cancel", { name: "cancel" }); g.add("button", undefined, "Save", { name: "ok" });
    if (d.show() === 1 && e.text) { MF.dir = e.text; app.settings.saveSetting("Metafora", "dir", e.text); mfShowTab(MF.tab); }
}

function metaforaOpen() {
    var w, docked = ($.global.__mfPanel instanceof Panel);
    if (docked) { w = $.global.__mfPanel; }
    else {
        if ($.global.__mfWin) {
            if ($.global.__mfVersion === MF_VERSION) { try { $.global.__mfWin.show(); mfShowTab(MF.tab); return; } catch (e) { } }
            try { $.global.__mfWin.close(); } catch (e2) { }
            $.global.__mfWin = null;
        }
        w = new Window("palette", "Metafora", undefined, { resizeable: true });
        $.global.__mfWin = w; $.global.__mfVersion = MF_VERSION;
    }
    MF.win = w; MF.tabCount = { pull: 0, push: 0 };
    w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.margins = 12; w.spacing = 8;
    w.graphics.backgroundColor = mfBrush(w.graphics, MF_C.bg);

    var head = w.add("group"); head.orientation = "row"; head.spacing = 0; head.alignChildren = ["left", "center"];
    mfSurface(head, 130, 36, mfDrawBrand);
    MF.stateS = mfSurface(head, 178, 36, mfDrawState);
    mfSurface(head, 28, 36, mfDrawGear, mfSettings);
    MF.linkS = mfSurface(w, MF_W, 30, mfDrawLink); MF.linkS.alignment = ["fill", "top"];

    var tg = w.add("group"); tg.orientation = "row"; tg.spacing = 0; tg.alignment = ["fill", "top"]; MF.tabs = {};
    var defs = [["pull", "Pull"], ["push", "Push"], ["chat", "Chat"], ["log", "History"]];
    for (var q = 0; q < defs.length; q++) {
        (function (k, label) {
            var tb = mfSurface(tg, 84, 32, mfDrawTab, function () { mfShowTab(k); });
            tb.mfKey = k; tb.mfLabelText = label; MF.tabs[k] = tb;
        })(defs[q][0], defs[q][1]);
    }

    MF.status = mfText(w, "", MF_C.muted, MF_W, false, true);

    var stack = w.add("group"); stack.orientation = "stack"; stack.alignChildren = ["fill", "top"];

    // Pull
    MF.pullG = stack.add("group"); MF.pullG.orientation = "column"; MF.pullG.alignChildren = ["fill", "top"]; MF.pullG.spacing = 8;
    MF.switchS = mfSurface(MF.pullG, MF_W, 28, function (g, W, H) {
        mfFill(g, W, H, MF_C.bg); mfStrAt(g, "Remove layers deleted in the design", [0.81, 0.81, 0.81, 1], 0, H / 2, mfFont("REGULAR", 12));
        mfRR(g, W - 32, (H - 18) / 2, 32, 18, 9, MF.removeOn ? MF_C.blue : MF_C.off);
        g.newPath(); g.ellipsePath(W - 32 + (MF.removeOn ? 17 : 3), (H - 18) / 2 + 3, 12, 12); g.fillPath(mfBrush(g, MF_C.white));
    }, mfToggleRemove);
    MF.switchS.alignment = ["fill", "top"];
    mfHint(MF.pullG, "Keyframes and expressions are never overwritten. Conflicts are unchecked by default.");
    var pb = MF.pullG.add("group"); pb.orientation = "row"; pb.spacing = 6;
    MF.pullBtn = mfBtn(pb, "Pull", 226, 32, "primary", mfPullApply);
    mfBtn(pb, "Re-pull all", 104, 32, "ghost", mfPullAll);
    MF.pullList = MF.pullG.add("group"); MF.pullList.orientation = "column"; MF.pullList.alignChildren = ["fill", "top"]; MF.pullList.spacing = 4;

    // Push
    MF.pushG = stack.add("group"); MF.pushG.orientation = "column"; MF.pushG.alignChildren = ["fill", "top"]; MF.pushG.spacing = 8;
    var sg = MF.pushG.add("group"); sg.orientation = "row"; sg.spacing = 0;
    MF.segUpdate = mfBtn(sg, "Update design", 168, 30, "seg", function () { MF.pushMode = "update"; mfPushModeUI(); });
    MF.segChat = mfBtn(sg, "Save for Claude", 168, 30, "seg", function () { MF.pushMode = "chat"; mfPushModeUI(); });
    MF.pushHelp = mfHint(MF.pushG, "");
    MF.pushBtn = mfBtn(MF.pushG, "Push", MF_W, 32, "primary", mfPushApply); MF.pushBtn.alignment = ["fill", "top"];
    MF.pushList = MF.pushG.add("group"); MF.pushList.orientation = "column"; MF.pushList.alignChildren = ["fill", "top"]; MF.pushList.spacing = 4;

    // History
    MF.logG = stack.add("group"); MF.logG.orientation = "column"; MF.logG.alignChildren = ["fill", "top"];
    MF.logList = MF.logG.add("group"); MF.logList.orientation = "column"; MF.logList.alignChildren = ["fill", "top"]; MF.logList.spacing = 0;

    mfBuildChat(stack);
    MF.footS = mfSurface(w, MF_W, 26, mfDrawFoot); MF.footS.alignment = ["fill", "top"];
    mfPushModeUI(true);
    w.onResizing = w.onResize = function () { this.layout.resize(); };
    if (docked) { w.layout.layout(true); } else { w.center(); w.show(); }
    mfPullCheck(); mfPushCheck();
    mfShowTab("pull");
}
function mfPushModeUI(skipCheck) {
    MF.segUpdate.mfOn = (MF.pushMode === "update"); MF.segChat.mfOn = !MF.segUpdate.mfOn;
    mfRedraw(MF.segUpdate); mfRedraw(MF.segChat);
    MF.pushHelp.text = MF.pushMode === "update" ? "Writes your edits into design.html. Animated layers stay in After Effects." : "Only saves push_changes.json. The design stays as it is until you ask Claude to apply it.";
    if (!skipCheck) { mfPushButton(); }
}

metaforaOpen();
