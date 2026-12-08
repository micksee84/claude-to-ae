// ===== ae/designSync.jsx =====
// designSync.jsx
// Builds or updates native After Effects layers (shape layers, text layers, imported images) from a design
// "scene" file written by extractor.js / extract.py. Every layer is tagged with the design element ID in its
// comment ("cd:<id>"), so running this again updates layers in place. Properties that have keyframes or
// expressions are never overwritten, so animation survives a sync.
//
// Loaded on demand by the bridge command "syncDesign" (see mcp-bridge-auto.jsx).

function designSync(args) {
    if (args.mode === "snapshot") { return ds_snapshotCommand(args); }
    var report = {
        status: "success", created: 0, updated: 0, unchanged: 0, removed: 0, disabled: 0, skippedAnimatedProps: 0,
        warnings: [], errors: [], layers: []
    };
    app.beginUndoGroup("Claude design sync");
    try {
        ds_run(args, report);
    } catch (e) {
        report.status = "error";
        report.errors.push("Fatal: " + e.toString() + (e.line ? " (line " + e.line + ")" : ""));
    }
    app.endUndoGroup();
    if (report.status === "success" && report.errors.length > 0) { report.status = "partial"; }
    return JSON.stringify(report, null, 2);
}

// ---------------------------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------------------------
function ds_run(args, report) {
    var sceneFile = new File(args.scenePath);
    if (!sceneFile.exists) { throw new Error("Scene file not found: " + args.scenePath); }
    sceneFile.encoding = "UTF-8";
    sceneFile.open("r");
    var raw = sceneFile.read();
    sceneFile.close();
    var scene = JSON.parse(raw);
    var sceneDir = sceneFile.parent.fsName;

    var compFolder = ds_getFolder(args.compFolder || "MainComp");
    var footageFolder = ds_getFolder(args.footageFolder || "Footage");
    var compName = args.compName || scene.name || "Design";
    var fps = args.frameRate || 30;
    var duration = args.duration || 10;

    // find or create the comp
    var comp = null;
    var i;
    for (i = 1; i <= app.project.numItems; i++) {
        var it = app.project.item(i);
        if (it instanceof CompItem && it.comment === "claude-design:" + compName) { comp = it; break; }
    }
    if (!comp) {
        for (i = 1; i <= app.project.numItems; i++) {
            var it2 = app.project.item(i);
            if (it2 instanceof CompItem && it2.name === compName) { comp = it2; break; }
        }
    }
    if (!comp) {
        comp = app.project.items.addComp(compName, scene.width, scene.height, 1, duration, fps);
        comp.parentFolder = compFolder;
        report.compCreated = true;
    } else {
        if (comp.width !== scene.width) { comp.width = scene.width; }
        if (comp.height !== scene.height) { comp.height = scene.height; }
    }
    comp.comment = "claude-design:" + compName;
    report.comp = { name: comp.name, id: comp.id, width: comp.width, height: comp.height };

    var fontIndex = ds_buildFontIndex();
    var ctx = { comp: comp, scene: scene, sceneDir: sceneDir, footageFolder: footageFolder, fontIndex: fontIndex, report: report, missingFonts: {} };

    // map existing tagged layers
    var existing = {};
    var hashes = {};
    for (i = 1; i <= comp.numLayers; i++) {
        var ly = comp.layer(i);
        if (ly.comment && ly.comment.indexOf("cd:") === 0) {
            var parts = ly.comment.substring(3).split("@@");
            existing[parts[0]] = ly;
            hashes[parts[0]] = parts.length > 1 ? parts[1] : "";
        }
    }

    var order = []; // layers in scene order (bottom to top)
    var seen = {};
    var touched = {};
    var only = null, removeSet = {};
    var oi;
    if (args.onlyIds) { only = {}; for (oi = 0; oi < args.onlyIds.length; oi++) { only[args.onlyIds[oi]] = true; } }
    if (args.removeIds) { for (oi = 0; oi < args.removeIds.length; oi++) { removeSet[args.removeIds[oi]] = true; } }
    var n;
    for (n = 0; n < scene.nodes.length; n++) {
        var node = scene.nodes[n];
        seen[node.id] = true;
        seen[node.id + "|matte"] = true;
        if (only && !only[node.id]) { if (existing[node.id]) { order.push(existing[node.id]); } continue; }
        try {
            var res;
            var h = ds_nodeHash(ctx, node);
            var prev = existing[node.id];
            // a node that came back in the design: un-remove its layers
            var kinds = [node.id, node.id + "|matte"];
            for (var ki = 0; ki < kinds.length; ki++) {
                var rl = existing[kinds[ki]];
                if (rl && rl.name.indexOf("[removed] ") === 0) { rl.name = rl.name.substring(10); rl.enabled = true; touched[node.id] = true; if (ki === 0) { report.updated++; } }
            }
            if (prev && !args.force && hashes[node.id] === h) {
                report.unchanged++;
                order.push(prev);
                continue;
            }
            if (node.type === "rect") { res = ds_rect(ctx, node, existing); }
            else if (node.type === "text") { res = ds_text(ctx, node, existing); }
            else if (node.type === "image" || node.type === "svg") { res = ds_image(ctx, node, existing); }
            else { report.warnings.push("Unsupported node type '" + node.type + "' for " + node.id); continue; }
            if (res && res.layer) {
                res.layer.comment = "cd:" + node.id + "@@" + h;
                touched[node.id] = true;
                order.push(res.layer);
            }
        } catch (e) {
            report.errors.push(node.id + ": " + e.toString() + (e.line ? " (line " + e.line + ")" : ""));
        }
    }

    // stacking order: make later nodes sit above earlier ones without disturbing untagged layers
    for (i = 1; i < order.length; i++) {
        try {
            if (order[i].index >= order[i - 1].index) { order[i].moveBefore(order[i - 1]); }
        } catch (e) { /* ignore */ }
    }
    // mattes must sit directly above their target: handled when created

    // layers whose design element disappeared
    for (var id in existing) {
        if (!existing.hasOwnProperty(id) || seen[id]) { continue; }
        if (only && !removeSet[id.split("|")[0]]) { continue; }
        var gone = existing[id];
        try {
            if (args.removeMissing) { gone.remove(); report.removed++; }
            else if (gone.name.indexOf("[removed] ") !== 0) { gone.name = "[removed] " + gone.name; gone.enabled = false; report.disabled++; }
        } catch (e2) { /* ignore */ }
    }

    for (var f in ctx.missingFonts) {
        if (ctx.missingFonts.hasOwnProperty(f)) { report.warnings.push("Font not installed, substituted: " + f); }
    }
    if (scene.notes) {
        for (i = 0; i < scene.notes.length; i++) { report.warnings.push("extract: " + scene.notes[i]); }
    }
    report.layerCount = comp.numLayers;
    if (!args.noBaseline) {
        try {
            var snap = ds_snapshot(comp);
            var bfPath = sceneDir + "/" + compName + ".baseline.json";
            var oldBase = args.fullBaseline ? null : ds_loadJson(bfPath);
            if (oldBase && oldBase.layers) {
                for (var sid in snap.layers) {
                    if (snap.layers.hasOwnProperty(sid) && !touched[sid] && oldBase.layers[sid]) { snap.layers[sid] = oldBase.layers[sid]; }
                }
            }
            ds_saveJson(bfPath, snap);
            report.baseline = bfPath;
            // the design as last synced, kept node by node so a later pull can describe what changed
            var syPath = sceneDir + "/" + compName + ".synced.json";
            var oldSy = ds_loadJson(syPath);
            var oldById = {};
            if (oldSy && oldSy.nodes) { for (var q = 0; q < oldSy.nodes.length; q++) { oldById[oldSy.nodes[q].id] = oldSy.nodes[q]; } }
            var merged = [], mseen = {};
            for (var m = 0; m < scene.nodes.length; m++) {
                var nn = scene.nodes[m];
                mseen[nn.id] = true;
                merged.push((touched[nn.id] || !oldById[nn.id]) ? nn : oldById[nn.id]);
            }
            for (var oid in oldById) { if (oldById.hasOwnProperty(oid) && !mseen[oid] && !removeSet[oid]) { merged.push(oldById[oid]); } }
            ds_saveJson(syPath, { name: scene.name, width: scene.width, height: scene.height, nodes: merged });
        } catch (e) { report.warnings.push("baseline snapshot failed: " + e.toString()); }
    }
}

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------
// snapshot: read the current state of every tagged layer (used as the baseline after a sync, and for push)
// ---------------------------------------------------------------------------------------------
function ds_r(n) { return Math.round(n * 1000) / 1000; }
function ds_hex(c) {
    function h(v) { var x = Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16); return x.length < 2 ? "0" + x : x; }
    return "#" + h(c[0]) + h(c[1]) + h(c[2]);
}
function ds_animatedProps(tr) {
    var names = [["ADBE Position", "position"], ["ADBE Scale", "scale"], ["ADBE Rotate Z", "rotation"], ["ADBE Opacity", "opacity"]];
    var out = [];
    for (var i = 0; i < names.length; i++) {
        var p = tr.property(names[i][0]);
        if (p.numKeys > 0 || p.expressionEnabled) { out.push(names[i][1]); }
    }
    return out;
}
function ds_snapshot(comp) {
    var snap = { comp: comp.name, width: comp.width, height: comp.height, layers: {} };
    for (var i = 1; i <= comp.numLayers; i++) {
        var l = comp.layer(i);
        if (!l.comment || l.comment.indexOf("cd:") !== 0) { continue; }
        var id = l.comment.substring(3).split("@@")[0];
        if (id.indexOf("|matte") !== -1) { continue; }
        var tr = l.property("ADBE Transform Group");
        var pos = tr.property("ADBE Position").valueAtTime(0, false);
        var scl = tr.property("ADBE Scale").valueAtTime(0, false);
        var o = {
            name: l.name, enabled: l.enabled,
            pos: [ds_r(pos[0]), ds_r(pos[1])],
            scale: [ds_r(scl[0]), ds_r(scl[1])],
            rotation: ds_r(tr.property("ADBE Rotate Z").valueAtTime(0, false)),
            opacity: ds_r(tr.property("ADBE Opacity").valueAtTime(0, false)),
            animated: ds_animatedProps(tr)
        };
        var size = null;
        if (l instanceof TextLayer) {
            var td = l.property("ADBE Text Properties").property("ADBE Text Document").valueAtTime(0, false);
            o.kind = "text"; o.text = td.text; o.fill = ds_hex(td.fillColor); o.fontSize = td.fontSize;
        } else if (l instanceof ShapeLayer) {
            o.kind = "shape";
            var contents = l.property("ADBE Root Vectors Group");
            for (var g = 1; g <= contents.numProperties; g++) {
                var grp = contents.property(g);
                if (grp.name !== "Fill") { continue; }
                var gc = grp.property("ADBE Vectors Group");
                var rect = ds_child(gc, "ADBE Vector Shape - Rect");
                var fl = ds_child(gc, "ADBE Vector Graphic - Fill");
                if (rect) { var sz = rect.property("ADBE Vector Rect Size").value; size = [sz[0], sz[1]]; }
                if (fl) { o.fill = ds_hex(fl.property("ADBE Vector Fill Color").value); }
            }
            if (!size) { var sr = l.sourceRectAtTime(0, false); size = [sr.width, sr.height]; }
        } else if (l instanceof AVLayer && l.source) {
            o.kind = (l.source.mainSource instanceof SolidSource) ? "solid" : "footage";
            size = [l.source.width, l.source.height];
            if (o.kind === "solid") { o.fill = ds_hex(l.source.mainSource.color); }
        }
        if (size) { o.size = [ds_r(size[0] * o.scale[0] / 100), ds_r(size[1] * o.scale[1] / 100)]; }
        snap.layers[id] = o;
    }
    return snap;
}
function ds_snapshotCommand(args) {
    var comp = null;
    for (var i = 1; i <= app.project.numItems; i++) {
        var it = app.project.item(i);
        if (it instanceof CompItem && (it.comment === "claude-design:" + args.compName || it.name === args.compName)) { comp = it; break; }
    }
    if (!comp) { return JSON.stringify({ status: "error", message: "Comp not found: " + args.compName }); }
    var snap = ds_snapshot(comp);
    var out = new File(args.outPath);
    out.encoding = "UTF-8"; out.open("w"); out.write(JSON.stringify(snap, null, 1)); out.close();
    var n = 0; for (var k in snap.layers) { if (snap.layers.hasOwnProperty(k)) { n++; } }
    return JSON.stringify({ status: "success", layers: n, outPath: out.fsName });
}

// ---------------------------------------------------------------------------------------------
// shared helpers for the Metafora panel: json files, push diff, change descriptions
// ---------------------------------------------------------------------------------------------
function ds_loadJson(path) {
    var f = new File(path);
    if (!f.exists) { return null; }
    f.encoding = "UTF-8"; f.open("r"); var t = f.read(); f.close();
    try { return JSON.parse(t); } catch (e) { return null; }
}
function ds_saveJson(path, obj) {
    var f = new File(path);
    f.encoding = "UTF-8"; f.open("w"); f.write(JSON.stringify(obj, null, 1)); f.close();
}
function ds_elementOf(id) { return id.replace(/(#[^#]*|\.t\d+)$/, ""); }
function ds_fix(n) { n = Math.round(n * 100) / 100; return String(n); }

// AE edits since the baseline, as design-level changes (same rules as tools/push.py)
function ds_diff(base, cur) {
    var changes = [], skipped = [], hasBox = {}, id;
    var note = function (nid, p) { skipped.push({ id: nid, why: p + " is animated, not pushed" }); };
    for (id in base.layers) { if (base.layers.hasOwnProperty(id) && base.layers[id].kind !== "text") { hasBox[ds_elementOf(id)] = true; } }
    for (id in cur.layers) {
        if (!cur.layers.hasOwnProperty(id)) { continue; }
        var c = cur.layers[id], b = base.layers[id];
        if (!b) { skipped.push({ id: id, why: "new layer in After Effects, not in the last sync" }); continue; }
        var anim = {}, k;
        for (k = 0; k < (b.animated || []).length; k++) { anim[b.animated[k]] = true; }
        for (k = 0; k < (c.animated || []).length; k++) { anim[c.animated[k]] = true; }
        var props = {}, any = false;
        var dx = c.pos[0] - b.pos[0], dy = c.pos[1] - b.pos[1];
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) { if (anim.position) { note(id, "position"); } else { props.move = [Math.round(dx * 100) / 100, Math.round(dy * 100) / 100]; any = true; } }
        if (b.size && c.size) {
            var dw = c.size[0] - b.size[0], dh = c.size[1] - b.size[1];
            if (Math.abs(dw) > 0.5 || Math.abs(dh) > 0.5) { if (anim.scale) { note(id, "scale"); } else { props.size = [c.size[0], c.size[1]]; props.dsize = [Math.round(dw * 100) / 100, Math.round(dh * 100) / 100]; any = true; } }
        }
        if (Math.abs(c.rotation - b.rotation) > 0.05) { if (anim.rotation) { note(id, "rotation"); } else { props.rotate = Math.round((c.rotation - b.rotation) * 100) / 100; any = true; } }
        if (Math.abs(c.opacity - b.opacity) > 0.5) { if (anim.opacity) { note(id, "opacity"); } else { props.opacity = Math.round(c.opacity * 10) / 1000; any = true; } }
        if (c.fill && c.fill !== b.fill && c.kind !== "solid") { props.fill = c.fill; any = true; }
        if (c.kind === "text") {
            if (c.text !== b.text) { props.text = String(c.text).replace(/[\r\n]+/g, " "); any = true; }
            if (c.fontSize !== b.fontSize) { props.fontSize = c.fontSize; any = true; }
        }
        if (any) { changes.push({ id: id, element: ds_elementOf(id), role: c.kind === "text" ? "text" : "box", hasBox: !!hasBox[ds_elementOf(id)], props: props }); }
    }
    return { changes: changes, skipped: skipped };
}
function ds_describeProps(p) {
    var out = [];
    if (p.move) { out.push("Move " + ds_fix(p.move[0]) + ", " + ds_fix(p.move[1])); }
    if (p.size) { out.push("Size " + ds_fix(p.size[0]) + "\u00D7" + ds_fix(p.size[1])); }
    if (p.rotate) { out.push("Rotate " + ds_fix(p.rotate) + "\u00B0"); }
    if (p.opacity !== undefined) { out.push("Opacity " + Math.round(p.opacity * 100) + "%"); }
    if (p.fill) { out.push("Colour " + p.fill); }
    if (p.text !== undefined) { out.push("Text edited"); }
    if (p.fontSize) { out.push("Font size " + ds_fix(p.fontSize)); }
    return out.join(", ");
}
function ds_cHex(c) {
    function h(v) { var x = Math.round(v).toString(16); return x.length < 2 ? "0" + x : x; }
    return c ? "#" + h(c.r) + h(c.g) + h(c.b) : "";
}
// what changed between two scene nodes (the incoming design vs the last synced one)
function ds_describeNodes(o, n) {
    if (!o) { return "New layer"; }
    var out = [];
    if (n.type === "text") {
        if (o.text && n.text) {
            if (o.text.content !== n.text.content) { out.push("Text edited"); }
            if (ds_cHex(o.text.color) !== ds_cHex(n.text.color)) { out.push("Colour " + ds_cHex(o.text.color) + " \u2192 " + ds_cHex(n.text.color)); }
            if (o.text.fontSize !== n.text.fontSize) { out.push("Font size " + ds_fix(o.text.fontSize) + " \u2192 " + ds_fix(n.text.fontSize)); }
        }
    } else if (o.fill && n.fill && o.fill.type === "solid" && n.fill.type === "solid" && ds_cHex(o.fill.color) !== ds_cHex(n.fill.color)) {
        out.push("Colour " + ds_cHex(o.fill.color) + " \u2192 " + ds_cHex(n.fill.color));
    }
    if (Math.abs(o.x - n.x) > 0.5 || Math.abs(o.y - n.y) > 0.5) { out.push("Position " + ds_fix(o.x) + "," + ds_fix(o.y) + " \u2192 " + ds_fix(n.x) + "," + ds_fix(n.y)); }
    if (Math.abs(o.w - n.w) > 0.5 || Math.abs(o.h - n.h) > 0.5) { out.push("Size " + ds_fix(o.w) + "\u00D7" + ds_fix(o.h) + " \u2192 " + ds_fix(n.w) + "\u00D7" + ds_fix(n.h)); }
    if (Math.abs((o.opacity == null ? 1 : o.opacity) - (n.opacity == null ? 1 : n.opacity)) > 0.005) { out.push("Opacity " + Math.round((o.opacity == null ? 1 : o.opacity) * 100) + "% \u2192 " + Math.round((n.opacity == null ? 1 : n.opacity) * 100) + "%"); }
    if (Math.abs((o.rotation || 0) - (n.rotation || 0)) > 0.05) { out.push("Rotation " + ds_fix(o.rotation || 0) + "\u00B0 \u2192 " + ds_fix(n.rotation || 0) + "\u00B0"); }
    return out.length ? out.join(", ") : "Updated";
}

// content hash of a node (plus the file stamp for images), used to skip unchanged layers on re-sync
function ds_nodeHash(ctx, node) {
    var str = JSON.stringify(node);
    if (node.file) {
        var f = new File(ctx.sceneDir + "/" + node.file);
        if (f.exists) { str += "|" + f.length + "|" + f.modified.getTime(); }
    }
    var h = 5381;
    for (var i = 0; i < str.length; i++) { h = ((h << 5) + h + str.charCodeAt(i)) & 0x7fffffff; }
    return h.toString(36);
}

function ds_getFolder(name) {
    for (var i = 1; i <= app.project.numItems; i++) {
        var it = app.project.item(i);
        if (it instanceof FolderItem && it.name === name) { return it; }
    }
    return app.project.items.addFolder(name);
}

function ds_free(prop) { return prop.numKeys === 0 && !prop.expressionEnabled; }

function ds_set(ctx, prop, value) {
    try {
        if (!ds_free(prop)) { ctx.report.skippedAnimatedProps++; return false; }
        prop.setValue(value);
        return true;
    } catch (e) {
        ctx.report.errors.push("setValue " + prop.name + ": " + e.toString());
        return false;
    }
}

function ds_rgb(c) { return [c.r / 255, c.g / 255, c.b / 255]; }

function ds_tag(layer, node, suffix) {
    layer.comment = "cd:" + node.id + (suffix ? "|" + suffix : "");
}

function ds_getOrAddGroup(contents, name) {
    for (var i = 1; i <= contents.numProperties; i++) {
        var p = contents.property(i);
        if (p.matchName === "ADBE Vector Group" && p.name === name) { return p; }
    }
    var g = contents.addProperty("ADBE Vector Group");
    g.name = name;
    return g;
}

function ds_child(groupContents, matchName) {
    for (var i = 1; i <= groupContents.numProperties; i++) {
        if (groupContents.property(i).matchName === matchName) { return groupContents.property(i); }
    }
    return null;
}

function ds_removeChild(groupContents, matchName) {
    var c = ds_child(groupContents, matchName);
    if (c) { c.remove(); }
}

// Rounded rectangle path, centred on the origin, with an individual radius per corner [tl, tr, br, bl]
function ds_roundedRectShape(w, h, radii) {
    var k = 0.5523;
    var hw = w / 2, hh = h / 2;
    var maxR = Math.min(w, h) / 2;
    var r = [];
    for (var i = 0; i < 4; i++) { r.push(Math.max(0, Math.min(radii[i], maxR))); }
    var v = [], inT = [], outT = [];
    function pt(x, y, ix, iy, ox, oy) { v.push([x, y]); inT.push([ix, iy]); outT.push([ox, oy]); }
    // top-left
    if (r[0] > 0.01) { pt(-hw, -hh + r[0], 0, 0, 0, -k * r[0]); pt(-hw + r[0], -hh, -k * r[0], 0, 0, 0); } else { pt(-hw, -hh, 0, 0, 0, 0); }
    // top-right
    if (r[1] > 0.01) { pt(hw - r[1], -hh, 0, 0, k * r[1], 0); pt(hw, -hh + r[1], 0, -k * r[1], 0, 0); } else { pt(hw, -hh, 0, 0, 0, 0); }
    // bottom-right
    if (r[2] > 0.01) { pt(hw, hh - r[2], 0, 0, 0, k * r[2]); pt(hw - r[2], hh, k * r[2], 0, 0, 0); } else { pt(hw, hh, 0, 0, 0, 0); }
    // bottom-left
    if (r[3] > 0.01) { pt(-hw + r[3], hh, 0, 0, -k * r[3], 0); pt(-hw, hh - r[3], 0, k * r[3], 0, 0); } else { pt(-hw, hh, 0, 0, 0, 0); }
    var s = new Shape();
    s.vertices = v; s.inTangents = inT; s.outTangents = outT; s.closed = true;
    return s;
}

function ds_uniform(radii) {
    return Math.abs(radii[0] - radii[1]) < 0.01 && Math.abs(radii[0] - radii[2]) < 0.01 && Math.abs(radii[0] - radii[3]) < 0.01;
}

function ds_maxRadius(radii) { return Math.max(radii[0], radii[1], radii[2], radii[3]); }

function ds_applyTransform(ctx, layer, centerX, centerY, rotation, opacity) {
    var tr = layer.property("ADBE Transform Group");
    ds_set(ctx, tr.property("ADBE Position"), [centerX, centerY]);
    ds_set(ctx, tr.property("ADBE Rotate Z"), rotation || 0);
    ds_set(ctx, tr.property("ADBE Opacity"), Math.max(0, Math.min(100, (opacity == null ? 1 : opacity) * 100)));
}

// ---------------------------------------------------------------------------------------------
// shadows (CSS box-shadow -> Drop Shadow effect)
// ---------------------------------------------------------------------------------------------
function ds_applyShadow(ctx, layer, shadows) {
    var fx = layer.property("ADBE Effect Parade");
    var existingFx = null, i;
    for (i = 1; i <= fx.numProperties; i++) {
        if (fx.property(i).matchName === "ADBE Drop Shadow" && fx.property(i).name === "Claude Shadow") { existingFx = fx.property(i); break; }
    }
    if (!shadows || shadows.length === 0) { if (existingFx) { existingFx.remove(); } return; }
    var sh = shadows[0];
    if (shadows.length > 1) { ctx.report.warnings.push(layer.name + ": only the first of " + shadows.length + " shadows was applied"); }
    var eff = existingFx || fx.addProperty("ADBE Drop Shadow");
    eff.name = "Claude Shadow";
    var dist = Math.sqrt(sh.x * sh.x + sh.y * sh.y);
    var dir = Math.atan2(sh.x, -sh.y) * 180 / Math.PI; // AE: 0 = up, clockwise
    ds_set(ctx, eff.property("ADBE Drop Shadow-0001"), ds_rgb(sh.color));
    ds_set(ctx, eff.property("ADBE Drop Shadow-0002"), sh.color.a * 255);
    ds_set(ctx, eff.property("ADBE Drop Shadow-0003"), dir);
    ds_set(ctx, eff.property("ADBE Drop Shadow-0004"), dist);
    ds_set(ctx, eff.property("ADBE Drop Shadow-0005"), sh.blur);
}

// ---------------------------------------------------------------------------------------------
// clip masks (ancestor overflow:hidden with rounded corners, etc.)
// ---------------------------------------------------------------------------------------------
function ds_applyClipMask(ctx, layer, clip, posX, posY, scaleX, scaleY, anchorX, anchorY, rotation) {
    var masks = layer.property("ADBE Mask Parade");
    var m = null, i;
    for (i = 1; i <= masks.numProperties; i++) { if (masks.property(i).name === "Claude Clip") { m = masks.property(i); break; } }
    if (!clip || (rotation && Math.abs(rotation) > 0.01)) { if (m) { m.remove(); } return; }
    if (!m) { m = masks.addProperty("ADBE Mask Atom"); m.name = "Claude Clip"; }
    var w = clip.w / scaleX, h = clip.h / scaleY;
    var shape = ds_roundedRectShape(w, h, [clip.radii[0] / scaleX, clip.radii[1] / scaleX, clip.radii[2] / scaleX, clip.radii[3] / scaleX]);
    var cx = ((clip.x + clip.w / 2) - posX) / scaleX + anchorX;
    var cy = ((clip.y + clip.h / 2) - posY) / scaleY + anchorY;
    var verts = shape.vertices, out = [];
    for (i = 0; i < verts.length; i++) { out.push([verts[i][0] + cx, verts[i][1] + cy]); }
    shape.vertices = out;
    var p = m.property("ADBE Mask Shape");
    if (ds_free(p)) { p.setValue(shape); }
}

// ---------------------------------------------------------------------------------------------
// rectangles (fills, borders, gradients)
// ---------------------------------------------------------------------------------------------
function ds_rect(ctx, node, existing) {
    if (node.fill && node.fill.type === "gradient") { return ds_gradientRect(ctx, node, existing); }
    var comp = ctx.comp, rep = ctx.report;
    var layer = existing[node.id];
    var isNew = false;
    if (!layer) {
        layer = comp.layers.addShape();
        isNew = true;
    }
    layer.name = node.name;
    ds_tag(layer, node, "");
    layer.comment = "cd:" + node.id;
    var contents = layer.property("ADBE Root Vectors Group");
    var cx = node.x + node.w / 2, cy = node.y + node.h / 2;

    // fill group
    var fillGroup = ds_getOrAddGroup(contents, "Fill");
    var fc = fillGroup.property("ADBE Vectors Group");
    ds_buildPathInGroup(ctx, fc, node.w, node.h, node.radii);
    if (node.fill && node.fill.type === "solid") {
        if (!ds_child(fc, "ADBE Vector Graphic - Fill")) { fc.addProperty("ADBE Vector Graphic - Fill"); ds_child(fc, "ADBE Vector Graphic - Fill").moveTo(fc.numProperties); }
        var fill = ds_child(fc, "ADBE Vector Graphic - Fill");
        ds_set(ctx, fill.property("ADBE Vector Fill Color"), ds_rgb(node.fill.color));
        ds_set(ctx, fill.property("ADBE Vector Fill Opacity"), node.fill.color.a * 100);
    } else {
        ds_removeChild(fc, "ADBE Vector Graphic - Fill");
    }

    // border group (stroke centred on an inset path, so the outer edge matches the CSS border box)
    var borderName = "Border";
    var hasBorderGroup = false, gi;
    for (gi = 1; gi <= contents.numProperties; gi++) { if (contents.property(gi).name === borderName) { hasBorderGroup = true; } }
    if (node.stroke) {
        var bg = ds_getOrAddGroup(contents, borderName);
        var bc = bg.property("ADBE Vectors Group");
        var sw = node.stroke.width;
        var inner = [];
        for (var ri = 0; ri < 4; ri++) { inner.push(Math.max(0, node.radii[ri] - sw / 2)); }
        ds_buildPathInGroup(ctx, bc, Math.max(1, node.w - sw), Math.max(1, node.h - sw), inner);
        if (!ds_child(bc, "ADBE Vector Graphic - Stroke")) { bc.addProperty("ADBE Vector Graphic - Stroke"); ds_child(bc, "ADBE Vector Graphic - Stroke").moveTo(bc.numProperties); }
        var stroke = ds_child(bc, "ADBE Vector Graphic - Stroke");
        ds_set(ctx, stroke.property("ADBE Vector Stroke Color"), ds_rgb(node.stroke.color));
        ds_set(ctx, stroke.property("ADBE Vector Stroke Opacity"), node.stroke.color.a * 100);
        ds_set(ctx, stroke.property("ADBE Vector Stroke Width"), sw);
        if (node.stroke.style === "dashed" || node.stroke.style === "dotted") { rep.warnings.push(node.id + ": " + node.stroke.style + " border drawn as solid"); }
    } else if (hasBorderGroup) {
        for (gi = contents.numProperties; gi >= 1; gi--) { if (contents.property(gi).name === borderName) { contents.property(gi).remove(); } }
    }
    // keep Border above Fill in the stack (first listed = top)
    for (gi = 1; gi <= contents.numProperties; gi++) {
        if (contents.property(gi).name === borderName && gi !== 1) { contents.property(gi).moveTo(1); }
    }

    ds_applyTransform(ctx, layer, cx, cy, node.rotation, node.opacity);
    ds_applyShadow(ctx, layer, node.shadows);
    ds_applyClipMask(ctx, layer, node.clip, cx, cy, 1, 1, 0, 0, node.rotation);
    if (isNew) { rep.created++; } else { rep.updated++; }
    rep.layers.push({ id: node.id, layer: layer.name, index: layer.index, created: isNew });
    return { layer: layer };
}

// path (Rect when all corners match, otherwise a custom bezier path) above the fill/stroke inside a group
function ds_buildPathInGroup(ctx, gc, w, h, radii) {
    var uniform = ds_uniform(radii);
    var rectProp = ds_child(gc, "ADBE Vector Shape - Rect");
    var pathProp = ds_child(gc, "ADBE Vector Shape - Group");
    if (uniform) {
        if (pathProp) { pathProp.remove(); }
        if (!rectProp) { gc.addProperty("ADBE Vector Shape - Rect").moveTo(1); rectProp = ds_child(gc, "ADBE Vector Shape - Rect"); }
        ds_set(ctx, rectProp.property("ADBE Vector Rect Size"), [w, h]);
        ds_set(ctx, rectProp.property("ADBE Vector Rect Roundness"), Math.min(radii[0], Math.min(w, h) / 2));
    } else {
        if (rectProp) { rectProp.remove(); }
        if (!pathProp) { gc.addProperty("ADBE Vector Shape - Group").moveTo(1); pathProp = ds_child(gc, "ADBE Vector Shape - Group"); }
        var p = pathProp.property("ADBE Vector Shape");
        if (ds_free(p)) { p.setValue(ds_roundedRectShape(w, h, radii)); }
    }
}

// 2-stop gradients: a solid with the Gradient Ramp effect, clipped to a rounded matte when needed
function ds_gradientRect(ctx, node, existing) {
    var comp = ctx.comp, rep = ctx.report;
    var g = node.fill.gradient;
    if (g.type !== "linear" && g.type !== "radial") { rep.warnings.push(node.id + ": " + g.type + " gradient is not supported, skipped"); return null; }
    if (!g.stops || g.stops.length < 2) { rep.warnings.push(node.id + ": gradient has fewer than 2 stops"); return null; }
    if (g.stops.length > 2) { rep.warnings.push(node.id + ": gradient has " + g.stops.length + " stops; first and last were used"); }
    var c0 = g.stops[0].color, c1 = g.stops[g.stops.length - 1].color;
    var layer = existing[node.id];
    var isNew = false;
    if (!layer) {
        layer = comp.layers.addSolid([c0.r / 255, c0.g / 255, c0.b / 255], node.name, Math.max(1, Math.round(node.w)), Math.max(1, Math.round(node.h)), 1);
        isNew = true;
    }
    layer.name = node.name;
    layer.comment = "cd:" + node.id;
    var cx = node.x + node.w / 2, cy = node.y + node.h / 2;
    ds_applyTransform(ctx, layer, cx, cy, node.rotation, node.opacity);

    var fx = layer.property("ADBE Effect Parade");
    var ramp = null, i;
    for (i = 1; i <= fx.numProperties; i++) { if (fx.property(i).matchName === "ADBE Ramp") { ramp = fx.property(i); break; } }
    if (!ramp) { ramp = fx.addProperty("ADBE Ramp"); }
    var start, end;
    if (g.type === "linear") {
        var a = g.angle * Math.PI / 180;
        var dx = Math.sin(a), dy = -Math.cos(a);
        var L = Math.abs(node.w * dx) + Math.abs(node.h * dy);
        start = [cx - dx * L / 2, cy - dy * L / 2];
        end = [cx + dx * L / 2, cy + dy * L / 2];
        ds_set(ctx, ramp.property("ADBE Ramp-0005"), 1);
    } else {
        start = [cx, cy];
        end = [cx + node.w / 2, cy];
        ds_set(ctx, ramp.property("ADBE Ramp-0005"), 2);
    }
    // gradient points are in layer space for solids; convert from comp space (solid is not scaled/rotated here)
    var lx = node.w / 2 - cx, ly = node.h / 2 - cy;
    ds_set(ctx, ramp.property("ADBE Ramp-0001"), [start[0] + lx, start[1] + ly]);
    ds_set(ctx, ramp.property("ADBE Ramp-0002"), [c0.r / 255, c0.g / 255, c0.b / 255, 1]);
    ds_set(ctx, ramp.property("ADBE Ramp-0003"), [end[0] + lx, end[1] + ly]);
    ds_set(ctx, ramp.property("ADBE Ramp-0004"), [c1.r / 255, c1.g / 255, c1.b / 255, 1]);

    // rounded corners via an alpha matte
    var needsMatte = ds_maxRadius(node.radii) > 0.01;
    var matte = existing[node.id + "|matte"];
    if (needsMatte) {
        if (!matte) {
            matte = comp.layers.addShape();
            matte.name = node.name + " matte";
            matte.comment = "cd:" + node.id + "|matte";
            matte.moveBefore(layer);
        }
        var mc = matte.property("ADBE Root Vectors Group");
        var mg = ds_getOrAddGroup(mc, "Matte");
        var mgc = mg.property("ADBE Vectors Group");
        ds_buildPathInGroup(ctx, mgc, node.w, node.h, node.radii);
        if (!ds_child(mgc, "ADBE Vector Graphic - Fill")) { mgc.addProperty("ADBE Vector Graphic - Fill"); ds_child(mgc, "ADBE Vector Graphic - Fill").moveTo(mgc.numProperties); }
        var mf = ds_child(mgc, "ADBE Vector Graphic - Fill");
        ds_set(ctx, mf.property("ADBE Vector Fill Color"), [1, 1, 1]);
        ds_applyTransform(ctx, matte, cx, cy, node.rotation, 1);
        try { layer.setTrackMatte(matte, TrackMatteType.ALPHA); } catch (e) { rep.warnings.push(node.id + ": could not set track matte: " + e.toString()); }
        // the matte takes the clip mask too
        ds_applyClipMask(ctx, matte, node.clip, cx, cy, 1, 1, 0, 0, node.rotation);
    } else if (matte) {
        try { layer.trackMatteType = TrackMatteType.NO_TRACK_MATTE; } catch (e2) { /* ignore */ }
        matte.remove();
    }
    if (!needsMatte) { ds_applyClipMask(ctx, layer, node.clip, cx, cy, 1, 1, node.w / 2, node.h / 2, node.rotation); }
    if (isNew) { rep.created++; } else { rep.updated++; }
    rep.layers.push({ id: node.id, layer: layer.name, index: layer.index, created: isNew, gradient: true });
    return { layer: layer };
}

// ---------------------------------------------------------------------------------------------
// text
// ---------------------------------------------------------------------------------------------
function ds_buildFontIndex() {
    var idx = {};
    try {
        var all = app.fonts.allFonts;
        for (var i = 0; i < all.length; i++) {
            for (var j = 0; j < all[i].length; j++) {
                var f = all[i][j];
                var key = f.familyName.toLowerCase();
                if (!idx[key]) { idx[key] = []; }
                idx[key].push({ ps: f.postScriptName, style: f.styleName });
            }
        }
    } catch (e) { /* fonts API not available */ }
    return idx;
}

function ds_pickStyle(list, weight, italic) {
    var wanted;
    if (weight >= 900) { wanted = ["black", "heavy", "extrabold", "extra bold", "ultra"]; }
    else if (weight >= 800) { wanted = ["extrabold", "extra bold", "heavy", "black", "ultra"]; }
    else if (weight >= 700) { wanted = ["bold"]; }
    else if (weight >= 600) { wanted = ["semibold", "semi bold", "demibold", "demi bold", "bold"]; }
    else if (weight >= 500) { wanted = ["medium"]; }
    else if (weight >= 350) { wanted = ["regular", "roman", "book", "normal", "plain"]; }
    else { wanted = ["light", "thin", "extralight", "extra light"]; }
    var i, w;
    for (w = 0; w < wanted.length; w++) {
        for (i = 0; i < list.length; i++) {
            var s = list[i].style.toLowerCase();
            var isItalic = s.indexOf("italic") !== -1 || s.indexOf("oblique") !== -1;
            var base = s.replace(/italic|oblique/g, "").replace(/^\s+|\s+$/g, "");
            if (base === "") { base = "regular"; }
            if (isItalic === !!italic && base === wanted[w]) { return list[i].ps; }
        }
    }
    // loosest match: any style containing the wanted word with matching italic-ness
    for (w = 0; w < wanted.length; w++) {
        for (i = 0; i < list.length; i++) {
            var s2 = list[i].style.toLowerCase();
            var it2 = s2.indexOf("italic") !== -1 || s2.indexOf("oblique") !== -1;
            if (it2 === !!italic && s2.indexOf(wanted[w]) !== -1) { return list[i].ps; }
        }
    }
    return list.length ? list[0].ps : null;
}

function ds_resolveFont(ctx, t) {
    var stack = (t.fontFamilyStack || t.fontFamily || "").split(",");
    var generic = { "sans-serif": "Arial", "serif": "Times New Roman", "monospace": "Courier New", "system-ui": "Helvetica Neue", "-apple-system": "Helvetica Neue", "ui-sans-serif": "Helvetica Neue" };
    for (var i = 0; i < stack.length; i++) {
        var fam = stack[i].replace(/^\s+|\s+$/g, "").replace(/^["']|["']$/g, "");
        if (!fam) { continue; }
        var list = ctx.fontIndex[fam.toLowerCase()];
        if (!list && generic[fam.toLowerCase()]) { list = ctx.fontIndex[generic[fam.toLowerCase()].toLowerCase()]; }
        if (list) {
            if (i > 0 && stack[0].replace(/["'\s]/g, "") !== fam.replace(/\s/g, "")) { ctx.missingFonts[t.fontFamily] = true; }
            return ds_pickStyle(list, t.fontWeight, t.fontStyle === "italic" || t.fontStyle === "oblique");
        }
    }
    ctx.missingFonts[t.fontFamily] = true;
    return null;
}

function ds_applyTextDoc(ctx, td, t, isBox) {
    var ps = ds_resolveFont(ctx, t);
    if (ps) { td.font = ps; }
    td.fontSize = t.fontSize;
    td.applyFill = true;
    td.fillColor = ds_rgb(t.color);
    td.applyStroke = false;
    td.tracking = t.fontSize ? Math.round((t.letterSpacing / t.fontSize) * 1000) : 0;
    if (t.align === "center") { td.justification = ParagraphJustification.CENTER_JUSTIFY; }
    else if (t.align === "right") { td.justification = ParagraphJustification.RIGHT_JUSTIFY; }
    else { td.justification = ParagraphJustification.LEFT_JUSTIFY; }
    if (isBox || t.lines.length > 1) {
        var lh = t.lineHeight || t.fontSize * 1.2;
        td.autoLeading = false;
        td.leading = lh;
    }
    return td;
}

function ds_text(ctx, node, existing) {
    var comp = ctx.comp, rep = ctx.report, t = node.text;
    if (t.gradientText) { rep.warnings.push(node.id + ": gradient text is filled with its base color"); }
    if (t.textDecoration && t.textDecoration !== "none") { rep.warnings.push(node.id + ": text-decoration '" + t.textDecoration + "' is not applied"); }
    var multi = t.lines.length > 1;
    var layer = existing[node.id];
    var isNew = false;
    var first = t.lines[0];
    if (!layer) {
        if (multi) {
            var bw = Math.max(t.boxWidth, node.w) + 2;
            layer = comp.layers.addBoxText([bw, node.h + t.fontSize]);
        } else {
            layer = comp.layers.addText(t.content);
        }
        isNew = true;
    }
    layer.name = node.name;
    layer.comment = "cd:" + node.id;
    var prop = layer.property("ADBE Text Properties").property("ADBE Text Document");
    if (ds_free(prop)) {
        var td = prop.value;
        if (multi) {
            var parts = [];
            for (var li = 0; li < t.lines.length; li++) { parts.push(t.lines[li].text); }
            td.text = parts.join("\r");
        } else { td.text = t.content; }
        ds_applyTextDoc(ctx, td, t, multi);
        if (multi) { td.boxTextSize = [Math.max(t.boxWidth, node.w) + 60, node.h + t.fontSize * 2]; }
        prop.setValue(td);
    } else { rep.skippedAnimatedProps++; }

    var tr = layer.property("ADBE Transform Group");
    if (!multi) {
        // point text: the layer origin sits on the baseline, at the left / centre / right of the line
        ds_set(ctx, tr.property("ADBE Anchor Point"), [0, 0]);
        ds_set(ctx, tr.property("ADBE Position"), [first.x, first.baseline]);
    } else {
        ds_positionBoxText(ctx, layer, node, t);
    }
    ds_set(ctx, tr.property("ADBE Rotate Z"), node.rotation || 0);
    ds_set(ctx, tr.property("ADBE Opacity"), (node.opacity == null ? 1 : node.opacity) * 100);
    if (node.rotation && node.pivot) { ds_rotateAbout(ctx, layer, node.pivot, node.rotation); }
    ds_applyClipMask(ctx, layer, node.clip, tr.property("ADBE Position").value[0], tr.property("ADBE Position").value[1], 1, 1, tr.property("ADBE Anchor Point").value[0], tr.property("ADBE Anchor Point").value[1], node.rotation);
    if (isNew) { rep.created++; } else { rep.updated++; }
    rep.layers.push({ id: node.id, layer: layer.name, index: layer.index, created: isNew });
    return { layer: layer };
}

// Box (paragraph) text: align the first baseline and the box edge with the browser layout.
function ds_positionBoxText(ctx, layer, node, t) {
    var tr = layer.property("ADBE Transform Group");
    var first = t.lines[0];
    // measure where the first baseline falls relative to the layer origin by comparing to a temporary point-text layer
    var prop = layer.property("ADBE Text Properties").property("ADBE Text Document");
    var boxRect = layer.sourceRectAtTime(0, false);
    var tmp = ctx.comp.layers.addText(first.text);
    var tprop = tmp.property("ADBE Text Properties").property("ADBE Text Document");
    var tdoc = tprop.value;
    ds_applyTextDoc(ctx, tdoc, { fontFamily: t.fontFamily, fontFamilyStack: t.fontFamilyStack, fontWeight: t.fontWeight, fontStyle: t.fontStyle, fontSize: t.fontSize, color: t.color, letterSpacing: t.letterSpacing, align: "left", lineHeight: null, lines: [first] }, false);
    tprop.setValue(tdoc);
    var pointRect = tmp.sourceRectAtTime(0, false);
    tmp.remove();
    var baselineOffset = boxRect.top - pointRect.top; // first baseline below the layer origin
    var leftEdge = (t.align === "left") ? first.left : node.x;
    var boxLeft = t.boxLeft;
    // left-aligned: ink starts at the box edge; for other alignments the box spans the block
    var bw = layer.property("ADBE Text Properties").property("ADBE Text Document").value.boxTextSize[0];
    var px;
    if (t.align === "center") { px = boxLeft + t.boxWidth / 2; }
    else if (t.align === "right") { px = boxLeft + t.boxWidth - bw / 2; }
    else { px = boxLeft + bw / 2; }
    ds_set(ctx, tr.property("ADBE Anchor Point"), [0, 0]);
    // correct x from the measured ink bounds so the text edge lands exactly where the browser put it
    var rr = layer.sourceRectAtTime(0, false);
    if (t.align === "left") { px = boxLeft - rr.left; }
    else if (t.align === "right") { px = (boxLeft + t.boxWidth) - (rr.left + rr.width); }
    else { px = (boxLeft + t.boxWidth / 2) - (rr.left + rr.width / 2); }
    ds_set(ctx, tr.property("ADBE Position"), [px, first.baseline - baselineOffset]);
}

function ds_rotateAbout(ctx, layer, pivot, rotation) {
    // keep the layer's rotation pivot on the original element centre
    var tr = layer.property("ADBE Transform Group");
    if (!ds_free(tr.property("ADBE Position")) || !ds_free(tr.property("ADBE Anchor Point"))) { return; }
    var pos = tr.property("ADBE Position").value;
    var anc = tr.property("ADBE Anchor Point").value;
    // move the anchor to the pivot (in layer space) and the position to the pivot (in comp space)
    var dx = pivot.x - pos[0], dy = pivot.y - pos[1];
    tr.property("ADBE Anchor Point").setValue([anc[0] + dx, anc[1] + dy]);
    tr.property("ADBE Position").setValue([pivot.x, pivot.y]);
}

// ---------------------------------------------------------------------------------------------
// images and svg
// ---------------------------------------------------------------------------------------------
function ds_image(ctx, node, existing) {
    var comp = ctx.comp, rep = ctx.report;
    if (!node.file) { rep.warnings.push(node.id + ": image file missing"); return null; }
    var f = new File(ctx.sceneDir + "/" + node.file);
    if (!f.exists) { rep.warnings.push(node.id + ": file not found " + f.fsName); return null; }
    var layer = existing[node.id];
    var isNew = false;
    var item;
    if (!layer) {
        var io = new ImportOptions(f);
        item = app.project.importFile(io);
        item.parentFolder = ctx.footageFolder;
        layer = comp.layers.add(item);
        isNew = true;
    } else {
        item = layer.source;
        try { item.replace(f); } catch (e) { rep.warnings.push(node.id + ": could not refresh footage: " + e.toString()); }
    }
    layer.name = node.name;
    layer.comment = "cd:" + node.id;
    var nw = item.width, nh = item.height;
    var fit = (node.image && node.image.fit) || "fill";
    var sx, sy;
    if (node.type === "svg" || fit === "fill") { sx = node.w / nw; sy = node.h / nh; }
    else if (fit === "cover") { sx = sy = Math.max(node.w / nw, node.h / nh); }
    else { sx = sy = Math.min(node.w / nw, node.h / nh); }
    var cx = node.x + node.w / 2, cy = node.y + node.h / 2;
    var tr = layer.property("ADBE Transform Group");
    ds_set(ctx, tr.property("ADBE Anchor Point"), [nw / 2, nh / 2]);
    ds_set(ctx, tr.property("ADBE Position"), [cx, cy]);
    ds_set(ctx, tr.property("ADBE Scale"), [sx * 100, sy * 100]);
    ds_set(ctx, tr.property("ADBE Rotate Z"), node.rotation || 0);
    ds_set(ctx, tr.property("ADBE Opacity"), (node.opacity == null ? 1 : node.opacity) * 100);
    if (node.type === "svg") { try { layer.collapseTransformation = true; } catch (e2) { /* ignore */ } }

    // box clip: rounded corners and anything that overflows the box (object-fit: cover)
    var radii = node.radii || [0, 0, 0, 0];
    var overflows = (fit === "cover") || (fit === "contain" ? false : false);
    var box = (ds_maxRadius(radii) > 0.01 || overflows) ? { x: node.x, y: node.y, w: node.w, h: node.h, radii: radii } : null;
    if (box && !node.clip) { ds_applyClipMask(ctx, layer, box, cx, cy, sx, sy, nw / 2, nh / 2, node.rotation); }
    else { ds_applyClipMask(ctx, layer, node.clip || box, cx, cy, sx, sy, nw / 2, nh / 2, node.rotation); }
    if (isNew) { rep.created++; } else { rep.updated++; }
    rep.layers.push({ id: node.id, layer: layer.name, index: layer.index, created: isNew });
    return { layer: layer };
}

// ===== ae/pushPatch.jsx =====
// pushPatch.jsx: writes After Effects edits into design HTML. A port of tools/push.py (patch) to ExtendScript,
// so Metafora needs no Python. Input: the design HTML text and { changes: [...], skipped: [...] } from ds_diff.
// Output: { html, report: { applied: [...], skipped: [...] } }. ES3 only (no let/const/arrow functions).

function pp_esc(s, quote) {
    s = String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    if (quote) { s = s.replace(/"/g, "&quot;").replace(/'/g, "&#x27;"); }
    return s;
}
function pp_reEsc(s) { return String(s).replace(/[.*+?^${}()|\[\]\\\/\-]/g, "\\$&"); }
function pp_fmt(x) { return String(Math.round(x * 100) / 100); }
function pp_num(v) { var m = /-?\d+(\.\d+)?/.exec(v || ""); return m ? parseFloat(m[0]) : 0; }

// A style is an ordered list of [key, value] pairs.
function pp_parseStyle(s) {
    var out = [], parts = String(s).split(";"), i, p, k, v, j;
    for (i = 0; i < parts.length; i++) {
        p = parts[i]; j = p.indexOf(":");
        if (j < 0) { continue; }
        k = p.substring(0, j).replace(/^\s+|\s+$/g, ""); v = p.substring(j + 1).replace(/^\s+|\s+$/g, "");
        pp_put(out, k, v);
    }
    return out;
}
function pp_get(st, k) { for (var i = 0; i < st.length; i++) { if (st[i][0] === k) { return st[i][1]; } } return undefined; }
function pp_put(st, k, v) { for (var i = 0; i < st.length; i++) { if (st[i][0] === k) { st[i][1] = v; return; } } st.push([k, v]); }
function pp_build(st) { var o = [], i; for (i = 0; i < st.length; i++) { o.push(st[i][0] + ":" + st[i][1]); } return o.join(";"); }

function pp_setProps(startTag, props) {
    var m = /\bstyle="([^"]*)"/.exec(startTag), st = m ? pp_parseStyle(m[1]) : [], i, k, v, old, ox, oy;
    for (i = 0; i < props.length; i++) {
        k = props[i][0]; v = props[i][1];
        if (k === "translate") {
            old = String(pp_get(st, "translate") || "0px 0px").replace(/px/g, "").replace(/^\s+|\s+$/g, "").split(/\s+/);
            ox = old.length > 0 ? parseFloat(old[0]) : 0; if (isNaN(ox)) { ox = 0; }
            oy = old.length > 1 ? parseFloat(old[1]) : 0; if (isNaN(oy)) { oy = 0; }
            pp_put(st, "translate", pp_fmt(ox + v[0]) + "px " + pp_fmt(oy + v[1]) + "px");
        } else if (k === "rotate") {
            pp_put(st, "rotate", pp_fmt(pp_num(pp_get(st, "rotate")) + v) + "deg");
        } else { pp_put(st, k, v); }
    }
    var attr = 'style="' + pp_build(st) + '"';
    if (m) { return startTag.substring(0, m.index) + attr + startTag.substring(m.index + m[0].length); }
    return startTag.replace(/^(<[a-zA-Z][\w\-]*)/, "$1 " + attr);
}

function pp_patch(html, changes) {
    var report = { applied: [], skipped: [] }, order = [], byEl = {}, i, j, k, ch, el;
    for (i = 0; i < changes.changes.length; i++) {
        ch = changes.changes[i];
        if (!byEl.hasOwnProperty(ch.element)) { byEl[ch.element] = []; order.push(ch.element); }
        byEl[ch.element].push(ch);
    }
    for (i = 0; i < order.length; i++) {
        el = order[i];
        var chs = byEl[el], tagRe = new RegExp("<([a-zA-Z][\\w\\-]*)\\b[^>]*?\\bdata-layer=\"" + pp_reEsc(pp_esc(el, true)) + "\"[^>]*>");
        var m = tagRe.exec(html);
        if (!m) { report.skipped.push({ element: el, why: 'no element with data-layer="' + el + '" in the design' }); continue; }
        var css = [], textEdit = null, box = [], txt = [], dxy = [0, 0], sources, p, c;
        for (j = 0; j < chs.length; j++) { if (chs[j].role === "box") { box.push(chs[j]); } else if (chs[j].role === "text") { txt.push(chs[j]); } }
        sources = box.slice(0);
        for (j = 0; j < txt.length; j++) { if (!txt[j].hasBox) { sources.push(txt[j]); } }   // a text-only move applies to the element only when it has no box layer
        for (j = 0; j < sources.length; j++) {
            p = sources[j].props;
            if (p.move) { dxy = [dxy[0] + p.move[0], dxy[1] + p.move[1]]; }
            if (p.size) { pp_put(css, "width", pp_fmt(p.size[0]) + "px"); pp_put(css, "height", pp_fmt(p.size[1]) + "px"); dxy = [dxy[0] - p.dsize[0] / 2, dxy[1] - p.dsize[1] / 2]; }
            if (p.rotate !== undefined) { pp_put(css, "rotate", p.rotate); }
            if (p.opacity !== undefined) { pp_put(css, "opacity", pp_fmt(p.opacity)); }
        }
        for (j = 0; j < box.length; j++) { if (box[j].props.fill) { pp_put(css, "background-color", box[j].props.fill); } }
        for (j = 0; j < txt.length; j++) {
            p = txt[j].props;
            if (p.fill) { pp_put(css, "color", p.fill); }
            if (p.fontSize !== undefined) { pp_put(css, "font-size", pp_fmt(p.fontSize) + "px"); }
            if (p.text !== undefined) { textEdit = p.text; }
        }
        if (Math.abs(dxy[0]) > 0.005 || Math.abs(dxy[1]) > 0.005) { pp_put(css, "translate", dxy); }
        if (css.length) { html = html.substring(0, m.index) + pp_setProps(m[0], css) + html.substring(m.index + m[0].length); }
        if (textEdit !== null) {
            var m2 = tagRe.exec(html), endTag = "</" + m2[1] + ">", afterOpen = m2.index + m2[0].length, end = html.indexOf(endTag, afterOpen);
            var inner = end !== -1 ? html.substring(afterOpen, end) : null;
            if (inner !== null && inner.indexOf("<") === -1) { html = html.substring(0, afterOpen) + pp_esc(textEdit, false) + html.substring(end); }
            else { report.skipped.push({ element: el, why: "text not replaced: the element contains nested tags" }); }
        }
        var setObj = {};
        for (k = 0; k < css.length; k++) { setObj[css[k][0]] = css[k][1]; }
        report.applied.push({ element: el, set: setObj, text: textEdit });
    }
    if (changes.skipped) { for (i = 0; i < changes.skipped.length; i++) { report.skipped.push(changes.skipped[i]); } }
    return { html: html, report: report };
}

// ===== ae/Metafora.jsx =====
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
