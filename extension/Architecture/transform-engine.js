/**
 * transform-engine.js
 *
 * Stage 3B: Pure Transformation Engine
 *
 * Executes validated, compiled transformation results against live DOM elements
 * resolved strictly through the Page Inspector's WeakRef reference registry.
 *
 * Guarantees:
 * - Zero Chrome extension API, AI provider, or popup dependencies.
 * - Zero selector lookups, heuristics, or fallback target substitution.
 * - Zero innerHTML, eval, Function, or arbitrary JS execution.
 * - Reuses authoritative validators from transform-compiler.js and transform-plan.js.
 * - Rechecks runtime element protection via safety.js classifyElement().
 * - Captures first-touch undo snapshots with WeakRefs and detects external style edits.
 */

import { OPERATION_TYPES, isPlainObject, decodeCssEscapes } from './transform-plan.js';
import { validateCompileResultStructure } from './transform-compiler.js';
import { classifyElement } from './safety.js';

const ROOT_TARGET_KEY = '__root__';
const IMPORTANT_PATTERN = /!\s*important\b/i;

// Exact return contract of safety.js classifyElement():
//   { action: 'skip' | 'keep', descend: boolean, protect: null | 'frame' | 'editable' | 'sensitive' }
const VALID_SAFETY_ACTIONS = new Set(['skip', 'keep']);
const VALID_SAFETY_PROTECTS = new Set(['frame', 'editable', 'sensitive']);

/**
 * Strictly validate a return value from safety.js classifyElement().
 * Fails closed for missing fields, empty objects, primitives, or unexpected values.
 * @param {unknown} decision
 * @returns {boolean}
 */
function isValidSafetyDecision(decision) {
  if (!isPlainObject(decision)) return false;
  if (!Object.prototype.hasOwnProperty.call(decision, 'action') || !VALID_SAFETY_ACTIONS.has(decision.action)) {
    return false;
  }
  if (!Object.prototype.hasOwnProperty.call(decision, 'descend') || typeof decision.descend !== 'boolean') {
    return false;
  }
  if (!Object.prototype.hasOwnProperty.call(decision, 'protect')) {
    return false;
  }
  if (decision.protect !== null && !VALID_SAFETY_PROTECTS.has(decision.protect)) {
    return false;
  }
  return true;
}

/**
 * Convert camelCase JS style property name to CSS kebab-case.
 * Handles vendor prefixes (webkit*, moz*, ms*).
 * @param {string} prop
 * @returns {string}
 */
function camelToKebab(prop) {
  const converted = prop.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase());
  if (prop.startsWith('webkit') || prop.startsWith('moz') || prop.startsWith('ms')) {
    return '-' + converted;
  }
  return converted;
}

/**
 * Check whether a CSS value attempts to include `!important` (including basic escape forms).
 * @param {string} value
 * @returns {boolean}
 */
function containsImportant(value) {
  if (typeof value !== 'string') return false;
  return IMPORTANT_PATTERN.test(decodeCssEscapes(value));
}

/**
 * Validate that a registry exposes the minimal contract required by the Engine.
 * @param {unknown} registry
 * @returns {boolean}
 */
function isValidRegistry(registry) {
  return (
    typeof registry === 'object' &&
    registry !== null &&
    typeof registry.resolve === 'function' &&
    Number.isInteger(registry.epoch)
  );
}

/**
 * Validate that a rootElement supports inline style mutations and attribute snapshots.
 * @param {unknown} el
 * @returns {boolean}
 */
function isValidStyleElement(el) {
  return (
    typeof el === 'object' &&
    el !== null &&
    typeof el.hasAttribute === 'function' &&
    typeof el.getAttribute === 'function' &&
    typeof el.setAttribute === 'function' &&
    typeof el.removeAttribute === 'function' &&
    typeof el.style === 'object' &&
    el.style !== null &&
    typeof el.style.getPropertyValue === 'function' &&
    typeof el.style.getPropertyPriority === 'function' &&
    typeof el.style.setProperty === 'function' &&
    typeof el.style.removeProperty === 'function'
  );
}

/**
 * Read a complete inline style snapshot from an element.
 * @param {Element} el
 * @returns {{ existed: boolean, value: string|null, cssText: string }}
 */
function readStyleSnapshot(el) {
  const existed = el.hasAttribute('style');
  const value = existed ? el.getAttribute('style') : null;
  const cssText = typeof el.style?.cssText === 'string' ? el.style.cssText : '';
  return { existed, value, cssText };
}

/**
 * Compare two style snapshots for equality.
 * @param {{ existed: boolean, value: string|null, cssText: string }} a
 * @param {{ existed: boolean, value: string|null, cssText: string }} b
 * @returns {boolean}
 */
function styleSnapshotsEqual(a, b) {
  return a.existed === b.existed && a.value === b.value && a.cssText === b.cssText;
}

/**
 * Build a preflight failure report (zero DOM mutations, no undo record).
 * @param {string} code
 * @param {string} message
 * @param {Object} [details]
 * @param {number|null} [epoch]
 * @returns {Object}
 */
function preflightFailure(code, message, details = undefined, epoch = null) {
  const error = details !== undefined ? { code, message, details } : { code, message };
  return {
    success: false,
    phase: 'preflight',
    status: 'failed',
    epoch,
    appliedCount: 0,
    noopCount: 0,
    failedCount: 0,
    globalResults: [],
    results: [],
    error,
    undoRecord: null,
  };
}

/**
 * Create a deterministic shallow-sorted copy of compiled instructions.
 * @param {Array<Object>} instructions
 * @returns {Array<Object>}
 */
function sortInstructions(instructions) {
  return [...instructions].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    if (a.sourceIndex !== b.sourceIndex) return a.sourceIndex - b.sourceIndex;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * Execute a validated CompileResult against the live DOM using the Inspector registry.
 *
 * @param {Object} compileResult - Output of compilePlan() (or deserializeCompileResult())
 * @param {Object} context
 * @param {Object} context.registry - Active reference registry from inspect()
 * @param {number} context.expectedEpoch - Monotonic epoch expected for this execution
 * @param {string} [context.expectedHost] - Optional hostname guard (e.g., location.hostname)
 * @param {Element} [context.rootElement] - Root element for global changes (e.g., document.documentElement)
 * @returns {Object} ExecutionReport
 */
export function applyTransformation(compileResult, context = {}) {
  // --- Preflight: CompileResult shape & authoritative validation ----------
  if (!isPlainObject(compileResult)) {
    return preflightFailure('INVALID_COMPILE_RESULT', 'CompileResult must be a plain object');
  }

  const structureCheck = validateCompileResultStructure(compileResult);
  if (!structureCheck.valid) {
    return preflightFailure(
      'INVALID_COMPILE_RESULT',
      `CompileResult validation failed: ${structureCheck.errors.join('; ')}`,
      { errors: structureCheck.errors }
    );
  }

  if (compileResult.success !== true) {
    return preflightFailure(
      'COMPILATION_NOT_SUCCESSFUL',
      'Refusing to execute a CompileResult with success !== true'
    );
  }

  const errorDiagnostics = compileResult.diagnostics.filter((d) => d.level === 'error');
  if (errorDiagnostics.length > 0) {
    return preflightFailure(
      'COMPILE_ERRORS_PRESENT',
      `Refusing to execute a CompileResult containing ${errorDiagnostics.length} error diagnostic(s)`,
      { errorCodes: errorDiagnostics.map((d) => d.code) }
    );
  }

  // --- Preflight: registry, epoch, and host identity ----------------------
  const { registry, expectedEpoch, expectedHost, rootElement } = isPlainObject(context) ? context : {};

  if (!isValidRegistry(registry)) {
    return preflightFailure(
      'MISSING_REGISTRY',
      'A valid Inspector registry with resolve() and integer epoch is required'
    );
  }

  if (!Number.isInteger(expectedEpoch)) {
    return preflightFailure(
      'INVALID_EXPECTED_EPOCH',
      'expectedEpoch must be an integer'
    );
  }

  const compiledEpoch = compileResult.blueprintMetadata.epoch;
  if (!Number.isInteger(compiledEpoch)) {
    return preflightFailure(
      'MISSING_BLUEPRINT_EPOCH',
      'CompileResult blueprintMetadata.epoch must be an integer'
    );
  }

  if (registry.epoch !== expectedEpoch || compiledEpoch !== expectedEpoch) {
    return preflightFailure(
      'STALE_INSPECTION',
      `Inspection epoch mismatch (expected ${expectedEpoch}, registry ${registry.epoch}, compiled ${compiledEpoch})`,
      { expectedEpoch, registryEpoch: registry.epoch, compiledEpoch },
      expectedEpoch
    );
  }

  if (expectedHost !== undefined) {
    if (typeof expectedHost !== 'string') {
      return preflightFailure('INVALID_EXPECTED_HOST', 'expectedHost must be a string when provided', undefined, expectedEpoch);
    }
    if (compileResult.blueprintMetadata.host !== expectedHost) {
      return preflightFailure(
        'HOST_MISMATCH',
        `Hostname mismatch (expected "${expectedHost}", compiled "${compileResult.blueprintMetadata.host}")`,
        { expectedHost, compiledHost: compileResult.blueprintMetadata.host },
        expectedEpoch
      );
    }
  }

  // --- Preflight: rootElement requirement for global changes --------------
  const globalPlan = compileResult.global;
  const hasColorScheme = globalPlan.colorScheme !== undefined;
  const cssVarEntries = isPlainObject(globalPlan.cssVariables)
    ? Object.entries(globalPlan.cssVariables)
    : [];
  const hasGlobalChanges = hasColorScheme || cssVarEntries.length > 0;

  if (hasGlobalChanges) {
    if (!isValidStyleElement(rootElement)) {
      return preflightFailure(
        'INVALID_ROOT_ELEMENT',
        'A valid rootElement with style and attribute APIs is required for global transformations',
        undefined,
        expectedEpoch
      );
    }
    if (rootElement.isConnected === false) {
      return preflightFailure(
        'ROOT_DISCONNECTED',
        'rootElement is disconnected from the document',
        undefined,
        expectedEpoch
      );
    }
  }

  // --- Undo tracking (temporary strong Map cleared before return) ---------
  const entryByElement = new Map(); // Element -> UndoEntryDraft
  let anyMutated = false;

  const getOrCreateEntry = (el, targetId) => {
    let entry = entryByElement.get(el);
    if (!entry) {
      entry = {
        targetId,
        ref: new WeakRef(el),
        style: null,       // { original, expected }
        classes: new Map(), // className -> boolean (original presence)
        attrs: new Map(),   // attrName -> { existed, value }
      };
      entryByElement.set(el, entry);
    }
    return entry;
  };

  const ensureStyleOriginalCaptured = (el, targetId) => {
    const entry = getOrCreateEntry(el, targetId);
    if (!entry.style) {
      entry.style = {
        original: readStyleSnapshot(el),
        expected: null,
      };
    }
    return entry;
  };

  const recordStyleAfterMutation = (entry, el) => {
    entry.style.expected = readStyleSnapshot(el);
    anyMutated = true;
  };

  const cleanupUnusedStyleEntry = (el, entry) => {
    if (entry && entry.style && entry.style.expected === null) {
      entry.style = null;
      if (entry.classes.size === 0 && entry.attrs.size === 0) {
        entryByElement.delete(el);
      }
    }
  };

  let appliedCount = 0;
  let noopCount = 0;
  let failedCount = 0;
  const globalResults = [];
  const results = [];

  // --- Phase 1: Global transformations on rootElement ---------------------
  if (hasColorScheme) {
    const requested = globalPlan.colorScheme;
    let colorSchemeEntry = null;
    let colorSchemeMutated = false;
    try {
      const currentVal = rootElement.style.getPropertyValue('color-scheme');
      const currentPri = rootElement.style.getPropertyPriority('color-scheme');

      if (requested === 'auto') {
        if (currentVal === '' && currentPri === '') {
          noopCount++;
          globalResults.push({ kind: 'colorScheme', name: 'color-scheme', status: 'noop', changed: false });
        } else {
          colorSchemeEntry = ensureStyleOriginalCaptured(rootElement, ROOT_TARGET_KEY);
          rootElement.style.removeProperty('color-scheme');
          colorSchemeMutated = true;
          recordStyleAfterMutation(colorSchemeEntry, rootElement);
          appliedCount++;
          globalResults.push({ kind: 'colorScheme', name: 'color-scheme', status: 'applied', changed: true });
        }
      } else if (currentVal === requested && currentPri === '') {
        noopCount++;
        globalResults.push({ kind: 'colorScheme', name: 'color-scheme', status: 'noop', changed: false });
      } else {
        colorSchemeEntry = ensureStyleOriginalCaptured(rootElement, ROOT_TARGET_KEY);
        rootElement.style.setProperty('color-scheme', requested);
        colorSchemeMutated = true;
        recordStyleAfterMutation(colorSchemeEntry, rootElement);
        appliedCount++;
        globalResults.push({ kind: 'colorScheme', name: 'color-scheme', status: 'applied', changed: true });
      }
    } catch (err) {
      if (colorSchemeMutated) {
        anyMutated = true;
        try { colorSchemeEntry.style.expected = readStyleSnapshot(rootElement); } catch (_) {}
      } else {
        cleanupUnusedStyleEntry(rootElement, colorSchemeEntry);
      }
      failedCount++;
      globalResults.push({
        kind: 'colorScheme',
        name: 'color-scheme',
        status: 'failed',
        changed: colorSchemeMutated,
        error: { code: 'DOM_MUTATION_ERROR', message: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  for (const [varName, varValue] of cssVarEntries) {
    if (containsImportant(varValue)) {
      failedCount++;
      globalResults.push({
        kind: 'cssVariable',
        name: varName,
        status: 'failed',
        changed: false,
        error: { code: 'INVALID_STYLE_PRIORITY', message: `Global CSS variable "${varName}" must not contain !important` },
      });
      continue;
    }

    let varEntry = null;
    let varMutated = false;
    try {
      const currentVal = rootElement.style.getPropertyValue(varName);
      const currentPri = rootElement.style.getPropertyPriority(varName);
      if (currentVal === varValue && currentPri === '') {
        noopCount++;
        globalResults.push({ kind: 'cssVariable', name: varName, status: 'noop', changed: false });
      } else {
        varEntry = ensureStyleOriginalCaptured(rootElement, ROOT_TARGET_KEY);
        rootElement.style.setProperty(varName, varValue);
        varMutated = true;
        recordStyleAfterMutation(varEntry, rootElement);
        appliedCount++;
        globalResults.push({ kind: 'cssVariable', name: varName, status: 'applied', changed: true });
      }
    } catch (err) {
      if (varMutated) {
        anyMutated = true;
        try { varEntry.style.expected = readStyleSnapshot(rootElement); } catch (_) {}
      } else {
        cleanupUnusedStyleEntry(rootElement, varEntry);
      }
      failedCount++;
      globalResults.push({
        kind: 'cssVariable',
        name: varName,
        status: 'failed',
        changed: varMutated,
        error: { code: 'DOM_MUTATION_ERROR', message: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  // --- Phase 2: Element instructions (deterministic order) ----------------
  const sortedInstructions = sortInstructions(compileResult.instructions);

  for (const instr of sortedInstructions) {
    const baseResult = {
      instructionId: instr.id,
      sourceIndex: instr.sourceIndex,
      type: instr.type,
      targetId: instr.targetId,
    };

    let el;
    try {
      el = registry.resolve(instr.targetId);
    } catch (err) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: {
          code: 'TARGET_RESOLUTION_ERROR',
          message: err instanceof Error ? err.message : String(err),
        },
      });
      continue;
    }

    if (!el) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: { code: 'TARGET_NOT_FOUND', message: `Target "${instr.targetId}" could not be resolved from registry` },
      });
      continue;
    }

    let isConnected;
    try {
      isConnected = el.isConnected;
    } catch (err) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: {
          code: 'TARGET_RESOLUTION_ERROR',
          message: err instanceof Error ? err.message : String(err),
        },
      });
      continue;
    }

    if (isConnected === false) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: { code: 'TARGET_DISCONNECTED', message: `Target "${instr.targetId}" is disconnected from the document` },
      });
      continue;
    }

    // Runtime defense-in-depth using Inspector's safety.js privacy gate
    let safety;
    try {
      safety = classifyElement(el);
    } catch (err) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: {
          code: 'PROTECTION_CHECK_ERROR',
          message: err instanceof Error ? err.message : String(err),
        },
      });
      continue;
    }

    if (!isValidSafetyDecision(safety)) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: {
          code: 'PROTECTION_CHECK_ERROR',
          message: `Protection check returned an invalid result for target "${instr.targetId}"`,
        },
      });
      continue;
    }

    if (safety.action === 'skip') {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: {
          code: 'SKIPPED_TARGET',
          message: `Target "${instr.targetId}" is marked skip by safety policy and cannot be modified`,
        },
      });
      continue;
    }

    if (safety.protect !== null) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: {
          code: 'PROTECTED_TARGET',
          message: `Target "${instr.targetId}" is protected (${safety.protect}) and cannot be modified`,
        },
      });
      continue;
    }

    try {
      switch (instr.type) {
        case OPERATION_TYPES.STYLE: {
          const styleEntries = Object.entries(instr.payload);
          // Validate !important up front so the instruction fails atomically
          const importantProp = styleEntries.find(([, val]) => containsImportant(val));
          if (importantProp) {
            failedCount++;
            results.push({
              ...baseResult,
              status: 'failed',
              changed: false,
              error: {
                code: 'INVALID_STYLE_PRIORITY',
                message: `Style property "${importantProp[0]}" must not contain !important`,
              },
            });
            break;
          }

          const toApply = [];
          for (const [prop, value] of styleEntries) {
            const kebab = camelToKebab(prop);
            const currentVal = el.style.getPropertyValue(kebab);
            const currentPri = el.style.getPropertyPriority(kebab);
            if (currentVal !== value || currentPri !== '') {
              toApply.push([kebab, value]);
            }
          }

          if (toApply.length === 0) {
            noopCount++;
            results.push({ ...baseResult, status: 'noop', changed: false });
            break;
          }

          const entry = ensureStyleOriginalCaptured(el, instr.targetId);
          let mutatedThisInstruction = false;
          try {
            for (const [kebab, value] of toApply) {
              el.style.setProperty(kebab, value);
              mutatedThisInstruction = true;
              recordStyleAfterMutation(entry, el);
            }
          } catch (err) {
            if (mutatedThisInstruction) {
              anyMutated = true;
              try {
                entry.style.expected = readStyleSnapshot(el);
              } catch (_) {
                // Keep the last successfully captured snapshot if reading fails.
              }
            } else {
              cleanupUnusedStyleEntry(el, entry);
            }
            failedCount++;
            results.push({
              ...baseResult,
              status: 'failed',
              changed: mutatedThisInstruction,
              error: {
                code: 'DOM_MUTATION_ERROR',
                message: err instanceof Error ? err.message : String(err),
              },
            });
            break;
          }

          appliedCount++;
          results.push({ ...baseResult, status: 'applied', changed: true });
          break;
        }

        case OPERATION_TYPES.ADD_CLASS: {
          const { className } = instr.payload;
          if (el.classList.contains(className)) {
            noopCount++;
            results.push({ ...baseResult, status: 'noop', changed: false });
            break;
          }
          const entry = getOrCreateEntry(el, instr.targetId);
          if (!entry.classes.has(className)) {
            entry.classes.set(className, false);
          }
          el.classList.add(className);
          anyMutated = true;
          appliedCount++;
          results.push({ ...baseResult, status: 'applied', changed: true });
          break;
        }

        case OPERATION_TYPES.REMOVE_CLASS: {
          const { className } = instr.payload;
          if (!el.classList.contains(className)) {
            noopCount++;
            results.push({ ...baseResult, status: 'noop', changed: false });
            break;
          }
          const entry = getOrCreateEntry(el, instr.targetId);
          if (!entry.classes.has(className)) {
            entry.classes.set(className, true);
          }
          el.classList.remove(className);
          anyMutated = true;
          appliedCount++;
          results.push({ ...baseResult, status: 'applied', changed: true });
          break;
        }

        case OPERATION_TYPES.SET_ATTR: {
          const { name, value } = instr.payload;
          const existed = el.hasAttribute(name);
          const currentValue = existed ? el.getAttribute(name) : null;
          if (existed && currentValue === value) {
            noopCount++;
            results.push({ ...baseResult, status: 'noop', changed: false });
            break;
          }
          const entry = getOrCreateEntry(el, instr.targetId);
          if (!entry.attrs.has(name)) {
            entry.attrs.set(name, { existed, value: currentValue });
          }
          el.setAttribute(name, value);
          anyMutated = true;
          appliedCount++;
          results.push({ ...baseResult, status: 'applied', changed: true });
          break;
        }

        case OPERATION_TYPES.REMOVE_ATTR: {
          const { name } = instr.payload;
          if (!el.hasAttribute(name)) {
            noopCount++;
            results.push({ ...baseResult, status: 'noop', changed: false });
            break;
          }
          const entry = getOrCreateEntry(el, instr.targetId);
          if (!entry.attrs.has(name)) {
            entry.attrs.set(name, { existed: true, value: el.getAttribute(name) });
          }
          el.removeAttribute(name);
          anyMutated = true;
          appliedCount++;
          results.push({ ...baseResult, status: 'applied', changed: true });
          break;
        }

        default: {
          failedCount++;
          results.push({
            ...baseResult,
            status: 'failed',
            changed: false,
            error: { code: 'UNSUPPORTED_OPERATION', message: `Unsupported operation type "${instr.type}"` },
          });
        }
      }
    } catch (err) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: { code: 'DOM_MUTATION_ERROR', message: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  // Finalize undoRecord using WeakRefs only (no strong Element refs retained)
  const undoRecord = anyMutated
    ? {
        epoch: expectedEpoch,
        createdAt: Date.now(),
        elements: [...entryByElement.values()].map((entry) => ({
          targetId: entry.targetId,
          ref: entry.ref,
          style: entry.style,
          classes: entry.classes,
          attrs: entry.attrs,
        })),
      }
    : null;

  entryByElement.clear();

  let status;
  if (failedCount === 0) {
    status = anyMutated ? 'applied' : 'noop';
  } else {
    status = anyMutated ? 'partial' : 'failed';
  }

  return {
    success: failedCount === 0,
    phase: 'execution',
    status,
    epoch: expectedEpoch,
    appliedCount,
    noopCount,
    failedCount,
    globalResults,
    results,
    undoRecord,
  };
}

/**
 * Restore DOM state recorded in an UndoRecord.
 * Uses only the WeakRefs stored inside the UndoRecord (never the current registry).
 * Detects external inline-style modifications and reports conflicts without overwriting.
 *
 * @param {Object} undoRecord
 * @returns {Object} UndoReport
 */
export function undoTransformation(undoRecord) {
  if (
    !isPlainObject(undoRecord) ||
    !Number.isInteger(undoRecord.epoch) ||
    !Array.isArray(undoRecord.elements)
  ) {
    return {
      success: false,
      status: 'failed',
      epoch: null,
      restoredCount: 0,
      conflictCount: 0,
      failedCount: 1,
      results: [
        {
          targetId: '',
          category: 'record',
          status: 'failed',
          error: { code: 'INVALID_UNDO_RECORD', message: 'UndoRecord is invalid or missing required fields' },
        },
      ],
    };
  }

  let restoredCount = 0;
  let conflictCount = 0;
  let failedCount = 0;
  const results = [];

  for (const entry of undoRecord.elements) {
    const targetId = typeof entry?.targetId === 'string' ? entry.targetId : '';
    const el = entry?.ref && typeof entry.ref.deref === 'function' ? entry.ref.deref() : null;

    if (!el) {
      failedCount++;
      results.push({
        targetId,
        category: 'element',
        status: 'failed',
        error: { code: 'TARGET_GC', message: `Element "${targetId}" is no longer available in memory` },
      });
      continue;
    }

    if (el.isConnected === false) {
      failedCount++;
      results.push({
        targetId,
        category: 'element',
        status: 'failed',
        error: { code: 'TARGET_DISCONNECTED', message: `Element "${targetId}" is disconnected from the document` },
      });
      continue;
    }

    // 1. Style attribute restoration with external-modification conflict check
    if (entry.style) {
      try {
        const current = readStyleSnapshot(el);
        if (!entry.style.expected || !styleSnapshotsEqual(current, entry.style.expected)) {
          conflictCount++;
          results.push({
            targetId,
            category: 'style',
            status: 'conflict',
            error: {
              code: 'UNDO_STYLE_CONFLICT',
              message: `Inline style on "${targetId}" was modified externally after transformation`,
            },
          });
        } else {
          if (entry.style.original.existed) {
            el.setAttribute('style', entry.style.original.value ?? '');
          } else {
            el.removeAttribute('style');
          }
          restoredCount++;
          results.push({ targetId, category: 'style', status: 'restored' });
        }
      } catch (err) {
        failedCount++;
        results.push({
          targetId,
          category: 'style',
          status: 'failed',
          error: { code: 'DOM_RESTORE_ERROR', message: err instanceof Error ? err.message : String(err) },
        });
      }
    }

    // 2. Class membership restoration
    if (entry.classes instanceof Map) {
      for (const [className, wasPresent] of entry.classes.entries()) {
        try {
          if (wasPresent) {
            if (!el.classList.contains(className)) el.classList.add(className);
          } else if (el.classList.contains(className)) {
            el.classList.remove(className);
          }
          restoredCount++;
          results.push({ targetId, category: 'class', name: className, status: 'restored' });
        } catch (err) {
          failedCount++;
          results.push({
            targetId,
            category: 'class',
            name: className,
            status: 'failed',
            error: { code: 'DOM_RESTORE_ERROR', message: err instanceof Error ? err.message : String(err) },
          });
        }
      }
    }

    // 3. Attribute presence/value restoration
    if (entry.attrs instanceof Map) {
      for (const [attrName, prev] of entry.attrs.entries()) {
        try {
          if (prev.existed) {
            el.setAttribute(attrName, prev.value ?? '');
          } else {
            el.removeAttribute(attrName);
          }
          restoredCount++;
          results.push({ targetId, category: 'attr', name: attrName, status: 'restored' });
        } catch (err) {
          failedCount++;
          results.push({
            targetId,
            category: 'attr',
            name: attrName,
            status: 'failed',
            error: { code: 'DOM_RESTORE_ERROR', message: err instanceof Error ? err.message : String(err) },
          });
        }
      }
    }
  }

  let status;
  if (failedCount === 0 && conflictCount === 0) {
    status = restoredCount > 0 ? 'restored' : 'noop';
  } else if (restoredCount > 0) {
    status = 'partial';
  } else if (conflictCount > 0 && failedCount === 0) {
    status = 'conflict';
  } else {
    status = 'failed';
  }

  return {
    success: failedCount === 0 && conflictCount === 0,
    status,
    epoch: undoRecord.epoch,
    restoredCount,
    conflictCount,
    failedCount,
    results,
  };
}
