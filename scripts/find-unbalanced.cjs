/**
 * Tim dong lam mat can bang dau ngoac trong file TS/JS.
 *
 * Bo qua noi dung trong string ('", `), comment (//, /*) va regex literal
 * — vi vay dem bang regex thuong se bo sai khi code co `}` trong chuoi
 * (vi du mo ta tieng Viet trong OpenAPI spec).
 */
const fs = require('node:fs');
const ts = require('typescript');

const file = process.argv[2];
const src = fs.readFileSync(file, 'utf8');
const sf = ts.createSourceFile('o.ts', src, ts.ScriptTarget.ESNext, true);

let depth = 0;

function visit(node) {
  const opening =
    ts.isObjectLiteralExpression(node) ||
    ts.isArrayLiteralExpression(node) ||
    ts.isBlock(node);
  if (opening) depth += 1;
  ts.forEachChild(node, visit);
  if (opening) depth -= 1;
}

visit(sf);
console.log('final depth:', depth);
console.log('parse diagnostics:', sf.parseDiagnostics.length);
for (const d of sf.parseDiagnostics.slice(0, 4)) {
  const pos = sf.getLineAndCharacterOfPosition(d.start);
  console.log(
    `  line ${pos.line + 1} col ${pos.character + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`,
  );
}
