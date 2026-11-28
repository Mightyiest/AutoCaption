/**
 * Saved Transcript Cleanup Rules Engine (Auto-Replace & Remove-Word / Blocklist)
 * Pure JS mirror of backend/cleanup_rules.py for 1:1 parity across Editor, Batch Mode, and MCP.
 */

const PUNCT_CHARS = new Set(' \t\r\n.,!?:;"\'—–-()[]{}/<>~`«»“”‘’'.split(''));

function splitAffixPunct(token = '') {
  const raw = String(token || '');
  let leadLen = 0;
  while (leadLen < raw.length && PUNCT_CHARS.has(raw[leadLen])) {
    leadLen++;
  }
  let trailIdx = raw.length;
  while (trailIdx > leadLen && PUNCT_CHARS.has(raw[trailIdx - 1])) {
    trailIdx--;
  }
  return {
    lead: raw.slice(0, leadLen),
    core: raw.slice(leadLen, trailIdx),
    trail: raw.slice(trailIdx)
  };
}

export function normalizeCleanupRule(rule) {
  if (!rule || typeof rule !== 'object') return null;
  const pattern = String(rule.pattern || '').trim();
  if (!pattern) return null;
  const type = String(rule.type || 'remove').toLowerCase() === 'replace' ? 'replace' : 'remove';
  const rawMode = String(rule.matchMode || rule.match_mode || 'word').toLowerCase();
  const matchMode = ['word', 'exact', 'contains', 'regex'].includes(rawMode) ? rawMode : 'word';
  const rawPos = String(rule.position || 'any').toLowerCase();
  const position = ['any', 'start', 'end'].includes(rawPos) ? rawPos : 'any';

  return {
    id: String(rule.id || `clean_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
    type,
    pattern,
    replacement: type === 'replace' ? String(rule.replacement || '') : '',
    matchMode,
    position,
    caseSensitive: Boolean(rule.caseSensitive ?? rule.case_sensitive ?? false),
    enabled: rule.enabled !== undefined ? Boolean(rule.enabled) : true,
    createdAt: rule.createdAt || new Date().toISOString()
  };
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tokenMatchesSingle(rawWord, pattern, matchMode, caseSensitive) {
  const { core } = splitAffixPunct(rawWord);
  const { core: patCore } = splitAffixPunct(pattern);

  if (matchMode === 'regex') {
    try {
      const re = new RegExp(pattern, caseSensitive ? '' : 'i');
      return re.test(rawWord);
    } catch {
      return false;
    }
  }
  if (matchMode === 'exact') {
    const a = String(rawWord || '').trim();
    const b = String(pattern || '').trim();
    return caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase();
  }
  if (matchMode === 'contains') {
    const a = String(rawWord || '');
    const b = String(pattern || '');
    return caseSensitive ? a.includes(b) : a.toLowerCase().includes(b.toLowerCase());
  }

  const trimmedPat = String(pattern || '').trim();
  const patCmp = (!patCore || patCore !== trimmedPat) ? trimmedPat : patCore;
  const wordCmp = patCmp !== patCore ? String(rawWord || '').trim() : core;
  if (!wordCmp) return false;
  return caseSensitive ? wordCmp === patCmp : wordCmp.toLowerCase() === patCmp.toLowerCase();
}

function replaceSingleWord(wordObj, rule) {
  const raw = String(wordObj.word || '');
  const { lead, trail } = splitAffixPunct(raw);
  const rep = String(rule.replacement || '').trim();
  const { matchMode, caseSensitive, pattern } = rule;

  let newStr = '';
  if (matchMode === 'regex') {
    try {
      const re = new RegExp(pattern, caseSensitive ? 'g' : 'gi');
      newStr = raw.replace(re, rep).trim();
    } catch {
      return [wordObj];
    }
  } else if (matchMode === 'contains') {
    const re = new RegExp(escapeRegExp(pattern), caseSensitive ? 'g' : 'gi');
    newStr = raw.replace(re, rep).trim();
  } else if (matchMode === 'exact') {
    newStr = rep;
  } else if (rep) {
    const repHasLead = PUNCT_CHARS.has(rep[0]);
    const repHasTrail = PUNCT_CHARS.has(rep[rep.length - 1]);
    newStr = `${repHasLead ? '' : lead}${rep}${repHasTrail ? '' : trail}`.trim();
  }

  if (!newStr) return [];

  const tokens = newStr.split(/\s+/).filter(Boolean);
  if (tokens.length === 1) {
    return [{ ...wordObj, word: tokens[0] }];
  }

  const wStart = Number(wordObj.start) || 0;
  const wEnd = Math.max(wStart + 0.05, Number(wordObj.end) || (wStart + 0.2));
  const totalDur = wEnd - wStart;
  const totalChars = tokens.reduce((sum, t) => sum + Math.max(1, t.length), 0);
  let cur = wStart;

  return tokens.map((tok, idx) => {
    const dur = totalDur * (Math.max(1, tok.length) / totalChars);
    const nxt = idx === tokens.length - 1 ? wEnd : Math.round((cur + dur) * 1000) / 1000;
    const entry = {
      id: idx === 0 ? (wordObj.id || `w-${Math.random().toString(36).slice(2, 8)}`) : `w-${Math.random().toString(36).slice(2, 8)}`,
      word: tok,
      start: Math.round(cur * 1000) / 1000,
      end: Math.round(Math.max(cur + 0.02, nxt) * 1000) / 1000,
      confidence: wordObj.confidence ?? 0.99
    };
    if (idx === 0 && wordObj.emoji) entry.emoji = wordObj.emoji;
    if (wordObj.isEmphasized !== undefined) entry.isEmphasized = wordObj.isEmphasized;
    cur = nxt;
    return entry;
  });
}

function rebuildSegmentsFromStream(stream, origMeta, origWordEmojiFlags = null) {
  const grouped = [];
  const lookup = new Map();

  for (const { segId, word } of stream) {
    if (lookup.has(segId)) {
      grouped[lookup.get(segId)].words.push(word);
    } else {
      lookup.set(segId, grouped.length);
      grouped.push({ segId, words: [word] });
    }
  }

  return grouped
    .filter((g) => g.words.length > 0)
    .map(({ segId, words }) => {
      const meta = { ...(origMeta.get(segId) || {}) };
      delete meta.measured_lines;
      delete meta.measured_line_offsets;
      delete meta.measured_word_boxes;

      const start = Math.round((Number(words[0].start) || 0) * 1000) / 1000;
      const end = Math.round((Number(words[words.length - 1].end) || (start + 0.1)) * 1000) / 1000;
      const text = words.map((w) => String(w.word || '').trim()).filter(Boolean).join(' ');
      const wordEmoji = words.find((w) => w.emoji)?.emoji || null;
      const hadWordEmoji = Boolean(origWordEmojiFlags && origWordEmojiFlags.get(segId));

      return {
        ...meta,
        id: segId,
        start,
        end,
        text,
        emoji: wordEmoji || (hadWordEmoji ? null : (meta.emoji || null)),
        words
      };
    });
}

/**
 * Applies saved cleanup rules to caption segments, preserving segment structure and word timestamps.
 * Returns { segments, stats: { removedWords, replacedWords, rulesApplied } }.
 */
export function applyCleanupRulesToSegments(segments = [], rules = []) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return { segments: [], stats: { removedWords: 0, replacedWords: 0, rulesApplied: 0 } };
  }

  const activeRules = (Array.isArray(rules) ? rules : [])
    .map(normalizeCleanupRule)
    .filter((r) => r && r.enabled);

  if (activeRules.length === 0) {
    return {
      segments: segments.map((s) => ({ ...s, words: Array.isArray(s.words) ? s.words.map((w) => ({ ...w })) : s.words })),
      stats: { removedWords: 0, replacedWords: 0, rulesApplied: 0 }
    };
  }

  const origMeta = new Map();
  const origWordEmojiFlags = new Map();
  let stream = [];

  segments.forEach((seg, sIdx) => {
    if (!seg || typeof seg !== 'object') return;
    const segId = String(seg.id || `seg-${sIdx}`);
    const { words: _ignoredWords, ...restMeta } = seg;
    origMeta.set(segId, restMeta);

    if (Array.isArray(seg.words) && seg.words.length > 0) {
      origWordEmojiFlags.set(segId, seg.words.some((w) => w && Boolean(w.emoji)));
      seg.words.forEach((w) => {
        if (w && String(w.word || '').trim()) {
          stream.push({ segId, word: { ...w } });
        }
      });
    } else if (String(seg.text || '').trim()) {
      const tokens = String(seg.text).trim().split(/\s+/).filter(Boolean);
      const sStart = Number(seg.start) || 0;
      const sEnd = Math.max(sStart + 0.1, Number(seg.end) || (sStart + 1));
      const step = (sEnd - sStart) / Math.max(1, tokens.length);
      tokens.forEach((tok, idx) => {
        stream.push({
          segId,
          word: {
            id: `w-${Math.random().toString(36).slice(2, 8)}`,
            word: tok,
            start: Math.round((sStart + idx * step) * 1000) / 1000,
            end: Math.round((sStart + (idx + 1) * step) * 1000) / 1000,
            confidence: 1.0
          }
        });
      });
    }
  });

  let removedWords = 0;
  let replacedWords = 0;
  let rulesApplied = 0;

  for (const rule of activeRules) {
    if (stream.length === 0) break;
    const { matchMode, position, caseSensitive, pattern } = rule;
    const patTokens = matchMode === 'regex' ? [pattern] : pattern.split(/\s+/).filter(Boolean);
    const spanLen = patTokens.length;
    if (spanLen === 0) continue;

    let matchedRule = false;
    const nextStream = [];
    let i = 0;
    const n = stream.length;

    while (i < n) {
      let canMatch = true;
      if (position === 'start' && i !== 0) canMatch = false;
      else if (position === 'end' && i + spanLen !== n) canMatch = false;
      else if (i + spanLen > n) canMatch = false;

      let isMatch = false;
      if (canMatch) {
        if (spanLen === 1) {
          isMatch = tokenMatchesSingle(String(stream[i].word.word || ''), pattern, matchMode, caseSensitive);
        } else {
          isMatch = patTokens.every((pt, k) =>
            tokenMatchesSingle(String(stream[i + k].word.word || ''), pt, matchMode, caseSensitive)
          );
        }
      }

      if (isMatch) {
        matchedRule = true;
        if (rule.type === 'remove') {
          removedWords += spanLen;
          i += spanLen;
          continue;
        }
        const firstEntry = stream[i];
        const lastEntry = stream[i + spanLen - 1];
        let replacements;
        if (spanLen === 1) {
          replacements = replaceSingleWord(firstEntry.word, rule);
        } else {
          const { lead } = splitAffixPunct(String(firstEntry.word.word || ''));
          const { trail } = splitAffixPunct(String(lastEntry.word.word || ''));
          const mergedWord = {
            ...firstEntry.word,
            end: lastEntry.word.end ?? firstEntry.word.end,
            word: `${lead}PLACEHOLDER${trail}`
          };
          replacements = replaceSingleWord(mergedWord, { ...rule, matchMode: 'word' });
        }
        replacements.forEach((rw) => nextStream.push({ segId: firstEntry.segId, word: rw }));
        replacedWords += spanLen;
        i += spanLen;
        continue;
      }

      nextStream.push(stream[i]);
      i++;
    }

    if (matchedRule) rulesApplied++;
    stream = nextStream;
  }

  return {
    segments: rebuildSegmentsFromStream(stream, origMeta, origWordEmojiFlags),
    stats: { removedWords, replacedWords, rulesApplied }
  };
}
