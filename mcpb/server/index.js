#!/usr/bin/env node
// Metafora MCP server (stdio, no dependencies). Hands designs to the Metafora panel in After Effects through a folder.
const fs = require('fs'), os = require('os'), path = require('path');
const DIR = process.env.METAFORA_DIR || path.join(os.homedir(), 'Documents', 'Metafora', 'current');
const HERE = __dirname;
const VERSION = '0.5.0';

function ensure() { fs.mkdirSync(DIR, { recursive: true }); }
function text(t) { return { content: [{ type: 'text', text: t }] }; }

const tools = {
  metafora_status: {
    description: 'Check Metafora: the shared folder, whether a design and scene are waiting for After Effects, and any AE edits waiting to go back (push_changes.json).',
    inputSchema: { type: 'object', properties: {} },
    run() {
      ensure();
      const has = f => fs.existsSync(path.join(DIR, f));
      const files = fs.readdirSync(DIR);
      return text(JSON.stringify({ folder: DIR, scene: has('scene.json'), design: has('design.html'), pushChanges: has('push_changes.json'), files }, null, 1) +
        '\nIn After Effects: Window > Metafora, then Pull. If the panel is missing, call metafora_install_panel.');
    }
  },
  metafora_send_design: {
    description: 'Send a design to After Effects. Pass the extracted scene (JSON from the extractor, see metafora_get_extractor) and optionally the design HTML. Then tell the user to open Window > Metafora in After Effects and press Pull. Re-sending updates layers in place; keyframes are kept.',
    inputSchema: { type: 'object', properties: { scene: { type: ['object', 'string'], description: 'scene.json content (object or JSON string)' }, html: { type: 'string', description: 'the design HTML (needed so Push can write AE edits back)' } }, required: ['scene'] },
    run(a) {
      ensure();
      let scene = a.scene;
      if (typeof scene === 'string') { try { scene = JSON.parse(scene); } catch (e) { return text('scene is not valid JSON: ' + e.message); } }
      if (!scene || !scene.nodes || !scene.width) { return text('That does not look like a scene (expected the extractor output).'); }
      fs.writeFileSync(path.join(DIR, 'scene.json'), JSON.stringify(scene));
      if (typeof a.html === 'string' && a.html.length) { fs.writeFileSync(path.join(DIR, 'design.html'), a.html); }
      return text('Sent to ' + DIR + '. In After Effects open Window > Metafora and press Pull.');
    }
  },
  metafora_get_extractor: {
    description: 'Returns extractor.js. Run it in a browser tool (javascript) on the design page to produce the scene JSON, then pass that to metafora_send_design.',
    inputSchema: { type: 'object', properties: {} },
    run() { return text(fs.readFileSync(path.join(HERE, 'extractor.js'), 'utf8')); }
  },
  metafora_get_design: {
    description: 'Read the design HTML after the user pressed Push in After Effects (AE edits are written into it).',
    inputSchema: { type: 'object', properties: {} },
    run() {
      const f = path.join(DIR, 'design.html');
      if (!fs.existsSync(f)) { return text('No design.html yet.'); }
      return text(fs.readFileSync(f, 'utf8'));
    }
  },
  metafora_install_panel: {
    description: 'Gives the one-time install for the After Effects panel: the path of the installer script to run via File > Scripts > Run Script File.',
    inputSchema: { type: 'object', properties: {} },
    run() {
      ensure();
      const src = path.join(HERE, 'Install Metafora.jsx');
      const dst = path.join(DIR, '..', 'Install Metafora.jsx');
      fs.copyFileSync(src, dst);
      fs.copyFileSync(path.join(HERE, 'Metafora.jsx'), path.join(DIR, '..', 'Metafora.jsx'));
      return text('Installer saved to ' + path.resolve(dst) + '\nIn After Effects: File > Scripts > Run Script File, choose that file, then restart After Effects. Also make sure Settings > Scripting & Expressions > "Allow Scripts to Write Files and Access Network" is on.');
    }
  }
};

function send(o) { process.stdout.write(JSON.stringify(o) + '\n'); }
function handle(m) {
  const id = m.id;
  if (m.method === 'initialize') {
    return send({ jsonrpc: '2.0', id, result: { protocolVersion: (m.params && m.params.protocolVersion) || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'metafora', version: VERSION } } });
  }
  if (m.method === 'tools/list') {
    return send({ jsonrpc: '2.0', id, result: { tools: Object.keys(tools).map(n => ({ name: n, description: tools[n].description, inputSchema: tools[n].inputSchema })) } });
  }
  if (m.method === 'tools/call') {
    const t = tools[m.params.name];
    if (!t) { return send({ jsonrpc: '2.0', id, error: { code: -32602, message: 'unknown tool' } }); }
    try { return send({ jsonrpc: '2.0', id, result: t.run(m.params.arguments || {}) }); }
    catch (e) { return send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: String(e.message) }] } }); }
  }
  if (id !== undefined && id !== null) { send({ jsonrpc: '2.0', id, result: {} }); }
}
// stdin framing: decode UTF-8 safely across chunk boundaries, and only scan new data for the newline.
process.stdin.setEncoding('utf8');
let buf = '', scanFrom = 0;
process.stdin.on('data', d => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n', scanFrom)) >= 0) {
    const l = buf.slice(0, i).trim();
    buf = buf.slice(i + 1); scanFrom = 0;
    if (l) { try { handle(JSON.parse(l)); } catch (e) { } }
  }
  scanFrom = buf.length;
});
