// Install this file in After Effects' "Scripts/ScriptUI Panels" folder. It loads the real panel from the Metafora folder,
// so updates to Metafora.jsx never need another install. Then open it from the Window menu (Metafora.jsx's name is "MetaforaPanel").
$.global.__mfHome = "/Users/micksee/Documents/ae-mcp-bridge/metafora";
$.global.__mfPanel = this;
var __mfFile = new File($.global.__mfHome + "/Metafora.jsx");
if (__mfFile.exists) { $.evalFile(__mfFile); } else { alert("Metafora.jsx not found in " + $.global.__mfHome); }
