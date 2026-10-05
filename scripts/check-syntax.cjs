const fs = require('node:fs');
const ts = require('typescript');

const file = process.argv[2];
const src = fs.readFileSync(file, 'utf8');
const lines = src.split(/\r?\n/);

const BT = String.fromCharCode(96);
lines.forEach((line, i) => {
  const count = line.split(BT).length - 1;
  if (count % 2 === 1) {
    console.log(`ODD BACKTICK line ${i + 1}: ${line.slice(0, 120)}`);
  }
});

const sf = ts.createSourceFile('o.ts', src, ts.ScriptTarget.ESNext, true);
for (const d of sf.parseDiagnostics.slice(0, 6)) {
  const { line, character } = sf.getLineAndCharacterOfPosition(d.start);
  console.log(
    `PARSE line ${line + 1} col ${character + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`,
  );
}
