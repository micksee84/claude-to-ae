// Install Metafora.jsx: run once from After Effects (File > Scripts > Run Script File). Installs the Metafora panel.
(function () {
    var self = new File($.fileName);
    var panelFile = new File(self.parent.fsName + "/Metafora.jsx");
    if (!panelFile.exists) { alert("Metafora.jsx must sit next to this installer.\nLooked in: " + self.parent.fsName); return; }
    var cands = [], i, ok = false, vers, roots = [
        new Folder(Folder.userData.parent.fsName + "/Preferences/Adobe/After Effects"),
        new Folder(Folder.userData.fsName + "/Adobe/After Effects")];
    for (var rI = 0; rI < roots.length; rI++) {
        if (!roots[rI].exists) { continue; }
        vers = roots[rI].getFiles(function (x) { return x instanceof Folder; });
        vers.sort(function (p, q) { return p.name < q.name ? 1 : -1; });
        for (i = 0; i < vers.length; i++) { cands.push(new Folder(vers[i].fsName + "/Scripts/ScriptUI Panels")); }
    }
    var written = [];
    panelFile.encoding = "UTF-8"; panelFile.open("r"); var code = panelFile.read(); panelFile.close();
    var dest = null;
    for (i = 0; i < cands.length; i++) {
        if (cands[i].exists) { dest = cands[i]; break; }
    }
    if (!dest && cands.length) { dest = cands[0]; dest.create(); }
    if (!dest) { alert("Could not find After Effects' preferences folder. Use File > Scripts > Install ScriptUI Panel and choose Metafora.jsx instead."); return; }
    var out = new File(dest.fsName + "/Metafora.jsx");
    out.encoding = "UTF-8"; ok = out.open("w"); if (ok) { out.write(code); out.close(); written.push(out.fsName); }
    // remove the old multi-file install
    var old = [new File(dest.fsName + "/MetaforaPanel.jsx")], r = [];
    for (i = 0; i < old.length; i++) { if (old[i].exists) { try { old[i].remove(); r.push(old[i].name); } catch (e) { } } }
    new Folder(Folder.myDocuments.fsName + "/Metafora/current").create();
    if (!ok) { alert("Could not write the panel to:\n" + dest.fsName + "\nCheck that this folder is writable."); return; }
    var pref = "";
    try { if (app.preferences.getPrefAsLong("Main Pref Section", "Pref_SCRIPTING_FILE_NETWORK_SECURITY") !== 1) { pref = "\n\nOne more step: turn on Settings > Scripting & Expressions > \"Allow Scripts to Write Files and Access Network\"."; } } catch (e2) { }
    alert("Metafora installed.\n" + written.join("\n") + (r.length ? "\nRemoved old: " + r.join(", ") : "") + "\n\nRestart After Effects, then open Window > Metafora." + pref);
})();
