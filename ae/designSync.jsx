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
