// Metafora.jsx: the Metafora panel for After Effects.
// Pull = bring design updates from Claude into native layers. Push = send your After Effects edits back to the design.
// Run it with File > Scripts > Run Script File, or from the bridge (metafora_launch.jsx). Needs designSync.jsx next to it.

var MF_HOME = $.global.__mfHome || (function () { try { return File($.fileName).parent.fsName; } catch (e) { return "/Users/micksee/Documents/ae-mcp-bridge/metafora"; } })();
var MF_DEFAULT_DIR = "/Users/micksee/Documents/ae-mcp-bridge/poster";
$.evalFile(new File(MF_HOME + "/designSync.jsx"));
var MF_SYNC = designSync;

var MF_C = {
    bg: [0.137, 0.137, 0.137, 1], surface: [0.173, 0.173, 0.173, 1], surface2: [0.21, 0.21, 0.21, 1],
    text: [0.9, 0.9, 0.9, 1], muted: [0.66, 0.66, 0.66, 1], blue: [0.216, 0.557, 0.941, 1], blueText: [0.35, 0.64, 0.96, 1],
    ink: [0.05, 0.1, 0.17, 1], green: [0.5, 0.83, 0.63, 1], red: [0.95, 0.63, 0.63, 1], amber: [0.95, 0.76, 0.42, 1]
};
var MF_VERSION = "0.2";
// Keep one state object across re-runs of this file, so an already open window keeps working.
var MF = $.global.__MF = $.global.__MF || { win: null, tab: "pull", pullRows: [], pushRows: [], pushData: null, logLines: [] };

function mfPen(g, c) { return g.newPen(g.PenType.SOLID_COLOR, c, 1); }
function mfBrush(g, c) { return g.newBrush(g.BrushType.SOLID_COLOR, c); }
function mfFg(el, c) { try { el.graphics.foregroundColor = mfPen(el.graphics, c); } catch (e) { } }
function mfFont(style, size) { return ScriptUI.newFont("Helvetica", style, size); }

function mfLog(msg) {
    var d = new Date();
    function z(n) { return n < 10 ? "0" + n : "" + n; }
    MF.logLines.unshift(z(d.getHours()) + ":" + z(d.getMinutes()) + "  " + msg);
    if (MF.logLines.length > 40) { MF.logLines.pop(); }
    if (MF.logText) { MF.logText.text = MF.logLines.join("\n"); }
}
function mfStatus(msg) { MF.status.text = msg; }

function mfBtn(parent, label, w, h, kind, onClick) {
    var b = parent.add("button", undefined, label);
    b.preferredSize = [w, h]; b.mfLabel = label; b.mfKind = kind; b.mfOn = false;
    b.onDraw = function () {
        var g = this.graphics, W = this.size.width, H = this.size.height, bg, fg;
        if (this.mfKind === "primary") { bg = MF_C.blue; fg = MF_C.ink; }
        else if (this.mfKind === "tab") { bg = MF_C.bg; fg = this.mfOn ? [1, 1, 1, 1] : MF_C.muted; }
        else { bg = MF_C.surface2; fg = MF_C.text; }
        if (this.mfDisabled) { bg = MF_C.surface2; fg = MF_C.muted; }
        g.newPath(); g.rectPath(0, 0, W, H); g.fillPath(mfBrush(g, bg));
        if (this.mfKind === "tab" && this.mfOn) { g.newPath(); g.rectPath(0, H - 2, W, 2); g.fillPath(mfBrush(g, MF_C.blue)); }
        var f = mfFont("BOLD", 12), ms = g.measureString(this.mfLabel, f);
        g.drawString(this.mfLabel, mfPen(g, fg), (W - ms.width) / 2, (H - ms.height) / 2 - (this.mfKind === "tab" ? 1 : 0), f);
    };
    b.onClick = function () { if (!this.mfDisabled) { onClick(); } };
    return b;
}
function mfSetLabel(b, label) { b.mfLabel = label; b.visible = false; b.visible = true; }

function mfText(parent, text, color, w, bold, trunc) {
    var t = parent.add("statictext", undefined, text, trunc ? { truncate: "end" } : undefined);
    if (w) { t.preferredSize.width = w; }
    t.graphics.font = mfFont(bold ? "BOLD" : "REGULAR", 12);
    mfFg(t, color);
    return t;
}

function mfFindComp(name) {
    for (var i = 1; i <= app.project.numItems; i++) {
        var it = app.project.item(i);
        if (it instanceof CompItem && (it.comment === "claude-design:" + name || it.name === name)) { return it; }
    }
    return null;
}
function mfDir() { return MF.dirField.text.replace(/\/+$/, ""); }

// ---- list rendering ------------------------------------------------------------------------------
function mfClear(g) { while (g.children.length) { g.remove(g.children[0]); } }
function mfStatusColor(s) {
    if (s === "New" || s === "Restored") { return MF_C.green; }
    if (s === "Removed") { return MF_C.red; }
    if (s === "Conflict") { return MF_C.amber; }
    if (s === "Animated") { return MF_C.muted; }
    return MF_C.blueText;
}
function mfRender(container, rows, onChange) {
    mfClear(container);
    if (!rows.length) { mfText(container, "Nothing to show.", MF_C.muted, 340, false, false); }
    for (var i = 0; i < rows.length; i++) {
        (function (row) {
            var g = container.add("group"); g.orientation = "row"; g.alignChildren = ["left", "center"]; g.spacing = 8;
            if (row.noCheck) { var sp = g.add("group"); sp.preferredSize.width = 20; }
            else {
                var cb = g.add("checkbox", undefined, ""); cb.value = row.checked;
                cb.onClick = function () { row.checked = this.value; if (onChange) { onChange(); } };
            }
            mfText(g, row.label, MF_C.text, 104, true, true);
            mfText(g, row.desc, MF_C.muted, 150, false, true);
            mfText(g, row.status, mfStatusColor(row.status), 58, true, false);
        })(rows[i]);
    }
    MF.win.layout.layout(true);
}
function mfCount(rows) { var n = 0; for (var i = 0; i < rows.length; i++) { if (rows[i].checked && !rows[i].noCheck) { n++; } } return n; }
function mfPlural(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }

// ---- pull ------------------------------------------------------------------------------------------
function mfPullCheck() {
    var dir = mfDir(), scene = ds_loadJson(dir + "/scene.json");
    if (!scene) { mfStatus("No scene.json in " + dir); MF.pullRows = []; mfRender(MF.pullList, MF.pullRows); return; }
    var comp = mfFindComp(scene.name), rows = [], existing = {}, hashes = {}, i, id;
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
        rows.push({ id: id, label: existing[id].name, desc: "Deleted in the design", status: "Removed", checked: false });
    }
    MF.pullRows = rows; MF.pullScene = scene;
    mfStatus(rows.length ? "The design has " + mfPlural(rows.length, "change") + " for " + scene.name : scene.name + " is up to date");
    mfRender(MF.pullList, rows, mfPullButton);
    mfPullButton();
}
function mfPullButton() {
    var n = mfCount(MF.pullRows);
    MF.pullBtn.mfDisabled = (n === 0);
    mfSetLabel(MF.pullBtn, n ? "Pull " + mfPlural(n, "change") : "Nothing selected");
}
function mfPullApply() {
    var scene = MF.pullScene; if (!scene) { return; }
    var only = [], rem = [], i;
    for (i = 0; i < MF.pullRows.length; i++) { var r = MF.pullRows[i]; if (!r.checked) { continue; } if (r.status === "Removed") { rem.push(r.id); } else { only.push(r.id); } }
    var res;
    try { res = JSON.parse(MF_SYNC({ scenePath: mfDir() + "/scene.json", compName: scene.name, onlyIds: only, removeIds: rem })); }
    catch (e) { mfLog("Pull failed: " + e.toString()); mfStatus("Pull failed: " + e.toString()); return; }
    var msg = "Pulled " + mfPlural(res.created + res.updated, "layer") + " (" + res.created + " new)" + (res.skippedAnimatedProps ? ", " + res.skippedAnimatedProps + " keyframed kept" : "") + (res.errors.length ? ", " + res.errors.length + " errors" : "");
    mfLog(msg + (res.errors.length ? ": " + res.errors[0] : ""));
    mfPullCheck();
    mfStatus(msg);
}

// ---- push ------------------------------------------------------------------------------------------
function mfPushCheck() {
    var dir = mfDir(), scene = ds_loadJson(dir + "/scene.json");
    if (!scene) { mfStatus("No scene.json in " + dir); return; }
    var comp = mfFindComp(scene.name), base = ds_loadJson(dir + "/" + scene.name + ".baseline.json");
    if (!comp || !base) { MF.pushRows = []; mfStatus("Pull this design first so Metafora has something to compare against."); mfRender(MF.pushList, MF.pushRows); mfPushButton(); return; }
    var cur = ds_snapshot(comp), d = ds_diff(base, cur), rows = [], i;
    for (i = 0; i < d.changes.length; i++) {
        var c = d.changes[i];
        rows.push({ id: c.id, label: c.element + (c.role === "text" ? " (text)" : ""), desc: ds_describeProps(c.props), status: "Edited", checked: true });
    }
    for (i = 0; i < d.skipped.length; i++) { rows.push({ id: d.skipped[i].id, label: ds_elementOf(d.skipped[i].id), desc: d.skipped[i].why, status: "Animated", checked: false, noCheck: true }); }
    MF.pushRows = rows; MF.pushData = { diff: d, cur: cur, base: base, comp: scene.name };
    mfStatus(d.changes.length ? "After Effects has " + mfPlural(d.changes.length, "edit") + " since the last sync" : "No edits in After Effects since the last sync");
    mfRender(MF.pushList, rows, mfPushButton);
    mfPushButton();
}
function mfPushButton() {
    var n = mfCount(MF.pushRows);
    MF.pushBtn.mfDisabled = (n === 0);
    mfSetLabel(MF.pushBtn, n ? "Push " + mfPlural(n, "edit") + " to the design" : "Nothing selected");
}
function mfPushApply() {
    var pd = MF.pushData; if (!pd) { return; }
    var dir = mfDir(), sel = {}, picked = [], i;
    for (i = 0; i < MF.pushRows.length; i++) { if (MF.pushRows[i].checked && !MF.pushRows[i].noCheck) { sel[MF.pushRows[i].id] = true; } }
    for (i = 0; i < pd.diff.changes.length; i++) { if (sel[pd.diff.changes[i].id]) { picked.push(pd.diff.changes[i]); } }
    if (!picked.length) { return; }
    ds_saveJson(dir + "/push_changes.json", { changes: picked, skipped: pd.diff.skipped });
    var design = new File(dir + "/design.html"), tool = new File(MF_HOME + "/tools/push.py"), note = "", acceptedN = 0;
    if (design.exists && tool.exists) {
        var out = "", rep = null;
        try { out = system.callSystem('/usr/bin/python3 "' + tool.fsName + '" patch "' + design.fsName + '" "' + dir + '/push_changes.json" --out "' + design.fsName + '" 2>&1'); } catch (e) { out = e.toString(); }
        var j = String(out).indexOf("{");
        try { rep = JSON.parse(String(out).substring(j)); } catch (e2) { rep = null; }
        if (!rep || !rep.applied) { note = "could not patch design.html (" + String(out).split("\n")[0] + ")"; }
        else {
            var okEl = {}, k;
            for (k = 0; k < rep.applied.length; k++) { okEl[rep.applied[k].element] = true; }
            for (i = 0; i < picked.length; i++) {
                var pc = picked[i], p = pc.props, textOnlyMove = (pc.role === "text" && pc.hasBox && !(p.text !== undefined || p.fill !== undefined || p.fontSize !== undefined));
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
    mfLog(msg); mfPushCheck(); mfStatus(msg);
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
    try { MF.chatOut.active = false; MF.chatOut.textselection = MF.chatLog.length; } catch (e) { }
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
    if (r.error) { MF.chatMsgs.pop(); mfChatAdd("Metafora", r.error); mfStatus(r.error); mfLog("Chat error: " + r.error); return; }
    MF.chatMsgs.push({ role: "assistant", content: r.text });
    var acts = mfParseActions(r.text);
    mfChatAdd("Claude", mfStripActions(r.text) || "(no text)");
    MF.pendingActions = acts && acts.length ? acts : null;
    if (MF.pendingActions) {
        var lines = []; for (var i = 0; i < acts.length; i++) { lines.push(acts[i].layer + " → " + acts[i].prop + " = " + JSON.stringify(acts[i].value)); }
        mfChatAdd("Proposed", lines.join("\n"));
    }
    MF.chatApply.mfDisabled = !MF.pendingActions; mfSetLabel(MF.chatApply, MF.pendingActions ? "Apply " + MF.pendingActions.length + " edit" + (MF.pendingActions.length === 1 ? "" : "s") : "No edits proposed");
    mfStatus("Ready");
}
function mfChatApplyNow() {
    if (!MF.pendingActions) { return; }
    var res = mfApplyActions(MF.pendingActions), n = MF.pendingActions.length;
    MF.pendingActions = null; MF.chatApply.mfDisabled = true; mfSetLabel(MF.chatApply, "No edits proposed");
    var msg = "Applied " + res.done + " of " + n + (res.fails.length ? ". Skipped: " + res.fails.join("; ") : "");
    mfChatAdd("Metafora", msg); mfLog(msg); mfStatus(msg);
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
    MF.chatOut.preferredSize = [340, 190]; MF.chatOut.graphics.font = mfFont("REGULAR", 11);
    MF.chatIn = MF.chatG.add("edittext", undefined, "", { multiline: true, enterKeySignalsOnChange: true });
    MF.chatIn.preferredSize = [340, 44]; MF.chatIn.graphics.font = mfFont("REGULAR", 12);
    MF.chatIn.onChange = function () { /* Return sends via the button; keeps multi-line safe */ };
    var row = MF.chatG.add("group"); row.orientation = "row";
    mfBtn(row, "Send", 86, 30, "primary", mfChatSend);
    MF.chatApply = mfBtn(row, "No edits proposed", 150, 30, "ghost", mfChatApplyNow); MF.chatApply.mfDisabled = true;
    mfBtn(row, "Set key", 90, 30, "ghost", mfSetKey);
}

function mfShowTab(t) {
    MF.tab = t;
    MF.pullG.visible = (t === "pull"); MF.pushG.visible = (t === "push"); MF.logG.visible = (t === "log"); MF.chatG.visible = (t === "chat");
    for (var k in MF.tabs) { if (MF.tabs.hasOwnProperty(k)) { MF.tabs[k].mfOn = (k === t); MF.tabs[k].visible = false; MF.tabs[k].visible = true; } }
    if (t === "pull") { mfPullCheck(); } else if (t === "push") { mfPushCheck(); }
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
    MF.win = w;
    w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.margins = 12; w.spacing = 8;
    w.graphics.backgroundColor = mfBrush(w.graphics, MF_C.bg);

    var head = w.add("group"); head.orientation = "row"; head.alignChildren = ["left", "center"];
    var t = mfText(head, "Metafora", [1, 1, 1, 1], 0, true, false); t.graphics.font = mfFont("BOLD", 16);
    head.add("statictext", undefined, "").preferredSize.width = 150;
    mfText(head, "Claude  ⇄  After Effects", MF_C.muted, 0, false, false);

    var dg = w.add("group"); dg.orientation = "row"; dg.alignChildren = ["left", "center"];
    MF.dirField = dg.add("edittext", undefined, app.settings.haveSetting("Metafora", "dir") ? app.settings.getSetting("Metafora", "dir") : MF_DEFAULT_DIR);
    MF.dirField.preferredSize = [276, 24];
    MF.dirField.onChange = function () { app.settings.saveSetting("Metafora", "dir", this.text); mfShowTab(MF.tab); };
    mfBtn(dg, "Browse", 64, 24, "ghost", function () {
        var f = Folder.selectDialog("Folder with the design (scene.json, design.html)");
        if (f) { MF.dirField.text = f.fsName; app.settings.saveSetting("Metafora", "dir", f.fsName); mfShowTab(MF.tab); }
    });

    var tg = w.add("group"); tg.orientation = "row"; tg.spacing = 0; MF.tabs = {};
    MF.tabs.pull = mfBtn(tg, "Pull", 85, 28, "tab", function () { mfShowTab("pull"); });
    MF.tabs.push = mfBtn(tg, "Push", 85, 28, "tab", function () { mfShowTab("push"); });
    MF.tabs.chat = mfBtn(tg, "Chat", 85, 28, "tab", function () { mfShowTab("chat"); });
    MF.tabs.log = mfBtn(tg, "History", 85, 28, "tab", function () { mfShowTab("log"); });

    MF.status = mfText(w, "", MF_C.muted, 340, false, true);

    var stack = w.add("group"); stack.orientation = "stack"; stack.alignChildren = ["fill", "top"];

    MF.pullG = stack.add("group"); MF.pullG.orientation = "column"; MF.pullG.alignChildren = ["fill", "top"]; MF.pullG.spacing = 8;
    MF.pullList = MF.pullG.add("group"); MF.pullList.orientation = "column"; MF.pullList.alignChildren = ["fill", "top"]; MF.pullList.spacing = 6;
    mfText(MF.pullG, "Keyframes and expressions are never overwritten. Conflicts are unchecked by default.", MF_C.muted, 340, false, true);
    var pb = MF.pullG.add("group"); pb.orientation = "row";
    MF.pullBtn = mfBtn(pb, "Pull", 226, 30, "primary", mfPullApply);
    mfBtn(pb, "Check again", 110, 30, "ghost", mfPullCheck);

    MF.pushG = stack.add("group"); MF.pushG.orientation = "column"; MF.pushG.alignChildren = ["fill", "top"]; MF.pushG.spacing = 8;
    MF.pushList = MF.pushG.add("group"); MF.pushList.orientation = "column"; MF.pushList.alignChildren = ["fill", "top"]; MF.pushList.spacing = 6;
    mfText(MF.pushG, "Only static values are pushed. Animated properties stay in After Effects.", MF_C.muted, 340, false, true);
    var ub = MF.pushG.add("group"); ub.orientation = "row";
    MF.pushBtn = mfBtn(ub, "Push", 226, 30, "primary", mfPushApply);
    mfBtn(ub, "Check again", 110, 30, "ghost", mfPushCheck);

    MF.logG = stack.add("group"); MF.logG.orientation = "column"; MF.logG.alignChildren = ["fill", "top"];
    MF.logText = MF.logG.add("statictext", undefined, "No activity yet.", { multiline: true });
    MF.logText.preferredSize = [340, 180]; MF.logText.graphics.font = mfFont("REGULAR", 11); mfFg(MF.logText, MF_C.muted);

    mfBuildChat(stack);
    w.onResizing = w.onResize = function () { this.layout.resize(); };
    if (docked) { w.layout.layout(true); } else { w.center(); w.show(); }
    mfShowTab("pull");
}

metaforaOpen();
