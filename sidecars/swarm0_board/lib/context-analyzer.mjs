// @ts-check
import { execFile } from 'node:child_process';
import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { findAppDataDirs, findTranscriptFile } from './swarm-reader.mjs';

const MAX_STEP_TOKENS = 1e12;
const MAX_CACHE_ENTRIES = 256;
const AUTO_COMPACT_DEFAULTS = [[/gemini-4/, 512_000]];
const AUTO_LIMIT_TIERS = [128_000, 200_000, 256_000, 400_000, 512_000, 1_000_000, 2_000_000];
const UPPER_TOKENS = new Set(['gpt', 'o1', 'o3', 'o4', 'ai']);

// USD per million tokens, aligned with context-intelligence pricing.mjs.
const DEFAULT_MODEL_PRICING = [
  { match: /claude-(?:fable|mythos)-5-2/i, input: 8, cachedInput: 0.2, output: 40 },
  { match: /claude-(?:fable|mythos)-5(?:-1)?$/i, input: 10, cachedInput: 1, output: 50 },
  { match: /claude-opus-5-5/i, input: 4, cachedInput: 0.2, output: 20 },
  { match: /claude-opus-(?:5|4-8|4-7|4-6)$/i, input: 5, cachedInput: 0.5, output: 25 },
  { match: /claude-sonnet-5-5/i, input: 2, cachedInput: 0.1, output: 10 },
  { match: /claude-sonnet-5$/i, input: 2, cachedInput: 0.2, output: 10 },
  { match: /claude-sonnet-4/i, input: 3, cachedInput: 0.3, output: 15 },
  { match: /claude-haiku-5-5/i, input: 0.1, cachedInput: 0.01, output: 0.5 },
  { match: /claude-haiku-4/i, input: 1, cachedInput: 0.1, output: 5 },
  { match: /claude-opus/i, input: 5, cachedInput: 0.5, output: 25, estimated: true },
  { match: /claude/i, input: 3, cachedInput: 0.3, output: 15, estimated: true },
  { match: /(?:^|-)neon(?:-|$)/i, input: 4, cachedInput: 0.4, output: 20, estimated: true },
  { match: /(?:^|-)hydrogen(?:-|$)/i, input: 1.25, cachedInput: 0.125, output: 10, estimated: true },
  { match: /(?:^|-)argon(?:-|$)/i, input: 2, cachedInput: 0.2, output: 12, estimated: true },
  { match: /flash/i, input: 0.3, cachedInput: 0.03, output: 2.5, estimated: true },
  { match: /gemini/i, input: 1.25, cachedInput: 0.125, output: 10, estimated: true },
  { match: /gpt/i, input: 2, cachedInput: 0.2, output: 10, estimated: true },
  { match: /.*/, input: 2, cachedInput: 0.2, output: 10, estimated: true },
];

/** @type {Map<string, { sig: string, summary: any, detail: any }>} */
const transcriptCache = new Map();

let pricingFileCache = { path: '', sig: '', overrides: {} };

const USAGE_TTL_MS = 180_000;
const USAGE_ERROR_BACKOFF_MS = 60_000;
const FIVE_HOUR_MS = 5 * 3_600_000;
const WEEKLY_MS = 7 * 86_400_000;

/** @type {{ data: any | null, fetchedAtMs: number, lastErrorMs: number, inFlight: Promise<any> | null }} */
let quotaState = { data: null, fetchedAtMs: 0, lastErrorMs: 0, inFlight: null };

function tokenNum(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(MAX_STEP_TOKENS, Math.max(0, v)) : 0;
}

export function normalizeModelKey(rawModel) {
  if (!rawModel || typeof rawModel !== 'string') return '';
  return rawModel.trim().toLowerCase().replace(/-(xhigh|high|medium|low|xlow|minimal|max)$/i, '');
}

export function formatModelName(rawModel) {
  if (!rawModel || typeof rawModel !== 'string') return '';
  const stripped = rawModel.trim().replace(/-(xhigh|high|medium|low|xlow|minimal|max)$/i, '');
  if (!stripped) return '';
  const parts = stripped.split(/[-_]+/).filter(Boolean);
  const merged = [];
  for (const part of parts) {
    if (/^\d+$/.test(part) && merged.length > 0 && /^\d+$/.test(merged[merged.length - 1])) {
      merged[merged.length - 1] = `${merged[merged.length - 1]}.${part}`;
    } else {
      merged.push(part);
    }
  }
  return merged
    .map((part) => {
      const lower = part.toLowerCase();
      if (UPPER_TOKENS.has(lower)) return lower.toUpperCase();
      if (/^\d/.test(part)) return part;
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(' ');
}

function inferModelContextLimit(rawModel) {
  const m = String(rawModel || '').toLowerCase().trim();
  if (!m) return 200_000;
  if (/gemini-1\.5-pro/.test(m)) return 2_000_000;
  if (/gemini-(?:1\.5|2|2\.5|3|4)/.test(m)) return 1_000_000;
  if (/claude/.test(m)) return /-1m\b/.test(m) ? 1_000_000 : 200_000;
  if (/gpt-4\.1/.test(m)) return 1_000_000;
  if (/gpt-5/.test(m)) return 400_000;
  if (/\bo[134](?:-|$)/.test(m)) return 200_000;
  if (/gpt-4o/.test(m)) return 128_000;
  return 200_000;
}

function effectiveContextLimit(rawModel, peakContext) {
  const windowLimit = inferModelContextLimit(rawModel);
  const lower = String(rawModel || '').toLowerCase();
  const autoHit = lower ? AUTO_COMPACT_DEFAULTS.find(([re]) => re.test(lower)) : null;
  const autoCompact = autoHit && autoHit[1] < windowLimit ? autoHit[1] : 0;

  if (autoCompact > 0 && peakContext <= autoCompact * 1.1) return autoCompact;
  if (peakContext <= windowLimit) return windowLimit;
  return AUTO_LIMIT_TIERS.find((tier) => peakContext <= tier) || AUTO_LIMIT_TIERS[AUTO_LIMIT_TIERS.length - 1];
}

function loadPricingOverrides({ env = process.env, home = homedir() } = {}) {
  const filePath = env.AGY_CTX_PRICING_FILE || join(home, '.gemini', 'context-monitor-pricing.json');
  let sig = '';
  try {
    const st = statSync(filePath);
    sig = `${st.mtimeMs}:${st.size}:${st.ctimeMs}`;
  } catch {
    return {};
  }
  if (pricingFileCache.path === filePath && pricingFileCache.sig === sig) return pricingFileCache.overrides;

  /** @type {Record<string, { input: number, cachedInput: number, output: number }>} */
  const overrides = {};
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf-8'));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [name, val] of Object.entries(raw)) {
        const key = normalizeModelKey(name);
        if (!key || !val || typeof val !== 'object') continue;
        const input = Number(val.input);
        const output = Number(val.output);
        if (!Number.isFinite(input) || input < 0 || !Number.isFinite(output) || output < 0) continue;
        const cachedRaw = Number(val.cachedInput ?? val.cached ?? val.cacheRead);
        const cachedInput = Number.isFinite(cachedRaw) && cachedRaw >= 0 ? cachedRaw : input * 0.1;
        overrides[key] = { input, cachedInput, output };
      }
    }
  } catch {
    // Ignore malformed override file.
  }
  pricingFileCache = { path: filePath, sig, overrides };
  return overrides;
}

function resolveModelPricing(rawModel, overrides) {
  const key = normalizeModelKey(rawModel);
  const overrideKeys = Object.keys(overrides || {}).sort((a, b) => b.length - a.length);
  for (const k of overrideKeys) {
    if (key && (key === k || key.includes(k))) {
      return { ...overrides[k], estimated: false };
    }
  }
  for (const row of DEFAULT_MODEL_PRICING) {
    if (row.match.test(key)) {
      return {
        input: row.input,
        cachedInput: row.cachedInput,
        output: row.output,
        estimated: Boolean(row.estimated),
      };
    }
  }
  return { input: 2, cachedInput: 0.2, output: 10, estimated: true };
}

function unquote(val) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function extractFilePathFromArgs(args) {
  if (!args || typeof args !== 'object') return '';
  const raw = args.Path ?? args.path ?? args.AbsolutePath ?? args.TargetFile ?? args.file_path ?? args.filePath ?? '';
  return unquote(raw);
}

function describeToolCall(tc) {
  const name = typeof tc?.name === 'string' ? tc.name : 'tool';
  const args = tc?.args && typeof tc.args === 'object' ? tc.args : {};
  const filePath = extractFilePathFromArgs(args);
  if (filePath) {
    return { toolName: name, label: `${name} ${basename(filePath)}`, filePath };
  }
  const cmd = unquote(args.CommandLine ?? args.Command ?? args.command ?? '');
  if (cmd) {
    const short = cmd.replace(/\s+/g, ' ').slice(0, 48);
    return { toolName: name, label: `${name}: ${short}${cmd.length > 48 ? '…' : ''}`, filePath: '' };
  }
  const query = unquote(args.Query ?? args.query ?? '');
  if (query) {
    const short = query.replace(/\s+/g, ' ').slice(0, 48);
    return { toolName: name, label: `${name}: ${short}`, filePath: '' };
  }
  return { toolName: name, label: name, filePath: '' };
}

function estimateTokens(text) {
  if (typeof text !== 'string' || !text.length) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function formatK(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

function computeCompactionStatus({ contextUsed, contextLimit, contextPct, turns, totalDuplicateWaste }) {
  if (contextPct >= 80 || contextUsed >= 400_000) {
    return {
      level: 'compact-now',
      reason: `${contextPct}% of ${formatK(contextLimit)} limit (${formatK(contextUsed)} tokens)`,
    };
  }
  if (contextPct >= 60) {
    return {
      level: 'watch',
      reason: `${contextPct}% of ${formatK(contextLimit)} limit across ${turns} turns`,
    };
  }
  if (totalDuplicateWaste >= 15_000) {
    return {
      level: 'watch',
      reason: `~${formatK(totalDuplicateWaste)} tokens in repeated file reads`,
    };
  }
  if (turns >= 60) {
    return {
      level: 'watch',
      reason: `Long session (${turns} turns, ${contextPct}% of ${formatK(contextLimit)})`,
    };
  }
  return {
    level: 'healthy',
    reason:
      turns > 0
        ? `${contextPct}% of ${formatK(contextLimit)} across ${turns} ${turns === 1 ? 'turn' : 'turns'}`
        : 'No model turns recorded yet',
  };
}

/**
 * Parse a single transcript file into summary + deep Context Intelligence detail.
 * @param {string} filePath
 * @param {string} conversationId
 * @param {Record<string, any>} pricingOverrides
 */
function parseTranscriptFile(filePath, conversationId, pricingOverrides) {
  const raw = readFileSync(filePath, 'utf-8');
  const lines = raw.split('\n');

  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let turns = 0;
  let toolCalls = 0;
  let latestContextUsed = 0;
  let peakContext = 0;
  let latestModel = '';
  let estimatedCostUsd = 0;
  let cacheSavingsUsd = 0;
  let pricingEstimated = false;
  let lastActivityAt = null;

  /** @type {Map<string, { name: string, count: number, estTokens: number }>} */
  const toolStats = new Map();
  /** @type {Array<{ stepIndex: number, kind: string, toolName: string | null, label: string, estTokens: number, createdAt: string | null }>} */
  const hogs = [];
  /** @type {Map<string, { path: string, label: string, reads: number[] }>} */
  const fileReads = new Map();
  /** @type {Map<string, { model: string, modelName: string, turns: number, inputTokens: number, cacheReadTokens: number, outputTokens: number, estimatedCostUsd: number, cacheSavingsUsd: number }>} */
  const byModel = new Map();

  /** @type {Array<{ toolName: string, label: string, filePath: string }>} */
  let pendingToolCalls = [];

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    let step;
    try {
      step = JSON.parse(trimmed);
    } catch {
      // Ignore torn trailing line while Antigravity writes.
      continue;
    }
    if (!step || typeof step !== 'object' || Array.isArray(step)) continue;

    const stepIndex = Number.isFinite(Number(step.step_index)) ? Number(step.step_index) : i;
    const createdAt = typeof step.created_at === 'string' ? step.created_at : null;
    if (createdAt) lastActivityAt = createdAt;

    if (step.type === 'PLANNER_RESPONSE') {
      const inTok = tokenNum(step.input_tokens);
      const cacheRead = tokenNum(step.cache_read_tokens);
      const cacheWrite = tokenNum(step.cache_write_tokens ?? step.cache_creation_input_tokens);
      const outTok = tokenNum(step.output_tokens);
      const stepModel = typeof step.model === 'string' ? step.model : latestModel;

      if (inTok + cacheRead > 0) {
        turns += 1;
        inputTokens += inTok;
        cacheReadTokens += cacheRead;
        cacheWriteTokens += cacheWrite;
        outputTokens += outTok;

        const turnContext = inTok + cacheRead + cacheWrite;
        latestContextUsed = turnContext;
        if (turnContext > peakContext) peakContext = turnContext;
        if (stepModel) latestModel = stepModel;

        const pricing = resolveModelPricing(stepModel, pricingOverrides);
        if (pricing.estimated) pricingEstimated = true;
        const turnCost = (inTok * pricing.input + cacheRead * pricing.cachedInput + outTok * pricing.output) / 1e6;
        const turnSavings = (cacheRead * Math.max(0, pricing.input - pricing.cachedInput)) / 1e6;
        estimatedCostUsd += turnCost;
        cacheSavingsUsd += turnSavings;

        const mKey = normalizeModelKey(stepModel) || 'unknown';
        let mRow = byModel.get(mKey);
        if (!mRow) {
          mRow = {
            model: stepModel || 'unknown',
            modelName: formatModelName(stepModel) || 'Unknown',
            turns: 0,
            inputTokens: 0,
            cacheReadTokens: 0,
            outputTokens: 0,
            estimatedCostUsd: 0,
            cacheSavingsUsd: 0,
          };
          byModel.set(mKey, mRow);
        }
        mRow.turns += 1;
        mRow.inputTokens += inTok;
        mRow.cacheReadTokens += cacheRead;
        mRow.outputTokens += outTok;
        mRow.estimatedCostUsd += turnCost;
        mRow.cacheSavingsUsd += turnSavings;
      }

      pendingToolCalls = [];
      if (Array.isArray(step.tool_calls)) {
        for (const tc of step.tool_calls) {
          const info = describeToolCall(tc);
          toolCalls += 1;
          pendingToolCalls.push(info);
          const stat = toolStats.get(info.toolName) || { name: info.toolName, count: 0, estTokens: 0 };
          stat.count += 1;
          toolStats.set(info.toolName, stat);
        }
      }
      continue;
    }

    const content = typeof step.content === 'string' ? step.content : '';
    const estTok = estimateTokens(content);

    if (step.type === 'GENERIC' && pendingToolCalls.length > 0) {
      const paired = pendingToolCalls.shift();
      const stat = toolStats.get(paired.toolName);
      if (stat) stat.estTokens += estTok;

      if (estTok >= 200) {
        hogs.push({
          stepIndex,
          kind: 'tool',
          toolName: paired.toolName,
          label: paired.label,
          estTokens: estTok,
          createdAt,
        });
      }

      if (
        paired.filePath &&
        step.status !== 'INVALID' &&
        step.status !== 'ERROR' &&
        /^(?:read_file|view_file|read_resource)$/i.test(paired.toolName)
      ) {
        const normPath = paired.filePath.replace(/\\/g, '/').toLowerCase();
        let entry = fileReads.get(normPath);
        if (!entry) {
          entry = { path: paired.filePath, label: basename(paired.filePath), reads: [] };
          fileReads.set(normPath, entry);
        }
        entry.reads.push(estTok);
      }
      continue;
    }

    if ((step.type === 'USER_INPUT' || step.type === 'SYSTEM_MESSAGE') && estTok >= 400) {
      hogs.push({
        stepIndex,
        kind: step.type === 'USER_INPUT' ? 'user' : 'system',
        toolName: null,
        label: step.type === 'USER_INPUT' ? 'User prompt' : 'System / Swarm brief',
        estTokens: estTok,
        createdAt,
      });
    }
  }

  const contextLimit = effectiveContextLimit(latestModel, peakContext || latestContextUsed);
  const contextPct =
    contextLimit > 0 ? Math.min(100, Math.round((latestContextUsed / contextLimit) * 1000) / 10) : 0;
  const totalPromptTokens = inputTokens + cacheReadTokens;
  const cacheHitPct =
    totalPromptTokens > 0 ? Math.round((cacheReadTokens / totalPromptTokens) * 1000) / 10 : 0;

  hogs.sort((a, b) => b.estTokens - a.estTokens);
  const topHogs = hogs.slice(0, 8);

  const duplicateReads = [];
  let totalDuplicateWaste = 0;
  for (const entry of fileReads.values()) {
    if (entry.reads.length < 2) continue;
    const wasted = entry.reads.slice(1).reduce((sum, n) => sum + n, 0);
    totalDuplicateWaste += wasted;
    duplicateReads.push({
      path: entry.path,
      label: entry.label,
      count: entry.reads.length,
      estWastedTokens: wasted,
    });
  }
  duplicateReads.sort((a, b) => b.estWastedTokens - a.estWastedTokens);

  const toolBreakdown = [...toolStats.values()].sort((a, b) => b.estTokens - a.estTokens || b.count - a.count);

  const compactionStatus = computeCompactionStatus({
    contextUsed: latestContextUsed,
    contextLimit,
    contextPct,
    turns,
    totalDuplicateWaste,
  });

  const roundedCost = Number(estimatedCostUsd.toFixed(4));
  const roundedSavings = Number(cacheSavingsUsd.toFixed(4));

  const summary = {
    conversationId,
    hasTranscript: true,
    model: latestModel,
    modelName: formatModelName(latestModel),
    contextUsed: latestContextUsed,
    contextLimit,
    contextPct,
    peakContext,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    cacheHitPct,
    estimatedCostUsd: roundedCost,
    cacheSavingsUsd: roundedSavings,
    pricingEstimated,
    turns,
    toolCalls,
    compactionStatus,
    duplicateReadCount: duplicateReads.length,
    duplicateWastedTokens: totalDuplicateWaste,
    lastActivityAt,
    byModel: [...byModel.values()].map((m) => ({
      ...m,
      estimatedCostUsd: Number(m.estimatedCostUsd.toFixed(4)),
      cacheSavingsUsd: Number(m.cacheSavingsUsd.toFixed(4)),
    })),
  };

  const detail = {
    ...summary,
    topHogs,
    duplicateReads,
    toolBreakdown,
  };

  return { summary, detail };
}

function emptyAgentMetrics(conversationId) {
  return {
    conversationId,
    hasTranscript: false,
    model: '',
    modelName: '',
    contextUsed: 0,
    contextLimit: 200_000,
    contextPct: 0,
    peakContext: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cacheHitPct: 0,
    estimatedCostUsd: 0,
    cacheSavingsUsd: 0,
    pricingEstimated: false,
    turns: 0,
    toolCalls: 0,
    compactionStatus: { level: 'healthy', reason: 'No transcript file yet' },
    duplicateReadCount: 0,
    duplicateWastedTokens: 0,
    lastActivityAt: null,
    byModel: [],
  };
}

/**
 * Analyze one conversation transcript with `(convId, mtimeMs, size)` caching.
 * @param {string} conversationId
 * @param {{ appDataDirs?: string[], includeDetail?: boolean }} [options]
 */
export function analyzeAgentContext(conversationId, { appDataDirs = findAppDataDirs(), includeDetail = false } = {}) {
  if (!conversationId) {
    const empty = emptyAgentMetrics('');
    return includeDetail ? { ...empty, topHogs: [], duplicateReads: [], toolBreakdown: [] } : empty;
  }

  const found = findTranscriptFile(conversationId, appDataDirs);
  if (!found) {
    const empty = emptyAgentMetrics(conversationId);
    return includeDetail ? { ...empty, topHogs: [], duplicateReads: [], toolBreakdown: [] } : empty;
  }

  const overrides = loadPricingOverrides();
  const sig = `${found.stat.mtimeMs}:${found.stat.size}:${pricingFileCache.sig}`;
  const cached = transcriptCache.get(conversationId);
  if (cached && cached.sig === sig) {
    return includeDetail ? cached.detail : cached.summary;
  }

  const parsed = parseTranscriptFile(found.path, conversationId, overrides);
  if (transcriptCache.size >= MAX_CACHE_ENTRIES) {
    transcriptCache.delete(transcriptCache.keys().next().value);
  }
  transcriptCache.set(conversationId, { sig, ...parsed });
  return includeDetail ? parsed.detail : parsed.summary;
}

/**
 * Aggregate swarm-wide totals across coordinator + all workers.
 * @param {Array<{ killed?: boolean, metrics: ReturnType<typeof emptyAgentMetrics> }>} workersWithMetrics
 */
export function computeSwarmTotals(workersWithMetrics) {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let estimatedCostUsd = 0;
  let cacheSavingsUsd = 0;
  let turns = 0;
  let toolCalls = 0;
  let activeAgentCount = 0;

  /** @type {Map<string, { model: string, modelName: string, agents: number, turns: number, inputTokens: number, cacheReadTokens: number, outputTokens: number, estimatedCostUsd: number, cacheSavingsUsd: number }>} */
  const modelMap = new Map();

  for (const w of workersWithMetrics) {
    if (!w.killed) activeAgentCount += 1;
    const m = w.metrics;
    if (!m || !m.hasTranscript) continue;

    inputTokens += m.inputTokens;
    outputTokens += m.outputTokens;
    cacheReadTokens += m.cacheReadTokens;
    cacheWriteTokens += m.cacheWriteTokens;
    estimatedCostUsd += m.estimatedCostUsd;
    cacheSavingsUsd += m.cacheSavingsUsd;
    turns += m.turns;
    toolCalls += m.toolCalls;

    for (const row of m.byModel || []) {
      const key = normalizeModelKey(row.model) || row.modelName || 'unknown';
      let agg = modelMap.get(key);
      if (!agg) {
        agg = {
          model: row.model,
          modelName: row.modelName,
          agents: 0,
          turns: 0,
          inputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: 0,
          estimatedCostUsd: 0,
          cacheSavingsUsd: 0,
        };
        modelMap.set(key, agg);
      }
      agg.agents += 1;
      agg.turns += row.turns;
      agg.inputTokens += row.inputTokens;
      agg.cacheReadTokens += row.cacheReadTokens;
      agg.outputTokens += row.outputTokens;
      agg.estimatedCostUsd += row.estimatedCostUsd;
      agg.cacheSavingsUsd += row.cacheSavingsUsd;
    }
  }

  const totalPromptTokens = inputTokens + cacheReadTokens;
  const cacheHitPct =
    totalPromptTokens > 0 ? Math.round((cacheReadTokens / totalPromptTokens) * 1000) / 10 : 0;

  const byModel = [...modelMap.values()]
    .map((m) => ({
      ...m,
      estimatedCostUsd: Number(m.estimatedCostUsd.toFixed(4)),
      cacheSavingsUsd: Number(m.cacheSavingsUsd.toFixed(4)),
    }))
    .sort((a, b) => b.estimatedCostUsd - a.estimatedCostUsd);

  return {
    agentCount: workersWithMetrics.length,
    activeAgentCount,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens: inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens,
    cacheHitPct,
    estimatedCostUsd: Number(estimatedCostUsd.toFixed(4)),
    cacheSavingsUsd: Number(cacheSavingsUsd.toFixed(4)),
    turns,
    toolCalls,
    byModel,
  };
}

function findAgyBinary({ env = process.env, home = homedir(), platform = process.platform } = {}) {
  if (env.AGY_BIN) return env.AGY_BIN;
  const exe = platform === 'win32' ? 'agy.exe' : 'agy';
  const candidates = [
    join(home, '.local', 'bin', exe),
    join(home, '.gemini', 'bin', exe),
    ...(platform === 'win32'
      ? [
          ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'agy', 'bin', exe)] : []),
          join(home, 'AppData', 'Local', 'agy', 'bin', exe),
        ]
      : ['/opt/homebrew/bin/agy', '/usr/local/bin/agy']),
    join(home, '.antigravity', 'bin', exe),
  ];
  for (const p of candidates) {
    try {
      if (!statSync(p).isFile()) continue;
      if (platform !== 'win32') accessSync(p, constants.X_OK);
      return p;
    } catch {
      // Check next candidate.
    }
  }
  return exe;
}

function parseAgyUsage(stdout, nowMs) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  const rawGroups = parsed?.command?.data?.groups;
  if (!Array.isArray(rawGroups) || rawGroups.length === 0) return null;

  /** @type {Record<string, any>} */
  const groups = {};
  for (const g of rawGroups) {
    if (!g || typeof g !== 'object') continue;
    const buckets = Array.isArray(g.buckets) ? g.buckets : [];
    const ids = buckets.map((b) => String(b?.id || ''));
    let key = '';
    if (ids.some((id) => id.startsWith('gemini-')) || /gemini/i.test(g.name || '')) key = 'gemini';
    else if (ids.some((id) => id.startsWith('3p-')) || /claude|gpt/i.test(g.name || '')) key = '3p';
    else key = String(g.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (!key) continue;

    /** @type {Record<string, any>} */
    const entry = { name: String(g.name || key), fiveHour: null, weekly: null };
    for (const b of buckets) {
      const winKey = b?.window === '5h' ? 'fiveHour' : b?.window === 'weekly' ? 'weekly' : '';
      if (!winKey) continue;
      const rem = Number(b.remaining_fraction);
      if (!Number.isFinite(rem)) continue;
      const remainingFraction = Math.max(0, Math.min(1, rem));
      const rawReset = Date.parse(b.reset_time);
      const resetTimeMs = Number.isFinite(rawReset) && rawReset > 86_400_000 ? rawReset : null;
      const durationMs = winKey === 'fiveHour' ? FIVE_HOUR_MS : WEEKLY_MS;
      entry[winKey] = {
        remainingFraction,
        usedFraction: Math.max(0, Math.min(1, 1 - remainingFraction)),
        resetTimeMs,
        windowStartMs: resetTimeMs != null ? resetTimeMs - durationMs : null,
      };
    }
    if (entry.fiveHour || entry.weekly) groups[key] = entry;
  }

  return Object.keys(groups).length ? { fetchedAtMs: nowMs, groups } : null;
}

/**
 * Trigger a non-blocking `agy usage --json` refresh if stale. Never throws; returns null when unavailable.
 */
export function refreshQuotaAsync({ force = false, env = process.env } = {}) {
  if (env.AGY_CTX_DISABLE_USAGE === '1') return Promise.resolve(null);
  if (quotaState.inFlight) return quotaState.inFlight;
  const now = Date.now();
  if (!force && quotaState.data && now - quotaState.fetchedAtMs < USAGE_TTL_MS) {
    return Promise.resolve(quotaState.data);
  }
  if (!force && quotaState.lastErrorMs && now - quotaState.lastErrorMs < USAGE_ERROR_BACKOFF_MS) {
    return Promise.resolve(quotaState.data);
  }

  const bin = findAgyBinary({ env });
  quotaState.inFlight = new Promise((resolve) => {
    execFile(bin, ['usage', '--json'], { timeout: 10_000, maxBuffer: 512 * 1024 }, (err, stdout) => {
      try {
        if (!err && stdout) {
          const parsed = parseAgyUsage(stdout, Date.now());
          if (parsed) {
            quotaState.data = parsed;
            quotaState.fetchedAtMs = parsed.fetchedAtMs;
            quotaState.lastErrorMs = 0;
            resolve(parsed);
            return;
          }
        }
        quotaState.lastErrorMs = Date.now();
        resolve(quotaState.data);
      } finally {
        quotaState.inFlight = null;
      }
    });
  });
  return quotaState.inFlight;
}

/**
 * Return cached local quota usage (`agy usage --json`) and optional local calibration, or null.
 * @param {string[]} [appDataDirs]
 */
export function getQuotaSnapshot(appDataDirs = findAppDataDirs()) {
  let calibration = null;
  if (appDataDirs[0]) {
    const calPath = join(appDataDirs[0], 'sidecar_data', 'context_monitor', 'quota-calibration.json');
    try {
      const parsed = JSON.parse(readFileSync(calPath, 'utf-8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) calibration = parsed;
    } catch {
      calibration = null;
    }
  }
  if (!quotaState.data && !calibration) return null;
  return {
    fetchedAtMs: quotaState.data?.fetchedAtMs ?? null,
    groups: quotaState.data?.groups ?? null,
    calibration,
  };
}
