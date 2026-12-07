var fs = require('fs'), vm = require('vm');
var src = fs.readFileSync('ae/pushPatch.jsx', 'utf8');
var ctx = {}; vm.createContext(ctx); vm.runInContext(src, ctx);
var html = fs.readFileSync('examples/poster/poster.html', 'utf8');
var changes = JSON.parse(fs.readFileSync('tests/pushpatch/changes.json', 'utf8'));
var out = JSON.parse(JSON.stringify(vm.runInContext('pp_patch', ctx)(html, changes)));
fs.writeFileSync('/tmp/pp_js.html', out.html);
var py = fs.readFileSync('/tmp/pp_py.html', 'utf8'), pyRep = JSON.parse(fs.readFileSync('/tmp/pp_py.json', 'utf8'));
var ok = true;
if (out.html !== py) { ok = false; console.log('HTML differs'); }
function norm(r) { return JSON.stringify({ applied: r.applied, skipped: r.skipped }); }
if (norm(out.report) !== norm(pyRep)) { ok = false; console.log('REPORT differs\nJS', norm(out.report), '\nPY', norm(pyRep)); }
console.log(ok ? 'PASS: ExtendScript patcher matches push.py' : 'FAIL');
process.exit(ok ? 0 : 1);
