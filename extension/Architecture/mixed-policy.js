/**
 * mixed-policy.js
 *
 * Stage P3.1: Pure, deterministic, mutation-free preservation-policy validator
 * for V2 mixed visual + structural transformation plans.
 *
 * Design guarantees:
 * - Zero DOM, browser, Chrome API, Gemini, compiler, or engine dependencies.
 * - Uses `orderedOperationIds` / `orderedOperations` directly from
 *   `validateVirtualTree()` — never re-sorts or uses `OP_PHASE` as a phase gate.
 * - Reuses `evaluateStyleSet()`, `evaluateMergedTargetStyles()`,
 *   `evaluateMergedTargetAttributes()`, `evaluateGlobalCssVariables()`,
 *   `classifyBlueprintNode()`, `validateTargetMeta()`, and
 *   `validateContainerRole()` rather than duplicating policy logic.
 * - For Transformer-owned `c\d+` containers, merges initial
 *   `createContainer`/`group` `style`, `role`, and `attrs` with every later
 *   visual/attribute operation in exact DAG order.
 * - Keeps global theme variables deferred (P3.1 does not execute them) and
 *   preserves `GLOBAL_THEME_DEFERRED` / `DEFERRED_GLOBAL_CSS_VAR` checks.
 * - Single authoritative quote-aware `extractCssVarRefs()` lexer.
 */

import {
  ALLOWED_COLOR_SCHEMES,
  V2_OPERATION_TYPES,
  V2_CONTAINER_ALLOWED_ATTRS,
  CONTAINER_ID_REGEX,
} from './transform-plan.js';
import { validateVirtualTree } from './structural-graph.js';
import { validateContainerRole } from './dom-content-model.js';
import {
  TARGET_TIERS,
  classifyBlueprintNode,
  validateTargetMeta,
} from './target-tier.js';
import {
  evaluateStyleSet,
  evaluateMergedTargetStyles,
  evaluateMergedTargetAttributes,
  evaluateGlobalCssVariables,
} from './preservation-policy.js';
import { decodeCssEscapes, isCssIdentChar, readCssEscapeAt, readCssIdentAt } from './css-value-utils.js';

const HAS_OWN = Object.prototype.hasOwnProperty;
const V2_CONTAINER_ALLOWED_ATTR_SET = new Set(V2_CONTAINER_ALLOWED_ATTRS);
const V2_CONTAINER_PROTECTED_REMOVE_ATTRS = new Set([
  'data-component',
  'role',
  'aria-label',
]);

function isStrictPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function makeDiag(level, code, message, extra = {}) {
  const out = { level, code, message };
  if (typeof extra.operationId === 'string') out.operationId = extra.operationId;
  if (typeof extra.containerId === 'string') out.containerId = extra.containerId;
  if (typeof extra.targetId === 'string') out.targetId = extra.targetId;
  if (typeof extra.variable === 'string') out.variable = extra.variable;
  if (typeof extra.property === 'string') out.property = extra.property;
  if (typeof extra.attribute === 'string') out.attribute = extra.attribute;
  return out;
}

function skipCssWsAndComments(input, start) {
  let j = start;
  while (j < input.length) {
    const ch = input[j];
    if (/\s/.test(ch)) {
      j++;
      continue;
    }
    if (ch === '/' && input[j + 1] === '*') {
      const endIdx = input.indexOf('*/', j + 2);
      if (endIdx === -1) return input.length;
      j = endIdx + 2;
      continue;
    }
    break;
  }
  return j;
}

/**
 * Single-pass, quote-aware CSS var() reference extractor.
 * Tracks single/double quotes and CSS escapes before recognizing comments or
 * function tokens so `/*` or `\"` inside strings never corrupts boundaries.
 *
 * @param {unknown} rawValue
 * @returns {string[]}
 */
export function extractCssVarRefs(rawValue) {
  if (typeof rawValue !== 'string') return [];
  const refs = [];
  let inQuote = null;
  let i = 0;

  while (i < rawValue.length) {
    const ch = rawValue[i];

    if (inQuote) {
      if (ch === '\\') {
        const esc = readCssEscapeAt(rawValue, i);
        i += esc.consumed;
        continue;
      }
      if (ch === inQuote || ch === '\n' || ch === '\r' || ch === '\f') {
        inQuote = null;
      }
      i++;
      continue;
    }

    if (ch === '/' && rawValue[i + 1] === '*') {
      const endIdx = rawValue.indexOf('*/', i + 2);
      if (endIdx === -1) break;
      i = endIdx + 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inQuote = ch;
      i++;
      continue;
    }

    if (ch === '\\' || isCssIdentChar(ch)) {
      const ident = readCssIdentAt(rawValue, i);
      if (ident.decoded.toLowerCase() === 'var' && rawValue[ident.end] === '(') {
        const nameStart = skipCssWsAndComments(rawValue, ident.end + 1);
        const nameToken = readCssIdentAt(rawValue, nameStart);
        if (nameToken.decoded.startsWith('--') && nameToken.decoded.length > 2) {
          refs.push(nameToken.decoded);
        }
        i = ident.end + 1;
        continue;
      }
      i = ident.end > i ? ident.end : i + 1;
      continue;
    }

    i++;
  }

  return refs;
}

/**
 * Resolve trusted target metadata for policy checks.
 * - Newly created `c\d+` containers have exact known metadata.
 * - Existing `e\d+` elements use trusted caller-supplied `getTargetMeta` when
 *   valid, otherwise conservative `classifyBlueprintNode()`.
 */
function resolveTargetPolicyMetadata(targetId, isContainer, blueprint, options) {
  if (isContainer) {
    return {
      targetTier: TARGET_TIERS.STRUCTURAL_CONTAINER,
      protect: null,
      complete: true,
      hasOwnText: false,
      source: 'owned-container',
    };
  }

  if (isStrictPlainObject(options) && HAS_OWN.call(options, 'getTargetMeta') && typeof options.getTargetMeta === 'function') {
    const trusted = options.getTargetMeta(targetId);
    if (trusted !== undefined && trusted !== null) {
      const check = validateTargetMeta(trusted);
      if (check.valid) {
        return {
          targetTier: trusted.tier,
          protect: trusted.protect,
          complete: trusted.complete,
          hasOwnText: trusted.hasOwnText,
          source: 'registry-meta',
        };
      }
    }
  }

  const bpClass = classifyBlueprintNode(targetId, blueprint);
  const protectValid = bpClass && HAS_OWN.call(bpClass, 'protect') && (bpClass.protect === null || typeof bpClass.protect === 'string');
  return {
    targetTier: bpClass?.tier ?? null,
    protect: protectValid ? bpClass.protect : undefined,
    complete: typeof bpClass?.complete === 'boolean' ? bpClass.complete : false,
    hasOwnText: typeof bpClass?.hasOwnText === 'boolean' ? bpClass.hasOwnText : null,
    source: 'blueprint',
  };
}

function buildContainerInitialAttrs(op) {
  const attrs = {};
  if (typeof op.role === 'string') {
    attrs.role = op.role;
  }
  if (isStrictPlainObject(op.attrs)) {
    for (const [k, v] of Object.entries(op.attrs)) {
      if (typeof v === 'string') {
        attrs[k] = v;
      }
    }
  }
  return attrs;
}

function validateContainerSetAttrEntry(attrs, operationId, containerId, pushError) {
  if (!isStrictPlainObject(attrs)) {
    pushError('INVALID_CONTAINER_ATTRS', `Operation "${operationId}" attrs must be a plain object`, {
      operationId,
      containerId,
      targetId: containerId,
    });
    return;
  }
  for (const [key, value] of Object.entries(attrs)) {
    if (!V2_CONTAINER_ALLOWED_ATTR_SET.has(key)) {
      pushError(
        'DISALLOWED_CONTAINER_ATTR',
        key === 'class'
          ? `Container "${containerId}" class must be modified via addClass/removeClass, not setAttr`
          : `Attribute "${key}" is not allowed on Transformer container "${containerId}". Allowed: ${V2_CONTAINER_ALLOWED_ATTRS.join(', ')}`,
        { operationId, containerId, targetId: containerId, attribute: key }
      );
      continue;
    }
    if (typeof value !== 'string') {
      pushError(
        'INVALID_ATTR_VALUE',
        `Attribute "${key}" on container "${containerId}" must be a string`,
        { operationId, containerId, targetId: containerId, attribute: key }
      );
      continue;
    }
    if (key === 'role') {
      const roleCheck = validateContainerRole(value);
      if (!roleCheck.valid) {
        pushError(
          'DISALLOWED_CONTAINER_ROLE',
          `Invalid role "${value}" on container "${containerId}": ${roleCheck.error}`,
          { operationId, containerId, targetId: containerId, attribute: 'role' }
        );
      }
    } else if (key === 'aria-label' && value.trim().length === 0) {
      pushError(
        'INVALID_ATTR_VALUE',
        `Attribute "aria-label" on container "${containerId}" must be a non-empty string`,
        { operationId, containerId, targetId: containerId, attribute: 'aria-label' }
      );
    }
  }
}

/**
 * Pure, deterministic, mutation-free preservation-policy validator for V2 mixed
 * visual + structural plans.
 *
 * @param {Object} plan - Validated V2 plan snapshot (or raw V2 plan).
 * @param {Object} blueprint - Inspector v0.1 blueprint.
 * @param {Object|null} [virtualTreeResult=null] - Optional precomputed `validateVirtualTree()` output.
 * @param {Object} [options={}]
 * @param {function(string): Object|null} [options.getTargetMeta] - Optional trusted metadata lookup for `e\d+` targets.
 * @param {Object<string, Object<string, string>>} [options.existingAttrsById] - Optional trusted existing attr map for `e\d+` targets.
 * @param {boolean} [options.checkDeferredGlobalVars=true] - Keep P1 `DEFERRED_GLOBAL_CSS_VAR` gate active.
 * @returns {{
 *   valid: boolean,
 *   executable: boolean,
 *   errors: Array<Object>,
 *   warnings: Array<Object>,
 *   diagnostics: Array<Object>,
 *   orderedOperationIds: string[],
 *   globalPolicy: { valid: boolean, colorScheme: string|null, cssVariables: Object<string, string>, requiresDeferredNotice: boolean },
 *   targetSummaries: Array<Object>
 * }}
 */
export function validateMixedPlanPolicy(plan, blueprint, virtualTreeResult = null, options = {}) {
  const diagnostics = [];
  const seenDiagKeys = new Set();

  const pushDiag = (level, code, message, extra = {}) => {
    const diag = makeDiag(level, code, message, extra);
    const key = `${diag.level}\0${diag.code}\0${diag.operationId || ''}\0${diag.targetId || ''}\0${diag.property || ''}\0${diag.attribute || ''}\0${diag.variable || ''}\0${diag.message}`;
    if (seenDiagKeys.has(key)) return;
    seenDiagKeys.add(key);
    diagnostics.push(diag);
  };
  const pushError = (code, message, extra = {}) => pushDiag('error', code, message, extra);
  const pushWarning = (code, message, extra = {}) => pushDiag('warning', code, message, extra);

  const failClosed = (orderedIds = [], globalPolicy = { valid: false, colorScheme: null, cssVariables: {}, requiresDeferredNotice: false }) => {
    const errors = diagnostics.filter((d) => d.level === 'error');
    const warnings = diagnostics.filter((d) => d.level === 'warning');
    return {
      valid: false,
      executable: false,
      errors,
      warnings,
      diagnostics,
      orderedOperationIds: orderedIds,
      globalPolicy,
      targetSummaries: [],
    };
  };

  try {
    const opts = options === undefined ? {} : options;
    if (!isStrictPlainObject(opts)) {
      pushError('INVALID_POLICY_OPTIONS', 'Mixed-policy options must be a plain object');
      return failClosed();
    }

    const checkDeferredGlobalVars =
      HAS_OWN.call(opts, 'checkDeferredGlobalVars') && typeof opts.checkDeferredGlobalVars === 'boolean'
        ? opts.checkDeferredGlobalVars
        : true;

    let resolveComposite = false;
    if (HAS_OWN.call(opts, 'resolveComposite') && opts.resolveComposite !== undefined) {
      if (typeof opts.resolveComposite !== 'boolean') {
        pushError('INVALID_POLICY_OPTIONS', 'options.resolveComposite must be a boolean when provided');
        return failClosed();
      }
      resolveComposite = opts.resolveComposite;
    }

    const vt = virtualTreeResult !== null && virtualTreeResult !== undefined
      ? virtualTreeResult
      : validateVirtualTree(plan, blueprint);

    if (!isStrictPlainObject(vt)) {
      pushError('INVALID_VIRTUAL_TREE', 'validateVirtualTree() returned an invalid result');
      return failClosed();
    }

    if (Array.isArray(vt.errors)) {
      for (const err of vt.errors) {
        pushError(
          typeof err?.code === 'string' ? err.code : 'VIRTUAL_TREE_ERROR',
          typeof err?.message === 'string' ? err.message : String(err ?? ''),
          err && typeof err === 'object' ? err : {}
        );
      }
    }
    if (Array.isArray(vt.warnings)) {
      for (const warn of vt.warnings) {
        pushWarning(
          typeof warn?.code === 'string' ? warn.code : 'VIRTUAL_TREE_WARNING',
          typeof warn?.message === 'string' ? warn.message : String(warn ?? ''),
          warn && typeof warn === 'object' ? warn : {}
        );
      }
    }

    const orderedOperationIds = Array.isArray(vt.orderedOperationIds) ? [...vt.orderedOperationIds] : [];
    const orderedOps = Array.isArray(vt.orderedOperations) ? vt.orderedOperations : [];

    // 1. Validate global theme configuration (colorScheme + cssVariables).
    const globalConfig = isStrictPlainObject(vt.globalConfig) ? vt.globalConfig : {};
    const hasColorScheme = HAS_OWN.call(globalConfig, 'colorScheme') && globalConfig.colorScheme !== undefined;
    const hasCssVariables = HAS_OWN.call(globalConfig, 'cssVariables') && globalConfig.cssVariables !== undefined;
    const requiresDeferredNotice = hasColorScheme || hasCssVariables;
    let globalValid = true;
    let colorScheme = null;
    let globalCssVars = {};

    if (requiresDeferredNotice) {
      pushWarning(
        'GLOBAL_THEME_DEFERRED',
        'Global theme settings are deferred to a later stage and are not applied during structural execution'
      );
    }

    if (hasColorScheme) {
      if (typeof globalConfig.colorScheme !== 'string' || !ALLOWED_COLOR_SCHEMES.has(globalConfig.colorScheme)) {
        globalValid = false;
        pushError(
          'INVALID_COLOR_SCHEME',
          `Invalid global.colorScheme value "${String(globalConfig.colorScheme)}"`
        );
      } else {
        colorScheme = globalConfig.colorScheme;
      }
    }

    if (hasCssVariables) {
      const globalEval = evaluateGlobalCssVariables(globalConfig.cssVariables);
      if (!globalEval.allowed) {
        globalValid = false;
      }
      for (const v of globalEval.violations) {
        pushError(v.code, v.message, { variable: v.variable });
      }
      for (const w of globalEval.warnings) {
        pushWarning(w.code, w.message, { variable: w.variable });
      }
      if (isStrictPlainObject(globalConfig.cssVariables)) {
        globalCssVars = { ...globalConfig.cssVariables };
      }
    }

    const globalPolicy = {
      valid: globalValid,
      colorScheme,
      cssVariables: globalCssVars,
      requiresDeferredNotice,
    };

    if (vt.valid !== true) {
      return failClosed([], globalPolicy);
    }

    // 2. Collect per-target ordered contributions strictly following DAG order (vt.orderedOperations).
    const hasDeferredGlobalVars = Object.keys(globalCssVars).length > 0;
    const targetBuckets = new Map(); // targetId -> { targetId, isContainer, styleEntries, attrEntries, establishedAttrs }

    const getBucket = (targetId) => {
      let bucket = targetBuckets.get(targetId);
      if (!bucket) {
        bucket = {
          targetId,
          isContainer: CONTAINER_ID_REGEX.test(targetId),
          styleEntries: [],
          attrEntries: [],
          establishedAttrs: new Set(),
        };
        targetBuckets.set(targetId, bucket);
      }
      return bucket;
    };

    for (let dagIdx = 0; dagIdx < orderedOps.length; dagIdx++) {
      const op = orderedOps[dagIdx];
      if (!op || typeof op !== 'object') {
        pushError('INVALID_OPERATION', `Invalid operation entry at DAG index ${dagIdx}`);
        continue;
      }
      const opId = typeof op.operationId === 'string' ? op.operationId : `op-${dagIdx}`;

      if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER || op.op === V2_OPERATION_TYPES.GROUP) {
        const cId = op.containerId;
        if (typeof cId !== 'string' || !CONTAINER_ID_REGEX.test(cId)) continue;
        const bucket = getBucket(cId);
        bucket.isContainer = true;

        if (op.style !== undefined) {
          bucket.styleEntries.push({
            id: opId,
            order: dagIdx,
            set: op.style,
            containerId: cId,
          });
        }

        const initialAttrs = buildContainerInitialAttrs(op);
        if (Object.keys(initialAttrs).length > 0) {
          validateContainerSetAttrEntry(initialAttrs, opId, cId, pushError);
          for (const attrKey of Object.keys(initialAttrs)) {
            bucket.establishedAttrs.add(attrKey);
          }
          bucket.attrEntries.push({
            id: opId,
            order: dagIdx,
            op: 'setAttr',
            attrs: initialAttrs,
            containerId: cId,
          });
        }
        continue;
      }

      if (op.op === V2_OPERATION_TYPES.STYLE) {
        if (typeof op.targetId !== 'string') continue;
        const bucket = getBucket(op.targetId);
        bucket.styleEntries.push({
          id: opId,
          order: dagIdx,
          set: op.set,
          ...(bucket.isContainer ? { containerId: op.targetId } : {}),
        });
        continue;
      }

      if (op.op === V2_OPERATION_TYPES.SET_ATTR) {
        if (typeof op.targetId !== 'string') continue;
        const bucket = getBucket(op.targetId);
        if (bucket.isContainer) {
          validateContainerSetAttrEntry(op.attrs, opId, op.targetId, pushError);
          if (isStrictPlainObject(op.attrs)) {
            for (const attrKey of Object.keys(op.attrs)) {
              bucket.establishedAttrs.add(attrKey);
            }
          }
        }
        bucket.attrEntries.push({
          id: opId,
          order: dagIdx,
          op: 'setAttr',
          attrs: op.attrs,
          ...(bucket.isContainer ? { containerId: op.targetId } : {}),
        });
        continue;
      }

      if (op.op === V2_OPERATION_TYPES.REMOVE_ATTR) {
        if (typeof op.targetId !== 'string') continue;
        const bucket = getBucket(op.targetId);
        if (bucket.isContainer && Array.isArray(op.attrs)) {
          for (const attrKey of op.attrs) {
            if (typeof attrKey !== 'string') continue;
            if (
              V2_CONTAINER_PROTECTED_REMOVE_ATTRS.has(attrKey) ||
              (bucket.establishedAttrs.has(attrKey) &&
                (attrKey === 'role' || attrKey === 'aria-label' || attrKey === 'data-component'))
            ) {
              pushError(
                'PROTECTED_CONTAINER_ATTR',
                `Removing protected container attribute "${attrKey}" on "${op.targetId}" is not allowed`,
                { operationId: opId, containerId: op.targetId, targetId: op.targetId, attribute: attrKey }
              );
            } else if (!V2_CONTAINER_ALLOWED_ATTR_SET.has(attrKey)) {
              pushError(
                'DISALLOWED_CONTAINER_ATTR',
                `Attribute "${attrKey}" is not allowed on Transformer container "${op.targetId}". Allowed: ${V2_CONTAINER_ALLOWED_ATTRS.join(', ')}`,
                { operationId: opId, containerId: op.targetId, targetId: op.targetId, attribute: attrKey }
              );
            }
          }
        }
        bucket.attrEntries.push({
          id: opId,
          order: dagIdx,
          op: 'removeAttr',
          attrs: op.attrs,
          ...(bucket.isContainer ? { containerId: op.targetId } : {}),
        });
      }
    }

    // 3. Evaluate individual + merged styles and merged attributes per target.
    const existingAttrsById =
      HAS_OWN.call(opts, 'existingAttrsById') && isStrictPlainObject(opts.existingAttrsById)
        ? opts.existingAttrsById
        : null;

    const targetSummaries = [];
    const sortedTargetIds = [...targetBuckets.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    for (const targetId of sortedTargetIds) {
      const bucket = targetBuckets.get(targetId);
      const meta = resolveTargetPolicyMetadata(targetId, bucket.isContainer, blueprint, opts);
      let targetValid = true;

      // 3a. Individual style evaluation (catches constraints merged evaluation could mask).
      for (const entry of bucket.styleEntries) {
        const perOp = evaluateStyleSet(entry.set, {
          targetTier: meta.targetTier,
          cssVariables: globalCssVars,
          resolveComposite,
        });
        if (!perOp.allowed) targetValid = false;
        for (const v of perOp.violations) {
          pushError(v.code, v.message, {
            operationId: entry.id,
            targetId,
            ...(bucket.isContainer ? { containerId: targetId } : {}),
            property: v.property,
          });
        }
        for (const w of perOp.warnings) {
          pushWarning(w.code, w.message, {
            operationId: entry.id,
            targetId,
            ...(bucket.isContainer ? { containerId: targetId } : {}),
            property: w.property,
          });
        }

        if (checkDeferredGlobalVars && hasDeferredGlobalVars && isStrictPlainObject(entry.set)) {
          const seenDeferred = new Set();
          for (const [prop, rawVal] of Object.entries(entry.set)) {
            for (const varName of extractCssVarRefs(rawVal)) {
              if (!HAS_OWN.call(globalCssVars, varName)) continue;
              const dedupeKey = `${prop}\0${varName}`;
              if (seenDeferred.has(dedupeKey)) continue;
              seenDeferred.add(dedupeKey);
              targetValid = false;
              pushError(
                'DEFERRED_GLOBAL_CSS_VAR',
                `Style property "${prop}" references deferred global CSS variable "${varName}", which is not applied in this stage`,
                {
                  operationId: entry.id,
                  targetId,
                  ...(bucket.isContainer ? { containerId: targetId } : {}),
                  property: prop,
                  variable: varName,
                }
              );
            }
          }
        }
      }

      // 3b. Merged target style evaluation across DAG order (catches combined box collapse, overlays, etc.).
      if (bucket.styleEntries.length > 0) {
        const mergedStyleRes = evaluateMergedTargetStyles(bucket.styleEntries, {
          targetTier: meta.targetTier,
          cssVariables: globalCssVars,
          resolveComposite,
        });
        if (!mergedStyleRes.allowed) targetValid = false;
        for (const v of mergedStyleRes.violations) {
          pushError(v.code, v.message, {
            targetId,
            ...(bucket.isContainer ? { containerId: targetId } : {}),
            property: v.property,
          });
        }
        for (const w of mergedStyleRes.warnings) {
          pushWarning(w.code, w.message, {
            targetId,
            ...(bucket.isContainer ? { containerId: targetId } : {}),
            property: w.property,
          });
        }
      }

      // 3c. Merged target attribute evaluation with explicit own metadata.
      if (bucket.attrEntries.length > 0) {
        const attrOpts = {
          targetTier: meta.targetTier,
          complete: meta.complete,
        };
        if (meta.protect !== undefined) {
          attrOpts.protect = meta.protect;
        }
        if (typeof meta.hasOwnText === 'boolean') {
          attrOpts.hasOwnText = meta.hasOwnText;
        }
        if (
          !bucket.isContainer &&
          existingAttrsById &&
          HAS_OWN.call(existingAttrsById, targetId) &&
          isStrictPlainObject(existingAttrsById[targetId])
        ) {
          attrOpts.existingAttrs = existingAttrsById[targetId];
        }

        const attrRes = evaluateMergedTargetAttributes(bucket.attrEntries, attrOpts);
        if (!attrRes.allowed) targetValid = false;
        for (const v of attrRes.violations) {
          pushError(v.code, v.message, {
            operationId: v.operationId,
            targetId,
            ...(bucket.isContainer ? { containerId: targetId } : {}),
            attribute: v.attribute,
          });
        }
        for (const w of attrRes.warnings) {
          pushWarning(w.code, w.message, {
            operationId: w.operationId,
            targetId,
            ...(bucket.isContainer ? { containerId: targetId } : {}),
            attribute: w.attribute,
          });
        }
      }

      targetSummaries.push({
        targetId,
        targetKind: bucket.isContainer ? 'container' : 'site',
        metadataSource: meta.source,
        styleOperationCount: bucket.styleEntries.length,
        attrOperationCount: bucket.attrEntries.length,
        valid: targetValid,
      });
    }

    const errors = diagnostics.filter((d) => d.level === 'error');
    const warnings = diagnostics.filter((d) => d.level === 'warning');
    const valid = errors.length === 0;

    return {
      valid,
      executable: valid,
      errors,
      warnings,
      diagnostics,
      orderedOperationIds,
      globalPolicy,
      targetSummaries,
    };
  } catch (err) {
    pushError(
      'MIXED_POLICY_ERROR',
      `Mixed-plan policy validation failed unexpectedly: ${err instanceof Error ? err.message : String(err)}`
    );
    return failClosed();
  }
}
