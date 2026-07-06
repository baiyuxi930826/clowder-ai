import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { parseIntent, stripIntentTags, ROUTE_CONTROL_TAGS } = await import(
  '../dist/domains/agents/services/context/IntentParser.js'
);

describe('parseIntent', () => {
  it('explicit #ideate → ideate', () => {
    const r = parseIntent('@Ethan @Owen #ideate 你们怎么看', 2);
    assert.equal(r.intent, 'ideate');
    assert.equal(r.explicit, true);
  });

  it('explicit #execute → execute', () => {
    const r = parseIntent('@Ethan @Owen #execute 先Ethan写再Owen审', 2);
    assert.equal(r.intent, 'execute');
    assert.equal(r.explicit, true);
  });

  it('auto-infers ideate for ≥2 agents', () => {
    const r = parseIntent('@Ethan @Owen 你们好', 2);
    assert.equal(r.intent, 'ideate');
    assert.equal(r.explicit, false);
  });

  it('auto-infers execute for 1 agent', () => {
    const r = parseIntent('@Ethan 帮我看看代码', 1);
    assert.equal(r.intent, 'execute');
    assert.equal(r.explicit, false);
  });

  it('extracts #critique as promptTag', () => {
    const r = parseIntent('@Ethan #critique 这个方案有什么问题', 1);
    assert.deepEqual(r.promptTags, ['critique']);
  });

  it('#execute + #critique combination', () => {
    const r = parseIntent('@Ethan @Owen #execute #critique 串行批评模式', 2);
    assert.equal(r.intent, 'execute');
    assert.equal(r.explicit, true);
    assert.deepEqual(r.promptTags, ['critique']);
  });

  it('single agent + #ideate is valid', () => {
    const r = parseIntent('@Ethan #ideate 独立思考', 1);
    assert.equal(r.intent, 'ideate');
    assert.equal(r.explicit, true);
  });

  it('case-insensitive tags', () => {
    const r = parseIntent('@Ethan #IDEATE #Critique 大写测试', 1);
    assert.equal(r.intent, 'ideate');
    assert.deepEqual(r.promptTags, ['critique']);
  });

  it('tag in middle of message', () => {
    const r = parseIntent('请 @Ethan 用 #critique 的方式分析代码', 1);
    assert.equal(r.intent, 'execute');
    assert.deepEqual(r.promptTags, ['critique']);
  });

  it('no tags → empty promptTags', () => {
    const r = parseIntent('@Ethan 帮我写代码', 1);
    assert.deepEqual(r.promptTags, []);
  });

  it('unknown tags are ignored', () => {
    const r = parseIntent('@Ethan #foobar #critique 测试', 1);
    assert.deepEqual(r.promptTags, ['critique']);
    // #foobar is not captured as intent or promptTag
  });
});

describe('stripIntentTags', () => {
  it('removes intent and prompt tags', () => {
    const result = stripIntentTags('@Ethan @Owen #ideate #critique 你们好');
    assert.equal(result, '@Ethan @Owen 你们好');
  });

  it('preserves unknown hashtags', () => {
    const result = stripIntentTags('看看 #issue123 的问题 #execute');
    assert.ok(result.includes('#issue123'));
    assert.ok(!result.includes('#execute'));
  });

  it('collapses extra whitespace', () => {
    const result = stripIntentTags('hello #ideate world');
    assert.equal(result, 'hello world');
  });

  it('trims result', () => {
    const result = stripIntentTags('#ideate 开始');
    assert.equal(result, '开始');
  });
});

describe('ROUTE_CONTROL_TAGS', () => {
  it('exports every tag that route-line detection must accept', () => {
    assert.deepEqual([...ROUTE_CONTROL_TAGS].sort(), ['critique', 'execute', 'ideate']);

    for (const tag of ROUTE_CONTROL_TAGS) {
      assert.equal(stripIntentTags(`#${tag} body`), 'body', `#${tag} should be stripped by IntentParser`);
    }
  });
});
