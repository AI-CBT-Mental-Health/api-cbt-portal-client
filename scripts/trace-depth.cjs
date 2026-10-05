/**
 * In dong nao lam do lech dau tien tinh { - }.
 * Dung cho file TS/JS: bo qua comment va string truoc khi dem.
 */
const fs = require('node:fs');
const ts = require('typescript');

const file = process.argv[2];
const src = fs.readFileSync(file, 'utf8');
const sf = ts.createSourceFile('o.ts', src, ts.ScriptTarget.ESNext, true);

// Lay danh sach [start,end) cua moi string/comment/regex de bo qua.
const skip = [];
(function visit(node) {
  if (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateExpression(node) ||
    ts.isComment(node)
  ) {
    skip.push([node.getStart(sf), node.getEnd()]);
  }
  ts.forEachChild(node, visit);
})(sf);
skip.sort((a, b) => a[0] - b[0]);

const isSkipped = (i) => {
  for (const [s, e] of skip) {
    if (i >= s && i < e) return true;
    if (s > i) break;
  }
  return false;
};

let depth = 0;
for (let i = 0; i < src.length; i += 1) {
  if (isSkipped(i)) continue;
  const ch = src[i];
  if (ch === '{') {
    depth += 1;
  } else if (ch === '}') {
    depth -= 1;
  } else if (ch === '\n') {
    const line = sf.getLineAndCharacterOfPosition(i).line + 1;
    // Trong khoi `paths` (285-643) depth phai bang 3: file -> openApiSpec -> paths.
    if (line >= 285 && line <= 643 && depth !== 3) {
      console.log(`LECH line ${line} -> depth ${depth}`);
    }
  }
}
console.log('final depth:', depth);
