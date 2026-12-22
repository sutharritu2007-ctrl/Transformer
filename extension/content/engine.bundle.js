var TransformerEngine = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // Architecture/transform-engine.js
  var transform_engine_exports = {};
  __export(transform_engine_exports, {
    applyTransformation: () => applyTransformation,
    undoTransformation: () => undoTransformation
  });

  // Architecture/transform-plan.js
  var PLAN_VERSION = "1.0";
  var ALLOWED_STYLE_PROPERTIES = /* @__PURE__ */ new Set([
    // Color & Background
    "color",
    "backgroundColor",
    "background",
    "backgroundImage",
    "backgroundSize",
    "backgroundPosition",
    "backgroundRepeat",
    "backgroundAttachment",
    "backgroundOrigin",
    "backgroundClip",
    "opacity",
    // Typography
    "fontFamily",
    "fontSize",
    "fontWeight",
    "fontStyle",
    "lineHeight",
    "letterSpacing",
    "textTransform",
    "textDecoration",
    "textAlign",
    "whiteSpace",
    "wordBreak",
    "overflowWrap",
    "fontVariant",
    "fontStretch",
    "fontOpticalSizing",
    "webkitFontSmoothing",
    "mozOsxFontSmoothing",
    // Layout - Box Model
    "margin",
    "marginTop",
    "marginRight",
    "marginBottom",
    "marginLeft",
    "padding",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "width",
    "height",
    "minWidth",
    "minHeight",
    "maxWidth",
    "maxHeight",
    "boxSizing",
    // Layout - Flexbox
    "display",
    "flexDirection",
    "flexWrap",
    "flexFlow",
    "justifyContent",
    "alignItems",
    "alignContent",
    "gap",
    "rowGap",
    "columnGap",
    "flex",
    "flexGrow",
    "flexShrink",
    "flexBasis",
    "alignSelf",
    "order",
    // Layout - Grid
    "gridTemplateColumns",
    "gridTemplateRows",
    "gridTemplateAreas",
    "gridColumn",
    "gridRow",
    "gridArea",
    "gridAutoFlow",
    "gridAutoColumns",
    "gridAutoRows",
    "placeItems",
    "placeContent",
    "placeSelf",
    // Layout - Positioning
    "position",
    "top",
    "right",
    "bottom",
    "left",
    "zIndex",
    "overflow",
    "overflowX",
    "overflowY",
    "visibility",
    "clip",
    "clipPath",
    // Borders & Shadows
    "border",
    "borderWidth",
    "borderStyle",
    "borderColor",
    "borderTop",
    "borderRight",
    "borderBottom",
    "borderLeft",
    "borderRadius",
    "borderTopLeftRadius",
    "borderTopRightRadius",
    "borderBottomLeftRadius",
    "borderBottomRightRadius",
    "boxShadow",
    "outline",
    "outlineWidth",
    "outlineStyle",
    "outlineColor",
    "outlineOffset",
    // Transforms & Transitions
    "transform",
    "transformOrigin",
    "transformStyle",
    "transition",
    "transitionProperty",
    "transitionDuration",
    "transitionTimingFunction",
    "transitionDelay",
    "animation",
    "animationName",
    "animationDuration",
    "animationTimingFunction",
    "animationDelay",
    "animationIterationCount",
    "animationDirection",
    "animationFillMode",
    "animationPlayState",
    // Visual Effects
    "filter",
    "backdropFilter",
    "mixBlendMode",
    "isolation",
    "objectFit",
    "objectPosition",
    // Lists & Tables
    "listStyle",
    "listStyleType",
    "listStylePosition",
    "listStyleImage",
    "borderCollapse",
    "borderSpacing",
    "captionSide",
    "tableLayout",
    "emptyCells",
    // Text Overflow
    "textOverflow",
    "textIndent",
    "verticalAlign",
    "writingMode",
    "direction",
    "textOrientation",
    // Scroll
    "scrollBehavior",
    "scrollSnapType",
    "scrollSnapAlign",
    "scrollPadding",
    "scrollMargin"
    // CSS Custom Properties (variables):
    //   - Inline --* properties in operation.set are DEFERRED to V2 (not in this allowlist).
    //   - V1 supports global.cssVariables for defining variables.
    //   - Standard properties can reference variables via var(--name).
  ]);
  var ALLOWED_ATTRIBUTES = /* @__PURE__ */ new Set([
    "aria-label",
    "aria-labelledby",
    "aria-describedby",
    "aria-expanded",
    "aria-hidden",
    "aria-live",
    "aria-atomic",
    "aria-controls",
    "aria-current",
    "aria-disabled",
    "aria-selected",
    "role",
    "tabindex",
    "title",
    "lang",
    "dir",
    "data-testid",
    "data-cy",
    "data-component"
  ]);
  var OPERATION_TYPES = Object.freeze({
    STYLE: "style",
    ADD_CLASS: "addClass",
    REMOVE_CLASS: "removeClass",
    SET_ATTR: "setAttr",
    REMOVE_ATTR: "removeAttr"
  });
  var ALLOWED_COLOR_SCHEMES = /* @__PURE__ */ new Set(["light", "dark", "light dark", "auto"]);
  var CSS_VARIABLE_NAME_REGEX = /^--[a-zA-Z0-9_-]+$/;
  function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function decodeCssEscapes(str) {
    return str.replace(/\\([0-9a-fA-F]{1,6})\s?/g, (match, hex) => {
      const codePoint = parseInt(hex, 16);
      if (codePoint > 1114111 || codePoint >= 55296 && codePoint <= 57343) {
        return match;
      }
      return String.fromCodePoint(codePoint);
    }).replace(/\\([^0-9a-fA-F])/g, (match, char) => {
      return char;
    });
  }
  function validateCssValue(prop, value) {
    if (typeof value !== "string") {
      return { valid: false, normalized: "", warning: "CSS value must be a string" };
    }
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return { valid: false, normalized: "", warning: "CSS value cannot be empty" };
    }
    const decodedForCheck = decodeCssEscapes(trimmed);
    const lowerValue = decodedForCheck.toLowerCase();
    if (lowerValue.includes("expression(")) {
      return { valid: false, normalized: "", warning: "CSS expression() is deprecated and unsafe" };
    }
    if (lowerValue.includes("javascript:")) {
      return { valid: false, normalized: "", warning: "javascript: URLs in CSS values are prohibited" };
    }
    if (lowerValue.includes("onload=") || lowerValue.includes("onerror=") || lowerValue.includes("onclick=")) {
      return { valid: false, normalized: "", warning: "Event handlers in CSS values are prohibited" };
    }
    if (trimmed.length > 2e3) {
      return { valid: false, normalized: "", warning: "CSS value exceeds maximum length (2000 chars)" };
    }
    return {
      valid: true,
      normalized: trimmed,
      warning: void 0
    };
  }
  var PLAN_JSON_SCHEMA = {
    type: "object",
    properties: {
      version: { type: "string", const: PLAN_VERSION },
      intent: { type: "string", minLength: 1 },
      global: {
        type: "object",
        properties: {
          colorScheme: { type: "string", enum: ["light", "dark", "light dark", "auto"] },
          cssVariables: {
            type: "object",
            additionalProperties: { type: "string" }
          }
        },
        additionalProperties: false
      },
      operations: {
        type: "array",
        items: {
          type: "object",
          properties: {
            op: { type: "string", enum: Object.values(OPERATION_TYPES) },
            target: { type: "string", pattern: "^e\\d+$" },
            set: { type: "object", minProperties: 1 },
            class: { type: "string", pattern: "^[a-zA-Z][a-zA-Z0-9_-]*$" },
            attrs: {
              anyOf: [
                { type: "object", additionalProperties: { type: "string" } },
                // setAttr: { name: value }
                { type: "array", items: { type: "string" }, minItems: 1 }
                // removeAttr: [name, ...]
              ]
            }
          },
          required: ["op", "target"]
          // Note: per-op property requirements enforced by validatePlan, not JSON Schema
        }
      }
    },
    required: ["version", "intent", "operations"],
    additionalProperties: false
  };

  // Architecture/transform-compiler.js
  function validateClassName(className) {
    if (typeof className !== "string") {
      return { valid: false, normalized: "", warning: "Class name must be a string" };
    }
    const trimmed = className.trim();
    if (trimmed.length === 0) {
      return { valid: false, normalized: "", warning: "Class name cannot be empty" };
    }
    if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(trimmed)) {
      return { valid: false, normalized: "", warning: "Invalid CSS class name format" };
    }
    return { valid: true, normalized: trimmed };
  }
  function validateAttributeName(attrName) {
    if (typeof attrName !== "string") {
      return { valid: false, normalized: "", warning: "Attribute name must be a string" };
    }
    const trimmed = attrName.trim().toLowerCase();
    if (trimmed.length === 0) {
      return { valid: false, normalized: "", warning: "Attribute name cannot be empty" };
    }
    if (!/^[a-z][-_:.a-z0-9]*$/i.test(trimmed)) {
      return { valid: false, normalized: "", warning: "Invalid attribute name format" };
    }
    if (!ALLOWED_ATTRIBUTES.has(trimmed)) {
      return { valid: false, normalized: "", warning: `Attribute "${trimmed}" not in allowlist` };
    }
    return { valid: true, normalized: trimmed };
  }
  function validateAttributeValue(value) {
    if (typeof value !== "string") {
      return { valid: false, normalized: "", warning: "Attribute value must be a string" };
    }
    const trimmed = value.trim();
    if (trimmed.length > 2e3) {
      return { valid: false, normalized: "", warning: "Attribute value exceeds maximum length (2000 chars)" };
    }
    return { valid: true, normalized: trimmed };
  }
  function validateCompileResultStructure(obj) {
    const errors = [];
    if (!obj || typeof obj !== "object") {
      return { valid: false, errors: ["Deserialized result must be an object"] };
    }
    if (typeof obj.success !== "boolean") {
      errors.push('Missing or invalid "success" field (must be boolean)');
    }
    const validOpTypes = new Set(Object.values(OPERATION_TYPES));
    if (!Array.isArray(obj.instructions)) {
      errors.push('Missing or invalid "instructions" field (must be array)');
    } else {
      for (let i = 0; i < obj.instructions.length; i++) {
        const instr = obj.instructions[i];
        if (!isPlainObject(instr)) {
          errors.push(`instructions[${i}]: must be an object`);
          continue;
        }
        if (typeof instr.id !== "string" || instr.id.trim().length === 0) {
          errors.push(`instructions[${i}].id: must be non-empty string`);
        }
        if (typeof instr.type !== "string" || !validOpTypes.has(instr.type)) {
          errors.push(`instructions[${i}].type: unsupported operation type "${String(instr.type)}"`);
        }
        if (typeof instr.targetId !== "string" || !/^e\d+$/.test(instr.targetId)) {
          errors.push(`instructions[${i}].targetId: must be a blueprint ID (e.g., "e12")`);
        }
        if (typeof instr.order !== "number" || !Number.isInteger(instr.order) || instr.order < 0) {
          errors.push(`instructions[${i}].order: must be a non-negative integer`);
        }
        if (typeof instr.sourceIndex !== "number" || !Number.isInteger(instr.sourceIndex) || instr.sourceIndex < 0) {
          errors.push(`instructions[${i}].sourceIndex: must be a non-negative integer`);
        }
        if (!isPlainObject(instr.payload)) {
          errors.push(`instructions[${i}].payload: must be object`);
          continue;
        }
        switch (instr.type) {
          case OPERATION_TYPES.STYLE: {
            const entries = Object.entries(instr.payload);
            if (entries.length === 0) {
              errors.push(`instructions[${i}].payload: style payload must contain at least one property`);
            }
            for (const [prop, value] of entries) {
              if (!ALLOWED_STYLE_PROPERTIES.has(prop)) {
                errors.push(`instructions[${i}].payload.${prop}: disallowed CSS property`);
                continue;
              }
              const valueResult = validateCssValue(prop, value);
              if (!valueResult.valid) {
                errors.push(`instructions[${i}].payload.${prop}: ${valueResult.warning}`);
              }
            }
            break;
          }
          case OPERATION_TYPES.ADD_CLASS:
          case OPERATION_TYPES.REMOVE_CLASS: {
            const classResult = validateClassName(instr.payload.className);
            if (!classResult.valid) {
              errors.push(`instructions[${i}].payload.className: ${classResult.warning}`);
            }
            break;
          }
          case OPERATION_TYPES.SET_ATTR: {
            const nameResult = validateAttributeName(instr.payload.name);
            if (!nameResult.valid) {
              errors.push(`instructions[${i}].payload.name: ${nameResult.warning}`);
            }
            const valueResult = validateAttributeValue(instr.payload.value);
            if (!valueResult.valid) {
              errors.push(`instructions[${i}].payload.value: ${valueResult.warning}`);
            }
            break;
          }
          case OPERATION_TYPES.REMOVE_ATTR: {
            const nameResult = validateAttributeName(instr.payload.name);
            if (!nameResult.valid) {
              errors.push(`instructions[${i}].payload.name: ${nameResult.warning}`);
            }
            break;
          }
        }
      }
    }
    if (!isPlainObject(obj.global)) {
      errors.push('Missing or invalid "global" field (must be object)');
    } else {
      if (obj.global.colorScheme !== void 0 && (typeof obj.global.colorScheme !== "string" || !ALLOWED_COLOR_SCHEMES.has(obj.global.colorScheme))) {
        errors.push("global.colorScheme: invalid value");
      }
      if (obj.global.cssVariables !== void 0) {
        if (!isPlainObject(obj.global.cssVariables)) {
          errors.push("global.cssVariables: must be object");
        } else {
          for (const [key, value] of Object.entries(obj.global.cssVariables)) {
            if (!CSS_VARIABLE_NAME_REGEX.test(key)) {
              errors.push(`global.cssVariables.${key}: invalid custom property name`);
              continue;
            }
            const valueResult = validateCssValue(key, value);
            if (!valueResult.valid) {
              errors.push(`global.cssVariables.${key}: ${valueResult.warning}`);
            }
          }
        }
      }
    }
    if (!Array.isArray(obj.diagnostics)) {
      errors.push('Missing or invalid "diagnostics" field (must be array)');
    } else {
      for (let i = 0; i < obj.diagnostics.length; i++) {
        const diag = obj.diagnostics[i];
        if (!diag || typeof diag !== "object") {
          errors.push(`diagnostics[${i}]: must be an object`);
          continue;
        }
        if (diag.level !== "error" && diag.level !== "warning") {
          errors.push(`diagnostics[${i}].level: must be "error" or "warning"`);
        }
        if (typeof diag.code !== "string") errors.push(`diagnostics[${i}].code: must be string`);
        if (typeof diag.message !== "string") errors.push(`diagnostics[${i}].message: must be string`);
      }
    }
    if (!isPlainObject(obj.blueprintMetadata)) {
      errors.push('Missing or invalid "blueprintMetadata" field (must be object)');
    } else {
      const meta = obj.blueprintMetadata;
      if (meta.version !== null && typeof meta.version !== "string") {
        errors.push("blueprintMetadata.version: must be string or null");
      }
      if (meta.epoch !== null && (typeof meta.epoch !== "number" || !Number.isFinite(meta.epoch))) {
        errors.push("blueprintMetadata.epoch: must be finite number or null");
      }
      if (typeof meta.host !== "string") errors.push("blueprintMetadata.host: must be string");
      if (typeof meta.title !== "string") errors.push("blueprintMetadata.title: must be string");
      if (meta.viewport !== null && (!Array.isArray(meta.viewport) || meta.viewport.length !== 2 || !meta.viewport.every((n) => typeof n === "number" && Number.isFinite(n)))) {
        errors.push("blueprintMetadata.viewport: must be [number, number] or null");
      }
      if (meta.colorScheme !== null && typeof meta.colorScheme !== "string") {
        errors.push("blueprintMetadata.colorScheme: must be string or null");
      }
      if (meta.root !== null && typeof meta.root !== "string") {
        errors.push("blueprintMetadata.root: must be string or null");
      }
      if (typeof meta.elementCount !== "number" || !Number.isFinite(meta.elementCount)) {
        errors.push("blueprintMetadata.elementCount: must be finite number");
      }
    }
    return { valid: errors.length === 0, errors };
  }

  // Architecture/safety.js
  var SKIP_TAGS = /* @__PURE__ */ new Set([
    "script",
    "style",
    "noscript",
    "template",
    "link",
    "meta",
    "base",
    "title",
    "head"
  ]);
  var OPAQUE_TAGS = /* @__PURE__ */ new Set([
    "svg",
    "canvas",
    "video",
    "audio",
    "object",
    "embed",
    "select",
    "datalist",
    "math"
  ]);
  var FORM_CONTROLS = /* @__PURE__ */ new Set(["input", "textarea", "select"]);
  var SENSITIVE_AUTOCOMPLETE = /^(cc-|one-time-code$|current-password$|new-password$)/;
  function hasSensitiveAutocomplete(el) {
    const tokens = (el.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/);
    return tokens.some((token) => SENSITIVE_AUTOCOMPLETE.test(token));
  }
  var skip = () => ({ action: "skip", descend: false, protect: null });
  var keep = (descend, protect) => ({ action: "keep", descend, protect });
  function classifyElement(el) {
    const tag = el.localName;
    if (SKIP_TAGS.has(tag)) return skip();
    if (tag === "input" && el.type === "hidden") return skip();
    if (tag === "iframe" || tag === "frame") return keep(false, "frame");
    if (el.isContentEditable) return keep(false, "editable");
    if (FORM_CONTROLS.has(tag) && (el.type === "password" || hasSensitiveAutocomplete(el))) {
      return keep(false, "sensitive");
    }
    if (OPAQUE_TAGS.has(tag)) return keep(false, null);
    return keep(true, null);
  }

  // Architecture/transform-engine.js
  var ROOT_TARGET_KEY = "__root__";
  var IMPORTANT_PATTERN = /!\s*important\b/i;
  var VALID_SAFETY_ACTIONS = /* @__PURE__ */ new Set(["skip", "keep"]);
  var VALID_SAFETY_PROTECTS = /* @__PURE__ */ new Set(["frame", "editable", "sensitive"]);
  function isValidSafetyDecision(decision) {
    if (!isPlainObject(decision)) return false;
    if (!Object.prototype.hasOwnProperty.call(decision, "action") || !VALID_SAFETY_ACTIONS.has(decision.action)) {
      return false;
    }
    if (!Object.prototype.hasOwnProperty.call(decision, "descend") || typeof decision.descend !== "boolean") {
      return false;
    }
    if (!Object.prototype.hasOwnProperty.call(decision, "protect")) {
      return false;
    }
    if (decision.protect !== null && !VALID_SAFETY_PROTECTS.has(decision.protect)) {
      return false;
    }
    return true;
  }
  function camelToKebab(prop) {
    const converted = prop.replace(/[A-Z]/g, (ch) => "-" + ch.toLowerCase());
    if (prop.startsWith("webkit") || prop.startsWith("moz") || prop.startsWith("ms")) {
      return "-" + converted;
    }
    return converted;
  }
  function containsImportant(value) {
    if (typeof value !== "string") return false;
    return IMPORTANT_PATTERN.test(decodeCssEscapes(value));
  }
  function isValidRegistry(registry) {
    return typeof registry === "object" && registry !== null && typeof registry.resolve === "function" && Number.isInteger(registry.epoch);
  }
  function isValidStyleElement(el) {
    return typeof el === "object" && el !== null && typeof el.hasAttribute === "function" && typeof el.getAttribute === "function" && typeof el.setAttribute === "function" && typeof el.removeAttribute === "function" && typeof el.style === "object" && el.style !== null && typeof el.style.getPropertyValue === "function" && typeof el.style.getPropertyPriority === "function" && typeof el.style.setProperty === "function" && typeof el.style.removeProperty === "function";
  }
  function readStyleSnapshot(el) {
    const existed = el.hasAttribute("style");
    const value = existed ? el.getAttribute("style") : null;
    const cssText = typeof el.style?.cssText === "string" ? el.style.cssText : "";
    return { existed, value, cssText };
  }
  function styleSnapshotsEqual(a, b) {
    return a.existed === b.existed && a.value === b.value && a.cssText === b.cssText;
  }
  function preflightFailure(code, message, details = void 0, epoch = null) {
    const error = details !== void 0 ? { code, message, details } : { code, message };
    return {
      success: false,
      phase: "preflight",
      status: "failed",
      epoch,
      appliedCount: 0,
      noopCount: 0,
      failedCount: 0,
      globalResults: [],
      results: [],
      error,
      undoRecord: null
    };
  }
  function sortInstructions(instructions) {
    return [...instructions].sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      if (a.sourceIndex !== b.sourceIndex) return a.sourceIndex - b.sourceIndex;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  }
  function applyTransformation(compileResult, context = {}) {
    if (!isPlainObject(compileResult)) {
      return preflightFailure("INVALID_COMPILE_RESULT", "CompileResult must be a plain object");
    }
    const structureCheck = validateCompileResultStructure(compileResult);
    if (!structureCheck.valid) {
      return preflightFailure(
        "INVALID_COMPILE_RESULT",
        `CompileResult validation failed: ${structureCheck.errors.join("; ")}`,
        { errors: structureCheck.errors }
      );
    }
    if (compileResult.success !== true) {
      return preflightFailure(
        "COMPILATION_NOT_SUCCESSFUL",
        "Refusing to execute a CompileResult with success !== true"
      );
    }
    const errorDiagnostics = compileResult.diagnostics.filter((d) => d.level === "error");
    if (errorDiagnostics.length > 0) {
      return preflightFailure(
        "COMPILE_ERRORS_PRESENT",
        `Refusing to execute a CompileResult containing ${errorDiagnostics.length} error diagnostic(s)`,
        { errorCodes: errorDiagnostics.map((d) => d.code) }
      );
    }
    const { registry, expectedEpoch, expectedHost, rootElement } = isPlainObject(context) ? context : {};
    if (!isValidRegistry(registry)) {
      return preflightFailure(
        "MISSING_REGISTRY",
        "A valid Inspector registry with resolve() and integer epoch is required"
      );
    }
    if (!Number.isInteger(expectedEpoch)) {
      return preflightFailure(
        "INVALID_EXPECTED_EPOCH",
        "expectedEpoch must be an integer"
      );
    }
    const compiledEpoch = compileResult.blueprintMetadata.epoch;
    if (!Number.isInteger(compiledEpoch)) {
      return preflightFailure(
        "MISSING_BLUEPRINT_EPOCH",
        "CompileResult blueprintMetadata.epoch must be an integer"
      );
    }
    if (registry.epoch !== expectedEpoch || compiledEpoch !== expectedEpoch) {
      return preflightFailure(
        "STALE_INSPECTION",
        `Inspection epoch mismatch (expected ${expectedEpoch}, registry ${registry.epoch}, compiled ${compiledEpoch})`,
        { expectedEpoch, registryEpoch: registry.epoch, compiledEpoch },
        expectedEpoch
      );
    }
    if (expectedHost !== void 0) {
      if (typeof expectedHost !== "string") {
        return preflightFailure("INVALID_EXPECTED_HOST", "expectedHost must be a string when provided", void 0, expectedEpoch);
      }
      if (compileResult.blueprintMetadata.host !== expectedHost) {
        return preflightFailure(
          "HOST_MISMATCH",
          `Hostname mismatch (expected "${expectedHost}", compiled "${compileResult.blueprintMetadata.host}")`,
          { expectedHost, compiledHost: compileResult.blueprintMetadata.host },
          expectedEpoch
        );
      }
    }
    const globalPlan = compileResult.global;
    const hasColorScheme = globalPlan.colorScheme !== void 0;
    const cssVarEntries = isPlainObject(globalPlan.cssVariables) ? Object.entries(globalPlan.cssVariables) : [];
    const hasGlobalChanges = hasColorScheme || cssVarEntries.length > 0;
    if (hasGlobalChanges) {
      if (!isValidStyleElement(rootElement)) {
        return preflightFailure(
          "INVALID_ROOT_ELEMENT",
          "A valid rootElement with style and attribute APIs is required for global transformations",
          void 0,
          expectedEpoch
        );
      }
      if (rootElement.isConnected === false) {
        return preflightFailure(
          "ROOT_DISCONNECTED",
          "rootElement is disconnected from the document",
          void 0,
          expectedEpoch
        );
      }
    }
    const entryByElement = /* @__PURE__ */ new Map();
    let anyMutated = false;
    const getOrCreateEntry = (el, targetId) => {
      let entry = entryByElement.get(el);
      if (!entry) {
        entry = {
          targetId,
          ref: new WeakRef(el),
          style: null,
          // { original, expected }
          classes: /* @__PURE__ */ new Map(),
          // className -> boolean (original presence)
          attrs: /* @__PURE__ */ new Map()
          // attrName -> { existed, value }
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
          expected: null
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
    if (hasColorScheme) {
      const requested = globalPlan.colorScheme;
      let colorSchemeEntry = null;
      let colorSchemeMutated = false;
      try {
        const currentVal = rootElement.style.getPropertyValue("color-scheme");
        const currentPri = rootElement.style.getPropertyPriority("color-scheme");
        if (requested === "auto") {
          if (currentVal === "" && currentPri === "") {
            noopCount++;
            globalResults.push({ kind: "colorScheme", name: "color-scheme", status: "noop", changed: false });
          } else {
            colorSchemeEntry = ensureStyleOriginalCaptured(rootElement, ROOT_TARGET_KEY);
            rootElement.style.removeProperty("color-scheme");
            colorSchemeMutated = true;
            recordStyleAfterMutation(colorSchemeEntry, rootElement);
            appliedCount++;
            globalResults.push({ kind: "colorScheme", name: "color-scheme", status: "applied", changed: true });
          }
        } else if (currentVal === requested && currentPri === "") {
          noopCount++;
          globalResults.push({ kind: "colorScheme", name: "color-scheme", status: "noop", changed: false });
        } else {
          colorSchemeEntry = ensureStyleOriginalCaptured(rootElement, ROOT_TARGET_KEY);
          rootElement.style.setProperty("color-scheme", requested);
          colorSchemeMutated = true;
          recordStyleAfterMutation(colorSchemeEntry, rootElement);
          appliedCount++;
          globalResults.push({ kind: "colorScheme", name: "color-scheme", status: "applied", changed: true });
        }
      } catch (err) {
        if (colorSchemeMutated) {
          anyMutated = true;
          try {
            colorSchemeEntry.style.expected = readStyleSnapshot(rootElement);
          } catch (_) {
          }
        } else {
          cleanupUnusedStyleEntry(rootElement, colorSchemeEntry);
        }
        failedCount++;
        globalResults.push({
          kind: "colorScheme",
          name: "color-scheme",
          status: "failed",
          changed: colorSchemeMutated,
          error: { code: "DOM_MUTATION_ERROR", message: err instanceof Error ? err.message : String(err) }
        });
      }
    }
    for (const [varName, varValue] of cssVarEntries) {
      if (containsImportant(varValue)) {
        failedCount++;
        globalResults.push({
          kind: "cssVariable",
          name: varName,
          status: "failed",
          changed: false,
          error: { code: "INVALID_STYLE_PRIORITY", message: `Global CSS variable "${varName}" must not contain !important` }
        });
        continue;
      }
      let varEntry = null;
      let varMutated = false;
      try {
        const currentVal = rootElement.style.getPropertyValue(varName);
        const currentPri = rootElement.style.getPropertyPriority(varName);
        if (currentVal === varValue && currentPri === "") {
          noopCount++;
          globalResults.push({ kind: "cssVariable", name: varName, status: "noop", changed: false });
        } else {
          varEntry = ensureStyleOriginalCaptured(rootElement, ROOT_TARGET_KEY);
          rootElement.style.setProperty(varName, varValue);
          varMutated = true;
          recordStyleAfterMutation(varEntry, rootElement);
          appliedCount++;
          globalResults.push({ kind: "cssVariable", name: varName, status: "applied", changed: true });
        }
      } catch (err) {
        if (varMutated) {
          anyMutated = true;
          try {
            varEntry.style.expected = readStyleSnapshot(rootElement);
          } catch (_) {
          }
        } else {
          cleanupUnusedStyleEntry(rootElement, varEntry);
        }
        failedCount++;
        globalResults.push({
          kind: "cssVariable",
          name: varName,
          status: "failed",
          changed: varMutated,
          error: { code: "DOM_MUTATION_ERROR", message: err instanceof Error ? err.message : String(err) }
        });
      }
    }
    const sortedInstructions = sortInstructions(compileResult.instructions);
    for (const instr of sortedInstructions) {
      const baseResult = {
        instructionId: instr.id,
        sourceIndex: instr.sourceIndex,
        type: instr.type,
        targetId: instr.targetId
      };
      let el;
      try {
        el = registry.resolve(instr.targetId);
      } catch (err) {
        failedCount++;
        results.push({
          ...baseResult,
          status: "failed",
          changed: false,
          error: {
            code: "TARGET_RESOLUTION_ERROR",
            message: err instanceof Error ? err.message : String(err)
          }
        });
        continue;
      }
      if (!el) {
        failedCount++;
        results.push({
          ...baseResult,
          status: "failed",
          changed: false,
          error: { code: "TARGET_NOT_FOUND", message: `Target "${instr.targetId}" could not be resolved from registry` }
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
          status: "failed",
          changed: false,
          error: {
            code: "TARGET_RESOLUTION_ERROR",
            message: err instanceof Error ? err.message : String(err)
          }
        });
        continue;
      }
      if (isConnected === false) {
        failedCount++;
        results.push({
          ...baseResult,
          status: "failed",
          changed: false,
          error: { code: "TARGET_DISCONNECTED", message: `Target "${instr.targetId}" is disconnected from the document` }
        });
        continue;
      }
      let safety;
      try {
        safety = classifyElement(el);
      } catch (err) {
        failedCount++;
        results.push({
          ...baseResult,
          status: "failed",
          changed: false,
          error: {
            code: "PROTECTION_CHECK_ERROR",
            message: err instanceof Error ? err.message : String(err)
          }
        });
        continue;
      }
      if (!isValidSafetyDecision(safety)) {
        failedCount++;
        results.push({
          ...baseResult,
          status: "failed",
          changed: false,
          error: {
            code: "PROTECTION_CHECK_ERROR",
            message: `Protection check returned an invalid result for target "${instr.targetId}"`
          }
        });
        continue;
      }
      if (safety.action === "skip") {
        failedCount++;
        results.push({
          ...baseResult,
          status: "failed",
          changed: false,
          error: {
            code: "SKIPPED_TARGET",
            message: `Target "${instr.targetId}" is marked skip by safety policy and cannot be modified`
          }
        });
        continue;
      }
      if (safety.protect !== null) {
        failedCount++;
        results.push({
          ...baseResult,
          status: "failed",
          changed: false,
          error: {
            code: "PROTECTED_TARGET",
            message: `Target "${instr.targetId}" is protected (${safety.protect}) and cannot be modified`
          }
        });
        continue;
      }
      try {
        switch (instr.type) {
          case OPERATION_TYPES.STYLE: {
            const styleEntries = Object.entries(instr.payload);
            const importantProp = styleEntries.find(([, val]) => containsImportant(val));
            if (importantProp) {
              failedCount++;
              results.push({
                ...baseResult,
                status: "failed",
                changed: false,
                error: {
                  code: "INVALID_STYLE_PRIORITY",
                  message: `Style property "${importantProp[0]}" must not contain !important`
                }
              });
              break;
            }
            const toApply = [];
            for (const [prop, value] of styleEntries) {
              const kebab = camelToKebab(prop);
              const currentVal = el.style.getPropertyValue(kebab);
              const currentPri = el.style.getPropertyPriority(kebab);
              if (currentVal !== value || currentPri !== "") {
                toApply.push([kebab, value]);
              }
            }
            if (toApply.length === 0) {
              noopCount++;
              results.push({ ...baseResult, status: "noop", changed: false });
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
                }
              } else {
                cleanupUnusedStyleEntry(el, entry);
              }
              failedCount++;
              results.push({
                ...baseResult,
                status: "failed",
                changed: mutatedThisInstruction,
                error: {
                  code: "DOM_MUTATION_ERROR",
                  message: err instanceof Error ? err.message : String(err)
                }
              });
              break;
            }
            appliedCount++;
            results.push({ ...baseResult, status: "applied", changed: true });
            break;
          }
          case OPERATION_TYPES.ADD_CLASS: {
            const { className } = instr.payload;
            if (el.classList.contains(className)) {
              noopCount++;
              results.push({ ...baseResult, status: "noop", changed: false });
              break;
            }
            const entry = getOrCreateEntry(el, instr.targetId);
            if (!entry.classes.has(className)) {
              entry.classes.set(className, false);
            }
            el.classList.add(className);
            anyMutated = true;
            appliedCount++;
            results.push({ ...baseResult, status: "applied", changed: true });
            break;
          }
          case OPERATION_TYPES.REMOVE_CLASS: {
            const { className } = instr.payload;
            if (!el.classList.contains(className)) {
              noopCount++;
              results.push({ ...baseResult, status: "noop", changed: false });
              break;
            }
            const entry = getOrCreateEntry(el, instr.targetId);
            if (!entry.classes.has(className)) {
              entry.classes.set(className, true);
            }
            el.classList.remove(className);
            anyMutated = true;
            appliedCount++;
            results.push({ ...baseResult, status: "applied", changed: true });
            break;
          }
          case OPERATION_TYPES.SET_ATTR: {
            const { name, value } = instr.payload;
            const existed = el.hasAttribute(name);
            const currentValue = existed ? el.getAttribute(name) : null;
            if (existed && currentValue === value) {
              noopCount++;
              results.push({ ...baseResult, status: "noop", changed: false });
              break;
            }
            const entry = getOrCreateEntry(el, instr.targetId);
            if (!entry.attrs.has(name)) {
              entry.attrs.set(name, { existed, value: currentValue });
            }
            el.setAttribute(name, value);
            anyMutated = true;
            appliedCount++;
            results.push({ ...baseResult, status: "applied", changed: true });
            break;
          }
          case OPERATION_TYPES.REMOVE_ATTR: {
            const { name } = instr.payload;
            if (!el.hasAttribute(name)) {
              noopCount++;
              results.push({ ...baseResult, status: "noop", changed: false });
              break;
            }
            const entry = getOrCreateEntry(el, instr.targetId);
            if (!entry.attrs.has(name)) {
              entry.attrs.set(name, { existed: true, value: el.getAttribute(name) });
            }
            el.removeAttribute(name);
            anyMutated = true;
            appliedCount++;
            results.push({ ...baseResult, status: "applied", changed: true });
            break;
          }
          default: {
            failedCount++;
            results.push({
              ...baseResult,
              status: "failed",
              changed: false,
              error: { code: "UNSUPPORTED_OPERATION", message: `Unsupported operation type "${instr.type}"` }
            });
          }
        }
      } catch (err) {
        failedCount++;
        results.push({
          ...baseResult,
          status: "failed",
          changed: false,
          error: { code: "DOM_MUTATION_ERROR", message: err instanceof Error ? err.message : String(err) }
        });
      }
    }
    const undoRecord = anyMutated ? {
      epoch: expectedEpoch,
      createdAt: Date.now(),
      elements: [...entryByElement.values()].map((entry) => ({
        targetId: entry.targetId,
        ref: entry.ref,
        style: entry.style,
        classes: entry.classes,
        attrs: entry.attrs
      }))
    } : null;
    entryByElement.clear();
    let status;
    if (failedCount === 0) {
      status = anyMutated ? "applied" : "noop";
    } else {
      status = anyMutated ? "partial" : "failed";
    }
    return {
      success: failedCount === 0,
      phase: "execution",
      status,
      epoch: expectedEpoch,
      appliedCount,
      noopCount,
      failedCount,
      globalResults,
      results,
      undoRecord
    };
  }
  function undoTransformation(undoRecord) {
    if (!isPlainObject(undoRecord) || !Number.isInteger(undoRecord.epoch) || !Array.isArray(undoRecord.elements)) {
      return {
        success: false,
        status: "failed",
        epoch: null,
        restoredCount: 0,
        conflictCount: 0,
        failedCount: 1,
        results: [
          {
            targetId: "",
            category: "record",
            status: "failed",
            error: { code: "INVALID_UNDO_RECORD", message: "UndoRecord is invalid or missing required fields" }
          }
        ]
      };
    }
    let restoredCount = 0;
    let conflictCount = 0;
    let failedCount = 0;
    const results = [];
    for (const entry of undoRecord.elements) {
      const targetId = typeof entry?.targetId === "string" ? entry.targetId : "";
      const el = entry?.ref && typeof entry.ref.deref === "function" ? entry.ref.deref() : null;
      if (!el) {
        failedCount++;
        results.push({
          targetId,
          category: "element",
          status: "failed",
          error: { code: "TARGET_GC", message: `Element "${targetId}" is no longer available in memory` }
        });
        continue;
      }
      if (el.isConnected === false) {
        failedCount++;
        results.push({
          targetId,
          category: "element",
          status: "failed",
          error: { code: "TARGET_DISCONNECTED", message: `Element "${targetId}" is disconnected from the document` }
        });
        continue;
      }
      if (entry.style) {
        try {
          const current = readStyleSnapshot(el);
          if (!entry.style.expected || !styleSnapshotsEqual(current, entry.style.expected)) {
            conflictCount++;
            results.push({
              targetId,
              category: "style",
              status: "conflict",
              error: {
                code: "UNDO_STYLE_CONFLICT",
                message: `Inline style on "${targetId}" was modified externally after transformation`
              }
            });
          } else {
            if (entry.style.original.existed) {
              el.setAttribute("style", entry.style.original.value ?? "");
            } else {
              el.removeAttribute("style");
            }
            restoredCount++;
            results.push({ targetId, category: "style", status: "restored" });
          }
        } catch (err) {
          failedCount++;
          results.push({
            targetId,
            category: "style",
            status: "failed",
            error: { code: "DOM_RESTORE_ERROR", message: err instanceof Error ? err.message : String(err) }
          });
        }
      }
      if (entry.classes instanceof Map) {
        for (const [className, wasPresent] of entry.classes.entries()) {
          try {
            if (wasPresent) {
              if (!el.classList.contains(className)) el.classList.add(className);
            } else if (el.classList.contains(className)) {
              el.classList.remove(className);
            }
            restoredCount++;
            results.push({ targetId, category: "class", name: className, status: "restored" });
          } catch (err) {
            failedCount++;
            results.push({
              targetId,
              category: "class",
              name: className,
              status: "failed",
              error: { code: "DOM_RESTORE_ERROR", message: err instanceof Error ? err.message : String(err) }
            });
          }
        }
      }
      if (entry.attrs instanceof Map) {
        for (const [attrName, prev] of entry.attrs.entries()) {
          try {
            if (prev.existed) {
              el.setAttribute(attrName, prev.value ?? "");
            } else {
              el.removeAttribute(attrName);
            }
            restoredCount++;
            results.push({ targetId, category: "attr", name: attrName, status: "restored" });
          } catch (err) {
            failedCount++;
            results.push({
              targetId,
              category: "attr",
              name: attrName,
              status: "failed",
              error: { code: "DOM_RESTORE_ERROR", message: err instanceof Error ? err.message : String(err) }
            });
          }
        }
      }
    }
    let status;
    if (failedCount === 0 && conflictCount === 0) {
      status = restoredCount > 0 ? "restored" : "noop";
    } else if (restoredCount > 0) {
      status = "partial";
    } else if (conflictCount > 0 && failedCount === 0) {
      status = "conflict";
    } else {
      status = "failed";
    }
    return {
      success: failedCount === 0 && conflictCount === 0,
      status,
      epoch: undoRecord.epoch,
      restoredCount,
      conflictCount,
      failedCount,
      results
    };
  }
  return __toCommonJS(transform_engine_exports);
})();
