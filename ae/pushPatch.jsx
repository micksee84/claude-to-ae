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
