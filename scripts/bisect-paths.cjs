/**
 * Parse tung path key rieng de tim entry sai cu phap.
 * Output dang: lineNumber -> so parse error.
 */
const fs = require('node:fs');
const ts = require('typescript');

const file = process.argv[2];
const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);

for (let n = 285; n <= lines.length; n += 1) {
  const src = lines.slice(0, n).join('\n');
  const sf = ts.createSourceFile('o.ts', src, ts.ScriptTarget.ESNext, true);
  // San sang khi object literal da duoc dong.
  const balanced = /^\s{2}\},\s*$/m.test(lines[n - 1] ?? '') && lines[n - 1]?.trim() === '},';
  if (balanced) {
    const diags = sf.parseDiagnostics;
    // Bo qua loi "khong dong" do thieu phan con lai cua file.
    const real = diags.filter((d) => {
      const pos = sf.getLineAndCharacterOfPosition(d.start);
      return pos.line < n - 3;
    });
    if (real.length === 0) {
      console.log(`OK up to line ${n}: ${lines[n - 1].trim()}`);
    } else {
      const pos = sf.getLineAndCharacterOfPosition(real[0].start);
      console.log(
        `FAIL at ${pos.line + 1}: ${ts.flattenDiagnosticMessageText(real[0].messageText, ' ')}`,
      );
      console.log(`   near: ${lines[pos.line]?.trim().slice(0, 140)}`);
      break;
    }
  }
}
