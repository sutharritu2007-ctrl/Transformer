/**
 * v3-mixed-limits.js
 *
 * Pure, deterministic resource-budget constants and validator shared by
 * background `PREPARE_MIXED_PLAN` and runtime `applyMixedPlan()`.
 *
 * Zero DOM, browser, Chrome API, Gemini, compiler, or engine dependencies.
 * Never mutates or truncates the caller's plan.
 * Leaves V1 and V2 limits completely unchanged.
 */

const HAS_OWN = Object.prototype.hasOwnProperty;

export const V3_MIXED_LIMITS = Object.freeze({
  MAX_OPERATIONS: 150,
  MAX_PLAN_BYTES: 262144,        // 256 KB UTF-8 serialized JSON
  MAX_GLOBAL_CSS_VARS: 80,
  MAX_STYLE_PROPS_PER_OP: 40,
  MAX_GROUP_TARGETS: 60,
  MAX_DEPENDS_ON_PER_OP: 30,
  MAX_ATTRS_PER_OP: 20,
  MAX_PREVIEW_JSON_BYTES: 65536, // 64 KB displayed JSON preview only
});

const UTF8_ENCODER = typeof TextEncoder === 'function' ? new TextEncoder() : null;

function isStrictPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Compute UTF-8 byte length of a string without Node-only Buffer dependency.
 * @param {string} str
 * @returns {number}
 */
export function getUtf8ByteLength(str) {
  if (typeof str !== 'string') return 0;
  if (UTF8_ENCODER) return UTF8_ENCODER.encode(str).length;
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.codePointAt(i);
    if (code > 0xffff) i++;
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

/**
 * Validate a V2-schema plan against V3 mixed-mode resource budgets.
 * Intended to run on a validated, immutable plan snapshot BEFORE virtual-tree
 * simulation or any DOM mutation.
 *
 * @param {object} plan
 * @returns {{
 *   valid: boolean,
 *   bytes: number,
 *   errors: Array<{ level: 'error', code: string, message: string, path: string, operationId?: string }>
 * }}
 */
export function validateV3MixedLimits(plan) {
  const errors = [];
  const pushError = (code, message, path, operationId = undefined) => {
    const entry = { level: 'error', code, message, path };
    if (typeof operationId === 'string' && operationId.length > 0) {
      entry.operationId = operationId;
    }
    errors.push(entry);
  };

  if (!isStrictPlainObject(plan)) {
    pushError('INVALID_PLAN', 'Plan must be a plain object', 'plan');
    return { valid: false, bytes: 0, errors };
  }

  let bytes = 0;
  try {
    const serialized = JSON.stringify(plan);
    if (typeof serialized !== 'string') {
      pushError('PLAN_NOT_SERIALIZABLE', 'Plan could not be serialized to JSON', 'plan');
      return { valid: false, bytes: 0, errors };
    }
    bytes = getUtf8ByteLength(serialized);
  } catch (err) {
    pushError(
      'PLAN_NOT_SERIALIZABLE',
      `Plan JSON serialization failed: ${err instanceof Error ? err.message : String(err)}`,
      'plan'
    );
    return { valid: false, bytes: 0, errors };
  }

  if (bytes > V3_MIXED_LIMITS.MAX_PLAN_BYTES) {
    pushError(
      'MAX_PLAN_BYTES_EXCEEDED',
      `Serialized plan size (${bytes} bytes) exceeds V3 limit MAX_PLAN_BYTES (${V3_MIXED_LIMITS.MAX_PLAN_BYTES} bytes)`,
      'plan'
    );
  }

  if (
    HAS_OWN.call(plan, 'global') &&
    isStrictPlainObject(plan.global) &&
    HAS_OWN.call(plan.global, 'cssVariables') &&
    isStrictPlainObject(plan.global.cssVariables)
  ) {
    const varCount = Object.keys(plan.global.cssVariables).length;
    if (varCount > V3_MIXED_LIMITS.MAX_GLOBAL_CSS_VARS) {
      pushError(
        'MAX_GLOBAL_CSS_VARS_EXCEEDED',
        `global.cssVariables defines ${varCount} variables, exceeding V3 limit MAX_GLOBAL_CSS_VARS (${V3_MIXED_LIMITS.MAX_GLOBAL_CSS_VARS})`,
        'global.cssVariables'
      );
    }
  }

  if (Array.isArray(plan.operations)) {
    if (plan.operations.length > V3_MIXED_LIMITS.MAX_OPERATIONS) {
      pushError(
        'MAX_OPERATIONS_EXCEEDED',
        `Plan contains ${plan.operations.length} operations, exceeding V3 limit MAX_OPERATIONS (${V3_MIXED_LIMITS.MAX_OPERATIONS})`,
        'operations'
      );
    }

    for (let i = 0; i < plan.operations.length; i++) {
      const op = plan.operations[i];
      if (!isStrictPlainObject(op)) continue;
      const opId = typeof op.operationId === 'string' ? op.operationId : undefined;
      const prefix = `operations[${i}]`;

      if (HAS_OWN.call(op, 'dependsOn') && Array.isArray(op.dependsOn)) {
        if (op.dependsOn.length > V3_MIXED_LIMITS.MAX_DEPENDS_ON_PER_OP) {
          pushError(
            'MAX_DEPENDS_ON_EXCEEDED',
            `${prefix}.dependsOn has ${op.dependsOn.length} dependencies, exceeding V3 limit MAX_DEPENDS_ON_PER_OP (${V3_MIXED_LIMITS.MAX_DEPENDS_ON_PER_OP})`,
            `${prefix}.dependsOn`,
            opId
          );
        }
      }

      if (HAS_OWN.call(op, 'targets') && Array.isArray(op.targets)) {
        if (op.targets.length > V3_MIXED_LIMITS.MAX_GROUP_TARGETS) {
          pushError(
            'MAX_GROUP_TARGETS_EXCEEDED',
            `${prefix}.targets has ${op.targets.length} targets, exceeding V3 limit MAX_GROUP_TARGETS (${V3_MIXED_LIMITS.MAX_GROUP_TARGETS})`,
            `${prefix}.targets`,
            opId
          );
        }
      }

      if (HAS_OWN.call(op, 'style') && isStrictPlainObject(op.style)) {
        const count = Object.keys(op.style).length;
        if (count > V3_MIXED_LIMITS.MAX_STYLE_PROPS_PER_OP) {
          pushError(
            'MAX_STYLE_PROPS_EXCEEDED',
            `${prefix}.style defines ${count} properties, exceeding V3 limit MAX_STYLE_PROPS_PER_OP (${V3_MIXED_LIMITS.MAX_STYLE_PROPS_PER_OP})`,
            `${prefix}.style`,
            opId
          );
        }
      }

      if (HAS_OWN.call(op, 'set') && isStrictPlainObject(op.set)) {
        const count = Object.keys(op.set).length;
        if (count > V3_MIXED_LIMITS.MAX_STYLE_PROPS_PER_OP) {
          pushError(
            'MAX_STYLE_PROPS_EXCEEDED',
            `${prefix}.set defines ${count} properties, exceeding V3 limit MAX_STYLE_PROPS_PER_OP (${V3_MIXED_LIMITS.MAX_STYLE_PROPS_PER_OP})`,
            `${prefix}.set`,
            opId
          );
        }
      }

      if (HAS_OWN.call(op, 'attrs')) {
        if (Array.isArray(op.attrs)) {
          if (op.attrs.length > V3_MIXED_LIMITS.MAX_ATTRS_PER_OP) {
            pushError(
              'MAX_ATTRS_EXCEEDED',
              `${prefix}.attrs has ${op.attrs.length} attributes, exceeding V3 limit MAX_ATTRS_PER_OP (${V3_MIXED_LIMITS.MAX_ATTRS_PER_OP})`,
              `${prefix}.attrs`,
              opId
            );
          }
        } else if (isStrictPlainObject(op.attrs)) {
          const count = Object.keys(op.attrs).length;
          if (count > V3_MIXED_LIMITS.MAX_ATTRS_PER_OP) {
            pushError(
              'MAX_ATTRS_EXCEEDED',
              `${prefix}.attrs defines ${count} attributes, exceeding V3 limit MAX_ATTRS_PER_OP (${V3_MIXED_LIMITS.MAX_ATTRS_PER_OP})`,
              `${prefix}.attrs`,
              opId
            );
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, bytes, errors };
}
