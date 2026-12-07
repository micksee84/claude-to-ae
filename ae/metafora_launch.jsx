// Launcher for the bridge: syncDesign with libPath = this file opens the Metafora panel.
function designSync(args) {
    var f = new File(args.home + "/Metafora.jsx");
    if (!f.exists) { return JSON.stringify({ status: "error", message: "Metafora.jsx not found in " + args.home }); }
    $.evalFile(f);
    return JSON.stringify({ status: "success", message: "Metafora opened" });
}
