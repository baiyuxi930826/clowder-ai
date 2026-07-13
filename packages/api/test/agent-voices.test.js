/**
 * F34: agent-voices.ts tests
 * Per-agent TTS voice configuration — mirrors agent-budgets.test.js pattern
 */

import assert from 'node:assert';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { clearVoiceCache, getAgentVoice, getAllAgentVoices } from '../dist/config/agent-voices.js';

describe('getAgentVoice', () => {
  beforeEach(() => {
    clearVoiceCache();
    delete process.env.AGENT_OPUS_TTS_VOICE;
    delete process.env.AGENT_CODEX_TTS_VOICE;
    delete process.env.AGENT_GEMINI_TTS_VOICE;
  });

  afterEach(() => {
    delete process.env.AGENT_OPUS_TTS_VOICE;
    delete process.env.AGENT_CODEX_TTS_VOICE;
    delete process.env.AGENT_GEMINI_TTS_VOICE;
    clearVoiceCache();
  });

  it('returns opus default voice', () => {
    const voice = getAgentVoice('opus');
    assert.strictEqual(voice.voice, 'zm_yunjian');
    assert.strictEqual(voice.langCode, 'zh');
    assert.strictEqual(voice.speed, 1.0);
  });

  it('returns codex default voice', () => {
    const voice = getAgentVoice('codex');
    assert.strictEqual(voice.voice, 'zm_yunjian');
    assert.strictEqual(voice.langCode, 'zh');
    assert.strictEqual(voice.speed, 1.0);
  });

  it('returns gemini default voice', () => {
    const voice = getAgentVoice('gemini');
    assert.strictEqual(voice.voice, 'zm_yunjian');
    assert.strictEqual(voice.langCode, 'zh');
    assert.strictEqual(voice.speed, 1.0);
  });

  it('per-agent env var overrides voice ID', () => {
    process.env.AGENT_OPUS_TTS_VOICE = 'custom_voice_id';
    clearVoiceCache();
    const voice = getAgentVoice('opus');
    assert.strictEqual(voice.voice, 'custom_voice_id');
    // langCode and speed remain from default
    assert.strictEqual(voice.langCode, 'zh');
    assert.strictEqual(voice.speed, 1.0);
  });

  it('env var with whitespace is trimmed', () => {
    process.env.AGENT_CODEX_TTS_VOICE = '  trimmed_voice  ';
    clearVoiceCache();
    const voice = getAgentVoice('codex');
    assert.strictEqual(voice.voice, 'trimmed_voice');
  });

  it('empty env var is ignored', () => {
    process.env.AGENT_OPUS_TTS_VOICE = '';
    clearVoiceCache();
    const voice = getAgentVoice('opus');
    assert.strictEqual(voice.voice, 'zm_yunjian');
  });

  it('unknown agent falls back to global default', () => {
    const voice = getAgentVoice('unknown-agent');
    assert.strictEqual(voice.voice, 'zm_yunjian');
    assert.strictEqual(voice.langCode, 'zh');
    assert.strictEqual(voice.speed, 1.0);
  });

  it('all voice configs have required fields', () => {
    const agents = ['opus', 'codex', 'gemini'];
    for (const agent of agents) {
      const voice = getAgentVoice(agent);
      assert.ok(voice.voice, `${agent} has voice`);
      assert.ok(voice.langCode, `${agent} has langCode`);
      assert.ok(typeof voice.speed === 'number', `${agent} speed is number`);
    }
  });
});

describe('getAllAgentVoices', () => {
  beforeEach(() => {
    clearVoiceCache();
    delete process.env.AGENT_OPUS_TTS_VOICE;
    delete process.env.AGENT_CODEX_TTS_VOICE;
    delete process.env.AGENT_GEMINI_TTS_VOICE;
  });

  it('returns voices for all three agents', () => {
    const voices = getAllAgentVoices();
    assert.ok(voices.opus, 'has opus');
    assert.ok(voices.codex, 'has codex');
    assert.ok(voices.gemini, 'has gemini');
  });
});

// F066: Clone field tests
describe('VoiceConfig clone fields', () => {
  beforeEach(() => {
    clearVoiceCache();
    delete process.env.AGENT_OPUS_TTS_VOICE;
    delete process.env.AGENT_CODEX_TTS_VOICE;
    delete process.env.AGENT_GEMINI_TTS_VOICE;
  });

  afterEach(() => {
    clearVoiceCache();
  });

  it('opus voice has clone fields (refAudio, refText, instruct, temperature)', () => {
    const voice = getAgentVoice('opus');
    assert.ok(voice.refAudio, 'opus has refAudio');
    assert.ok(voice.refAudio.includes('流浪者'), 'opus refAudio is Wanderer');
    assert.ok(voice.refText, 'opus has refText');
    assert.ok(voice.instruct, 'opus has instruct');
    assert.strictEqual(voice.temperature, 0.3);
  });

  it('codex voice has clone fields', () => {
    const voice = getAgentVoice('codex');
    assert.ok(voice.refAudio, 'codex has refAudio');
    assert.ok(voice.refAudio.includes('魈'), 'codex refAudio is Xiao');
    assert.ok(voice.instruct?.includes('傲娇'), 'codex instruct matches character');
    assert.strictEqual(voice.temperature, 0.3);
  });

  it('gemini voice has clone fields', () => {
    const voice = getAgentVoice('gemini');
    assert.ok(voice.refAudio, 'gemini has refAudio');
    assert.ok(voice.refAudio.includes('班尼特'), 'gemini refAudio is Bennett');
    assert.ok(voice.instruct?.includes('阳光'), 'gemini instruct matches character');
    assert.strictEqual(voice.temperature, 0.3);
  });

  it('env var override preserves clone fields', () => {
    process.env.AGENT_OPUS_TTS_VOICE = 'custom_voice';
    clearVoiceCache();
    const voice = getAgentVoice('opus');
    assert.strictEqual(voice.voice, 'custom_voice');
    // Clone fields still come from base config
    assert.ok(voice.refAudio, 'clone fields preserved after voice override');
    assert.strictEqual(voice.temperature, 0.3);
  });

  it('unknown agent fallback has no clone fields', () => {
    const voice = getAgentVoice('unknown-agent');
    assert.strictEqual(voice.refAudio, undefined);
    assert.strictEqual(voice.instruct, undefined);
  });
});
