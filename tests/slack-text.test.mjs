import test from 'node:test';
import assert from 'node:assert/strict';
import {slackBlocks} from '../src/slack-text.mjs';
const parts=s=>slackBlocks(s).flatMap(b=>b.elements[0].elements);
const text=s=>parts(s).map(e=>e.text).join('');
test('見出し、強調、表、引用、リンクをスレッド向けに整形',()=>{
  const s='# 案内\n> **注意**\n- 手順\n| 項目 | 内容 |\n|---|---|\n| 制限 | 5回 |\n[出典](https://example.com)';
  assert.ok(parts(s)[0].style.bold);
  assert.equal(text(s),'案内\n注意\n• 手順\n• 項目　制限\n　内容　5回\n\n出典（https://example.com）\n');
});
test('コードやメンション文字列を保持し、長文を文字単位で分割',()=>{
  const code='# xyz **a** <@U1> <!channel> '+ '😀'.repeat(5000);
  const s='~~~bash\n'+code+'\n~~~';
  assert.equal(text(s),code+'\n');
  assert.ok(parts(s).every(e=>e.type==='text'&&e.style.code&&e.text.isWellFormed()));
});
test('不揃いな表でも見出しとデータを欠落させない',()=>{
  assert.match(text('| 名前 | 値 |\n|---|---|\n|A|B|C|'),/名前.*値[\s\S]*A.*B.*C/);
});
