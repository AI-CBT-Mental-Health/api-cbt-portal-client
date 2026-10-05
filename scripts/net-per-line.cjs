/**
 * Dem net (), [], {} theo tung dong, BO QUA string/comment.
 * In ra cac dong co net khac 0 de soi nhanh.
 */
const fs = require('node:fs');
const ts = require('typescript');

const file = process.argv[2];
const src = fs.readFileSync(file, 'utf8');
const sf = ts.createSourceFile('o.ts', src, ts.ScriptTarget.ESNext, true);

const skip = [];
(function visit(node) {
  if (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateExpression(node) ||
    ts.isComment(node) ||
    ts.isRegularExpressionLiteral(node)
  ) {
    skip.push([node.getStart(sf), node.getEnd()]);
  }
  ts.forEachChild(node, visit);
})(sf);
skip.sort((a, b) => a[0] - b[0]);

let k = 0;
const isSkipped = (i) => {
  for (const [s, e] of skip) {
    if (i >= s && i < e) return true;
    if (s > i) return false;
  }
  return false;
};

let cur = 0;
let line = 1;
for (let i = 0; i < src.length; i += 1) {
  if (isSkipped(i)) continue;
  const ch = src[i];
  if (ch === '\n') {
    if (line >= 74 && line <= 284 && k !== 0) {
      console.log(`line ${line} net=${k} running=${cur}`);
    }
    line += 1;
    k = 0;
    continue;
  }
  if (ch === '{' || ch === '(' || ch === '[') {
    cur += 1;
    k += 1;
  } else if (ch === '}' || ch === ')' || ch === ']') {
    cur -= 1;
    k -= 1;
  }
}
console.log('final depth:', cur, 'parse errors:', sf.parseDiagnostics.length);
