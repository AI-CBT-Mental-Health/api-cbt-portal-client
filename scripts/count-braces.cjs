/**
 * Dem can bang TAT CA node khong phai array/object literal
 * (ArrowFunction, FunctionExpression, ParenthesizedExpression, CaseBlock,
 *  MapLiteral cua TS) de tim ngoac bi bo qua.
 */
const fs = require('node:fs');
const ts = require('typescript');

const file = process.argv[2];
const src = fs.readFileSync(file, 'utf8');
const sf = ts.createSourceFile('o.ts', src, ts.ScriptTarget.ESNext, true);

const counts = new Map();
const stack = [];

function note(kind) {
  counts.set(kind, (counts.get(kind) ?? 0) + 1);
}

function visit(node) {
  const k = ts.SyntaxKind[node.kind];
  note(k);
  // Ghi nhan cac node "mo ngoac" nhu arrow/function/paren de so sanh.
  if (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isParenthesizedExpression(node) ||
    ts.isBlock(node) ||
    ts.isTemplateExpression(node) ||
    ts.isTemplateSpan(node)
  ) {
    stack.push({ kind: k, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 });
  }
  ts.forEachChild(node, visit);
  if (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isParenthesizedExpression(node) ||
    ts.isBlock(node) ||
    ts.isTemplateExpression(node) ||
    ts.isTemplateSpan(node)
  ) {
    stack.pop();
  }
}

visit(sf);
console.log('unclosed stack:', JSON.stringify(stack));

// Dem thuong bo qua comment/string de doi chieu
let depth = 0;
const re = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g;
const stripped = src.replace(re, '');
for (const ch of stripped) {
  if (ch === '{') depth += 1;
  else if (ch === '}') depth -= 1;
}
console.log('raw brace depth (comments+strings stripped):', depth);
