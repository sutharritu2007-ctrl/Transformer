// src/background.js
//
// Background service worker for Transformer.
// Handles AI provider requests, API key management, and plan validation.
// Runs in isolated background context - API key never leaves here.

import { createGeminiAdapter } from './Architecture/gemini-adapter.js';
import {
  PLAN_VERSION,
  PLAN_VERSION_V2,
  DEFAULT_V2_EXECUTABLE_OPS,
  DEFAULT_V3_MIXED_EXECUTABLE_OPS,
  V2_OPERATION_TYPES,
  validatePlan,
  validatePlanV2,
  validateAndSnapshotPlanV2,
} from './Architecture/transform-plan.js';
import { compilePlan } from './Architecture/transform-compiler.js';
import { validateVirtualTree } from './Architecture/structural-graph.js';
import { validateMixedPlanPolicy, extractCssVarRefs } from './Architecture/mixed-policy.js';
import { DEFERRED_SHORTHAND_PROPERTIES, camelToKebab } from './Architecture/dom-mutation-primitives.js';
import { validateV3MixedLimits } from './Architecture/v3-mixed-limits.js';
import { decodeCssEscapes } from './Architecture/css-value-utils.js';

export { extractCssVarRefs };

const V2_EXECUTABLE_OP_SET = new Set(DEFAULT_V2_EXECUTABLE_OPS);
const V3_MIXED_EXECUTABLE_OP_SET = new Set(DEFAULT_V3_MIXED_EXECUTABLE_OPS);
const DEFERRED_SHORTHAND_KEBAB_SET = new Set(DEFERRED_SHORTHAND_PROPERTIES.map(camelToKebab));
const IMPORTANT_PATTERN = /!\s*important\b/i;

// Message types
const MessageType = {
  INSPECT_PAGE: 'INSPECT_PAGE',
  GENERATE_PLAN: 'GENERATE_PLAN',
  COMPILE_PLAN: 'COMPILE_PLAN',
  PREPARE_STRUCTURAL_PLAN: 'PREPARE_STRUCTURAL_PLAN',
  PREPARE_MIXED_PLAN: 'PREPARE_MIXED_PLAN',
  SET_API_KEY: 'SET_API_KEY',
  GET_API_KEY_STATUS: 'GET_API_KEY_STATUS',
  CLEAR_API_KEY: 'CLEAR_API_KEY',
};

// In-memory adapter instance (recreated when key changes)
let geminiAdapter = createGeminiAdapter();

// Load API key from storage on startup
async function loadApiKey() {
  try {
    const result = await chrome.storage.local.get('geminiApiKey');
    if (result.geminiApiKey) {
      geminiAdapter.setApiKey(result.geminiApiKey);
      console.log('[Background] API key loaded from storage');
    }
  } catch (e) {
    console.error('[Background] Failed to load API key:', e);
  }
}

// Save API key to storage
async function saveApiKey(key) {
  await chrome.storage.local.set({ geminiApiKey: key });
}

// Clear API key from storage
async function clearApiKey() {
  await chrome.storage.local.remove('geminiApiKey');
  geminiAdapter = createGeminiAdapter();
}

/** Handles GENERATE_PLAN request from popup. */
async function handleGeneratePlan(message, sendResponse) {
  const { blueprint, prompt, planVersion: rawPlanVersion, plannerMode: rawPlannerMode } = message.payload || {};

  if (!blueprint) {
    sendResponse({ success: false, error: 'Missing blueprint' });
    return;
  }

  if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
    sendResponse({ success: false, error: 'Empty prompt' });
    return;
  }

  const planVersion = rawPlanVersion === undefined ? PLAN_VERSION : rawPlanVersion;
  if (planVersion !== PLAN_VERSION && planVersion !== PLAN_VERSION_V2) {
    sendResponse({
      success: false,
      error: `Unsupported plan version: ${String(planVersion)}`,
      code: 'UNSUPPORTED_PLAN_VERSION',
    });
    return;
  }

  if (planVersion === PLAN_VERSION && rawPlannerMode !== undefined) {
    sendResponse({
      success: false,
      error: `plannerMode is only supported with planVersion "${PLAN_VERSION_V2}"`,
      code: 'INVALID_PLANNER_MODE',
    });
    return;
  }

  let plannerMode = 'structural';
  if (planVersion === PLAN_VERSION_V2 && rawPlannerMode !== undefined) {
    if (rawPlannerMode !== 'structural' && rawPlannerMode !== 'mixed') {
      sendResponse({
        success: false,
        error: `Unsupported plannerMode: ${String(rawPlannerMode)}`,
        code: 'INVALID_PLANNER_MODE',
      });
      return;
    }
    plannerMode = rawPlannerMode;
  }

  if (!geminiAdapter.isConfigured()) {
    sendResponse({ success: false, error: 'API key not configured. Open settings to add your Gemini API key.' });
    return;
  }

  try {
    console.log('[Background] Generating plan for prompt:', prompt.slice(0, 100));

    if (planVersion === PLAN_VERSION_V2 && plannerMode === 'mixed') {
      const executableOps = [...DEFAULT_V3_MIXED_EXECUTABLE_OPS];
      const plan = await geminiAdapter.generatePlan(blueprint, prompt.trim(), {
        planVersion: PLAN_VERSION_V2,
        allowedOps: executableOps,
        includeGlobal: true,
        plannerMode: 'mixed',
      });

      const { valid, errors } = validatePlanV2(plan);
      if (!valid) {
        console.error('[Background] V3 mixed plan validation failed:', errors);
        sendResponse({
          success: false,
          error: `Plan validation failed: ${errors.join('; ')}`,
          code: 'PLAN_VALIDATION_FAILED',
          planVersion: PLAN_VERSION_V2,
          plannerMode: 'mixed',
        });
        return;
      }

      for (const opObj of plan.operations) {
        if (!V3_MIXED_EXECUTABLE_OP_SET.has(opObj.op)) {
          sendResponse({
            success: false,
            error: `Unsupported runtime operation "${opObj.op}". Allowed: ${executableOps.join(', ')}`,
            code: 'UNSUPPORTED_RUNTIME_OPERATION',
            planVersion: PLAN_VERSION_V2,
            plannerMode: 'mixed',
          });
          return;
        }
      }

      console.log('[Background] V3 mixed plan generated successfully:', plan.operations.length, 'operations');
      sendResponse({
        success: true,
        plan,
        planVersion: PLAN_VERSION_V2,
        plannerMode: 'mixed',
        executableOps,
      });
      return;
    }

    if (planVersion === PLAN_VERSION_V2) {
      const executableOps = [...DEFAULT_V2_EXECUTABLE_OPS];
      const plan = await geminiAdapter.generatePlan(blueprint, prompt.trim(), {
        planVersion: PLAN_VERSION_V2,
        allowedOps: executableOps,
      });

      const { valid, errors } = validatePlanV2(plan);
      if (!valid) {
        console.error('[Background] V2 plan validation failed:', errors);
        sendResponse({
          success: false,
          error: `Plan validation failed: ${errors.join('; ')}`,
          code: 'PLAN_VALIDATION_FAILED',
          planVersion: PLAN_VERSION_V2,
        });
        return;
      }

      for (const opObj of plan.operations) {
        if (!V2_EXECUTABLE_OP_SET.has(opObj.op)) {
          sendResponse({
            success: false,
            error: `Unsupported runtime operation "${opObj.op}". Allowed: ${executableOps.join(', ')}`,
            code: 'UNSUPPORTED_RUNTIME_OPERATION',
            planVersion: PLAN_VERSION_V2,
          });
          return;
        }
      }

      console.log('[Background] V2 plan generated successfully:', plan.operations.length, 'operations');
      sendResponse({ success: true, plan, planVersion: PLAN_VERSION_V2, executableOps });
      return;
    }

    const plan = await geminiAdapter.generatePlan(blueprint, prompt.trim());

    // Additional validation (belt and suspenders)
    const { valid, errors } = validatePlan(plan);
    if (!valid) {
      console.error('[Background] Plan validation failed:', errors);
      sendResponse({ success: false, error: `Plan validation failed: ${errors.join('; ')}` });
      return;
    }

    console.log('[Background] Plan generated successfully:', plan.operations.length, 'operations');
    sendResponse({ success: true, plan });

  } catch (error) {
    console.error('[Background] Plan generation failed:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    const errorCode = error.code || 'UNKNOWN_ERROR';
    sendResponse({ success: false, error: errorMessage, code: errorCode, retryable: error.details?.retryable });
  }
}

function projectBlueprintMetadata(blueprint) {
  const meta = blueprint && typeof blueprint === 'object' ? blueprint.meta : null;
  return {
    epoch: Number.isInteger(meta?.epoch) ? meta.epoch : null,
    host: typeof meta?.host === 'string' ? meta.host : null,
  };
}

function projectPreparedOriginalOp(op) {
  const out = {
    operationId: typeof op.operationId === 'string' ? op.operationId : '',
    op: typeof op.op === 'string' ? op.op : '',
  };
  if (typeof op.containerId === 'string') out.containerId = op.containerId;
  if (typeof op.targetId === 'string') out.targetId = op.targetId;
  if (typeof op.tag === 'string') out.tag = op.tag;
  if (typeof op.role === 'string') out.role = op.role;
  if (typeof op.anchor === 'string') out.anchor = op.anchor;
  if (typeof op.placement === 'string') out.placement = op.placement;
  if (Array.isArray(op.targets)) out.targets = op.targets.filter((t) => typeof t === 'string');
  if (Array.isArray(op.dependsOn)) out.dependsOn = op.dependsOn.filter((d) => typeof d === 'string');
  if (typeof op.class === 'string') out.class = op.class;
  if (op.style && typeof op.style === 'object' && !Array.isArray(op.style)) {
    out.styleKeys = Object.keys(op.style);
  }
  if (op.set && typeof op.set === 'object' && !Array.isArray(op.set)) {
    out.styleKeys = Object.keys(op.set);
  }
  if (op.attrs && typeof op.attrs === 'object' && !Array.isArray(op.attrs)) {
    out.attrKeys = Object.keys(op.attrs);
  } else if (Array.isArray(op.attrs)) {
    out.attrKeys = op.attrs.filter((a) => typeof a === 'string');
  }
  return out;
}

function projectLoweredInstruction(step) {
  const out = {
    id: typeof step.id === 'string' ? step.id : '',
    parentOperationId: typeof step.parentOperationId === 'string' ? step.parentOperationId : '',
    type: typeof step.type === 'string' ? step.type : '',
  };
  if (typeof step.containerId === 'string') out.containerId = step.containerId;
  if (typeof step.parentContainerId === 'string') out.parentContainerId = step.parentContainerId;
  if (typeof step.targetId === 'string') out.targetId = step.targetId;
  if (Number.isInteger(step.moveIndex)) out.moveIndex = step.moveIndex;
  if (typeof step.tag === 'string') out.tag = step.tag;
  if (typeof step.role === 'string') out.role = step.role;
  if (typeof step.anchor === 'string') out.anchor = step.anchor;
  if (typeof step.placement === 'string') out.placement = step.placement;
  if (step.style && typeof step.style === 'object' && !Array.isArray(step.style)) {
    out.styleKeys = Object.keys(step.style);
  }
  if (step.attrs && typeof step.attrs === 'object' && !Array.isArray(step.attrs)) {
    out.attrKeys = Object.keys(step.attrs);
  }
  return out;
}

function projectDiagnostic(level, d) {
  const out = {
    level,
    code: typeof d?.code === 'string' ? d.code : 'UNKNOWN',
    message: typeof d?.message === 'string' ? d.message : String(d ?? ''),
  };
  if (typeof d?.operationId === 'string') out.operationId = d.operationId;
  if (typeof d?.containerId === 'string') out.containerId = d.containerId;
  if (typeof d?.targetId === 'string') out.targetId = d.targetId;
  return out;
}

/** Handles PREPARE_STRUCTURAL_PLAN request (deterministic, no AI calls, advisory only). */
function handlePrepareStructuralPlan(message, sendResponse) {
  const payload = message?.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    sendResponse({
      success: false,
      error: 'Invalid PREPARE_STRUCTURAL_PLAN payload',
      code: 'INVALID_PAYLOAD',
    });
    return;
  }

  const { plan, blueprint } = payload;
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    sendResponse({
      success: false,
      error: 'Missing or invalid plan',
      code: 'MISSING_PLAN',
    });
    return;
  }

  if (!blueprint || typeof blueprint !== 'object' || Array.isArray(blueprint)) {
    sendResponse({
      success: false,
      error: 'Missing or invalid blueprint',
      code: 'MISSING_BLUEPRINT',
    });
    return;
  }

  let blueprintMetadata = { epoch: null, host: null };
  const diagnostics = [];

  try {
    blueprintMetadata = projectBlueprintMetadata(blueprint);

    // 1. Single-read immutable snapshot + V2 validation (never mutates caller inputs).
    const snap = validateAndSnapshotPlanV2(plan);
    if (!snap.valid) {
      for (const detail of snap.errorDetails) {
        diagnostics.push(projectDiagnostic('error', detail));
      }
      sendResponse({
        success: false,
        error: snap.errors.join('; ') || 'V2 plan validation failed',
        code: 'VALIDATION_FAILED',
        preparedResult: {
          version: PLAN_VERSION_V2,
          success: false,
          blueprintMetadata,
          orderedOperationIds: [],
          originalOperations: [],
          loweredInstructions: [],
          diagnostics,
          requiresLivePreflight: true,
          livePreflightRequirements: [],
          executable: false,
        },
      });
      return;
    }

    const safePlan = snap.snapshot;
    const originalOperations = safePlan.operations.map(projectPreparedOriginalOp);

    // 2. Enforce currently executable runtime operation set without omitting unsupported ops.
    let hasUnsupportedOp = false;
    for (const op of safePlan.operations) {
      if (!V2_EXECUTABLE_OP_SET.has(op.op)) {
        hasUnsupportedOp = true;
        diagnostics.push({
          level: 'error',
          code: 'UNSUPPORTED_RUNTIME_OPERATION',
          message: `Operation "${op.operationId}" uses "${op.op}", which is not executable in this stage`,
          operationId: op.operationId,
          ...(typeof op.containerId === 'string' ? { containerId: op.containerId } : {}),
          ...(typeof op.targetId === 'string' ? { targetId: op.targetId } : {}),
        });
      }
    }

    // 3. Run structural DAG + virtual-tree validation on the immutable snapshot.
    const vt = validateVirtualTree(safePlan, blueprint);

    // 4. Run pure mixed-plan preservation validation (individual + merged styles/attrs,
    // global theme policy, and deferred-variable gate) strictly in DAG order.
    const policy = validateMixedPlanPolicy(safePlan, blueprint, vt, {
      checkDeferredGlobalVars: true,
    });
    for (const d of policy.diagnostics) {
      diagnostics.push(projectDiagnostic(d.level, d));
    }

    const hasErrors = diagnostics.some((d) => d.level === 'error');
    const executable = !hasErrors && !hasUnsupportedOp && vt.valid && policy.executable;

    // 5. Flatten loweredGroups into JSON-safe ordered loweredInstructions ONLY when executable.
    const loweredInstructions = [];
    if (executable) {
      const orderedOps = Array.isArray(vt.orderedOperations) ? vt.orderedOperations : [];
      const loweredGroups = vt.loweredGroups instanceof Map ? vt.loweredGroups : new Map();
      for (const op of orderedOps) {
        if (op.op === V2_OPERATION_TYPES.GROUP) {
          const lowered = loweredGroups.get(op.operationId);
          if (Array.isArray(lowered)) {
            for (const step of lowered) {
              loweredInstructions.push(projectLoweredInstruction(step));
            }
          }
        } else if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER) {
          loweredInstructions.push(projectLoweredInstruction({
            id: op.operationId,
            parentOperationId: op.operationId,
            type: V2_OPERATION_TYPES.CREATE_CONTAINER,
            containerId: op.containerId,
            tag: op.tag,
            role: op.role,
            anchor: op.anchor,
            placement: op.placement,
            style: op.style,
            attrs: op.attrs,
          }));
        }
      }
    }

    const errorMessages = diagnostics.filter((d) => d.level === 'error').map((d) => d.message);

    const preparedResult = {
      version: PLAN_VERSION_V2,
      success: executable,
      blueprintMetadata,
      orderedOperationIds: Array.isArray(vt.orderedOperationIds) ? [...vt.orderedOperationIds] : [],
      originalOperations,
      loweredInstructions,
      diagnostics,
      // Preparation is strictly advisory; live DOM preflight always runs in structural-engine.js.
      requiresLivePreflight: true,
      livePreflightRequirements: Array.isArray(vt.livePreflightRequirements)
        ? [...vt.livePreflightRequirements]
        : [],
      executable,
    };

    if (!executable) {
      sendResponse({
        success: false,
        error: errorMessages.length > 0 ? errorMessages.join('; ') : 'Structural plan is not executable',
        code: hasUnsupportedOp ? 'UNSUPPORTED_RUNTIME_OPERATION' : 'PREPARATION_FAILED',
        preparedResult,
      });
      return;
    }

    sendResponse({ success: true, preparedResult });
  } catch (error) {
    console.error('[Background] Structural plan preparation failed:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    sendResponse({
      success: false,
      error: errorMessage,
      code: 'PREPARE_ERROR',
    });
  }
}

function collectV3StyleParityDiagnostics(safePlan, diagnostics) {
  const checkStyleMap = (styleMap, opId, containerId, targetId) => {
    if (!styleMap || typeof styleMap !== 'object' || Array.isArray(styleMap)) return;
    for (const [prop, rawVal] of Object.entries(styleMap)) {
      if (DEFERRED_SHORTHAND_KEBAB_SET.has(camelToKebab(prop))) {
        diagnostics.push({
          level: 'error',
          code: 'DEFERRED_STYLE_SHORTHAND',
          message: `Shorthand property "${prop}" is deferred in mixed-mode execution; use explicit longhands`,
          operationId: opId,
          ...(containerId ? { containerId } : {}),
          ...(targetId ? { targetId } : {}),
          property: prop,
        });
      }
      if (typeof rawVal === 'string' && IMPORTANT_PATTERN.test(decodeCssEscapes(rawVal))) {
        diagnostics.push({
          level: 'error',
          code: 'IMPORTANT_NOT_ALLOWED',
          message: `!important is not allowed on property "${prop}" in mixed-mode execution`,
          operationId: opId,
          ...(containerId ? { containerId } : {}),
          ...(targetId ? { targetId } : {}),
          property: prop,
        });
      }
    }
  };

  for (const op of safePlan.operations) {
    if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER || op.op === V2_OPERATION_TYPES.GROUP) {
      if (op.style !== undefined) {
        checkStyleMap(op.style, op.operationId, op.containerId, undefined);
      }
    } else if (op.op === V2_OPERATION_TYPES.STYLE) {
      if (op.set !== undefined) {
        checkStyleMap(op.set, op.operationId, undefined, op.targetId);
      }
    }
  }
}

/** Handles PREPARE_MIXED_PLAN request (deterministic, no AI calls, advisory only). */
function handlePrepareMixedPlan(message, sendResponse) {
  const payload = message?.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    sendResponse({
      success: false,
      error: 'Invalid PREPARE_MIXED_PLAN payload',
      code: 'INVALID_PAYLOAD',
    });
    return;
  }

  const { plan, blueprint } = payload;
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    sendResponse({
      success: false,
      error: 'Missing or invalid plan',
      code: 'MISSING_PLAN',
    });
    return;
  }

  if (!blueprint || typeof blueprint !== 'object' || Array.isArray(blueprint)) {
    sendResponse({
      success: false,
      error: 'Missing or invalid blueprint',
      code: 'MISSING_BLUEPRINT',
    });
    return;
  }

  let blueprintMetadata = { epoch: null, host: null };
  const diagnostics = [];

  try {
    blueprintMetadata = projectBlueprintMetadata(blueprint);

    // 1. Single-read immutable snapshot + V2 schema validation.
    const snap = validateAndSnapshotPlanV2(plan);
    if (!snap.valid) {
      for (const detail of snap.errorDetails) {
        diagnostics.push(projectDiagnostic('error', detail));
      }
      sendResponse({
        success: false,
        error: snap.errors.join('; ') || 'V3 mixed plan validation failed',
        code: 'VALIDATION_FAILED',
        preparedResult: {
          version: PLAN_VERSION_V2,
          plannerMode: 'mixed',
          success: false,
          blueprintMetadata,
          globalConfig: { colorScheme: null, cssVariableKeys: [] },
          orderedOperationIds: [],
          originalOperations: [],
          executionSteps: [],
          diagnostics,
          requiresLivePreflight: true,
          livePreflightRequirements: [],
          executable: false,
        },
      });
      return;
    }

    const safePlan = snap.snapshot;
    const originalOperations = safePlan.operations.map(projectPreparedOriginalOp);
    const globalObj = safePlan.global && typeof safePlan.global === 'object' ? safePlan.global : null;
    const globalConfig = {
      colorScheme: typeof globalObj?.colorScheme === 'string' ? globalObj.colorScheme : null,
      cssVariableKeys: globalObj?.cssVariables && typeof globalObj.cssVariables === 'object'
        ? Object.keys(globalObj.cssVariables).sort()
        : [],
    };

    // 2. Enforce V3 executable operation allowlist.
    let hasUnsupportedOp = false;
    for (const op of safePlan.operations) {
      if (!V3_MIXED_EXECUTABLE_OP_SET.has(op.op)) {
        hasUnsupportedOp = true;
        diagnostics.push({
          level: 'error',
          code: 'UNSUPPORTED_RUNTIME_OPERATION',
          message: `Operation "${op.operationId}" uses "${op.op}", which is not executable in V3 mixed mode`,
          operationId: op.operationId,
          ...(typeof op.containerId === 'string' ? { containerId: op.containerId } : {}),
          ...(typeof op.targetId === 'string' ? { targetId: op.targetId } : {}),
        });
      }
    }

    // 3. Enforce authoritative V3 resource budgets before DAG / virtual-tree work.
    const limitCheck = validateV3MixedLimits(safePlan);
    if (!limitCheck.valid) {
      for (const err of limitCheck.errors) {
        diagnostics.push(projectDiagnostic('error', err));
      }
    }

    // 4. Enforce V3 mixed-engine style parity (no transition/animation shorthand, no !important).
    collectV3StyleParityDiagnostics(safePlan, diagnostics);

    // 5. Run virtual-tree validation and mixed policy validation on the immutable snapshot.
    const vt = limitCheck.valid ? validateVirtualTree(safePlan, blueprint) : {
      valid: false,
      errors: [],
      warnings: [],
      orderedOperationIds: [],
      orderedOperations: [],
      loweredGroups: new Map(),
      livePreflightRequirements: [],
    };

    if (limitCheck.valid) {
      const policy = validateMixedPlanPolicy(safePlan, blueprint, vt, {
        checkDeferredGlobalVars: false,
        resolveComposite: true,
      });
      for (const d of policy.diagnostics) {
        // Suppress ONLY GLOBAL_THEME_DEFERRED because V3 executes global theme mutations.
        if (d.code === 'GLOBAL_THEME_DEFERRED') continue;
        diagnostics.push(projectDiagnostic(d.level, d));
      }
    }

    const hasErrors = diagnostics.some((d) => d.level === 'error');
    const executable = !hasErrors && !hasUnsupportedOp && limitCheck.valid && vt.valid;

    // 6. Build complete JSON-safe execution preview ONLY when executable.
    //    Never passed to APPLY_MIXED_PLAN (which receives the original plan).
    const executionSteps = [];
    if (executable) {
      if (globalConfig.colorScheme !== null) {
        executionSteps.push({
          kind: 'global.colorScheme',
          colorScheme: globalConfig.colorScheme,
        });
      }
      for (const varName of globalConfig.cssVariableKeys) {
        executionSteps.push({
          kind: 'global.cssVariable',
          variable: varName,
        });
      }

      const orderedOps = Array.isArray(vt.orderedOperations) ? vt.orderedOperations : [];
      const loweredGroups = vt.loweredGroups instanceof Map ? vt.loweredGroups : new Map();
      for (const op of orderedOps) {
        if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER) {
          executionSteps.push({
            kind: 'createContainer',
            operationId: op.operationId,
            containerId: op.containerId,
            tag: op.tag,
            ...(typeof op.role === 'string' ? { role: op.role } : {}),
            anchor: op.anchor,
            placement: op.placement,
            ...(op.style ? { styleKeys: Object.keys(op.style) } : {}),
            ...(op.attrs ? { attrKeys: Object.keys(op.attrs) } : {}),
          });
        } else if (op.op === V2_OPERATION_TYPES.GROUP) {
          const lowered = loweredGroups.get(op.operationId);
          if (Array.isArray(lowered)) {
            for (const step of lowered) {
              executionSteps.push({
                ...projectLoweredInstruction(step),
                kind: step.type,
              });
            }
          }
        } else if (op.op === V2_OPERATION_TYPES.STYLE) {
          executionSteps.push({
            kind: 'style',
            operationId: op.operationId,
            targetId: op.targetId,
            styleKeys: op.set ? Object.keys(op.set) : [],
          });
        } else if (op.op === V2_OPERATION_TYPES.ADD_CLASS || op.op === V2_OPERATION_TYPES.REMOVE_CLASS) {
          executionSteps.push({
            kind: op.op,
            operationId: op.operationId,
            targetId: op.targetId,
            class: op.class,
          });
        } else if (op.op === V2_OPERATION_TYPES.SET_ATTR) {
          executionSteps.push({
            kind: 'setAttr',
            operationId: op.operationId,
            targetId: op.targetId,
            attrKeys: op.attrs ? Object.keys(op.attrs) : [],
          });
        } else if (op.op === V2_OPERATION_TYPES.REMOVE_ATTR) {
          executionSteps.push({
            kind: 'removeAttr',
            operationId: op.operationId,
            targetId: op.targetId,
            attrKeys: Array.isArray(op.attrs) ? [...op.attrs] : [],
          });
        }
      }
    }

    const errorMessages = diagnostics.filter((d) => d.level === 'error').map((d) => d.message);
    const preparedResult = {
      version: PLAN_VERSION_V2,
      plannerMode: 'mixed',
      success: executable,
      blueprintMetadata,
      globalConfig,
      planBytes: limitCheck.bytes,
      orderedOperationIds: Array.isArray(vt.orderedOperationIds) ? [...vt.orderedOperationIds] : [],
      originalOperations,
      executionSteps,
      diagnostics,
      // Preparation is advisory only; live DOM preflight always runs in mixed-engine.js.
      requiresLivePreflight: true,
      livePreflightRequirements: Array.isArray(vt.livePreflightRequirements)
        ? [...vt.livePreflightRequirements]
        : [],
      executable,
    };

    if (!executable) {
      const code = !limitCheck.valid
        ? limitCheck.errors[0].code
        : hasUnsupportedOp
          ? 'UNSUPPORTED_RUNTIME_OPERATION'
          : 'PREPARATION_FAILED';
      sendResponse({
        success: false,
        error: errorMessages.length > 0 ? errorMessages.join('; ') : 'Mixed plan is not executable',
        code,
        preparedResult,
      });
      return;
    }

    sendResponse({ success: true, preparedResult });
  } catch (error) {
    console.error('[Background] Mixed plan preparation failed:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    sendResponse({
      success: false,
      error: errorMessage,
      code: 'PREPARE_ERROR',
    });
  }
}

/** Handles COMPILE_PLAN request from popup (deterministic, no AI calls). */
function handleCompilePlan(message, sendResponse) {
  const payload = message?.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    sendResponse({
      success: false,
      error: 'Invalid COMPILE_PLAN payload',
      code: 'INVALID_PAYLOAD',
    });
    return;
  }

  const { plan, blueprint } = payload;
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    sendResponse({
      success: false,
      error: 'Missing or invalid plan',
      code: 'MISSING_PLAN',
    });
    return;
  }

  if (!blueprint || typeof blueprint !== 'object' || Array.isArray(blueprint)) {
    sendResponse({
      success: false,
      error: 'Missing or invalid blueprint',
      code: 'MISSING_BLUEPRINT',
    });
    return;
  }

  try {
    const compileResult = compilePlan(plan, blueprint);
    if (!compileResult.success) {
      const errorMessages = compileResult.diagnostics
        .filter((d) => d.level === 'error')
        .map((d) => d.message);
      sendResponse({
        success: false,
        error: errorMessages.length > 0
          ? errorMessages.join('; ')
          : 'Plan compilation produced no executable changes',
        code: 'COMPILATION_FAILED',
        compileResult,
      });
      return;
    }

    sendResponse({ success: true, compileResult });
  } catch (error) {
    console.error('[Background] Plan compilation failed:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    sendResponse({
      success: false,
      error: errorMessage,
      code: 'COMPILE_ERROR',
    });
  }
}

/** Handles SET_API_KEY request. */
async function handleSetApiKey(message, sendResponse) {
  const { apiKey } = message.payload || {};

  if (!apiKey || typeof apiKey !== 'string' || apiKey.trim().length === 0) {
    sendResponse({ success: false, error: 'Invalid API key' });
    return;
  }

  const trimmedKey = apiKey.trim();

  try {
    // 1. Validate & set in-memory adapter
    geminiAdapter.setApiKey(trimmedKey);

    // 2. Persist to Chrome storage BEFORE health check
    // Key is valid format; network issues shouldn't prevent storage
    await saveApiKey(trimmedKey);
  } catch (error) {
    // Storage failed - key not persisted, recreate adapter without key
    console.error('[Background] Failed to save API key:', error);
    geminiAdapter = createGeminiAdapter();
    sendResponse({ success: false, error: 'Failed to save API key' });
    return;
  }

  // 3. Run health check separately - failures don't affect stored key
  try {
    const health = await geminiAdapter.healthCheck();

    if (!health.healthy) {
      // Warn but don't block - the key might work on other networks
      // Sanitize: don't leak provider internals in logs or response
      console.warn('[Background] Health check failed, but key saved');
      sendResponse({
        success: true,
        warning: 'Key saved but health check failed. This may be a network issue.',
        // Only return generic status, not provider internals
        health: { healthy: false }
      });
      return;
    }

    sendResponse({ success: true });
  } catch (error) {
    // healthCheck() should never throw (it catches internally), but guard anyway
    // Key is already saved, adapter remains configured
    console.error('[Background] Unexpected health check error:', error);
    sendResponse({
      success: true,
      warning: 'Key saved but health check encountered an error.',
      health: { healthy: false }
    });
  }
}

/** Handles GET_API_KEY_STATUS request. */
async function handleGetApiKeyStatus(message, sendResponse) {
  const configured = geminiAdapter.isConfigured();
  let valid = false;
  let health = null;

  if (configured) {
    health = await geminiAdapter.healthCheck();
    valid = health.healthy;
  }

  sendResponse({ success: true, configured, valid, health });
}

// Main message listener
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { type, payload } = message || {};

  switch (type) {
    case MessageType.GENERATE_PLAN:
      handleGeneratePlan(message, sendResponse);
      return true; // Async response

    case MessageType.COMPILE_PLAN:
      handleCompilePlan(message, sendResponse);
      return false; // Synchronous response

    case MessageType.PREPARE_STRUCTURAL_PLAN:
      handlePrepareStructuralPlan(message, sendResponse);
      return false; // Synchronous response

    case MessageType.PREPARE_MIXED_PLAN:
      handlePrepareMixedPlan(message, sendResponse);
      return false; // Synchronous response

    case MessageType.SET_API_KEY:
      handleSetApiKey(message, sendResponse);
      return true;

    case MessageType.GET_API_KEY_STATUS:
      handleGetApiKeyStatus(message, sendResponse);
      return true;

    case MessageType.CLEAR_API_KEY:
      geminiAdapter = createGeminiAdapter();
      sendResponse({ success: true });
      return true;

    default:
      // Don't handle INSPECT_PAGE here - that goes to content script
      return false;
  }
});

// Initialize on startup
loadApiKey();

console.log('[Background] Transformer background service worker started');