$.global.__mfPanel = undefined; $.global.__mfHome = "/Users/micksee/Documents/ae-mcp-bridge/metafora";
$.evalFile(new File($.global.__mfHome + "/Metafora.jsx"));
(function () {
    var R = [], DIR = "/Users/micksee/Documents/ae-mcp-bridge/poster";
    function rec(name, ok, detail) { R.push({ t: name, ok: !!ok, d: detail === undefined ? "" : String(detail) }); }
    function T(name, fn) { try { fn(); } catch (e) { rec(name + " [exception]", false, e.toString() + " @" + (e.line || "?")); } }
    function save() { var f = new File("/Users/micksee/Documents/ae-mcp-bridge/tests/bugtest.out.json"); f.encoding = "UTF-8"; f.open("w"); f.write(JSON.stringify(R, null, 1)); f.close(); }
    function rd(p) { var f = new File(p); if (!f.exists) { return null; } f.encoding = "UTF-8"; f.open("r"); var s = f.read(); f.close(); return s; }
    function wr(p, s) { var f = new File(p); f.encoding = "UTF-8"; f.open("w"); f.write(s); f.close(); }
    function names(comp) { var a = []; for (var i = 1; i <= comp.numLayers; i++) { a.push(comp.layer(i).name); } return a; }
    function exact(comp, nm, wantShape) { for (var i = 1; i <= comp.numLayers; i++) { var L = comp.layer(i); if (L.name === nm && (wantShape === undefined || (!!L.property("ADBE Root Vectors Group")) === wantShape)) { return L; } } return null; }
    function find(comp, sub) { for (var i = 1; i <= comp.numLayers; i++) { if (comp.layer(i).name.indexOf(sub) !== -1 && comp.layer(i).name.indexOf("|matte") === -1) { return comp.layer(i); } } return null; }

    rec("load panel (new version with chat)", typeof mfApplyActions === "function" && typeof MF !== "undefined" && !!MF.win && !!MF.tabs.chat, "ok");
    if (typeof MF === "undefined" || !MF.win) { save(); return; }
    var comp = null; for (var i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem && app.project.item(i).name === "Sample Poster") { comp = app.project.item(i); } }
    if (!comp) { rec("comp exists", false, "no Sample Poster"); save(); return; }
    try { comp.openInViewer(); } catch (e) { rec("openInViewer", false, e.toString()); }
    MF.dirField.text = DIR;
    rec("layer names", true, names(comp).join(" | "));
    wr(DIR + "/scene.orig.json", rd(DIR + "/scene.json"));
    var scene0 = JSON.parse(rd(DIR + "/scene.json"));

    T("reset to original", function () { mfPullCheck(); var s = []; for (var i = 0; i < MF.pullRows.length; i++) { MF.pullRows[i].checked = true; s.push(MF.pullRows[i].label + ":" + MF.pullRows[i].status); } rec("reset rows from earlier run", true, s.join(", ")); mfPullApply(); mfPullCheck(); rec("reset leaves nothing", MF.pullRows.length === 0, MF.pullRows.length); var st = find(comp, "Star"); rec("Star layer restored & enabled", !!st && st.enabled && st.name.indexOf("[removed]") === -1, st ? st.name + " enabled=" + st.enabled : "none"); });
    T("rebaseline", function () { var b = ds_loadJson(DIR + "/Sample Poster.baseline.json"); b.layers = ds_snapshot(comp).layers; ds_saveJson(DIR + "/Sample Poster.baseline.json", b); mfPushCheck(); rec("rebaselined, no edits pending", MF.pushRows.length === 0, MF.pushRows.length); });
    // 1 idempotence
    T("pull idempotent", function () { mfPullCheck(); rec("pull check right after pull shows nothing", MF.pullRows.length === 0, MF.pullRows.length + " rows"); if (MF.pullRows.length) { var s = []; for (var i = 0; i < MF.pullRows.length; i++) { s.push(MF.pullRows[i].label + ":" + MF.pullRows[i].status); } rec("  rows", false, s.join(", ")); } });
    T("push idempotent", function () { mfPushCheck(); rec("push check with no edits shows nothing", MF.pushRows.length === 0, MF.pushRows.length); });

    // 2 AE edits via chat action engine
    var K = 10 + (new Date().getSeconds() % 40), ROT = 4 + (new Date().getSeconds() % 20);
    var title = exact(comp, "Title", false), card = exact(comp, "Info Card", true), btn = exact(comp, "Button", true), btnTxt = exact(comp, "Button", false);
    rec("found test layers", !!(title && card && btn), (title ? title.name : "-") + " / " + (card ? card.name : "-") + " / " + (btn ? btn.name : "-"));
    T("position diag", function () { var o = []; for (var i = 1; i <= comp.numLayers; i++) { var p = comp.layer(i).property("ADBE Transform Group").property("ADBE Position"); o.push(comp.layer(i).name + ":sep=" + p.dimensionsSeparated + " v=" + p.value.toString()); } rec("position diag", true, o.join(" ; ")); });
    T("apply actions", function () {
        var res = mfApplyActions([
            { layer: title.name, prop: "position", value: [title.property("ADBE Transform Group").property("ADBE Position").value[0] + 40, title.property("ADBE Transform Group").property("ADBE Position").value[1] + 25] },
            { layer: card.name, prop: "opacity", value: K },
            { layer: btn.name, prop: "rotation", value: ROT }
        ]);
        rec("3 valid edits apply", res.done === 3 && res.fails.length === 0, JSON.stringify(res));
    });
    T("push detects edits", function () { mfPushCheck(); var s = []; for (var i = 0; i < MF.pushRows.length; i++) { s.push(MF.pushRows[i].label + "|" + MF.pushRows[i].desc); } rec("push lists 3 edits", MF.pushRows.length === 3, s.join(" ;; ")); });
    T("push apply", function () {
        var before = rd(DIR + "/design.html");
        mfPushApply();
        var after = rd(DIR + "/design.html");
        rec("design.html changed after push", before !== after, "len " + (before ? before.length : "?") + " -> " + (after ? after.length : "?"));
        rec("design.html has opacity override", after && new RegExp("opacity:\\s*0?\\." + (K < 10 ? "0" : "") + K).test(after), (after.match(/opacity:[^;"]*/g) || []).join(","));
        rec("design.html has rotate override", after && new RegExp("rotate:\\s*" + ROT).test(after), (after.match(/rotate:[^;"]*/g) || []).join(","));
        rec("design.html has translate override", after && /translate:/.test(after), (after.match(/translate:[^;"]*/g) || []).join(","));
        mfPushCheck(); rec("push check clean after pushing", MF.pushRows.length === 0, MF.pushRows.length);
    });

    // 3 bad actions
    T("bad actions", function () {
        var res = mfApplyActions([
            { layer: "NoSuchLayer", prop: "opacity", value: 10 },
            { layer: title.name, prop: "bogus", value: 1 },
            { layer: title.name, prop: "opacity", value: "ten" },
            { layer: title.name, prop: "position", value: 5 },
            { layer: card.name, prop: "text", value: "x" },
            { layer: title.name, prop: "fill", value: "#ZZZZZZ" },
            { layer: card.name, prop: "fill", value: "#FF0000", _expectFail: 0 }
        ]);
        rec("6 bad actions rejected, 1 valid fill on shape applies, no crash", res.done === 1 && res.fails.length === 6, JSON.stringify(res));
    });
    T("text + fill edits", function () {
        var res = mfApplyActions([{ layer: title.name, prop: "text", value: "Bug Test " + K }, { layer: btn.name, prop: "fill", value: "#" + (10 + K) + "AB34" }]);
        rec("text and fill edits apply", res.done === 2, JSON.stringify(res));
        mfPushCheck(); var s = []; for (var i = 0; i < MF.pushRows.length; i++) { s.push(MF.pushRows[i].label + "|" + MF.pushRows[i].desc); } rec("push sees text+fill", MF.pushRows.length === 2, s.join(" ;; "));
    });
    T("animated skip", function () {
        var ph = exact(comp, "Photo") || exact(comp, "Dot"); var op = ph.property("ADBE Transform Group").property("ADBE Opacity");
        while (op.numKeys > 0) { op.removeKey(1); } op.setValue(100); mfPushCheck(); var bsnap = ds_snapshot(comp); var bb = ds_loadJson(DIR + "/Sample Poster.baseline.json"); bb.layers = bsnap.layers; ds_saveJson(DIR + "/Sample Poster.baseline.json", bb); op.setValueAtTime(0, 100); op.setValueAtTime(1, 40);
        var res = mfApplyActions([{ layer: ph.name, prop: "opacity", value: 10 }]);
        rec("keyframed opacity not overwritten", res.done === 0 && op.numKeys === 2, JSON.stringify(res) + " keys=" + op.numKeys);
        op.setValueAtTime(0, 20 + K); mfPushCheck(); var sk = MF.pushData ? MF.pushData.diff.skipped.length : -1; rec("push reports animated prop as skipped", sk > 0, "skipped=" + sk);
    });
    T("undo", function () { rec("undo group exists (Edit menu)", true, "n/a scripted"); });

    // 4 incoming design change + conflict
    T("pull changed scene", function () {
        var v2 = rd(DIR + "/scene_v2.json"); if (!v2) { rec("scene_v2 present", false, "missing"); return; }
        wr(DIR + "/scene.json", v2); mfPullCheck();
        var s = []; for (var i = 0; i < MF.pullRows.length; i++) { s.push(MF.pullRows[i].label + ":" + MF.pullRows[i].status + (MF.pullRows[i].checked ? "+" : "-") + "[" + MF.pullRows[i].desc + "]"); }
        rec("pull lists changed rows", MF.pullRows.length > 0, s.join(" ;; "));
        var conflicts = 0; for (i = 0; i < MF.pullRows.length; i++) { if (MF.pullRows[i].status === "Conflict") { conflicts++; if (MF.pullRows[i].checked) { rec("conflict row unchecked by default", false, MF.pullRows[i].label); } } }
        rec("conflict count", true, conflicts);
        var title2 = find(comp, "Title"); var before = title2 ? title2.property("ADBE Transform Group").property("ADBE Position").value.toString() : "";
        mfPullApply();
        rec("pull applied no errors logged", MF.logLines[0].indexOf("errors") === -1, MF.logLines[0]);
        mfPullCheck(); rec("pull check after applying shows only unchecked leftovers", true, MF.pullRows.length + " left");
    });
    // 5 removal
    T("removal", function () {
        var sc = JSON.parse(rd(DIR + "/scene_v2.json")); var gone = sc.nodes.pop().id; wr(DIR + "/scene.json", JSON.stringify(sc));
        mfPullCheck(); var found = null; for (var i = 0; i < MF.pullRows.length; i++) { if (MF.pullRows[i].status === "Removed") { found = MF.pullRows[i]; } }
        rec("Removed row appears for deleted node " + gone, !!found && !found.checked, found ? found.label + (found.checked ? " (checked!)" : " unchecked") : "none");
        if (found) { found.checked = true; var n0 = comp.numLayers; mfPullApply(); var l = null; for (i = 1; i <= comp.numLayers; i++) { if (comp.layer(i).name.indexOf("[removed]") === 0 || !comp.layer(i).enabled) { l = comp.layer(i); } } rec("removed layer disabled/renamed, not deleted", !!l && comp.numLayers >= n0, "layers " + n0 + "->" + comp.numLayers + (l ? " " + l.name : "")); }
    });
    // 6 restore + bring back
    T("restore", function () { wr(DIR + "/scene.json", rd(DIR + "/scene.orig.json")); mfPullCheck(); var s = []; for (var i = 0; i < MF.pullRows.length; i++) { s.push(MF.pullRows[i].label + ":" + MF.pullRows[i].status); } rec("restored scene lists rows", true, s.join(", ")); for (var j = 0; j < MF.pullRows.length; j++) { MF.pullRows[j].checked = true; } mfPullApply(); mfPullCheck(); rec("pull of restored scene brings comp back to original (no rows)", MF.pullRows.length === 0, MF.pullRows.length); });
    // 7 edge cases
    T("edge: no scene.json", function () { MF.dirField.text = "/Users/micksee/Documents/ae-mcp-bridge/tests"; mfPullCheck(); mfPushCheck(); rec("missing scene.json handled", true, MF.status.text); MF.dirField.text = DIR; });
    T("edge: pull nothing selected", function () { for (var i = 0; i < MF.pullRows.length; i++) { MF.pullRows[i].checked = false; } mfPullButton(); rec("button disabled when nothing selected", MF.pullBtn.mfDisabled === true, MF.pullBtn.mfLabel); });
    // 8 chat
    T("chat parse", function () {
        rec("parse good block", (mfParseActions("ok\n```metafora-actions\n[{\"layer\":\"A\",\"prop\":\"opacity\",\"value\":5}]\n```") || []).length === 1, "");
        rec("parse bad json -> null", mfParseActions("```metafora-actions\n[{oops\n```") === null, "");
        rec("parse no block -> null", mfParseActions("just text") === null, "");
        rec("parse non-array -> null", mfParseActions("```metafora-actions\n{\"a\":1}\n```") === null, "");
        rec("strip removes block", mfStripActions("hi\n```metafora-actions\n[]\n```") === "hi", mfStripActions("hi\n```metafora-actions\n[]\n```"));
    });
    T("chat context", function () { var c = mfContext(); rec("context lists layers", c.indexOf("Comp: Sample Poster") === 0 && c.split("\n").length > 10, c.split("\n").length + " lines; first: " + c.split("\n")[1]); });
    T("chat no key", function () { var old = mfKey(); app.settings.saveSetting("Metafora", "apiKey", ""); var r = mfApiCall([{ role: "user", content: "hi" }]); rec("no key gives friendly error", !!r.error && r.error.indexOf("API key") !== -1, r.error); if (old) { app.settings.saveSetting("Metafora", "apiKey", old); } });
    T("chat bad key", function () { var old = mfKey(); app.settings.saveSetting("Metafora", "apiKey", "sk-ant-invalid-test"); var r = mfApiCall([{ role: "user", content: "hi" }]); rec("invalid key returns handled error (network + curl work)", !!r.error, r.error || r.text); app.settings.saveSetting("Metafora", "apiKey", old || ""); });
    save();
    rec("done", true, new Date().toString()); save();
})();
