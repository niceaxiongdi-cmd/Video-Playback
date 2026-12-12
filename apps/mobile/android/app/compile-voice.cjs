const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const [, , source, out] = process.argv;
const result = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.CommonJS },
});
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'cinema-voice.js'), 'const exports = {};\n' + result.outputText);
