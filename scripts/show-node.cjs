/**
 * In range va text that TypeScript parser THAT cho mot property
 * (dung khi co parse error: parser thuong "an" mot phan va bao loi o
 * dong cuoi, kho dong that su).
 */
const fs = require('node:fs');
const ts = require('typescript');

const file = process.argv[2];
const key = process.argv[3];
const src = fs.readFileSync(file, 'utf8');
const sf = ts.createSourceFile('o.ts', src, ts.ScriptTarget.ESNext, true);

function show(node) {
  const start = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  const end = sf.getLineAndCharacterOfPosition(node.getEnd());
  const text = node.getText(sf).replace(/\s+/g, ' ').slice(0, 200);
  console.log(
    `${start.line + 1}:${start.character + 1} - ${end.line + 1}:${end.character + 1}  ${text}`,
  );
}

function visit(node) {
  if (ts.isPropertyAssignment(node) && node.name && node.name.getText(sf) === key) {
    show(node);
  }
  if (ts.isVariableDeclaration(node) && node.name.getText(sf) === key) {
    console.log('--- initializer ---');
    if (node.initializer) show(node.initializer);
  }
  ts.forEachChild(node, visit);
}

visit(sf);
