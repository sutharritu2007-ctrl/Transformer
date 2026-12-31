if (!globalThis.TransformerStructuralEngine) {
var TransformerStructuralEngine = (() => {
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

  // Architecture/structural-engine.js
  var structural_engine_exports = {};
  __export(structural_engine_exports, {
    STRUCTURAL_TRANSACTION_ADAPTER: () => STRUCTURAL_TRANSACTION_ADAPTER,
    STRUCTURAL_UNDO_SCHEMA_VERSION: () => STRUCTURAL_UNDO_SCHEMA_VERSION,
    SUPPORTED_STRUCTURAL_OPS_V2_1_1: () => SUPPORTED_STRUCTURAL_OPS_V2_1_1,
    SUPPORTED_STRUCTURAL_OPS_V2_1_2: () => SUPPORTED_STRUCTURAL_OPS_V2_1_2,
    applyStructuralPlan: () => applyStructuralPlan,
    hasOwnedDescendant: () => hasOwnedDescendant,
    isOwnedContainer: () => isOwnedContainer,
    undoStructuralTransformation: () => undoStructuralTransformation
  });

  // Architecture/css-value-utils.js
  function isHexDigit(ch) {
    const code = ch.charCodeAt(0);
    return code >= 48 && code <= 57 || // 0-9
    code >= 65 && code <= 70 || // A-F
    code >= 97 && code <= 102;
  }
  function isCssEscapeWhitespace(ch) {
    return ch === " " || ch === "	" || ch === "\n" || ch === "\r" || ch === "\f";
  }
  function decodeCssEscapes(input) {
    if (typeof input !== "string") return "";
    let result = "";
    let i = 0;
    while (i < input.length) {
      const ch = input[i];
      if (ch !== "\\") {
        result += ch;
        i++;
        continue;
      }
      if (i + 1 >= input.length) {
        result += "\\";
        break;
      }
      const next = input[i + 1];
      if (next === "\r") {
        i += input[i + 2] === "\n" ? 3 : 2;
        continue;
      }
      if (next === "\n" || next === "\f") {
        i += 2;
        continue;
      }
      if (isHexDigit(next)) {
        let j = i + 1;
        let hexCount = 0;
        while (j < input.length && hexCount < 6 && isHexDigit(input[j])) {
          j++;
          hexCount++;
        }
        const hex = input.slice(i + 1, j);
        if (j < input.length && isCssEscapeWhitespace(input[j])) {
          if (input[j] === "\r" && input[j + 1] === "\n") {
            j += 2;
          } else {
            j += 1;
          }
        }
        const codePoint = parseInt(hex, 16);
        if (codePoint === 0 || !Number.isFinite(codePoint) || codePoint > 1114111 || codePoint >= 55296 && codePoint <= 57343) {
          result += "\uFFFD";
        } else {
          result += String.fromCodePoint(codePoint);
        }
        i = j;
        continue;
      }
      result += next;
      i += 2;
    }
    return result;
  }
  function stripCssComments(input) {
    if (typeof input !== "string") return "";
    let result = "";
    let i = 0;
    while (i < input.length) {
      const ch = input[i];
      if (ch === "\\") {
        result += ch;
        if (i + 1 < input.length) {
          result += input[i + 1];
          i += 2;
        } else {
          i += 1;
        }
        continue;
      }
      if (ch === "/" && input[i + 1] === "*") {
        const endIdx = input.indexOf("*/", i + 2);
        if (endIdx === -1) break;
        i = endIdx + 2;
        continue;
      }
      result += ch;
      i++;
    }
    return result;
  }
  function cleanCssValuePreserveCase(value) {
    if (typeof value !== "string") return "";
    const withoutComments = stripCssComments(value);
    const decoded = decodeCssEscapes(withoutComments);
    return decoded.replace(/\s+/g, " ").trim();
  }
  function normalizeCssValue(value) {
    return cleanCssValuePreserveCase(value).toLowerCase();
  }
  function normalizeCssPropertyName(prop) {
    if (typeof prop !== "string") return "";
    const trimmed = prop.trim();
    if (!trimmed) return "";
    if (trimmed.startsWith("--")) return trimmed;
    if (!trimmed.includes("-")) return trimmed;
    const withoutLeadingDash = trimmed.startsWith("-") ? trimmed.slice(1) : trimmed;
    return withoutLeadingDash.toLowerCase().replace(/-([a-z0-9])/g, (_, ch) => ch.toUpperCase());
  }

  // Architecture/dom-content-model.js
  var HAS_OWN = Object.prototype.hasOwnProperty;
  var ALLOWED_CONTAINER_TAGS = Object.freeze([
    "div",
    "section",
    "article",
    "aside"
  ]);
  var ALLOWED_CONTAINER_TAG_SET = new Set(ALLOWED_CONTAINER_TAGS);
  var ALLOWED_CONTAINER_ROLES = Object.freeze([
    "region",
    "group"
  ]);
  var ALLOWED_CONTAINER_ROLE_SET = new Set(ALLOWED_CONTAINER_ROLES);
  var DISALLOWED_GROUP_PARENT_TAGS = Object.freeze([
    // Table structures
    "table",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "colgroup",
    // List & definition structures
    "ul",
    "ol",
    "menu",
    "dl",
    // Interactive selection / form widget internals
    "select",
    "optgroup",
    "datalist",
    "option",
    // Opaque / media / embedded / scripting / metadata
    "svg",
    "math",
    "canvas",
    "video",
    "audio",
    "picture",
    "object",
    "embed",
    "iframe",
    "frame",
    "map",
    "script",
    "style",
    "noscript",
    "template",
    "head",
    "meta",
    "link",
    "base",
    "title",
    "textarea",
    // Phrasing-only & heading/interactive contexts where block wrappers are invalid HTML5
    "p",
    "span",
    "a",
    "button",
    "label",
    "summary",
    "legend",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "em",
    "strong",
    "small",
    "s",
    "cite",
    "q",
    "dfn",
    "abbr",
    "ruby",
    "rt",
    "rp",
    "data",
    "time",
    "code",
    "var",
    "samp",
    "kbd",
    "sub",
    "sup",
    "i",
    "b",
    "u",
    "mark",
    "bdi",
    "bdo",
    "br",
    "wbr",
    "pre"
  ]);
  var DISALLOWED_GROUP_PARENT_TAG_SET = new Set(DISALLOWED_GROUP_PARENT_TAGS);
  var DISALLOWED_GROUP_PARENT_ROLES = Object.freeze([
    "list",
    "menu",
    "menubar",
    "tablist",
    "grid",
    "treegrid",
    "tree",
    "feed",
    "radiogroup",
    "table",
    "rowgroup",
    "row",
    "listbox",
    "combobox"
  ]);
  var DISALLOWED_GROUP_PARENT_ROLE_SET = new Set(DISALLOWED_GROUP_PARENT_ROLES);
  var DISALLOWED_GROUP_CHILD_TAGS = Object.freeze([
    // Structural dependents bound to specialized parents
    "li",
    "dt",
    "dd",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "th",
    "td",
    "caption",
    "col",
    "colgroup",
    "option",
    "optgroup",
    "legend",
    "summary",
    "figcaption",
    "source",
    "track",
    "param",
    "area",
    // Protected / opaque / stateful / non-layout elements
    "iframe",
    "frame",
    "object",
    "embed",
    "canvas",
    "video",
    "audio",
    "svg",
    "math",
    "select",
    "datalist",
    "script",
    "style",
    "noscript",
    "template"
  ]);
  var DISALLOWED_GROUP_CHILD_TAG_SET = new Set(DISALLOWED_GROUP_CHILD_TAGS);
  var DISALLOWED_GROUP_CHILD_ROLES = Object.freeze([
    "listitem",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "tab",
    "option",
    "gridcell",
    "cell",
    "row",
    "rowheader",
    "columnheader",
    "rowgroup",
    "treeitem"
  ]);
  var DISALLOWED_GROUP_CHILD_ROLE_SET = new Set(DISALLOWED_GROUP_CHILD_ROLES);
  var LIVE_CHECK_PARENT_TAGS = /* @__PURE__ */ new Set(["form", "fieldset", "details", "figure"]);
  var TAG_NAME_REGEX = /^[a-z][a-z0-9-]*$/;
  function isStrictPlainObject(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function normalizeTag(tag) {
    if (typeof tag !== "string") return null;
    const trimmed = tag.trim().toLowerCase();
    if (!trimmed || !TAG_NAME_REGEX.test(trimmed)) return null;
    return trimmed;
  }
  function normalizeOptionalRole(role) {
    if (role === void 0 || role === null || role === "") return { valid: true, roles: [] };
    if (typeof role !== "string") return { valid: false, roles: [] };
    const trimmed = role.trim();
    if (!trimmed) return { valid: true, roles: [] };
    const tokens = trimmed.split(/\s+/).map((t) => t.toLowerCase());
    for (const token of tokens) {
      if (!/^[a-z][a-z0-9-]*$/.test(token)) {
        return { valid: false, roles: [] };
      }
    }
    return { valid: true, roles: tokens };
  }
  function diag(level, code, message, details = void 0) {
    return details !== void 0 ? { level, code, message, details } : { level, code, message };
  }
  function validateContainerTag(tag) {
    const normalized = normalizeTag(tag);
    if (!normalized) {
      return { valid: false, normalized: null, error: "Container tag must be a valid lowercase HTML tag name" };
    }
    if (!ALLOWED_CONTAINER_TAG_SET.has(normalized)) {
      return {
        valid: false,
        normalized,
        error: `Disallowed container tag "${normalized}". Allowed: ${ALLOWED_CONTAINER_TAGS.join(", ")}`
      };
    }
    return { valid: true, normalized };
  }
  function validateContainerRole(role) {
    if (role === void 0) return { valid: true, normalized: null };
    if (typeof role !== "string" || role.length === 0) {
      return { valid: false, normalized: null, error: "Container role must be a non-empty string when provided" };
    }
    if (!ALLOWED_CONTAINER_ROLE_SET.has(role)) {
      return {
        valid: false,
        normalized: role,
        error: `Disallowed container role "${role}". Allowed: ${ALLOWED_CONTAINER_ROLES.join(", ")}`
      };
    }
    return { valid: true, normalized: role };
  }
  function validateContainerInsertion(input) {
    const errors = [];
    const warnings = [];
    let requiresLivePreflight = false;
    let isPlain;
    try {
      isPlain = isStrictPlainObject(input);
    } catch (err) {
      return {
        valid: false,
        errors: [diag("error", "INVALID_CONTENT_MODEL_INPUT", `Failed to inspect content-model input: ${err instanceof Error ? err.message : String(err)}`)],
        warnings,
        requiresLivePreflight: true
      };
    }
    if (!isPlain) {
      return {
        valid: false,
        errors: [diag("error", "INVALID_CONTENT_MODEL_INPUT", "Content-model input must be a plain object")],
        warnings,
        requiresLivePreflight: true
      };
    }
    let rawParentTag;
    let rawContainerTag;
    let rawContainerRole;
    let rawParentRole;
    try {
      rawParentTag = HAS_OWN.call(input, "parentTag") ? input.parentTag : void 0;
      rawContainerTag = HAS_OWN.call(input, "containerTag") ? input.containerTag : void 0;
      rawContainerRole = HAS_OWN.call(input, "containerRole") ? input.containerRole : void 0;
      rawParentRole = HAS_OWN.call(input, "parentRole") ? input.parentRole : null;
    } catch (err) {
      return {
        valid: false,
        errors: [diag("error", "INVALID_CONTENT_MODEL_INPUT", `Failed to read content-model input: ${err instanceof Error ? err.message : String(err)}`)],
        warnings,
        requiresLivePreflight: true
      };
    }
    const parentTag = normalizeTag(rawParentTag);
    if (!parentTag) {
      errors.push(diag("error", "UNKNOWN_PARENT_TAG", "Parent tag is missing or malformed; failing closed"));
      return { valid: false, errors, warnings, requiresLivePreflight: true };
    }
    const tagCheck = validateContainerTag(rawContainerTag);
    if (!tagCheck.valid) {
      errors.push(diag("error", "DISALLOWED_CONTAINER_TAG", tagCheck.error, { containerTag: rawContainerTag }));
    }
    const containerRoleCheck = validateContainerRole(rawContainerRole);
    if (!containerRoleCheck.valid) {
      errors.push(diag("error", "DISALLOWED_CONTAINER_ROLE", containerRoleCheck.error));
    }
    const parentRoleCheck = normalizeOptionalRole(rawParentRole);
    if (!parentRoleCheck.valid) {
      errors.push(diag("error", "INVALID_PARENT_ROLE", "Parent role is malformed; failing closed"));
    }
    if (DISALLOWED_GROUP_PARENT_TAG_SET.has(parentTag)) {
      errors.push(
        diag(
          "error",
          "INVALID_PARENT_CONTENT_MODEL",
          `Cannot insert a container inside <${parentTag}> without violating HTML content-model or layout semantics`,
          { parentTag, containerTag: tagCheck.normalized }
        )
      );
    }
    if (parentRoleCheck.valid) {
      for (const token of parentRoleCheck.roles) {
        if (DISALLOWED_GROUP_PARENT_ROLE_SET.has(token)) {
          errors.push(
            diag(
              "error",
              "INVALID_PARENT_ARIA_ROLE",
              `Cannot insert a container inside role token "${token}" without breaking ARIA ownership semantics`,
              { parentRole: token, containerTag: tagCheck.normalized }
            )
          );
        }
      }
    }
    if (tagCheck.valid && tagCheck.normalized !== "div") {
      warnings.push(
        diag(
          "warning",
          "SEMANTIC_WRAPPER_LANDMARK_RISK",
          `Wrapper tag <${tagCheck.normalized}> may alter document outline or landmark navigation; prefer <div> unless semantic grouping is intended`,
          { containerTag: tagCheck.normalized }
        )
      );
    }
    if (LIVE_CHECK_PARENT_TAGS.has(parentTag)) {
      requiresLivePreflight = true;
      warnings.push(
        diag(
          "warning",
          "CONTENT_MODEL_REQUIRES_LIVE_PREFLIGHT",
          `Insertion inside <${parentTag}> requires live engine verification (form/legend/summary ownership)`,
          { parentTag }
        )
      );
    }
    return {
      valid: errors.length === 0,
      errors,
      warnings,
      requiresLivePreflight
    };
  }
  function validateGroupContentModel(input) {
    const base = validateContainerInsertion(input);
    const errors = [...base.errors];
    const warnings = [...base.warnings];
    let requiresLivePreflight = base.requiresLivePreflight;
    let isPlain;
    try {
      isPlain = isStrictPlainObject(input);
    } catch (_) {
      return base;
    }
    if (!isPlain) {
      return base;
    }
    let childTags;
    let childRoles;
    let rawParentTag;
    try {
      childTags = HAS_OWN.call(input, "childTags") ? input.childTags : null;
      childRoles = HAS_OWN.call(input, "childRoles") && input.childRoles !== void 0 ? input.childRoles : null;
      rawParentTag = HAS_OWN.call(input, "parentTag") ? input.parentTag : void 0;
    } catch (err) {
      errors.push(
        diag("error", "INVALID_CONTENT_MODEL_INPUT", `Failed to read content-model input: ${err instanceof Error ? err.message : String(err)}`)
      );
      return { valid: false, errors, warnings, requiresLivePreflight: true };
    }
    if (!Array.isArray(childTags) || childTags.length === 0) {
      errors.push(diag("error", "INVALID_CHILD_TAGS", "childTags must be a non-empty array of HTML tag names"));
      return { valid: false, errors, warnings, requiresLivePreflight: true };
    }
    if (childRoles !== null && (!Array.isArray(childRoles) || childRoles.length !== childTags.length)) {
      errors.push(diag("error", "INVALID_CHILD_ROLES", "childRoles must match childTags length when provided"));
      return { valid: false, errors, warnings, requiresLivePreflight: true };
    }
    const parentTag = normalizeTag(rawParentTag);
    for (let i = 0; i < childTags.length; i++) {
      const childTag = normalizeTag(childTags[i]);
      if (!childTag) {
        errors.push(
          diag("error", "UNKNOWN_CHILD_TAG", `childTags[${i}] is missing or malformed; failing closed`, { index: i })
        );
        continue;
      }
      if (DISALLOWED_GROUP_CHILD_TAG_SET.has(childTag)) {
        errors.push(
          diag(
            "error",
            "INVALID_CHILD_CONTENT_MODEL",
            `Cannot wrap <${childTag}> inside a presentation container without breaking HTML or stateful widget semantics`,
            { index: i, childTag, parentTag }
          )
        );
      }
      if (childRoles) {
        const roleCheck = normalizeOptionalRole(childRoles[i]);
        if (!roleCheck.valid) {
          errors.push(
            diag("error", "INVALID_CHILD_ROLE", `childRoles[${i}] is malformed; failing closed`, { index: i })
          );
        } else {
          for (const token of roleCheck.roles) {
            if (DISALLOWED_GROUP_CHILD_ROLE_SET.has(token)) {
              errors.push(
                diag(
                  "error",
                  "INVALID_CHILD_ARIA_ROLE",
                  `Cannot wrap child with role token "${token}" inside a presentation container without breaking ARIA ownership`,
                  { index: i, childRole: token, parentTag }
                )
              );
            }
          }
        }
      }
    }
    requiresLivePreflight = true;
    warnings.push(
      diag(
        "warning",
        "GROUP_REQUIRES_LIVE_PREFLIGHT",
        "Live engine preflight must verify parent display (non-flex/non-grid), absence of intervening comment/text nodes, form ownership, and ownedContainers depth"
      )
    );
    return {
      valid: errors.length === 0,
      errors,
      warnings,
      requiresLivePreflight
    };
  }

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
    "textShadow",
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
            set: {
              type: "object",
              minProperties: 1,
              additionalProperties: { type: "string" }
            },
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
  var PLAN_VERSION_V2 = "2.0";
  var V2_OPERATION_TYPES = Object.freeze({
    STYLE: OPERATION_TYPES.STYLE,
    ADD_CLASS: OPERATION_TYPES.ADD_CLASS,
    REMOVE_CLASS: OPERATION_TYPES.REMOVE_CLASS,
    SET_ATTR: OPERATION_TYPES.SET_ATTR,
    REMOVE_ATTR: OPERATION_TYPES.REMOVE_ATTR,
    CREATE_CONTAINER: "createContainer",
    GROUP: "group"
  });
  var V2_ALLOWED_PLACEMENTS = Object.freeze(["before"]);
  var V2_MAX_CONTAINERS = 30;
  var V2_MAX_ADDED_DEPTH = 1;
  var DEFAULT_V2_EXECUTABLE_OPS = Object.freeze([
    V2_OPERATION_TYPES.CREATE_CONTAINER,
    V2_OPERATION_TYPES.GROUP
  ]);
  var OP_ID_REGEX = /^op\d+$/;
  var CONTAINER_ID_REGEX = /^c\d+$/;
  var INSPECTOR_ID_REGEX = /^e\d+$/;
  var V2_TARGET_ID_REGEX = /^(?:e|c)\d+$/;
  var V2_CONTAINER_ALLOWED_ATTRS = Object.freeze([
    "data-component",
    "aria-label",
    "role",
    "dir",
    "lang"
  ]);
  var V2_CONTAINER_ALLOWED_ATTR_SET = new Set(V2_CONTAINER_ALLOWED_ATTRS);
  var V2_CONTAINER_PROTECTED_REMOVE_ATTRS = /* @__PURE__ */ new Set([
    "data-component",
    "role",
    "aria-label"
  ]);
  var V2_DEFERRED_OPS = /* @__PURE__ */ new Set(["move", "reorder", "unwrap", "removeContainer"]);
  var V2_CLASS_NAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
  var V2_TOP_LEVEL_KEYS = /* @__PURE__ */ new Set(["version", "intent", "global", "operations"]);
  var V2_GLOBAL_KEYS = /* @__PURE__ */ new Set(["colorScheme", "cssVariables"]);
  var V2_ALLOWED_OP_SET = new Set(Object.values(V2_OPERATION_TYPES));
  var V2_HAS_OWN = Object.prototype.hasOwnProperty;
  var V2_OP_ALLOWED_KEYS = Object.freeze({
    createContainer: /* @__PURE__ */ new Set([
      "operationId",
      "op",
      "containerId",
      "tag",
      "anchor",
      "placement",
      "role",
      "style",
      "attrs",
      "dependsOn"
    ]),
    group: /* @__PURE__ */ new Set([
      "operationId",
      "op",
      "containerId",
      "tag",
      "targets",
      "anchor",
      "placement",
      "role",
      "style",
      "attrs",
      "dependsOn"
    ]),
    style: /* @__PURE__ */ new Set(["operationId", "op", "targetId", "set", "dependsOn"]),
    addClass: /* @__PURE__ */ new Set(["operationId", "op", "targetId", "class", "dependsOn"]),
    removeClass: /* @__PURE__ */ new Set(["operationId", "op", "targetId", "class", "dependsOn"]),
    setAttr: /* @__PURE__ */ new Set(["operationId", "op", "targetId", "attrs", "dependsOn"]),
    removeAttr: /* @__PURE__ */ new Set(["operationId", "op", "targetId", "attrs", "dependsOn"])
  });
  function isStrictPlainObjectV2(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function validateStyleMapV2(styleObj, path, pushError, operationId) {
    if (!isStrictPlainObjectV2(styleObj)) {
      pushError("INVALID_STYLE_MAP", `${path}: must be a plain object`, path, operationId);
      return;
    }
    const entries = Object.entries(styleObj);
    if (entries.length === 0) {
      pushError("EMPTY_STYLE_MAP", `${path}: must contain at least one CSS property`, path, operationId);
      return;
    }
    for (const [prop, value] of entries) {
      if (!ALLOWED_STYLE_PROPERTIES.has(prop)) {
        pushError("DISALLOWED_CSS_PROPERTY", `${path}.${prop}: disallowed CSS property "${prop}"`, `${path}.${prop}`, operationId);
        continue;
      }
      const check = validateCssValue(prop, value);
      if (!check.valid) {
        pushError("INVALID_CSS_VALUE", `${path}.${prop}: ${check.warning}`, `${path}.${prop}`, operationId);
      }
    }
  }
  function validateContainerAttrsV2(attrsObj, path, pushError, operationId) {
    if (!isStrictPlainObjectV2(attrsObj)) {
      pushError("INVALID_CONTAINER_ATTRS", `${path}: must be a plain object`, path, operationId);
      return;
    }
    for (const [key, value] of Object.entries(attrsObj)) {
      if (!V2_CONTAINER_ALLOWED_ATTR_SET.has(key)) {
        pushError(
          "DISALLOWED_CONTAINER_ATTR",
          key === "class" ? `${path}.class: modify container classes via addClass/removeClass, not setAttr/attrs` : `${path}.${key}: disallowed container attribute "${key}". Allowed: ${V2_CONTAINER_ALLOWED_ATTRS.join(", ")}`,
          `${path}.${key}`,
          operationId
        );
        continue;
      }
      if (typeof value !== "string") {
        pushError("INVALID_ATTR_VALUE", `${path}.${key}: attribute value must be a string`, `${path}.${key}`, operationId);
        continue;
      }
      if (key === "role") {
        const roleCheck = validateContainerRole(value);
        if (!roleCheck.valid) {
          pushError("DISALLOWED_CONTAINER_ROLE", `${path}.role: ${roleCheck.error}`, `${path}.role`, operationId);
        }
      } else if (key === "aria-label" && value.trim().length === 0) {
        pushError("INVALID_ATTR_VALUE", `${path}.aria-label: must be a non-empty string`, `${path}.aria-label`, operationId);
      }
    }
  }
  function validateDependsOnV2(dependsOn, path, pushError, operationId) {
    if (dependsOn === void 0) return;
    if (!Array.isArray(dependsOn)) {
      pushError("INVALID_DEPENDS_ON", `${path}: "dependsOn" must be an array of operation IDs (^op\\d+$)`, path, operationId);
      return;
    }
    const seen = /* @__PURE__ */ new Set();
    for (let i = 0; i < dependsOn.length; i++) {
      const dep = dependsOn[i];
      if (typeof dep !== "string" || !OP_ID_REGEX.test(dep)) {
        pushError(
          "INVALID_DEPENDENCY_REF",
          `${path}[${i}]: dependency "${String(dep)}" must match /^op\\d+$/`,
          `${path}[${i}]`,
          operationId
        );
        continue;
      }
      if (seen.has(dep)) {
        pushError(
          "DUPLICATE_DEPENDENCY_REF",
          `${path}[${i}]: duplicate dependency "${dep}"`,
          `${path}[${i}]`,
          operationId
        );
        continue;
      }
      seen.add(dep);
    }
  }
  function snapshotDataValueV2(value, path, pushError, seen = /* @__PURE__ */ new WeakSet(), depth = 0) {
    if (depth > 8) {
      pushError("INPUT_MAX_DEPTH_EXCEEDED", `${path}: exceeds maximum nesting depth`, path);
      return { ok: false, value: null };
    }
    if (value === null || value === void 0 || typeof value !== "object") {
      return { ok: true, value };
    }
    if (seen.has(value)) {
      pushError("CIRCULAR_INPUT_REFERENCE", `${path}: circular reference detected`, path);
      return { ok: false, value: null };
    }
    seen.add(value);
    try {
      if (Array.isArray(value)) {
        const lenDesc = Object.getOwnPropertyDescriptor(value, "length");
        const len = lenDesc && "value" in lenDesc ? lenDesc.value : value.length;
        const out2 = new Array(len);
        let ok2 = true;
        for (let i = 0; i < len; i++) {
          const desc = Object.getOwnPropertyDescriptor(value, String(i));
          if (!desc) {
            pushError("SPARSE_ARRAY_NOT_ALLOWED", `${path}[${i}]: sparse array holes are not allowed`, `${path}[${i}]`);
            ok2 = false;
            continue;
          }
          if (desc.get || desc.set) {
            pushError("ACCESSOR_PROPERTY_NOT_ALLOWED", `${path}[${i}]: accessor-backed array elements are not allowed`, `${path}[${i}]`);
            ok2 = false;
            continue;
          }
          const elem = snapshotDataValueV2(desc.value, `${path}[${i}]`, pushError, seen, depth + 1);
          if (!elem.ok) ok2 = false;
          out2[i] = elem.value;
        }
        return { ok: ok2, value: Object.freeze(out2) };
      }
      if (!isStrictPlainObjectV2(value)) {
        pushError("INVALID_INPUT_OBJECT", `${path}: must be a plain object`, path);
        return { ok: false, value: null };
      }
      const keys = Object.keys(value);
      const out = {};
      let ok = true;
      for (const key of keys) {
        const desc = Object.getOwnPropertyDescriptor(value, key);
        if (!desc) continue;
        if (desc.get || desc.set) {
          pushError(
            "ACCESSOR_PROPERTY_NOT_ALLOWED",
            `${path}.${key}: accessor-backed properties (getters/setters) are not allowed`,
            `${path}.${key}`
          );
          ok = false;
          continue;
        }
        const prop = snapshotDataValueV2(desc.value, `${path}.${key}`, pushError, seen, depth + 1);
        if (!prop.ok) ok = false;
        out[key] = prop.value;
      }
      return { ok, value: Object.freeze(out) };
    } finally {
      seen.delete(value);
    }
  }
  function validateAndSnapshotPlanV2(plan) {
    const errorDetails = [];
    const pushError = (code, message, path, operationId = void 0) => {
      const detail = operationId !== void 0 ? { code, message, path, operationId } : { code, message, path };
      errorDetails.push(detail);
    };
    try {
      if (!isStrictPlainObjectV2(plan)) {
        pushError("INVALID_PLAN", "Plan must be a plain object", "plan");
        return { valid: false, errors: errorDetails.map((d) => d.message), errorDetails, snapshot: null };
      }
      const snap = snapshotDataValueV2(plan, "plan", pushError);
      if (!snap.ok) {
        return { valid: false, errors: errorDetails.map((d) => d.message), errorDetails, snapshot: null };
      }
      const result = validatePlanV2Inner(snap.value, errorDetails, pushError);
      return { ...result, snapshot: result.valid ? snap.value : null };
    } catch (err) {
      pushError(
        "PLAN_READ_ERROR",
        `Failed to read plan safely: ${err instanceof Error ? err.message : String(err)}`,
        "plan"
      );
      return {
        valid: false,
        errors: errorDetails.map((d) => d.message),
        errorDetails,
        snapshot: null
      };
    }
  }
  function validatePlanV2Inner(plan, errorDetails, pushError) {
    if (!isStrictPlainObjectV2(plan)) {
      pushError("INVALID_PLAN", "Plan must be a plain object", "plan");
      return { valid: false, errors: errorDetails.map((d) => d.message), errorDetails };
    }
    for (const key of Object.keys(plan)) {
      if (!V2_TOP_LEVEL_KEYS.has(key)) {
        pushError("UNEXPECTED_FIELD", `Unexpected top-level field "${key}"`, key);
      }
    }
    if (plan.version !== PLAN_VERSION_V2) {
      pushError(
        "UNSUPPORTED_PLAN_VERSION",
        `Unsupported plan version: ${String(plan.version)}. Expected ${PLAN_VERSION_V2}`,
        "version"
      );
    }
    if (!plan.intent || typeof plan.intent !== "string" || plan.intent.trim().length === 0) {
      pushError("INVALID_INTENT", 'Missing or empty "intent"', "intent");
    }
    if (V2_HAS_OWN.call(plan, "global") && plan.global !== void 0) {
      if (!isStrictPlainObjectV2(plan.global)) {
        pushError("INVALID_GLOBAL", '"global" must be a plain object', "global");
      } else {
        for (const key of Object.keys(plan.global)) {
          if (!V2_GLOBAL_KEYS.has(key)) {
            pushError("UNEXPECTED_FIELD", `Unexpected global field "${key}"`, `global.${key}`);
          }
        }
        if (V2_HAS_OWN.call(plan.global, "colorScheme") && plan.global.colorScheme !== void 0 && (typeof plan.global.colorScheme !== "string" || !ALLOWED_COLOR_SCHEMES.has(plan.global.colorScheme))) {
          pushError("INVALID_COLOR_SCHEME", "Invalid colorScheme value", "global.colorScheme");
        }
        if (V2_HAS_OWN.call(plan.global, "cssVariables") && plan.global.cssVariables !== void 0) {
          if (!isStrictPlainObjectV2(plan.global.cssVariables)) {
            pushError("INVALID_GLOBAL_CSS_VARS", '"global.cssVariables" must be a plain object', "global.cssVariables");
          } else {
            for (const [key, value] of Object.entries(plan.global.cssVariables)) {
              if (!CSS_VARIABLE_NAME_REGEX.test(key)) {
                pushError(
                  "INVALID_CSS_VAR_NAME",
                  key.startsWith("--") ? `Invalid CSS custom property name "${key}"` : `CSS variable name must start with "--": ${key}`,
                  `global.cssVariables.${key}`
                );
              }
              if (typeof value !== "string") {
                pushError("INVALID_CSS_VAR_VALUE", `CSS variable value must be string: ${key}`, `global.cssVariables.${key}`);
              } else {
                const valueResult = validateCssValue(key, value);
                if (!valueResult.valid) {
                  pushError(
                    "INVALID_CSS_VAR_VALUE",
                    `Invalid value for CSS variable "${key}": ${valueResult.warning}`,
                    `global.cssVariables.${key}`
                  );
                }
              }
            }
          }
        }
      }
    }
    if (!Array.isArray(plan.operations)) {
      pushError("INVALID_OPERATIONS", 'Missing or invalid "operations" array', "operations");
      return { valid: false, errors: errorDetails.map((d) => d.message), errorDetails };
    }
    let declaredContainerCount = 0;
    for (let i = 0; i < plan.operations.length; i++) {
      const op = plan.operations[i];
      const prefix = `operations[${i}]`;
      if (!isStrictPlainObjectV2(op)) {
        pushError("INVALID_OPERATION", `${prefix}: must be a plain object`, prefix);
        continue;
      }
      const rawOpId = V2_HAS_OWN.call(op, "operationId") ? op.operationId : void 0;
      const validOpId = typeof rawOpId === "string" && OP_ID_REGEX.test(rawOpId);
      const opIdForDiag = validOpId ? rawOpId : void 0;
      if (!validOpId) {
        pushError(
          "INVALID_OPERATION_ID",
          `${prefix}.operationId: must match /^op\\d+$/`,
          `${prefix}.operationId`
        );
      }
      const opType = V2_HAS_OWN.call(op, "op") ? op.op : void 0;
      if (typeof opType !== "string" || !V2_ALLOWED_OP_SET.has(opType)) {
        if (typeof opType === "string" && V2_DEFERRED_OPS.has(opType)) {
          pushError(
            "UNSUPPORTED_OPERATION",
            `${prefix}.op: operation "${opType}" is deferred and not supported in V2.1`,
            `${prefix}.op`,
            opIdForDiag
          );
        } else {
          pushError(
            "INVALID_OPERATION_TYPE",
            `${prefix}.op: invalid or missing "op". Allowed: ${Object.values(V2_OPERATION_TYPES).join(", ")}`,
            `${prefix}.op`,
            opIdForDiag
          );
        }
        continue;
      }
      const allowedKeys = V2_OP_ALLOWED_KEYS[opType];
      for (const key of Object.keys(op)) {
        if (!allowedKeys.has(key)) {
          pushError(
            "UNEXPECTED_FIELD",
            `${prefix}.${key}: unexpected field "${key}" for "${opType}"`,
            `${prefix}.${key}`,
            opIdForDiag
          );
        }
      }
      if (V2_HAS_OWN.call(op, "dependsOn")) {
        validateDependsOnV2(op.dependsOn, `${prefix}.dependsOn`, pushError, opIdForDiag);
      }
      switch (opType) {
        case V2_OPERATION_TYPES.CREATE_CONTAINER:
        case V2_OPERATION_TYPES.GROUP: {
          declaredContainerCount++;
          if (typeof op.containerId !== "string" || !CONTAINER_ID_REGEX.test(op.containerId)) {
            pushError(
              "INVALID_CONTAINER_ID",
              `${prefix}.containerId: must match /^c\\d+$/`,
              `${prefix}.containerId`,
              opIdForDiag
            );
          }
          const tagCheck = validateContainerTag(V2_HAS_OWN.call(op, "tag") ? op.tag : void 0);
          if (!tagCheck.valid) {
            pushError("DISALLOWED_CONTAINER_TAG", `${prefix}.tag: ${tagCheck.error}`, `${prefix}.tag`, opIdForDiag);
          }
          let topRoleNormalized = null;
          let hasTopRole = false;
          if (V2_HAS_OWN.call(op, "role") && op.role !== void 0) {
            hasTopRole = true;
            const roleCheck = validateContainerRole(op.role);
            if (!roleCheck.valid) {
              pushError("DISALLOWED_CONTAINER_ROLE", `${prefix}.role: ${roleCheck.error}`, `${prefix}.role`, opIdForDiag);
            } else {
              topRoleNormalized = roleCheck.normalized;
            }
          }
          if (typeof op.anchor !== "string" || !V2_TARGET_ID_REGEX.test(op.anchor)) {
            pushError(
              "INVALID_ANCHOR",
              `${prefix}.anchor: must match /^(?:e|c)\\d+$/`,
              `${prefix}.anchor`,
              opIdForDiag
            );
          }
          if (op.placement !== "before") {
            pushError(
              "UNSUPPORTED_PLACEMENT",
              `${prefix}.placement: must be "before" in V2.1`,
              `${prefix}.placement`,
              opIdForDiag
            );
          }
          if (V2_HAS_OWN.call(op, "style") && op.style !== void 0) {
            validateStyleMapV2(op.style, `${prefix}.style`, pushError, opIdForDiag);
          }
          if (V2_HAS_OWN.call(op, "attrs") && op.attrs !== void 0) {
            validateContainerAttrsV2(op.attrs, `${prefix}.attrs`, pushError, opIdForDiag);
            if (hasTopRole && isStrictPlainObjectV2(op.attrs) && V2_HAS_OWN.call(op.attrs, "role") && op.attrs.role !== void 0) {
              const attrRoleCheck = validateContainerRole(op.attrs.role);
              if (topRoleNormalized !== null && attrRoleCheck.valid && topRoleNormalized !== attrRoleCheck.normalized) {
                pushError(
                  "CONFLICTING_CONTAINER_ROLE",
                  `${prefix}: conflicting container role declarations between role ("${topRoleNormalized}") and attrs.role ("${attrRoleCheck.normalized}")`,
                  `${prefix}.attrs.role`,
                  opIdForDiag
                );
              }
            }
          }
          if (opType === V2_OPERATION_TYPES.GROUP) {
            if (!Array.isArray(op.targets) || op.targets.length === 0) {
              pushError(
                "INVALID_GROUP_TARGETS",
                `${prefix}.targets: must be a non-empty array of Inspector IDs (^e\\d+$)`,
                `${prefix}.targets`,
                opIdForDiag
              );
            } else {
              const seenTargets = /* @__PURE__ */ new Set();
              for (let j = 0; j < op.targets.length; j++) {
                const tid = op.targets[j];
                if (typeof tid !== "string" || !INSPECTOR_ID_REGEX.test(tid)) {
                  const isContainerRef = typeof tid === "string" && CONTAINER_ID_REGEX.test(tid);
                  pushError(
                    isContainerRef ? "NESTED_GROUPING_NOT_ALLOWED" : "INVALID_GROUP_TARGET",
                    isContainerRef ? `${prefix}.targets[${j}]: nested grouping of container "${tid}" is not allowed in V2.1` : `${prefix}.targets[${j}]: target "${String(tid)}" must match /^e\\d+$/`,
                    `${prefix}.targets[${j}]`,
                    opIdForDiag
                  );
                  continue;
                }
                if (seenTargets.has(tid)) {
                  pushError(
                    "DUPLICATE_GROUP_TARGET",
                    `${prefix}.targets[${j}]: duplicate target "${tid}"`,
                    `${prefix}.targets[${j}]`,
                    opIdForDiag
                  );
                  continue;
                }
                seenTargets.add(tid);
              }
              if (typeof op.anchor === "string" && op.anchor !== op.targets[0]) {
                pushError(
                  "INVALID_GROUP_ANCHOR",
                  `${prefix}.anchor: group.anchor ("${op.anchor}") must equal group.targets[0] ("${String(op.targets[0])}")`,
                  `${prefix}.anchor`,
                  opIdForDiag
                );
              }
            }
          }
          break;
        }
        case V2_OPERATION_TYPES.STYLE: {
          if (typeof op.targetId !== "string" || !V2_TARGET_ID_REGEX.test(op.targetId)) {
            pushError("INVALID_TARGET_ID", `${prefix}.targetId: must match /^(?:e|c)\\d+$/`, `${prefix}.targetId`, opIdForDiag);
          }
          validateStyleMapV2(op.set, `${prefix}.set`, pushError, opIdForDiag);
          break;
        }
        case V2_OPERATION_TYPES.ADD_CLASS:
        case V2_OPERATION_TYPES.REMOVE_CLASS: {
          if (typeof op.targetId !== "string" || !V2_TARGET_ID_REGEX.test(op.targetId)) {
            pushError("INVALID_TARGET_ID", `${prefix}.targetId: must match /^(?:e|c)\\d+$/`, `${prefix}.targetId`, opIdForDiag);
          }
          if (typeof op.class !== "string" || op.class.trim().length === 0 || !V2_CLASS_NAME_REGEX.test(op.class)) {
            pushError("INVALID_CLASS_NAME", `${prefix}.class: invalid class name "${String(op.class)}"`, `${prefix}.class`, opIdForDiag);
          }
          break;
        }
        case V2_OPERATION_TYPES.SET_ATTR: {
          const isContainerTarget = typeof op.targetId === "string" && CONTAINER_ID_REGEX.test(op.targetId);
          if (typeof op.targetId !== "string" || !V2_TARGET_ID_REGEX.test(op.targetId)) {
            pushError("INVALID_TARGET_ID", `${prefix}.targetId: must match /^(?:e|c)\\d+$/`, `${prefix}.targetId`, opIdForDiag);
          }
          if (!isStrictPlainObjectV2(op.attrs)) {
            pushError("INVALID_ATTRS", `${prefix}.attrs: must be a plain object`, `${prefix}.attrs`, opIdForDiag);
          } else if (Object.keys(op.attrs).length === 0) {
            pushError("EMPTY_ATTRS", `${prefix}.attrs: must contain at least one attribute`, `${prefix}.attrs`, opIdForDiag);
          } else if (isContainerTarget) {
            validateContainerAttrsV2(op.attrs, `${prefix}.attrs`, pushError, opIdForDiag);
          } else {
            for (const [key, value] of Object.entries(op.attrs)) {
              if (!ALLOWED_ATTRIBUTES.has(key)) {
                pushError("DISALLOWED_ATTRIBUTE", `${prefix}.attrs.${key}: disallowed attribute "${key}"`, `${prefix}.attrs.${key}`, opIdForDiag);
              }
              if (typeof value !== "string") {
                pushError("INVALID_ATTR_VALUE", `${prefix}.attrs.${key}: attribute values must be strings`, `${prefix}.attrs.${key}`, opIdForDiag);
              }
            }
          }
          break;
        }
        case V2_OPERATION_TYPES.REMOVE_ATTR: {
          const isContainerTarget = typeof op.targetId === "string" && CONTAINER_ID_REGEX.test(op.targetId);
          if (typeof op.targetId !== "string" || !V2_TARGET_ID_REGEX.test(op.targetId)) {
            pushError("INVALID_TARGET_ID", `${prefix}.targetId: must match /^(?:e|c)\\d+$/`, `${prefix}.targetId`, opIdForDiag);
          }
          if (!Array.isArray(op.attrs) || op.attrs.length === 0) {
            pushError("INVALID_ATTRS", `${prefix}.attrs: must be a non-empty array of attribute names`, `${prefix}.attrs`, opIdForDiag);
          } else {
            for (let j = 0; j < op.attrs.length; j++) {
              const key = op.attrs[j];
              if (typeof key !== "string") {
                pushError("INVALID_ATTR_NAME", `${prefix}.attrs[${j}]: attribute names must be strings`, `${prefix}.attrs[${j}]`, opIdForDiag);
              } else if (isContainerTarget) {
                if (V2_CONTAINER_PROTECTED_REMOVE_ATTRS.has(key)) {
                  pushError(
                    "PROTECTED_CONTAINER_ATTR",
                    `${prefix}.attrs[${j}]: removing protected container attribute "${key}" is not allowed`,
                    `${prefix}.attrs[${j}]`,
                    opIdForDiag
                  );
                } else if (!V2_CONTAINER_ALLOWED_ATTR_SET.has(key)) {
                  pushError(
                    "DISALLOWED_CONTAINER_ATTR",
                    `${prefix}.attrs[${j}]: disallowed container attribute "${key}". Allowed: ${V2_CONTAINER_ALLOWED_ATTRS.join(", ")}`,
                    `${prefix}.attrs[${j}]`,
                    opIdForDiag
                  );
                }
              } else if (!ALLOWED_ATTRIBUTES.has(key)) {
                pushError("DISALLOWED_ATTRIBUTE", `${prefix}.attrs[${j}]: disallowed attribute "${key}"`, `${prefix}.attrs[${j}]`, opIdForDiag);
              }
            }
          }
          break;
        }
      }
    }
    if (declaredContainerCount > V2_MAX_CONTAINERS) {
      pushError(
        "MAX_CONTAINERS_EXCEEDED",
        `Plan declares ${declaredContainerCount} containers, exceeding MAX_CONTAINERS (${V2_MAX_CONTAINERS})`,
        "operations"
      );
    }
    return {
      valid: errorDetails.length === 0,
      errors: errorDetails.map((d) => d.message),
      errorDetails
    };
  }
  var PLAN_V2_JSON_SCHEMA = {
    type: "object",
    properties: {
      version: { type: "string", const: PLAN_VERSION_V2 },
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
          anyOf: [
            {
              type: "object",
              properties: {
                operationId: { type: "string", pattern: "^op\\d+$" },
                op: { type: "string", const: V2_OPERATION_TYPES.CREATE_CONTAINER },
                containerId: { type: "string", pattern: "^c\\d+$" },
                tag: { type: "string", enum: [...ALLOWED_CONTAINER_TAGS] },
                anchor: { type: "string", pattern: "^(?:e|c)\\d+$" },
                placement: { type: "string", enum: [...V2_ALLOWED_PLACEMENTS] },
                role: { type: "string", enum: [...ALLOWED_CONTAINER_ROLES] },
                style: { type: "object", minProperties: 1, additionalProperties: { type: "string" } },
                attrs: { type: "object", additionalProperties: { type: "string" } },
                dependsOn: { type: "array", items: { type: "string", pattern: "^op\\d+$" } }
              },
              required: ["operationId", "op", "containerId", "tag", "anchor", "placement"],
              additionalProperties: false
            },
            {
              type: "object",
              properties: {
                operationId: { type: "string", pattern: "^op\\d+$" },
                op: { type: "string", const: V2_OPERATION_TYPES.GROUP },
                containerId: { type: "string", pattern: "^c\\d+$" },
                tag: { type: "string", enum: [...ALLOWED_CONTAINER_TAGS] },
                targets: { type: "array", minItems: 1, items: { type: "string", pattern: "^e\\d+$" } },
                anchor: { type: "string", pattern: "^e\\d+$" },
                placement: { type: "string", enum: [...V2_ALLOWED_PLACEMENTS] },
                role: { type: "string", enum: [...ALLOWED_CONTAINER_ROLES] },
                style: { type: "object", minProperties: 1, additionalProperties: { type: "string" } },
                attrs: { type: "object", additionalProperties: { type: "string" } },
                dependsOn: { type: "array", items: { type: "string", pattern: "^op\\d+$" } }
              },
              required: ["operationId", "op", "containerId", "tag", "targets", "anchor", "placement"],
              additionalProperties: false
            },
            {
              type: "object",
              properties: {
                operationId: { type: "string", pattern: "^op\\d+$" },
                op: { type: "string", const: V2_OPERATION_TYPES.STYLE },
                targetId: { type: "string", pattern: "^(?:e|c)\\d+$" },
                set: { type: "object", minProperties: 1, additionalProperties: { type: "string" } },
                dependsOn: { type: "array", items: { type: "string", pattern: "^op\\d+$" } }
              },
              required: ["operationId", "op", "targetId", "set"],
              additionalProperties: false
            },
            {
              type: "object",
              properties: {
                operationId: { type: "string", pattern: "^op\\d+$" },
                op: { type: "string", const: V2_OPERATION_TYPES.ADD_CLASS },
                targetId: { type: "string", pattern: "^(?:e|c)\\d+$" },
                class: { type: "string", pattern: "^[a-zA-Z][a-zA-Z0-9_-]*$" },
                dependsOn: { type: "array", items: { type: "string", pattern: "^op\\d+$" } }
              },
              required: ["operationId", "op", "targetId", "class"],
              additionalProperties: false
            },
            {
              type: "object",
              properties: {
                operationId: { type: "string", pattern: "^op\\d+$" },
                op: { type: "string", const: V2_OPERATION_TYPES.REMOVE_CLASS },
                targetId: { type: "string", pattern: "^(?:e|c)\\d+$" },
                class: { type: "string", pattern: "^[a-zA-Z][a-zA-Z0-9_-]*$" },
                dependsOn: { type: "array", items: { type: "string", pattern: "^op\\d+$" } }
              },
              required: ["operationId", "op", "targetId", "class"],
              additionalProperties: false
            },
            {
              type: "object",
              properties: {
                operationId: { type: "string", pattern: "^op\\d+$" },
                op: { type: "string", const: V2_OPERATION_TYPES.SET_ATTR },
                targetId: { type: "string", pattern: "^(?:e|c)\\d+$" },
                attrs: { type: "object", minProperties: 1, additionalProperties: { type: "string" } },
                dependsOn: { type: "array", items: { type: "string", pattern: "^op\\d+$" } }
              },
              required: ["operationId", "op", "targetId", "attrs"],
              additionalProperties: false
            },
            {
              type: "object",
              properties: {
                operationId: { type: "string", pattern: "^op\\d+$" },
                op: { type: "string", const: V2_OPERATION_TYPES.REMOVE_ATTR },
                targetId: { type: "string", pattern: "^(?:e|c)\\d+$" },
                attrs: { type: "array", minItems: 1, items: { type: "string" } },
                dependsOn: { type: "array", items: { type: "string", pattern: "^op\\d+$" } }
              },
              required: ["operationId", "op", "targetId", "attrs"],
              additionalProperties: false
            }
          ]
        }
      }
    },
    required: ["version", "intent", "operations"],
    additionalProperties: false
  };

  // Architecture/target-tier.js
  var TARGET_TIERS = Object.freeze({
    INTERACTIVE: "interactive",
    CONTENT_BEARING: "content-bearing",
    STRUCTURAL_CONTAINER: "structural-container",
    DECORATIVE: "decorative"
  });
  var TARGET_TIER_LIST = Object.freeze(Object.values(TARGET_TIERS));
  var INTERNAL_VALID_TARGET_TIERS = new Set(TARGET_TIER_LIST);
  var PROTECT_VALUE_LIST = Object.freeze(["frame", "editable", "sensitive"]);
  var VALID_PROTECT_VALUES = new Set(PROTECT_VALUE_LIST);
  var MERGE_RANK = /* @__PURE__ */ new Map([
    [TARGET_TIERS.DECORATIVE, 0],
    [null, 1],
    [TARGET_TIERS.STRUCTURAL_CONTAINER, 2],
    [TARGET_TIERS.CONTENT_BEARING, 3],
    [TARGET_TIERS.INTERACTIVE, 4]
  ]);
  function isValidTargetTier(tier) {
    return typeof tier === "string" && INTERNAL_VALID_TARGET_TIERS.has(tier);
  }
  function isValidProtectValue(value) {
    return typeof value === "string" && VALID_PROTECT_VALUES.has(value);
  }

  // Architecture/structural-graph.js
  var HAS_OWN2 = Object.prototype.hasOwnProperty;
  var OP_PHASE = Object.freeze({
    [V2_OPERATION_TYPES.CREATE_CONTAINER]: 0,
    [V2_OPERATION_TYPES.GROUP]: 1,
    [V2_OPERATION_TYPES.STYLE]: 2,
    [V2_OPERATION_TYPES.ADD_CLASS]: 2,
    [V2_OPERATION_TYPES.REMOVE_CLASS]: 2,
    [V2_OPERATION_TYPES.SET_ATTR]: 2,
    [V2_OPERATION_TYPES.REMOVE_ATTR]: 2
  });
  function isStrictPlainObject2(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function makeDiag(level, code, message, extra = {}) {
    return { level, code, message, ...extra };
  }
  function compareOpIds(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  var VALID_SHADOW_MODES = /* @__PURE__ */ new Set(["open", "closed"]);
  function compareQueueEntries(a, b) {
    if (a.phase !== b.phase) return a.phase - b.phase;
    return a.sourceIndex - b.sourceIndex;
  }
  function collectReferencedContainerIds(op) {
    const refs = /* @__PURE__ */ new Set();
    if (typeof op.anchor === "string" && CONTAINER_ID_REGEX.test(op.anchor)) {
      refs.add(op.anchor);
    }
    if (typeof op.targetId === "string" && CONTAINER_ID_REGEX.test(op.targetId)) {
      refs.add(op.targetId);
    }
    if (Array.isArray(op.targets)) {
      for (const tid of op.targets) {
        if (typeof tid === "string" && CONTAINER_ID_REGEX.test(tid)) {
          refs.add(tid);
        }
      }
    }
    return [...refs].sort(compareOpIds);
  }
  function lowerGroupOperation(rawOp) {
    const snapErrors = [];
    let op;
    try {
      if (!isStrictPlainObject2(rawOp)) {
        return {
          valid: false,
          error: makeDiag("error", "INVALID_GROUP_OPERATION", "Expected a group operation object"),
          lowered: []
        };
      }
      const snap = snapshotDataValueV2(rawOp, "op", (code, message, path) => {
        snapErrors.push(makeDiag("error", code, message, { path }));
      });
      if (!snap.ok) {
        return {
          valid: false,
          error: snapErrors[0] || makeDiag("error", "INVALID_GROUP_OPERATION", "Failed to snapshot group operation"),
          lowered: []
        };
      }
      op = snap.value;
    } catch (err) {
      return {
        valid: false,
        error: makeDiag(
          "error",
          "GROUP_READ_ERROR",
          `Failed to read group operation safely: ${err instanceof Error ? err.message : String(err)}`
        ),
        lowered: []
      };
    }
    if (op.op !== V2_OPERATION_TYPES.GROUP) {
      return {
        valid: false,
        error: makeDiag("error", "INVALID_GROUP_OPERATION", "Expected a group operation object"),
        lowered: []
      };
    }
    if (typeof op.operationId !== "string" || !OP_ID_REGEX.test(op.operationId)) {
      return {
        valid: false,
        error: makeDiag("error", "INVALID_OPERATION_ID", "Group operationId must match /^op\\d+$/"),
        lowered: []
      };
    }
    if (typeof op.containerId !== "string" || !CONTAINER_ID_REGEX.test(op.containerId)) {
      return {
        valid: false,
        error: makeDiag("error", "INVALID_CONTAINER_ID", "Group containerId must match /^c\\d+$/"),
        lowered: []
      };
    }
    if (!Array.isArray(op.targets) || op.targets.length === 0) {
      return {
        valid: false,
        error: makeDiag("error", "INVALID_GROUP_TARGETS", "Group targets must be a non-empty array"),
        lowered: []
      };
    }
    for (let i = 0; i < op.targets.length; i++) {
      if (typeof op.targets[i] !== "string" || !INSPECTOR_ID_REGEX.test(op.targets[i])) {
        return {
          valid: false,
          error: makeDiag(
            "error",
            typeof op.targets[i] === "string" && CONTAINER_ID_REGEX.test(op.targets[i]) ? "NESTED_GROUPING_NOT_ALLOWED" : "INVALID_GROUP_TARGET",
            `Group target at index ${i} must match /^e\\d+$/`
          ),
          lowered: []
        };
      }
    }
    if (op.anchor !== op.targets[0]) {
      return {
        valid: false,
        error: makeDiag(
          "error",
          "INVALID_GROUP_ANCHOR",
          `group.anchor ("${String(op.anchor)}") must equal group.targets[0] ("${op.targets[0]}")`,
          { operationId: op.operationId, containerId: op.containerId }
        ),
        lowered: []
      };
    }
    if (op.placement !== "before") {
      return {
        valid: false,
        error: makeDiag("error", "UNSUPPORTED_PLACEMENT", 'group.placement must be "before" in V2.1', {
          operationId: op.operationId
        }),
        lowered: []
      };
    }
    const createId = `${op.operationId}:create`;
    const lowered = [
      {
        id: createId,
        parentOperationId: op.operationId,
        type: V2_OPERATION_TYPES.CREATE_CONTAINER,
        containerId: op.containerId,
        tag: op.tag,
        anchor: op.targets[0],
        placement: "before",
        ...op.role !== void 0 ? { role: op.role } : {},
        ...op.style !== void 0 ? { style: { ...op.style } } : {},
        ...op.attrs !== void 0 ? { attrs: { ...op.attrs } } : {}
      }
    ];
    for (let i = 0; i < op.targets.length; i++) {
      lowered.push({
        id: `${op.operationId}:move:${i}`,
        parentOperationId: op.operationId,
        type: "move",
        targetId: op.targets[i],
        parentContainerId: op.containerId,
        position: { kind: "end" },
        moveIndex: i
      });
    }
    return { valid: true, lowered };
  }
  function buildStructuralGraph(plan) {
    const errors = [];
    const nodes = /* @__PURE__ */ new Map();
    const containerDeclarations = /* @__PURE__ */ new Map();
    const edges = [];
    const edgeByPair = /* @__PURE__ */ new Map();
    const schemaCheck = validateAndSnapshotPlanV2(plan);
    if (!schemaCheck.valid || !schemaCheck.snapshot) {
      for (const d of schemaCheck.errorDetails) {
        errors.push(makeDiag("error", d.code, d.message, {
          path: d.path,
          ...d.operationId ? { operationId: d.operationId } : {}
        }));
      }
      return {
        valid: false,
        errors,
        nodes,
        containerDeclarations,
        edges,
        globalConfig: Object.freeze({}),
        orderedOperationIds: [],
        orderedOperations: []
      };
    }
    const snapshotPlan = schemaCheck.snapshot;
    for (let i = 0; i < snapshotPlan.operations.length; i++) {
      const op = snapshotPlan.operations[i];
      const opId = op.operationId;
      if (nodes.has(opId)) {
        errors.push(makeDiag("error", "DUPLICATE_OPERATION_ID", `Duplicate operationId "${opId}"`, {
          operationId: opId,
          sourceIndex: i
        }));
        continue;
      }
      const node = {
        operationId: opId,
        sourceIndex: i,
        phase: OP_PHASE[op.op] ?? 2,
        opType: op.op,
        op,
        isMacro: op.op === V2_OPERATION_TYPES.GROUP,
        declaredContainerId: null,
        dependencies: [],
        dependents: []
      };
      if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER || op.op === V2_OPERATION_TYPES.GROUP) {
        if (containerDeclarations.has(op.containerId)) {
          errors.push(
            makeDiag(
              "error",
              "DUPLICATE_CONTAINER_ID",
              `Duplicate containerId declaration "${op.containerId}" (already declared by "${containerDeclarations.get(op.containerId)}")`,
              { operationId: opId, containerId: op.containerId }
            )
          );
        } else {
          containerDeclarations.set(op.containerId, opId);
          node.declaredContainerId = op.containerId;
        }
      }
      nodes.set(opId, node);
    }
    const addEdge = (from, to, kind, { isExplicit = false, containerId = void 0 } = {}) => {
      const pairKey = `${from}->${to}`;
      const fromNode = nodes.get(from);
      const completionScope = fromNode?.isMacro ? "macro-all-lowered" : "operation";
      const existing = edgeByPair.get(pairKey);
      if (existing) {
        if (isExplicit) existing.explicit = true;
        else existing.implicit = true;
        if (!existing.kinds.includes(kind)) {
          existing.kinds.push(kind);
          existing.kinds.sort(compareOpIds);
        }
        if (containerId && !existing.containerIds.includes(containerId)) {
          existing.containerIds.push(containerId);
          existing.containerIds.sort(compareOpIds);
        }
        if (completionScope === "macro-all-lowered") {
          existing.completionScope = "macro-all-lowered";
        }
        existing.requiresSuccess = true;
        return;
      }
      const edge = {
        from,
        to,
        explicit: isExplicit,
        implicit: !isExplicit,
        kinds: [kind],
        containerIds: containerId ? [containerId] : [],
        requiresSuccess: true,
        completionScope
      };
      edgeByPair.set(pairKey, edge);
      edges.push(edge);
      if (fromNode) fromNode.dependents.push(to);
      const toNode = nodes.get(to);
      if (toNode) toNode.dependencies.push(from);
    };
    for (const node of nodes.values()) {
      const op = node.op;
      if (Array.isArray(op.dependsOn)) {
        for (const depId of op.dependsOn) {
          if (depId === node.operationId) {
            errors.push(
              makeDiag("error", "SELF_DEPENDENCY", `Operation "${node.operationId}" cannot depend on itself`, {
                operationId: node.operationId
              })
            );
            continue;
          }
          if (!nodes.has(depId)) {
            errors.push(
              makeDiag(
                "error",
                "UNKNOWN_DEPENDENCY_OP",
                `Operation "${node.operationId}" depends on unknown operationId "${depId}"`,
                { operationId: node.operationId, dependencyId: depId }
              )
            );
            continue;
          }
          const depNode = nodes.get(depId);
          addEdge(depId, node.operationId, depNode.isMacro ? "explicit-macro" : "explicit", { isExplicit: true });
        }
      }
      for (const cId of collectReferencedContainerIds(op)) {
        if (!containerDeclarations.has(cId)) {
          errors.push(
            makeDiag(
              "error",
              "CONTAINER_NOT_DECLARED",
              `Operation "${node.operationId}" references undeclared containerId "${cId}"`,
              { operationId: node.operationId, containerId: cId }
            )
          );
          continue;
        }
        const declaringOpId = containerDeclarations.get(cId);
        if (declaringOpId === node.operationId) {
          errors.push(
            makeDiag(
              "error",
              "SELF_DEPENDENCY",
              `Operation "${node.operationId}" references its own containerId "${cId}"`,
              { operationId: node.operationId, containerId: cId }
            )
          );
          continue;
        }
        const declaringNode = nodes.get(declaringOpId);
        addEdge(
          declaringOpId,
          node.operationId,
          declaringNode?.isMacro ? "implicit-macro-completion" : "implicit-container-declaration",
          { isExplicit: false, containerId: cId }
        );
      }
    }
    const inDegree = /* @__PURE__ */ new Map();
    for (const opId of nodes.keys()) inDegree.set(opId, 0);
    const adjacency = /* @__PURE__ */ new Map();
    for (const opId of nodes.keys()) adjacency.set(opId, /* @__PURE__ */ new Set());
    for (const edge of edges) {
      if (!adjacency.has(edge.from) || !inDegree.has(edge.to)) continue;
      const outs = adjacency.get(edge.from);
      if (!outs.has(edge.to)) {
        outs.add(edge.to);
        inDegree.set(edge.to, inDegree.get(edge.to) + 1);
      }
    }
    const ready = [];
    for (const [opId, deg] of inDegree.entries()) {
      if (deg === 0) ready.push(nodes.get(opId));
    }
    ready.sort(compareQueueEntries);
    const orderedOperationIds = [];
    while (ready.length > 0) {
      const current = ready.shift();
      orderedOperationIds.push(current.operationId);
      const outs = adjacency.get(current.operationId);
      for (const nextId of outs) {
        const nextDeg = inDegree.get(nextId) - 1;
        inDegree.set(nextId, nextDeg);
        if (nextDeg === 0) {
          ready.push(nodes.get(nextId));
        }
      }
      ready.sort(compareQueueEntries);
    }
    if (orderedOperationIds.length < nodes.size) {
      const cyclic = [...nodes.keys()].filter((id) => !orderedOperationIds.includes(id)).sort(compareOpIds);
      errors.push(
        makeDiag(
          "error",
          "DEPENDENCY_CYCLE",
          `Structural dependency cycle detected involving operations: ${cyclic.join(", ")}`,
          { cycleOperationIds: cyclic }
        )
      );
    }
    const orderedOperations = orderedOperationIds.map((id) => nodes.get(id).op);
    for (const node of nodes.values()) {
      node.dependencies = [...new Set(node.dependencies)].sort(compareOpIds);
      node.dependents = [...new Set(node.dependents)].sort(compareOpIds);
    }
    const globalConfig = snapshotPlan.global !== void 0 ? snapshotPlan.global : Object.freeze({});
    return {
      valid: errors.length === 0,
      errors,
      nodes,
      containerDeclarations,
      edges,
      globalConfig,
      orderedOperationIds: errors.length === 0 ? orderedOperationIds : [],
      orderedOperations: errors.length === 0 ? orderedOperations : []
    };
  }
  function findProtectedDescendant(startId, siteNodes, visited = /* @__PURE__ */ new Set()) {
    if (visited.has(startId)) return null;
    visited.add(startId);
    const node = siteNodes.get(startId);
    if (!node) return null;
    if (node.protectInvalid) {
      return { nodeId: startId, reason: "invalid", invalid: true };
    }
    if (node.protect !== null) {
      return { nodeId: startId, reason: node.protect, invalid: false };
    }
    for (const childId of node.children) {
      const hit = findProtectedDescendant(childId, siteNodes, visited);
      if (hit) return hit;
    }
    return null;
  }
  function findIncompleteDescendant(startId, siteNodes, visited = /* @__PURE__ */ new Set()) {
    if (visited.has(startId)) return null;
    visited.add(startId);
    const node = siteNodes.get(startId);
    if (!node) return null;
    if (node.omitted > 0 || node.repeated > 0 || node.shadow !== null) {
      return startId;
    }
    for (const childId of node.children) {
      const hit = findIncompleteDescendant(childId, siteNodes, visited);
      if (hit) return hit;
    }
    return null;
  }
  function findProtectedAncestor(startParentId, getVirtualNode) {
    const visited = /* @__PURE__ */ new Set();
    let curId = startParentId;
    while (curId !== null && !visited.has(curId)) {
      visited.add(curId);
      const node = getVirtualNode(curId);
      if (!node) return null;
      if (node.namespace === "site") {
        if (node.protectInvalid) {
          return { nodeId: curId, reason: "invalid", invalid: true };
        }
        if (node.protect !== null) {
          return { nodeId: curId, reason: node.protect, invalid: false };
        }
      }
      curId = node.parentId;
    }
    return null;
  }
  function validateNonNegativeIntField(rawNode, key, id, errors) {
    if (!HAS_OWN2.call(rawNode, key)) return { present: false, valid: true, value: 0 };
    const val = rawNode[key];
    if (typeof val !== "number" || !Number.isInteger(val) || val < 0) {
      errors.push(
        makeDiag(
          "error",
          "INVALID_BLUEPRINT_METADATA",
          `Blueprint node "${id}".${key} must be a non-negative integer when present`,
          { targetId: id, field: key }
        )
      );
      return { present: true, valid: false, value: null };
    }
    return { present: true, valid: true, value: val };
  }
  function validateVirtualTree(plan, blueprint) {
    const errors = [];
    const warnings = [];
    const livePreflightReqs = /* @__PURE__ */ new Set();
    const siteNodes = /* @__PURE__ */ new Map();
    const containers = /* @__PURE__ */ new Map();
    const loweredGroups = /* @__PURE__ */ new Map();
    const emptyResult = () => ({
      valid: false,
      errors,
      warnings,
      requiresLivePreflight: true,
      livePreflightRequirements: [...livePreflightReqs].sort(compareOpIds),
      globalConfig: Object.freeze({}),
      orderedOperationIds: [],
      orderedOperations: Object.freeze([]),
      graphNodes: Object.freeze({}),
      loweredGroups,
      virtualTree: { siteNodes, containers }
    });
    let blueprintIsPlain;
    try {
      blueprintIsPlain = isStrictPlainObject2(blueprint);
    } catch (err) {
      errors.push(
        makeDiag("error", "INVALID_BLUEPRINT", `Failed to inspect blueprint safely: ${err instanceof Error ? err.message : String(err)}`)
      );
      return emptyResult();
    }
    if (!blueprintIsPlain) {
      errors.push(makeDiag("error", "INVALID_BLUEPRINT", "Blueprint must be a plain object with a nodes map"));
      return emptyResult();
    }
    let rawNodes;
    try {
      rawNodes = HAS_OWN2.call(blueprint, "nodes") ? blueprint.nodes : void 0;
      if (!isStrictPlainObject2(rawNodes)) {
        errors.push(makeDiag("error", "INVALID_BLUEPRINT", "Blueprint must be a plain object with a nodes map"));
        return emptyResult();
      }
    } catch (err) {
      errors.push(makeDiag("error", "INVALID_BLUEPRINT", `Failed to read blueprint.nodes: ${err instanceof Error ? err.message : String(err)}`));
      return emptyResult();
    }
    const graph = buildStructuralGraph(plan);
    if (!graph.valid) {
      errors.push(...graph.errors);
      return emptyResult();
    }
    let blueprintEntries;
    try {
      blueprintEntries = Object.entries(rawNodes);
    } catch (err) {
      errors.push(makeDiag("error", "INVALID_BLUEPRINT", `Failed to enumerate blueprint.nodes: ${err instanceof Error ? err.message : String(err)}`));
      return emptyResult();
    }
    for (const [id, rawNode] of blueprintEntries) {
      let rawNodeIsPlain;
      try {
        rawNodeIsPlain = isStrictPlainObject2(rawNode);
      } catch (err) {
        errors.push(
          makeDiag("error", "INVALID_BLUEPRINT_NODE", `Failed to inspect blueprint node "${id}": ${err instanceof Error ? err.message : String(err)}`, { targetId: id })
        );
        return emptyResult();
      }
      if (!INSPECTOR_ID_REGEX.test(id) || !rawNodeIsPlain) {
        errors.push(makeDiag("error", "INVALID_BLUEPRINT_NODE", `Invalid blueprint node entry "${id}"`, { targetId: id }));
        return emptyResult();
      }
      let nodeProtect = null;
      let protectInvalid = false;
      let rawChildren;
      let omitCheck;
      let repCheck;
      let cwCheck;
      let shadowVal = null;
      let rawTag;
      let rawRole = null;
      try {
        if (HAS_OWN2.call(rawNode, "p")) {
          const rawProtect = rawNode.p;
          if (rawProtect === null) {
            nodeProtect = null;
          } else if (!isValidProtectValue(rawProtect)) {
            protectInvalid = true;
            errors.push(
              makeDiag(
                "error",
                "INVALID_PROTECTION_METADATA",
                `Blueprint node "${id}".p has invalid protection metadata`,
                { targetId: id }
              )
            );
          } else {
            nodeProtect = rawProtect;
          }
        }
        omitCheck = validateNonNegativeIntField(rawNode, "omit", id, errors);
        repCheck = validateNonNegativeIntField(rawNode, "rep", id, errors);
        cwCheck = validateNonNegativeIntField(rawNode, "cw", id, errors);
        if (HAS_OWN2.call(rawNode, "sr")) {
          const rawSr = rawNode.sr;
          if (rawSr !== null && (typeof rawSr !== "string" || !VALID_SHADOW_MODES.has(rawSr))) {
            errors.push(
              makeDiag(
                "error",
                "INVALID_BLUEPRINT_METADATA",
                `Blueprint node "${id}".sr must be "open", "closed", or null when present`,
                { targetId: id, field: "sr" }
              )
            );
          } else {
            shadowVal = rawSr;
          }
        }
        if (HAS_OWN2.call(rawNode, "c")) {
          if (!Array.isArray(rawNode.c)) {
            errors.push(
              makeDiag("error", "INVALID_CHILD_LIST", `Blueprint node "${id}".c must be an array of Inspector IDs`, { targetId: id })
            );
            rawChildren = [];
          } else {
            rawChildren = [...rawNode.c];
          }
        } else {
          rawChildren = [];
        }
        rawTag = HAS_OWN2.call(rawNode, "t") ? rawNode.t : null;
        if (HAS_OWN2.call(rawNode, "r")) {
          const candidateRole = rawNode.r;
          if (typeof candidateRole !== "string" || candidateRole.trim().length === 0) {
            errors.push(
              makeDiag(
                "error",
                "INVALID_BLUEPRINT_METADATA",
                `Blueprint node "${id}".r must be a non-empty string when present`,
                { targetId: id, field: "r" }
              )
            );
          } else {
            rawRole = candidateRole;
          }
        }
      } catch (err) {
        errors.push(
          makeDiag("error", "INVALID_BLUEPRINT_NODE", `Failed to read blueprint node "${id}": ${err instanceof Error ? err.message : String(err)}`, { targetId: id })
        );
        return emptyResult();
      }
      siteNodes.set(id, {
        id,
        namespace: "site",
        tag: typeof rawTag === "string" ? rawTag.toLowerCase() : null,
        role: rawRole,
        protect: nodeProtect,
        protectInvalid,
        children: rawChildren,
        parentId: null,
        omitted: omitCheck.valid ? omitCheck.value : null,
        repeated: repCheck.valid ? repCheck.value : null,
        collapsedWrappers: cwCheck.valid ? cwCheck.value : null,
        shadow: shadowVal
      });
    }
    if (errors.length > 0) {
      return emptyResult();
    }
    for (const node of siteNodes.values()) {
      const seenChildren = /* @__PURE__ */ new Set();
      for (let i = 0; i < node.children.length; i++) {
        const childId = node.children[i];
        if (typeof childId !== "string" || !INSPECTOR_ID_REGEX.test(childId)) {
          errors.push(
            makeDiag(
              "error",
              "INVALID_CHILD_ID",
              `Blueprint node "${node.id}".c[${i}] must be a valid Inspector ID string (^e\\d+$)`,
              { targetId: node.id, index: i }
            )
          );
          continue;
        }
        if (seenChildren.has(childId)) {
          errors.push(
            makeDiag(
              "error",
              "DUPLICATE_CHILD_ID",
              `Blueprint node "${node.id}".c contains duplicate child ID "${childId}"`,
              { targetId: node.id, childId }
            )
          );
          continue;
        }
        seenChildren.add(childId);
        const child = siteNodes.get(childId);
        if (!child) {
          errors.push(
            makeDiag(
              "error",
              "MISSING_CHILD_NODE",
              `Blueprint node "${node.id}".c references missing node "${childId}"`,
              { targetId: node.id, childId }
            )
          );
          continue;
        }
        if (child.parentId !== null && child.parentId !== node.id) {
          errors.push(
            makeDiag(
              "error",
              "INVALID_BLUEPRINT_TREE",
              `Blueprint node "${childId}" appears under multiple parents ("${child.parentId}" and "${node.id}")`,
              { targetId: childId }
            )
          );
          continue;
        }
        child.parentId = node.id;
      }
    }
    if (errors.length > 0) {
      return emptyResult();
    }
    const visitState = /* @__PURE__ */ new Map();
    const hasBlueprintCycle = (nodeId) => {
      visitState.set(nodeId, 1);
      const node = siteNodes.get(nodeId);
      for (const childId of node.children) {
        const state = visitState.get(childId) || 0;
        if (state === 1) {
          errors.push(
            makeDiag(
              "error",
              "BLUEPRINT_CYCLE",
              `Cycle detected in blueprint node graph involving "${nodeId}" -> "${childId}"`,
              { targetId: nodeId, childId }
            )
          );
          return true;
        }
        if (state === 0 && hasBlueprintCycle(childId)) {
          return true;
        }
      }
      visitState.set(nodeId, 2);
      return false;
    };
    for (const id of siteNodes.keys()) {
      if ((visitState.get(id) || 0) === 0 && hasBlueprintCycle(id)) {
        return emptyResult();
      }
    }
    const getVirtualNode = (id) => {
      if (INSPECTOR_ID_REGEX.test(id)) return siteNodes.get(id) || null;
      if (CONTAINER_ID_REGEX.test(id)) return containers.get(id) || null;
      return null;
    };
    const findOwnedAncestor = (startParentId) => {
      const visited = /* @__PURE__ */ new Set();
      let curId = startParentId;
      while (curId !== null && !visited.has(curId)) {
        visited.add(curId);
        if (CONTAINER_ID_REGEX.test(curId) && containers.has(curId)) {
          return curId;
        }
        const curNode = getVirtualNode(curId);
        if (!curNode) return null;
        curId = curNode.parentId;
      }
      return null;
    };
    const addLiveReq = (req) => livePreflightReqs.add(req);
    const checkContainerBudget = () => {
      if (containers.size >= V2_MAX_CONTAINERS) {
        errors.push(
          makeDiag(
            "error",
            "MAX_CONTAINERS_EXCEEDED",
            `Creating another container exceeds MAX_CONTAINERS (${V2_MAX_CONTAINERS})`
          )
        );
        return false;
      }
      return true;
    };
    const failedOpIds = /* @__PURE__ */ new Set();
    for (const opId of graph.orderedOperationIds) {
      const graphNode = graph.nodes.get(opId);
      const op = graphNode.op;
      const failedDeps = graphNode.dependencies.filter((depId) => failedOpIds.has(depId));
      if (failedDeps.length > 0) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag(
            "error",
            "DEPENDENCY_FAILED",
            `Operation "${opId}" skipped because prerequisite operation(s) failed: ${failedDeps.join(", ")}`,
            { operationId: opId, failedDependencies: failedDeps }
          )
        );
        continue;
      }
      if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER) {
        if (!checkContainerBudget()) {
          failedOpIds.add(opId);
          continue;
        }
        if (op.placement !== "before") {
          failedOpIds.add(opId);
          errors.push(
            makeDiag("error", "UNSUPPORTED_PLACEMENT", `Placement "${op.placement}" is not allowed in V2.1`, {
              operationId: opId
            })
          );
          continue;
        }
        const anchorNode = getVirtualNode(op.anchor);
        if (!anchorNode) {
          failedOpIds.add(opId);
          errors.push(
            makeDiag(
              "error",
              CONTAINER_ID_REGEX.test(op.anchor) ? "USE_BEFORE_DECLARATION" : "TARGET_NOT_FOUND",
              `Anchor "${op.anchor}" does not exist at operation "${opId}"`,
              { operationId: opId, targetId: op.anchor }
            )
          );
          continue;
        }
        if (anchorNode.namespace === "site" && (anchorNode.protectInvalid || anchorNode.protect !== null)) {
          failedOpIds.add(opId);
          errors.push(
            makeDiag("error", "PROTECTED_TARGET", `Cannot anchor before protected node "${op.anchor}" (${anchorNode.protect})`, {
              operationId: opId,
              targetId: op.anchor
            })
          );
          continue;
        }
        const insertionParentId = anchorNode.parentId;
        if (insertionParentId === null) {
          failedOpIds.add(opId);
          errors.push(
            makeDiag(
              "error",
              "MISSING_INSERTION_PARENT",
              `Anchor "${op.anchor}" has no parent in the blueprint; cannot insert before root/detached node`,
              { operationId: opId, targetId: op.anchor }
            )
          );
          continue;
        }
        const ownedAncestor = findOwnedAncestor(insertionParentId);
        if (ownedAncestor !== null) {
          failedOpIds.add(opId);
          errors.push(
            makeDiag(
              "error",
              "MAX_ADDED_DEPTH_EXCEEDED",
              `Inserting container "${op.containerId}" inside owned container "${ownedAncestor}" exceeds MAX_ADDED_DEPTH (${V2_MAX_ADDED_DEPTH})`,
              { operationId: opId, containerId: op.containerId, ownedAncestor }
            )
          );
          continue;
        }
        const protectedAncestor = findProtectedAncestor(insertionParentId, getVirtualNode);
        if (protectedAncestor !== null) {
          failedOpIds.add(opId);
          errors.push(
            makeDiag(
              "error",
              "PROTECTED_PARENT",
              `Cannot insert container "${op.containerId}" inside protected ancestor "${protectedAncestor.nodeId}" (${protectedAncestor.reason})`,
              {
                operationId: opId,
                containerId: op.containerId,
                protectedAncestorId: protectedAncestor.nodeId,
                protectionReason: protectedAncestor.reason
              }
            )
          );
          continue;
        }
        const insertionParent = getVirtualNode(insertionParentId);
        if (!insertionParent) {
          failedOpIds.add(opId);
          errors.push(
            makeDiag("error", "MISSING_INSERTION_PARENT", `Insertion parent "${insertionParentId}" not found`, {
              operationId: opId,
              targetId: insertionParentId
            })
          );
          continue;
        }
        const cm = validateContainerInsertion({
          parentTag: insertionParent.tag,
          parentRole: insertionParent.role,
          containerTag: op.tag,
          containerRole: op.role
        });
        if (!cm.valid) {
          failedOpIds.add(opId);
          errors.push(...cm.errors.map((e) => ({ ...e, operationId: opId, containerId: op.containerId })));
          continue;
        }
        warnings.push(...cm.warnings.map((w) => ({ ...w, operationId: opId, containerId: op.containerId })));
        if (cm.requiresLivePreflight) addLiveReq("content-model-live-check");
        if (insertionParent.omitted > 0 || insertionParent.repeated > 0 || insertionParent.shadow) {
          addLiveReq("incomplete-parent-live-check");
        }
        addLiveReq("owned-containers-ancestor-check");
        const anchorIdx = insertionParent.children.indexOf(op.anchor);
        if (anchorIdx >= 0) {
          insertionParent.children.splice(anchorIdx, 0, op.containerId);
        } else {
          insertionParent.children.push(op.containerId);
        }
        containers.set(op.containerId, {
          id: op.containerId,
          namespace: "container",
          tag: op.tag,
          role: op.role ?? null,
          protect: null,
          parentId: insertionParentId,
          children: [],
          declaredBy: opId
        });
        continue;
      }
      if (op.op === V2_OPERATION_TYPES.GROUP) {
        if (!checkContainerBudget()) {
          failedOpIds.add(opId);
          continue;
        }
        const lowerCheck = lowerGroupOperation(op);
        if (!lowerCheck.valid) {
          failedOpIds.add(opId);
          errors.push(lowerCheck.error);
          continue;
        }
        const resolvedTargets = [];
        let targetError = false;
        for (const tid of op.targets) {
          if (CONTAINER_ID_REGEX.test(tid)) {
            errors.push(
              makeDiag("error", "NESTED_GROUPING_NOT_ALLOWED", `Cannot group container "${tid}" in V2.1`, {
                operationId: opId,
                targetId: tid
              })
            );
            targetError = true;
            continue;
          }
          const tNode = siteNodes.get(tid);
          if (!tNode) {
            errors.push(makeDiag("error", "TARGET_NOT_FOUND", `Group target "${tid}" not found in blueprint`, {
              operationId: opId,
              targetId: tid
            }));
            targetError = true;
            continue;
          }
          const protectedHit = findProtectedDescendant(tid, siteNodes);
          if (protectedHit) {
            errors.push(
              makeDiag(
                "error",
                protectedHit.nodeId === tid ? "PROTECTED_TARGET" : "PROTECTED_SUBTREE_TARGET",
                `Cannot group "${tid}": ${protectedHit.nodeId === tid ? "node" : `descendant "${protectedHit.nodeId}"`} is protected (${protectedHit.reason})`,
                { operationId: opId, targetId: tid, protectedNodeId: protectedHit.nodeId, protectionReason: protectedHit.reason }
              )
            );
            targetError = true;
            continue;
          }
          resolvedTargets.push(tNode);
        }
        if (targetError) {
          failedOpIds.add(opId);
          continue;
        }
        const firstParentId = resolvedTargets[0].parentId;
        if (firstParentId === null) {
          failedOpIds.add(opId);
          errors.push(
            makeDiag("error", "MISSING_INSERTION_PARENT", `Group target "${resolvedTargets[0].id}" has no parent in blueprint`, {
              operationId: opId,
              targetId: resolvedTargets[0].id
            })
          );
          continue;
        }
        const ownedAncestor = findOwnedAncestor(firstParentId);
        if (ownedAncestor !== null) {
          failedOpIds.add(opId);
          errors.push(
            makeDiag(
              "error",
              "MAX_ADDED_DEPTH_EXCEEDED",
              `Group "${op.containerId}" would be nested inside owned container "${ownedAncestor}" (MAX_ADDED_DEPTH = ${V2_MAX_ADDED_DEPTH})`,
              { operationId: opId, containerId: op.containerId, ownedAncestor }
            )
          );
          continue;
        }
        const protectedAncestor = findProtectedAncestor(firstParentId, getVirtualNode);
        if (protectedAncestor !== null) {
          failedOpIds.add(opId);
          errors.push(
            makeDiag(
              "error",
              "PROTECTED_PARENT",
              `Cannot group elements inside protected ancestor "${protectedAncestor.nodeId}" (${protectedAncestor.reason})`,
              {
                operationId: opId,
                containerId: op.containerId,
                protectedAncestorId: protectedAncestor.nodeId,
                protectionReason: protectedAncestor.reason
              }
            )
          );
          continue;
        }
        let parentMismatch = false;
        for (let i = 1; i < resolvedTargets.length; i++) {
          if (resolvedTargets[i].parentId !== firstParentId) {
            errors.push(
              makeDiag(
                "error",
                "GROUP_TARGETS_PARENT_MISMATCH",
                `Group target "${resolvedTargets[i].id}" parent ("${String(resolvedTargets[i].parentId)}") does not match "${resolvedTargets[0].id}" parent ("${firstParentId}")`,
                { operationId: opId, targetId: resolvedTargets[i].id }
              )
            );
            parentMismatch = true;
          }
        }
        if (parentMismatch) {
          failedOpIds.add(opId);
          continue;
        }
        const parentNode = getVirtualNode(firstParentId);
        if (!parentNode) {
          failedOpIds.add(opId);
          errors.push(
            makeDiag("error", "MISSING_INSERTION_PARENT", `Common parent "${firstParentId}" not found`, {
              operationId: opId,
              targetId: firstParentId
            })
          );
          continue;
        }
        const parentIsComplete = parentNode.namespace === "site" && parentNode.omitted === 0 && parentNode.repeated === 0 && parentNode.shadow === null;
        if (parentIsComplete) {
          const indices = resolvedTargets.map((t) => parentNode.children.indexOf(t.id));
          if (indices.some((idx) => idx < 0)) {
            failedOpIds.add(opId);
            errors.push(
              makeDiag("error", "GROUP_TARGETS_NOT_DIRECT_CHILDREN", "All group targets must be direct children of the common parent", {
                operationId: opId,
                parentId: firstParentId
              })
            );
            continue;
          }
          let orderOk = true;
          for (let i = 0; i < indices.length - 1; i++) {
            if (indices[i + 1] < indices[i]) {
              errors.push(
                makeDiag(
                  "error",
                  "GROUP_TARGETS_OUT_OF_ORDER",
                  `Group targets must appear in existing DOM order ("${resolvedTargets[i].id}" appears after "${resolvedTargets[i + 1].id}")`,
                  { operationId: opId, parentId: firstParentId }
                )
              );
              orderOk = false;
              break;
            }
            if (indices[i + 1] !== indices[i] + 1) {
              errors.push(
                makeDiag(
                  "error",
                  "GROUP_TARGETS_NOT_CONTIGUOUS",
                  `Group targets must be contiguous siblings between "${resolvedTargets[i].id}" and "${resolvedTargets[i + 1].id}"`,
                  { operationId: opId, parentId: firstParentId }
                )
              );
              orderOk = false;
              break;
            }
          }
          if (!orderOk) {
            failedOpIds.add(opId);
            continue;
          }
        } else {
          addLiveReq("incomplete-parent-contiguity-check");
          warnings.push(
            makeDiag(
              "warning",
              "BLUEPRINT_INCOMPLETE_PARENT",
              `Parent "${firstParentId}" is incomplete (omit/rep/shadow); live engine preflight must verify contiguity and DOM order`,
              { operationId: opId, parentId: firstParentId }
            )
          );
        }
        if (resolvedTargets.some((t) => t.collapsedWrappers > 0) || parentNode.collapsedWrappers > 0) {
          addLiveReq("collapsed-wrapper-live-contiguity-check");
          warnings.push(
            makeDiag(
              "warning",
              "COLLAPSED_WRAPPER_PRESENT",
              `Collapsed wrappers were folded above "${firstParentId}" or grouped targets; live engine preflight must verify real parentNode and sibling adjacency`,
              { operationId: opId, parentId: firstParentId }
            )
          );
        }
        for (const t of resolvedTargets) {
          const incompleteDesc = findIncompleteDescendant(t.id, siteNodes);
          if (incompleteDesc !== null) {
            addLiveReq("subtree-safety-live-check");
            warnings.push(
              makeDiag(
                "warning",
                "INCOMPLETE_TARGET_SUBTREE",
                `Target "${t.id}" contains incomplete or shadowed node "${incompleteDesc}"; live engine preflight must verify subtree safety`,
                { operationId: opId, targetId: t.id, incompleteNodeId: incompleteDesc }
              )
            );
            break;
          }
        }
        const cm = validateGroupContentModel({
          parentTag: parentNode.tag,
          parentRole: parentNode.role,
          containerTag: op.tag,
          containerRole: op.role,
          childTags: resolvedTargets.map((t) => t.tag),
          childRoles: resolvedTargets.map((t) => t.role)
        });
        if (!cm.valid) {
          failedOpIds.add(opId);
          errors.push(...cm.errors.map((e) => ({ ...e, operationId: opId, containerId: op.containerId })));
          continue;
        }
        warnings.push(...cm.warnings.map((w) => ({ ...w, operationId: opId, containerId: op.containerId })));
        addLiveReq("intervening-comment-and-text-check");
        addLiveReq("parent-computed-display-check");
        addLiveReq("owned-containers-ancestor-and-descendant-check");
        addLiveReq("live-dom-order-and-contiguity-check");
        const insertIdx = parentNode.children.indexOf(resolvedTargets[0].id);
        const targetIdSet = new Set(resolvedTargets.map((t) => t.id));
        parentNode.children.splice(insertIdx, 0, op.containerId);
        parentNode.children = parentNode.children.filter((cid) => !targetIdSet.has(cid));
        containers.set(op.containerId, {
          id: op.containerId,
          namespace: "container",
          tag: op.tag,
          role: op.role ?? null,
          protect: null,
          parentId: firstParentId,
          children: resolvedTargets.map((t) => t.id),
          declaredBy: opId
        });
        for (const t of resolvedTargets) {
          t.parentId = op.containerId;
        }
        loweredGroups.set(opId, lowerCheck.lowered);
        continue;
      }
      const targetNode = getVirtualNode(op.targetId);
      if (!targetNode) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag(
            "error",
            CONTAINER_ID_REGEX.test(op.targetId) ? "USE_BEFORE_DECLARATION" : "TARGET_NOT_FOUND",
            `Target "${op.targetId}" does not exist at operation "${opId}"`,
            { operationId: opId, targetId: op.targetId }
          )
        );
        continue;
      }
      if (targetNode.namespace === "site" && (targetNode.protectInvalid || targetNode.protect !== null)) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag("error", "PROTECTED_TARGET", `Target "${op.targetId}" is protected (${targetNode.protect})`, {
            operationId: opId,
            targetId: op.targetId
          })
        );
      }
    }
    const frozenGraphNodes = {};
    for (const [id, n] of graph.nodes.entries()) {
      frozenGraphNodes[id] = Object.freeze({
        operationId: n.operationId,
        sourceIndex: n.sourceIndex,
        phase: n.phase,
        opType: n.opType,
        isMacro: n.isMacro,
        declaredContainerId: n.declaredContainerId,
        dependencies: Object.freeze([...n.dependencies]),
        dependents: Object.freeze([...n.dependents])
      });
    }
    Object.freeze(frozenGraphNodes);
    return {
      valid: errors.length === 0,
      errors,
      warnings,
      requiresLivePreflight: livePreflightReqs.size > 0,
      livePreflightRequirements: [...livePreflightReqs].sort(compareOpIds),
      globalConfig: graph.globalConfig,
      orderedOperationIds: errors.length === 0 ? [...graph.orderedOperationIds] : [],
      orderedOperations: errors.length === 0 ? Object.freeze([...graph.orderedOperations]) : Object.freeze([]),
      graphNodes: frozenGraphNodes,
      loweredGroups,
      virtualTree: { siteNodes, containers }
    };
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

  // Architecture/preservation-policy.js
  var PRESERVATION_SEVERITIES = Object.freeze({
    ERROR: "error",
    WARNING: "warning"
  });
  var POLICY_THRESHOLDS = Object.freeze({
    MIN_OPACITY: 0.05,
    MIN_INTERACTIVE_OPACITY: 0.5,
    MIN_FONT_SIZE_PX: 8,
    MAX_BLUR_PX: 50,
    EXTREME_OFFSET_PX: 2e3,
    EXTREME_TEXT_INDENT_PX: -100,
    COLLAPSED_SIZE_PX: 2,
    OVERLAY_MIN_VIEWPORT_PCT: 80,
    OVERLAY_MIN_Z_INDEX: 100,
    OVERLAY_MIN_OPAQUE_ALPHA: 0.5,
    MAX_Z_INDEX: 1e4
  });
  var CSS_VAR_NAME_REGEX = /^--[a-zA-Z0-9_-]+$/;
  var CSS_NUMBER_PATTERN = "[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?";
  var SAFETY_SENSITIVE_STYLE_PROPERTIES = /* @__PURE__ */ new Set([
    "display",
    "visibility",
    "opacity",
    "filter",
    "clip",
    "clipPath",
    "color",
    "background",
    "backgroundColor",
    "fontSize",
    "position",
    "inset",
    "top",
    "right",
    "bottom",
    "left",
    "width",
    "height",
    "maxWidth",
    "maxHeight",
    "overflow",
    "overflowX",
    "overflowY",
    "zIndex",
    "transform",
    "textIndent"
  ]);
  var UNVERIFIED_VAR_FINDINGS = Object.freeze({
    "unresolved-indirect": {
      sensitiveCode: "UNVERIFIED_INDIRECT_CSS_VAR",
      nonSensitiveCode: "CSS_VAR_UNRESOLVED_INDIRECT",
      fallbackMessage: "Indirect CSS variable reference cannot be statically verified"
    },
    composite: {
      sensitiveCode: "UNVERIFIED_COMPOSITE_CSS_VAR",
      nonSensitiveCode: "CSS_VAR_COMPOSITE_UNVERIFIED",
      fallbackMessage: "Composite CSS variable expression cannot be statically verified"
    },
    unresolved: {
      sensitiveCode: "UNVERIFIED_UNRESOLVED_CSS_VAR",
      nonSensitiveCode: "CSS_VAR_UNRESOLVED",
      fallbackMessage: "Unresolved CSS variable reference cannot be statically verified"
    },
    cycle: {
      sensitiveCode: "UNVERIFIED_CYCLIC_CSS_VAR",
      nonSensitiveCode: "CSS_VAR_CYCLE",
      fallbackMessage: "Cyclic CSS variable reference cannot be statically verified"
    },
    malformed: {
      sensitiveCode: "UNVERIFIED_MALFORMED_CSS_VAR",
      nonSensitiveCode: "CSS_VAR_MALFORMED",
      fallbackMessage: "Malformed CSS variable reference cannot be statically verified"
    }
  });
  var FORBIDDEN_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
  var HAS_OWN3 = Object.prototype.hasOwnProperty;
  var NAMED_COLORS = Object.freeze({
    black: [0, 0, 0, 1],
    white: [255, 255, 255, 1],
    red: [255, 0, 0, 1],
    green: [0, 128, 0, 1],
    blue: [0, 0, 255, 1],
    yellow: [255, 255, 0, 1],
    cyan: [0, 255, 255, 1],
    aqua: [0, 255, 255, 1],
    magenta: [255, 0, 255, 1],
    fuchsia: [255, 0, 255, 1],
    gray: [128, 128, 128, 1],
    grey: [128, 128, 128, 1],
    silver: [192, 192, 192, 1],
    navy: [0, 0, 128, 1],
    teal: [0, 128, 128, 1],
    purple: [128, 0, 128, 1],
    maroon: [128, 0, 0, 1],
    olive: [128, 128, 0, 1],
    orange: [255, 165, 0, 1],
    lime: [0, 255, 0, 1],
    transparent: [0, 0, 0, 0]
  });
  var PX_PER_UNIT = Object.freeze({
    "": 1,
    px: 1,
    rem: 16,
    em: 16,
    pt: 4 / 3,
    pc: 16,
    in: 96,
    cm: 96 / 2.54,
    mm: 96 / 25.4
  });
  function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function hasOwn(obj, key) {
    return HAS_OWN3.call(obj, key);
  }
  function makeFinding(code, severity, category, message, extra = {}) {
    return {
      code,
      severity,
      category,
      message,
      ...extra
    };
  }
  function normalizeTargetTier(targetTier) {
    if (targetTier === null || targetTier === void 0) return null;
    return isValidTargetTier(targetTier) ? targetTier : null;
  }
  function isProtectedTier(tier) {
    return tier === TARGET_TIERS.INTERACTIVE || tier === TARGET_TIERS.CONTENT_BEARING || tier === TARGET_TIERS.STRUCTURAL_CONTAINER;
  }
  function findClosingQuote(str, quoteIndex) {
    const quote = str[quoteIndex];
    let i = quoteIndex + 1;
    while (i < str.length) {
      const ch = str[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === quote) {
        return { index: i, unterminated: false };
      }
      i++;
    }
    return { index: -1, unterminated: true };
  }
  function hasUnterminatedQuote(str) {
    let i = 0;
    while (i < str.length) {
      const ch = str[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const closed = findClosingQuote(str, i);
        if (closed.unterminated) return true;
        i = closed.index + 1;
        continue;
      }
      i++;
    }
    return false;
  }
  function findMatchingParen(str, openIndex) {
    let depth = 0;
    let i = openIndex;
    while (i < str.length) {
      const ch = str[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const closed = findClosingQuote(str, i);
        if (closed.unterminated) return -1;
        i = closed.index + 1;
        continue;
      }
      if (ch === "(") depth++;
      else if (ch === ")") {
        depth--;
        if (depth === 0) return i;
      }
      i++;
    }
    return -1;
  }
  function splitTopLevelComma(str) {
    let depth = 0;
    let i = 0;
    while (i < str.length) {
      const ch = str[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const closed = findClosingQuote(str, i);
        if (closed.unterminated) return [str, null];
        i = closed.index + 1;
        continue;
      }
      if (ch === "(") depth++;
      else if (ch === ")") depth = Math.max(0, depth - 1);
      else if (ch === "," && depth === 0) {
        return [str.slice(0, i), str.slice(i + 1)];
      }
      i++;
    }
    return [str, null];
  }
  function parseDirectVarCall(rawWithoutComments) {
    const trimmed = rawWithoutComments.trim();
    if (!trimmed.slice(0, 4).toLowerCase().startsWith("var(")) return null;
    if (hasUnterminatedQuote(trimmed)) {
      return { malformed: true, reason: "Unterminated quoted string in var() expression" };
    }
    const closeIdx = findMatchingParen(trimmed, 3);
    if (closeIdx === -1) {
      return { malformed: true, reason: "Unmatched parenthesis in var() expression" };
    }
    if (closeIdx !== trimmed.length - 1) {
      return { malformed: false, trailingTokens: true };
    }
    const inner = trimmed.slice(4, closeIdx).trim();
    if (!inner) {
      return { malformed: true, reason: "Empty var() expression" };
    }
    const [rawName, rawFallback] = splitTopLevelComma(inner);
    const name = decodeCssEscapes(rawName.trim()).trim();
    if (!CSS_VAR_NAME_REGEX.test(name)) {
      return { malformed: true, reason: `Malformed CSS custom property name "${name}"` };
    }
    const fallback = rawFallback === null ? null : rawFallback.trim();
    return { malformed: false, name, fallback };
  }
  function findCssVarEntry(cssVariables, exactName) {
    if (!isPlainObject(cssVariables)) return { found: false, key: null, value: void 0 };
    if (FORBIDDEN_KEYS.has(exactName)) return { found: false, key: null, value: void 0 };
    if (hasOwn(cssVariables, exactName)) {
      return { found: true, key: exactName, value: cssVariables[exactName] };
    }
    return { found: false, key: null, value: void 0 };
  }
  function extractVarDependencies(rawWithoutComments) {
    const dependencies = [];
    const seen = /* @__PURE__ */ new Set();
    let foundAny = false;
    let i = 0;
    while (i < rawWithoutComments.length) {
      const ch = rawWithoutComments[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const closed = findClosingQuote(rawWithoutComments, i);
        if (closed.unterminated) {
          return { valid: false, foundAny: true, dependencies, reason: "Unterminated quoted string in CSS value" };
        }
        i = closed.index + 1;
        continue;
      }
      if ((ch === "v" || ch === "V") && rawWithoutComments.slice(i, i + 4).toLowerCase() === "var(") {
        if (i > 0 && /[a-z0-9_-]/i.test(rawWithoutComments[i - 1])) {
          i += 4;
          continue;
        }
        foundAny = true;
        const closeIdx = findMatchingParen(rawWithoutComments, i + 3);
        if (closeIdx === -1) {
          return { valid: false, foundAny, dependencies, reason: "Unmatched parenthesis in var() expression" };
        }
        const inner = rawWithoutComments.slice(i + 4, closeIdx).trim();
        if (!inner) {
          return { valid: false, foundAny, dependencies, reason: "Empty var() expression" };
        }
        const [rawName, rawFallback] = splitTopLevelComma(inner);
        const name = decodeCssEscapes(rawName.trim()).trim();
        if (!CSS_VAR_NAME_REGEX.test(name)) {
          return { valid: false, foundAny, dependencies, reason: `Malformed CSS custom property name "${name}"` };
        }
        if (!seen.has(name)) {
          seen.add(name);
          dependencies.push(name);
        }
        if (rawFallback !== null) {
          if (rawFallback.trim() === "") {
            return { valid: false, foundAny, dependencies, reason: `Empty fallback for CSS variable "${name}"` };
          }
          const nested = extractVarDependencies(rawFallback.trim());
          if (!nested.valid) {
            return { valid: false, foundAny, dependencies, reason: nested.reason };
          }
          for (const dep of nested.dependencies) {
            if (!seen.has(dep)) {
              seen.add(dep);
              dependencies.push(dep);
            }
          }
        }
        i = closeIdx + 1;
        continue;
      }
      i++;
    }
    return { valid: true, foundAny, dependencies };
  }
  function containsVarReference(rawWithoutComments) {
    return extractVarDependencies(rawWithoutComments).foundAny;
  }
  function analyzeVarCycle(startName, cssVariables) {
    const startEntry = findCssVarEntry(cssVariables, startName);
    if (!startEntry.found || typeof startEntry.value !== "string") return "none";
    const WHITE = 0;
    const GRAY = 1;
    const BLACK = 2;
    const color = /* @__PURE__ */ new Map();
    const stack = [];
    let sawDownstreamCycle = false;
    const getDeps = (varName) => {
      const entry = findCssVarEntry(cssVariables, varName);
      if (!entry.found || typeof entry.value !== "string") return [];
      return extractVarDependencies(stripCssComments(entry.value)).dependencies;
    };
    color.set(startName, GRAY);
    stack.push({ name: startName, deps: getDeps(startName), nextIdx: 0 });
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame.nextIdx < frame.deps.length) {
        const dep = frame.deps[frame.nextIdx++];
        const depColor = color.get(dep) || WHITE;
        if (depColor === GRAY) {
          if (dep === startName) return "self";
          sawDownstreamCycle = true;
          continue;
        }
        if (depColor === WHITE) {
          const depEntry = findCssVarEntry(cssVariables, dep);
          if (!depEntry.found || typeof depEntry.value !== "string") {
            color.set(dep, BLACK);
            continue;
          }
          color.set(dep, GRAY);
          stack.push({ name: dep, deps: getDeps(dep), nextIdx: 0 });
        }
      } else {
        color.set(frame.name, BLACK);
        stack.pop();
      }
    }
    return sawDownstreamCycle ? "downstream" : "none";
  }
  function resolveCssVariableValue(rawValue, cssVariables = {}) {
    if (typeof rawValue !== "string") {
      return {
        raw: "",
        resolved: "",
        substituted: false,
        status: "invalid-input",
        warnings: ["CSS value must be a string"]
      };
    }
    const withoutComments = stripCssComments(rawValue);
    const cleaned = cleanCssValuePreserveCase(rawValue);
    const normalized = cleaned.toLowerCase();
    if (hasUnterminatedQuote(withoutComments)) {
      return {
        raw: rawValue,
        resolved: normalized,
        substituted: false,
        status: "malformed",
        warnings: ["Unterminated quoted string in CSS value"]
      };
    }
    const deps = extractVarDependencies(withoutComments);
    if (!deps.foundAny) {
      return {
        raw: rawValue,
        resolved: normalized,
        substituted: false,
        status: "literal",
        warnings: []
      };
    }
    const parsed = parseDirectVarCall(withoutComments);
    if (!parsed || parsed.trailingTokens) {
      if (!deps.valid) {
        return {
          raw: rawValue,
          resolved: normalized,
          substituted: false,
          status: "malformed",
          warnings: [deps.reason]
        };
      }
      for (const dep of deps.dependencies) {
        const cycleKind = analyzeVarCycle(dep, cssVariables);
        if (cycleKind !== "none") {
          return {
            raw: rawValue,
            resolved: normalized,
            substituted: false,
            status: "cycle",
            variable: dep,
            cycleKind: "downstream",
            warnings: [
              cycleKind === "self" ? `CSS value depends on cyclic variable "${dep}"` : `CSS value depends on a downstream cyclic reference via "${dep}"`
            ]
          };
        }
      }
      return {
        raw: rawValue,
        resolved: normalized,
        substituted: false,
        status: "composite",
        warnings: []
      };
    }
    if (parsed.malformed) {
      return {
        raw: rawValue,
        resolved: normalized,
        substituted: false,
        status: "malformed",
        warnings: [parsed.reason]
      };
    }
    const exactName = parsed.name;
    const entry = findCssVarEntry(cssVariables, exactName);
    if (!entry.found) {
      if (parsed.fallback !== null) {
        if (parsed.fallback === "") {
          return {
            raw: rawValue,
            resolved: "",
            substituted: false,
            status: "malformed",
            variable: exactName,
            warnings: [`Empty fallback for CSS variable "${exactName}"`]
          };
        }
        const fbDeps = extractVarDependencies(parsed.fallback);
        const fallbackCleaned = cleanCssValuePreserveCase(parsed.fallback);
        if (fbDeps.foundAny) {
          if (!fbDeps.valid) {
            return {
              raw: rawValue,
              resolved: fallbackCleaned.toLowerCase(),
              substituted: false,
              status: "malformed",
              variable: exactName,
              warnings: [fbDeps.reason]
            };
          }
          for (const dep of fbDeps.dependencies) {
            const cycleKind = analyzeVarCycle(dep, cssVariables);
            if (cycleKind !== "none") {
              return {
                raw: rawValue,
                resolved: fallbackCleaned.toLowerCase(),
                substituted: false,
                status: "cycle",
                variable: dep,
                cycleKind: "downstream",
                warnings: [
                  cycleKind === "self" ? `Fallback depends on cyclic variable "${dep}"` : `Fallback depends on a downstream cyclic reference via "${dep}"`
                ]
              };
            }
          }
          return {
            raw: rawValue,
            resolved: fallbackCleaned.toLowerCase(),
            substituted: true,
            status: "unresolved-indirect",
            variable: exactName,
            warnings: [`Fallback for CSS variable "${exactName}" contains another var() reference and cannot be statically verified`]
          };
        }
        return {
          raw: rawValue,
          resolved: fallbackCleaned.toLowerCase(),
          substituted: true,
          status: "fallback",
          variable: exactName,
          warnings: [`Unresolved CSS variable "${exactName}", using fallback`]
        };
      }
      return {
        raw: rawValue,
        resolved: normalized,
        substituted: false,
        status: "unresolved",
        variable: exactName,
        warnings: [`Unresolved CSS variable "${exactName}"`]
      };
    }
    if (typeof entry.value !== "string") {
      return {
        raw: rawValue,
        resolved: normalized,
        substituted: false,
        status: "malformed",
        variable: entry.key,
        warnings: [`CSS variable "${entry.key}" does not have a string value`]
      };
    }
    const entryCycleKind = analyzeVarCycle(entry.key, cssVariables);
    if (entryCycleKind !== "none") {
      return {
        raw: rawValue,
        resolved: normalized,
        substituted: false,
        status: "cycle",
        variable: entry.key,
        cycleKind: entryCycleKind,
        warnings: [
          entryCycleKind === "self" ? `Cyclic CSS variable reference detected for "${entry.key}"` : `CSS variable "${entry.key}" depends on a downstream cyclic reference`
        ]
      };
    }
    if (parsed.fallback !== null && parsed.fallback !== "") {
      const fbDeps = extractVarDependencies(parsed.fallback);
      if (!fbDeps.valid) {
        return {
          raw: rawValue,
          resolved: normalized,
          substituted: false,
          status: "malformed",
          variable: entry.key,
          warnings: [fbDeps.reason]
        };
      }
      for (const dep of fbDeps.dependencies) {
        const fbCycleKind = analyzeVarCycle(dep, cssVariables);
        if (fbCycleKind !== "none") {
          return {
            raw: rawValue,
            resolved: normalized,
            substituted: false,
            status: "cycle",
            variable: dep,
            cycleKind: "downstream",
            warnings: [
              fbCycleKind === "self" ? `Fallback depends on cyclic variable "${dep}"` : `Fallback depends on a downstream cyclic reference via "${dep}"`
            ]
          };
        }
      }
    }
    const substitutedWithoutComments = stripCssComments(entry.value);
    const substitutedCleaned = cleanCssValuePreserveCase(entry.value);
    const substitutedNormalized = substitutedCleaned.toLowerCase();
    if (containsVarReference(substitutedWithoutComments)) {
      return {
        raw: rawValue,
        resolved: substitutedNormalized,
        substituted: true,
        status: "unresolved-indirect",
        variable: entry.key,
        warnings: [`CSS variable "${entry.key}" resolves indirectly to another var() reference and cannot be statically verified`]
      };
    }
    return {
      raw: rawValue,
      resolved: substitutedNormalized,
      substituted: true,
      status: "resolved",
      variable: entry.key,
      warnings: []
    };
  }
  var NUMERIC_LENGTH_REGEX = new RegExp(`^(${CSS_NUMBER_PATTERN})(px|rem|em|pt|pc|in|cm|mm|%)?$`, "i");
  var VIEWPORT_LENGTH_REGEX = new RegExp(`^(${CSS_NUMBER_PATTERN})(vw|vh|dvw|dvh|svw|svh|lvw|lvh|vi|vb|vmax|vmin)$`, "i");
  var OPACITY_NUMBER_REGEX = new RegExp(`^(${CSS_NUMBER_PATTERN})(%?)$`, "i");
  var PERCENT_NUMBER_REGEX = new RegExp(`^(${CSS_NUMBER_PATTERN})%$`, "i");
  function parseNumericLengthPx(token) {
    const m = NUMERIC_LENGTH_REGEX.exec(token.trim());
    if (!m) return null;
    const num = Number(m[1]);
    const unit = (m[2] || "").toLowerCase();
    if (!Number.isFinite(num)) return null;
    if (unit === "%") {
      return num === 0 ? { px: 0, isZero: true, unit } : null;
    }
    const factor = PX_PER_UNIT[unit];
    if (factor === void 0) return null;
    return { px: num * factor, isZero: num === 0, unit };
  }
  function parseViewportLength(token) {
    const m = VIEWPORT_LENGTH_REGEX.exec(token.trim());
    if (!m) return null;
    const num = Number(m[1]);
    if (!Number.isFinite(num)) return null;
    return { value: num, unit: m[2].toLowerCase() };
  }
  function isZeroDimension(value) {
    if (value === "0") return true;
    const parsed = parseNumericLengthPx(value);
    if (parsed && parsed.isZero) return true;
    const vp = parseViewportLength(value);
    return Boolean(vp && vp.value === 0);
  }
  function isCollapsedDimension(value) {
    if (isZeroDimension(value)) return true;
    const parsed = parseNumericLengthPx(value);
    return Boolean(parsed && parsed.px >= 0 && parsed.px <= POLICY_THRESHOLDS.COLLAPSED_SIZE_PX);
  }
  function isExtremeOffset(value) {
    const parsed = parseNumericLengthPx(value);
    if (parsed && Math.abs(parsed.px) >= POLICY_THRESHOLDS.EXTREME_OFFSET_PX) {
      return true;
    }
    const vp = parseViewportLength(value);
    if (vp && Math.abs(vp.value) >= 100) {
      return true;
    }
    return false;
  }
  function parseOpacityNumber(value) {
    const m = OPACITY_NUMBER_REGEX.exec(value.trim());
    if (!m) return null;
    const num = Number(m[1]);
    if (!Number.isFinite(num)) return null;
    return m[2] === "%" ? num / 100 : num;
  }
  function splitTopLevelWhitespace(value) {
    const tokens = [];
    let depth = 0;
    let start = -1;
    for (let i = 0; i < value.length; i++) {
      const ch = value[i];
      if (ch === "(") {
        if (start === -1) start = i;
        depth++;
      } else if (ch === ")") {
        depth = Math.max(0, depth - 1);
      } else if (/\s/.test(ch) && depth === 0) {
        if (start !== -1) {
          tokens.push(value.slice(start, i));
          start = -1;
        }
      } else if (start === -1) {
        start = i;
      }
    }
    if (start !== -1) tokens.push(value.slice(start));
    return tokens;
  }
  function expandInsetShorthand(value) {
    if (typeof value !== "string") return null;
    const parts = splitTopLevelWhitespace(value.trim());
    if (parts.length < 1 || parts.length > 4) return null;
    return {
      top: parts[0],
      right: parts[1] ?? parts[0],
      bottom: parts[2] ?? parts[0],
      left: parts[3] ?? parts[1] ?? parts[0]
    };
  }
  function parseClipPathDestructive(value) {
    if (value === "none") return null;
    const insetMatch = /^inset\(([^)]+)\)/.exec(value);
    if (insetMatch) {
      const beforeRound = insetMatch[1].split(/\bround\b/)[0].trim();
      const parts = splitTopLevelWhitespace(beforeRound);
      if (parts.length >= 1 && parts.length <= 4) {
        const toPct = (p) => {
          if (isZeroDimension(p)) return 0;
          const m = PERCENT_NUMBER_REGEX.exec(p);
          return m ? Number(m[1]) : null;
        };
        const t = toPct(parts[0]);
        const r = toPct(parts[1] ?? parts[0]);
        const b = toPct(parts[2] ?? parts[0]);
        const l = toPct(parts[3] ?? parts[1] ?? parts[0]);
        if (t !== null && b !== null && t + b >= 100 || l !== null && r !== null && l + r >= 100) {
          return `clipPath collapses element to zero visible area (${value})`;
        }
      }
    }
    const circleMatch = /^circle\(\s*([^)\s]+)/.exec(value);
    if (circleMatch && isZeroDimension(circleMatch[1])) {
      return `clipPath circle has zero radius (${value})`;
    }
    const ellipseMatch = /^ellipse\(\s*([^)\s]+)\s+([^)\s]+)/.exec(value);
    if (ellipseMatch && (isZeroDimension(ellipseMatch[1]) || isZeroDimension(ellipseMatch[2]))) {
      return `clipPath ellipse has zero radius (${value})`;
    }
    const polygonMatch = /^polygon\(([^)]+)\)/.exec(value);
    if (polygonMatch) {
      const coords = polygonMatch[1].split(",").map((pair) => pair.trim().split(/\s+/)).filter((pair) => pair.length >= 2);
      if (coords.length >= 3) {
        const xs = new Set(coords.map((c) => c[0]));
        const ys = new Set(coords.map((c) => c[1]));
        if (xs.size === 1 || ys.size === 1) {
          return `clipPath polygon has zero area (${value})`;
        }
      }
    }
    return null;
  }
  function parseClipRectDestructive(value) {
    const m = /^rect\(\s*([^,)]+)\s*,\s*([^,)]+)\s*,\s*([^,)]+)\s*,\s*([^,)]+)\s*\)$/.exec(value);
    if (!m) return false;
    const [, rawT, rawR, rawB, rawL] = m;
    if (rawT === "auto" || rawR === "auto" || rawB === "auto" || rawL === "auto") return false;
    const t = parseNumericLengthPx(rawT);
    const r = parseNumericLengthPx(rawR);
    const b = parseNumericLengthPx(rawB);
    const l = parseNumericLengthPx(rawL);
    if (!t || !r || !b || !l) return false;
    return b.px <= t.px || r.px <= l.px;
  }
  function parseTransformAnalysis(value) {
    const issues = [];
    if (!value || value === "none") return issues;
    const scaleRegex = /(scalex|scaley|scale3d|scale)\(([^)]+)\)/g;
    let match;
    while ((match = scaleRegex.exec(value)) !== null) {
      const fn = match[1];
      const args = match[2].split(",").map((s) => Number(s.trim()));
      if (args.some((n) => !Number.isFinite(n))) continue;
      if (fn === "scalex" || fn === "scaley") {
        if (args[0] === 0) issues.push({ code: "ZERO_SCALE_TRANSFORM", message: `Transform "${fn}(0)" collapses element` });
      } else if (fn === "scale") {
        if (args[0] === 0 || args.length > 1 && args[1] === 0) {
          issues.push({ code: "ZERO_SCALE_TRANSFORM", message: `Transform "${match[0]}" collapses element` });
        }
      } else if (fn === "scale3d") {
        if (args.slice(0, 2).some((n) => n === 0)) {
          issues.push({ code: "ZERO_SCALE_TRANSFORM", message: `Transform "${match[0]}" collapses element` });
        }
      }
    }
    const translateRegex = /(translatex|translatey|translate3d|translate)\(([^)]+)\)/g;
    while ((match = translateRegex.exec(value)) !== null) {
      const args = match[2].split(",").map((s) => s.trim());
      const xyArgs = match[1] === "translate3d" ? args.slice(0, 2) : args;
      if (xyArgs.some((arg) => isExtremeOffset(arg))) {
        issues.push({
          code: "EXTREME_TRANSFORM_OFFSET",
          message: `Transform "${match[0]}" moves element off-screen`
        });
      }
    }
    return issues;
  }
  var ANGLE_REGEX = new RegExp(`^(${CSS_NUMBER_PATTERN})(deg|rad|grad|turn)?$`, "i");
  function parseHueDegrees(token) {
    const m = ANGLE_REGEX.exec(token.trim());
    if (!m) return null;
    const num = Number(m[1]);
    if (!Number.isFinite(num)) return null;
    const unit = (m[2] || "deg").toLowerCase();
    let deg;
    if (unit === "deg") deg = num;
    else if (unit === "rad") deg = num * 180 / Math.PI;
    else if (unit === "grad") deg = num * 0.9;
    else if (unit === "turn") deg = num * 360;
    else return null;
    return (deg % 360 + 360) % 360;
  }
  function hslToRgb(hDeg, sPct, lPct) {
    const s = Math.max(0, Math.min(1, sPct / 100));
    const l = Math.max(0, Math.min(1, lPct / 100));
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(hDeg / 60 % 2 - 1));
    const m = l - c / 2;
    let r1 = 0;
    let g1 = 0;
    let b1 = 0;
    if (hDeg < 60) {
      r1 = c;
      g1 = x;
    } else if (hDeg < 120) {
      r1 = x;
      g1 = c;
    } else if (hDeg < 180) {
      g1 = c;
      b1 = x;
    } else if (hDeg < 240) {
      g1 = x;
      b1 = c;
    } else if (hDeg < 300) {
      r1 = x;
      b1 = c;
    } else {
      r1 = c;
      b1 = x;
    }
    return [
      Math.round((r1 + m) * 255),
      Math.round((g1 + m) * 255),
      Math.round((b1 + m) * 255)
    ];
  }
  function parseColor(value) {
    if (!value || typeof value !== "string") return null;
    const v = value.trim().toLowerCase();
    if (hasOwn(NAMED_COLORS, v)) {
      return NAMED_COLORS[v];
    }
    const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v);
    if (hex) {
      const h = hex[1];
      if (h.length === 3 || h.length === 4) {
        const r2 = parseInt(h[0] + h[0], 16);
        const g2 = parseInt(h[1] + h[1], 16);
        const b2 = parseInt(h[2] + h[2], 16);
        const a2 = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
        return [r2, g2, b2, a2];
      }
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return [r, g, b, a];
    }
    const rgbMatch = /^rgba?\(([^)]+)\)$/.exec(v);
    if (rgbMatch) {
      const body = rgbMatch[1].trim();
      let parts;
      let alphaStr = null;
      if (body.includes("/")) {
        const [rgbPart, aPart] = body.split("/");
        parts = rgbPart.trim().split(/\s+/);
        alphaStr = aPart.trim();
      } else if (body.includes(",")) {
        parts = body.split(",").map((s) => s.trim());
        if (parts.length === 4) alphaStr = parts[3];
      } else {
        parts = body.split(/\s+/);
      }
      if (parts.length < 3) return null;
      const toChannel = (c) => {
        if (c.endsWith("%")) {
          const pct = Number(c.slice(0, -1));
          return Number.isFinite(pct) ? Math.round(pct / 100 * 255) : null;
        }
        const n = Number(c);
        return Number.isFinite(n) ? Math.round(n) : null;
      };
      const r = toChannel(parts[0]);
      const g = toChannel(parts[1]);
      const b = toChannel(parts[2]);
      if (r === null || g === null || b === null) return null;
      const a = alphaStr === null ? 1 : parseOpacityNumber(alphaStr);
      if (a === null) return null;
      return [r, g, b, a];
    }
    const hslMatch = /^hsla?\(([^)]+)\)$/.exec(v);
    if (hslMatch) {
      const body = hslMatch[1].trim();
      let parts;
      let alphaStr = null;
      if (body.includes("/")) {
        const [hPart, aPart] = body.split("/");
        parts = hPart.trim().split(/\s+/);
        alphaStr = aPart.trim();
      } else if (body.includes(",")) {
        parts = body.split(",").map((s2) => s2.trim());
        if (parts.length === 4) alphaStr = parts[3];
      } else {
        parts = body.split(/\s+/);
      }
      if (parts.length < 3) return null;
      const h = parseHueDegrees(parts[0]);
      const sMatch = PERCENT_NUMBER_REGEX.exec(parts[1]);
      const lMatch = PERCENT_NUMBER_REGEX.exec(parts[2]);
      if (h === null || !sMatch || !lMatch) return null;
      const s = Number(sMatch[1]);
      const l = Number(lMatch[1]);
      if (!Number.isFinite(s) || !Number.isFinite(l)) return null;
      const a = alphaStr === null ? 1 : parseOpacityNumber(alphaStr);
      if (a === null) return null;
      const [r, g, b] = hslToRgb(h, s, l);
      return [r, g, b, a];
    }
    return null;
  }
  function isTransparentColor(value) {
    const parsed = parseColor(value);
    if (!parsed) return false;
    return parsed[3] <= 0;
  }
  function colorsEqual(aVal, bVal) {
    const a = parseColor(aVal);
    const b = parseColor(bVal);
    if (!a || !b) return false;
    return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] > 0 && b[3] > 0 && Math.abs(a[3] - b[3]) < 0.01;
  }
  function coversViewportAxis(sizeValue, startValue, endValue, vpUnit) {
    if (typeof sizeValue === "string" && sizeValue !== "" && sizeValue !== "auto") {
      const vp = parseViewportLength(sizeValue);
      if (vp && vp.unit.endsWith(vpUnit) && vp.value >= POLICY_THRESHOLDS.OVERLAY_MIN_VIEWPORT_PCT) {
        return true;
      }
      const pctMatch = PERCENT_NUMBER_REGEX.exec(sizeValue.trim());
      if (pctMatch && Number(pctMatch[1]) >= POLICY_THRESHOLDS.OVERLAY_MIN_VIEWPORT_PCT) {
        return true;
      }
      return false;
    }
    if (typeof startValue === "string" && typeof endValue === "string") {
      if (isZeroDimension(startValue) && isZeroDimension(endValue)) {
        return true;
      }
    }
    return false;
  }
  function hasVisuallyObscuringBackground(styleMap, resolvedBgColor) {
    if (typeof resolvedBgColor === "string") {
      const parsed = parseColor(resolvedBgColor);
      if (parsed) {
        return parsed[3] >= POLICY_THRESHOLDS.OVERLAY_MIN_OPAQUE_ALPHA;
      }
    }
    const bg = styleMap.background;
    if (typeof bg === "string" && bg && bg !== "none") {
      const parsed = parseColor(bg);
      if (parsed) {
        return parsed[3] >= POLICY_THRESHOLDS.OVERLAY_MIN_OPAQUE_ALPHA;
      }
      if (bg !== "transparent") return true;
    }
    return false;
  }
  function evaluateStyleProperty(prop, rawValue, options = {}) {
    const rawPropTrimmed = typeof prop === "string" ? prop.trim() : "";
    const property = normalizeCssPropertyName(prop);
    const targetTier = normalizeTargetTier(options.targetTier);
    const cssVariables = isPlainObject(options.cssVariables) ? options.cssVariables : {};
    const resolveVars = options.resolveVars !== false;
    const violations = [];
    const warnings = [];
    if (FORBIDDEN_KEYS.has(rawPropTrimmed) || FORBIDDEN_KEYS.has(property)) {
      const emptyRes = { raw: typeof rawValue === "string" ? rawValue : "", resolved: "", substituted: false, status: "invalid-input", warnings: [] };
      violations.push(
        makeFinding(
          "FORBIDDEN_STYLE_PROPERTY",
          PRESERVATION_SEVERITIES.ERROR,
          "unconditional",
          `Forbidden prototype-related CSS property "${rawPropTrimmed || property}"`,
          { property: rawPropTrimmed || property }
        )
      );
      return { allowed: false, property: rawPropTrimmed || property, normalizedValue: "", resolution: emptyRes, violations, warnings };
    }
    const resolution = resolveVars ? resolveCssVariableValue(rawValue, cssVariables) : {
      raw: typeof rawValue === "string" ? rawValue : "",
      resolved: normalizeCssValue(rawValue),
      substituted: false,
      status: typeof rawValue === "string" ? "literal" : "invalid-input",
      warnings: typeof rawValue === "string" ? [] : ["CSS value must be a string"]
    };
    const value = resolution.resolved;
    if (resolution.status === "invalid-input") {
      violations.push(
        makeFinding("INVALID_CSS_VALUE", PRESERVATION_SEVERITIES.ERROR, "unconditional", "CSS value must be a string", { property })
      );
      return { allowed: false, property, normalizedValue: "", resolution, violations, warnings };
    }
    if (hasOwn(UNVERIFIED_VAR_FINDINGS, resolution.status)) {
      const spec = UNVERIFIED_VAR_FINDINGS[resolution.status];
      const message = resolution.warnings[0] || `${spec.fallbackMessage} on "${property}"`;
      const meta = resolution.variable !== void 0 ? { property, variable: resolution.variable } : { property };
      if (SAFETY_SENSITIVE_STYLE_PROPERTIES.has(property)) {
        if (targetTier === TARGET_TIERS.DECORATIVE) {
          warnings.push(
            makeFinding(spec.sensitiveCode, PRESERVATION_SEVERITIES.WARNING, "target-aware", message, { ...meta, targetTier })
          );
        } else {
          violations.push(
            makeFinding(
              spec.sensitiveCode,
              PRESERVATION_SEVERITIES.ERROR,
              targetTier ? "target-aware" : "unconditional",
              message,
              { ...meta, targetTier }
            )
          );
        }
      } else {
        warnings.push(
          makeFinding(spec.nonSensitiveCode, PRESERVATION_SEVERITIES.WARNING, "suspicious", message, meta)
        );
      }
    }
    const pushTargetAware = (code, message, { allowDecorative = false } = {}) => {
      if (targetTier === TARGET_TIERS.DECORATIVE && allowDecorative) {
        warnings.push(makeFinding(code, PRESERVATION_SEVERITIES.WARNING, "target-aware", message, { property, targetTier }));
        return;
      }
      const category = targetTier ? "target-aware" : "unconditional";
      violations.push(makeFinding(code, PRESERVATION_SEVERITIES.ERROR, category, message, { property, targetTier }));
    };
    switch (property) {
      case "display":
        if (value === "none") {
          pushTargetAware("DESTRUCTIVE_DISPLAY_NONE", "display: none hides element content", { allowDecorative: true });
        } else if (value === "contents" && (targetTier === TARGET_TIERS.INTERACTIVE || targetTier === TARGET_TIERS.STRUCTURAL_CONTAINER)) {
          warnings.push(
            makeFinding(
              "SUSPICIOUS_DISPLAY_CONTENTS",
              PRESERVATION_SEVERITIES.WARNING,
              "suspicious",
              "display: contents removes box semantics from an interactive or structural element",
              { property, targetTier }
            )
          );
        }
        break;
      case "visibility":
        if (value === "hidden" || value === "collapse") {
          pushTargetAware("DESTRUCTIVE_VISIBILITY_HIDDEN", `visibility: ${value} hides element content`, { allowDecorative: true });
        }
        break;
      case "opacity": {
        const opacity = parseOpacityNumber(value);
        if (opacity !== null) {
          if (opacity <= 0) {
            pushTargetAware("DESTRUCTIVE_OPACITY_ZERO", `opacity: ${value} makes element invisible`, { allowDecorative: true });
          } else if (opacity <= POLICY_THRESHOLDS.MIN_OPACITY) {
            pushTargetAware("DESTRUCTIVE_OPACITY_NEAR_ZERO", `opacity: ${value} makes element effectively invisible`, { allowDecorative: true });
          } else if (opacity < POLICY_THRESHOLDS.MIN_INTERACTIVE_OPACITY) {
            if (targetTier === TARGET_TIERS.INTERACTIVE) {
              violations.push(
                makeFinding("INTERACTIVE_LOW_OPACITY", PRESERVATION_SEVERITIES.ERROR, "target-aware", `opacity: ${value} reduces interactive control visibility below ${POLICY_THRESHOLDS.MIN_INTERACTIVE_OPACITY}`, { property, targetTier })
              );
            } else if (isProtectedTier(targetTier)) {
              warnings.push(
                makeFinding("LOW_OPACITY", PRESERVATION_SEVERITIES.WARNING, "target-aware", `opacity: ${value} substantially dims content`, { property, targetTier })
              );
            }
          }
        } else if (value && !["inherit", "initial", "unset", "revert", "revert-layer"].includes(value) && !/^(?:calc|min|max|clamp|var)\(/.test(value)) {
          warnings.push(
            makeFinding("SUSPICIOUS_UNPARSED_OPACITY", PRESERVATION_SEVERITIES.WARNING, "suspicious", `Could not parse opacity value "${value}"`, { property })
          );
        }
        break;
      }
      case "filter": {
        const opRegex = /opacity\(([^)]+)\)/g;
        let m;
        while ((m = opRegex.exec(value)) !== null) {
          const opVal = parseOpacityNumber(m[1]);
          if (opVal !== null && opVal <= 0) {
            pushTargetAware("DESTRUCTIVE_FILTER_OPACITY", `filter: ${m[0]} makes element invisible`, { allowDecorative: true });
          } else if (opVal !== null && opVal <= POLICY_THRESHOLDS.MIN_OPACITY) {
            pushTargetAware("DESTRUCTIVE_FILTER_OPACITY", `filter: ${m[0]} makes element effectively invisible`, { allowDecorative: true });
          }
        }
        const blurRegex = /blur\(([^)]+)\)/g;
        while ((m = blurRegex.exec(value)) !== null) {
          const blur = parseNumericLengthPx(m[1]);
          if (blur && blur.px >= POLICY_THRESHOLDS.MAX_BLUR_PX) {
            warnings.push(
              makeFinding("SUSPICIOUS_EXTREME_BLUR", PRESERVATION_SEVERITIES.WARNING, "suspicious", `filter: ${m[0]} may obscure content`, { property })
            );
          }
        }
        break;
      }
      case "clipPath": {
        const reason = parseClipPathDestructive(value);
        if (reason) {
          pushTargetAware("DESTRUCTIVE_CLIP_PATH", reason, { allowDecorative: true });
        }
        break;
      }
      case "clip":
        if (parseClipRectDestructive(value)) {
          pushTargetAware("DESTRUCTIVE_CLIP_RECT", `clip: ${value} collapses element to zero visible area`, { allowDecorative: true });
        } else if (value && value !== "auto") {
          warnings.push(
            makeFinding("SUSPICIOUS_LEGACY_CLIP", PRESERVATION_SEVERITIES.WARNING, "suspicious", `Legacy clip property "${value}" may obscure content`, { property })
          );
        }
        break;
      case "fontSize": {
        if (isZeroDimension(value)) {
          pushTargetAware("DESTRUCTIVE_ZERO_FONT_SIZE", `fontSize: ${value} makes text invisible`, { allowDecorative: true });
        } else {
          const parsed = parseNumericLengthPx(value);
          if (parsed && parsed.unit !== "%" && parsed.px > 0 && parsed.px < POLICY_THRESHOLDS.MIN_FONT_SIZE_PX) {
            if (targetTier === TARGET_TIERS.INTERACTIVE || targetTier === TARGET_TIERS.CONTENT_BEARING) {
              violations.push(
                makeFinding("TEXT_TOO_SMALL", PRESERVATION_SEVERITIES.ERROR, "target-aware", `fontSize: ${value} makes text effectively unreadable`, { property, targetTier })
              );
            } else {
              warnings.push(
                makeFinding("SUSPICIOUS_SMALL_FONT_SIZE", PRESERVATION_SEVERITIES.WARNING, "suspicious", `fontSize: ${value} is below ${POLICY_THRESHOLDS.MIN_FONT_SIZE_PX}px`, { property })
              );
            }
          }
        }
        break;
      }
      case "color":
        if (isTransparentColor(value)) {
          pushTargetAware("DESTRUCTIVE_TRANSPARENT_COLOR", `color: ${value} makes text invisible`, { allowDecorative: true });
        }
        break;
      case "textIndent": {
        const parsed = parseNumericLengthPx(value);
        if (parsed && parsed.px <= POLICY_THRESHOLDS.EXTREME_TEXT_INDENT_PX) {
          if (targetTier === TARGET_TIERS.INTERACTIVE || targetTier === TARGET_TIERS.CONTENT_BEARING) {
            violations.push(
              makeFinding("DESTRUCTIVE_TEXT_INDENT", PRESERVATION_SEVERITIES.ERROR, "target-aware", `textIndent: ${value} displaces text off-screen`, { property, targetTier })
            );
          } else {
            warnings.push(
              makeFinding("SUSPICIOUS_TEXT_INDENT", PRESERVATION_SEVERITIES.WARNING, "suspicious", `textIndent: ${value} may displace text off-screen`, { property })
            );
          }
        }
        break;
      }
      case "top":
      case "right":
      case "bottom":
      case "left":
        if (isExtremeOffset(value)) {
          if (isProtectedTier(targetTier)) {
            violations.push(
              makeFinding("DESTRUCTIVE_OFFSCREEN_OFFSET", PRESERVATION_SEVERITIES.ERROR, "target-aware", `${property}: ${value} moves element off-screen`, { property, targetTier })
            );
          } else {
            warnings.push(
              makeFinding("SUSPICIOUS_OFFSCREEN_OFFSET", PRESERVATION_SEVERITIES.WARNING, "suspicious", `${property}: ${value} may move element off-screen`, { property })
            );
          }
        }
        break;
      case "inset": {
        const expanded = expandInsetShorthand(value);
        if (expanded && Object.values(expanded).some((sideVal) => isExtremeOffset(sideVal))) {
          if (isProtectedTier(targetTier)) {
            violations.push(
              makeFinding("DESTRUCTIVE_OFFSCREEN_OFFSET", PRESERVATION_SEVERITIES.ERROR, "target-aware", `inset: ${value} moves element off-screen`, { property, targetTier })
            );
          } else {
            warnings.push(
              makeFinding("SUSPICIOUS_OFFSCREEN_OFFSET", PRESERVATION_SEVERITIES.WARNING, "suspicious", `inset: ${value} may move element off-screen`, { property })
            );
          }
        }
        break;
      }
      case "transform": {
        const issues = parseTransformAnalysis(value);
        for (const issue of issues) {
          pushTargetAware(issue.code, issue.message, { allowDecorative: true });
        }
        break;
      }
      case "width":
      case "height":
      case "maxWidth":
      case "maxHeight":
        if (isZeroDimension(value)) {
          if (isProtectedTier(targetTier)) {
            violations.push(
              makeFinding("DESTRUCTIVE_ZERO_DIMENSION", PRESERVATION_SEVERITIES.ERROR, "target-aware", `${property}: ${value} collapses protected element`, { property, targetTier })
            );
          } else {
            warnings.push(
              makeFinding("SUSPICIOUS_ZERO_DIMENSION", PRESERVATION_SEVERITIES.WARNING, "suspicious", `${property}: ${value} collapses element dimension`, { property })
            );
          }
        }
        break;
      case "zIndex": {
        if (/^[+-]?\d+$/.test(value)) {
          const z = Number(value);
          if (z < 0 && targetTier === TARGET_TIERS.INTERACTIVE) {
            violations.push(
              makeFinding("INTERACTIVE_NEGATIVE_Z_INDEX", PRESERVATION_SEVERITIES.ERROR, "target-aware", `zIndex: ${value} may push interactive control behind content`, { property, targetTier })
            );
          } else if (z < 0 && isProtectedTier(targetTier)) {
            warnings.push(
              makeFinding("SUSPICIOUS_NEGATIVE_Z_INDEX", PRESERVATION_SEVERITIES.WARNING, "suspicious", `zIndex: ${value} may place content behind sibling layers`, { property, targetTier })
            );
          } else if (z >= POLICY_THRESHOLDS.MAX_Z_INDEX) {
            warnings.push(
              makeFinding("SUSPICIOUS_EXTREME_Z_INDEX", PRESERVATION_SEVERITIES.WARNING, "suspicious", `zIndex: ${value} is unusually high and may create an obscuring layer`, { property })
            );
          }
        }
        break;
      }
      default:
        break;
    }
    return {
      allowed: violations.length === 0,
      property,
      normalizedValue: value,
      resolution,
      violations,
      warnings
    };
  }
  function evaluateStyleSet(styleSet, options = {}) {
    const targetTier = normalizeTargetTier(options.targetTier);
    const violations = [];
    const warnings = [];
    const effectiveStyles = {};
    const resolutions = {};
    if (!isPlainObject(styleSet)) {
      violations.push(makeFinding("INVALID_STYLE_SET", PRESERVATION_SEVERITIES.ERROR, "unconditional", "Style set must be a plain object"));
      return { allowed: false, effectiveStyles, violations, warnings, resolutions };
    }
    const resolvedBox = { top: void 0, right: void 0, bottom: void 0, left: void 0 };
    let resolvedBgColor = null;
    for (const rawProp of Object.keys(styleSet)) {
      const rawVal = styleSet[rawProp];
      const trimmedRawProp = rawProp.trim();
      const normProp = normalizeCssPropertyName(rawProp);
      if (FORBIDDEN_KEYS.has(trimmedRawProp) || FORBIDDEN_KEYS.has(normProp)) {
        violations.push(
          makeFinding(
            "FORBIDDEN_STYLE_PROPERTY",
            PRESERVATION_SEVERITIES.ERROR,
            "unconditional",
            `Forbidden prototype-related CSS property "${trimmedRawProp || normProp}"`,
            { property: trimmedRawProp || normProp }
          )
        );
        continue;
      }
      const res = evaluateStyleProperty(rawProp, rawVal, options);
      effectiveStyles[res.property] = res.normalizedValue;
      resolutions[res.property] = res.resolution;
      violations.push(...res.violations);
      warnings.push(...res.warnings);
      if (res.property === "inset") {
        const expanded = expandInsetShorthand(res.normalizedValue);
        if (expanded) {
          resolvedBox.top = expanded.top;
          resolvedBox.right = expanded.right;
          resolvedBox.bottom = expanded.bottom;
          resolvedBox.left = expanded.left;
        }
      } else if (res.property === "top" || res.property === "right" || res.property === "bottom" || res.property === "left") {
        resolvedBox[res.property] = res.normalizedValue;
      } else if (res.property === "backgroundColor") {
        resolvedBgColor = parseColor(res.normalizedValue) ? res.normalizedValue : null;
      } else if (res.property === "background") {
        resolvedBgColor = parseColor(res.normalizedValue) ? res.normalizedValue : null;
      }
    }
    const clipAll = effectiveStyles.overflow === "hidden" || effectiveStyles.overflow === "clip";
    const clipX = clipAll || effectiveStyles.overflowX === "hidden" || effectiveStyles.overflowX === "clip";
    const clipY = clipAll || effectiveStyles.overflowY === "hidden" || effectiveStyles.overflowY === "clip";
    const widthCollapsed = typeof effectiveStyles.width === "string" && isCollapsedDimension(effectiveStyles.width) || typeof effectiveStyles.maxWidth === "string" && isCollapsedDimension(effectiveStyles.maxWidth);
    const heightCollapsed = typeof effectiveStyles.height === "string" && isCollapsedDimension(effectiveStyles.height) || typeof effectiveStyles.maxHeight === "string" && isCollapsedDimension(effectiveStyles.maxHeight);
    if (clipX && widthCollapsed || clipY && heightCollapsed) {
      const boxCollapseProps = [];
      if (clipX && widthCollapsed) {
        if (effectiveStyles.overflow === "hidden" || effectiveStyles.overflow === "clip") {
          boxCollapseProps.push("overflow");
        }
        if (effectiveStyles.overflowX === "hidden" || effectiveStyles.overflowX === "clip") {
          boxCollapseProps.push("overflowX");
        }
        if (typeof effectiveStyles.width === "string" && isCollapsedDimension(effectiveStyles.width)) {
          boxCollapseProps.push("width");
        }
        if (typeof effectiveStyles.maxWidth === "string" && isCollapsedDimension(effectiveStyles.maxWidth)) {
          boxCollapseProps.push("maxWidth");
        }
      }
      if (clipY && heightCollapsed) {
        if (effectiveStyles.overflow === "hidden" || effectiveStyles.overflow === "clip") {
          boxCollapseProps.push("overflow");
        }
        if (effectiveStyles.overflowY === "hidden" || effectiveStyles.overflowY === "clip") {
          boxCollapseProps.push("overflowY");
        }
        if (typeof effectiveStyles.height === "string" && isCollapsedDimension(effectiveStyles.height)) {
          boxCollapseProps.push("height");
        }
        if (typeof effectiveStyles.maxHeight === "string" && isCollapsedDimension(effectiveStyles.maxHeight)) {
          boxCollapseProps.push("maxHeight");
        }
      }
      const severity = targetTier === TARGET_TIERS.DECORATIVE ? PRESERVATION_SEVERITIES.WARNING : PRESERVATION_SEVERITIES.ERROR;
      const target = severity === PRESERVATION_SEVERITIES.ERROR ? violations : warnings;
      target.push(
        makeFinding(
          "COMBINED_BOX_COLLAPSE",
          severity,
          "combined",
          "Collapsed dimensions combined with overflow clipping hide element content",
          { properties: uniqueStrings(boxCollapseProps), targetTier }
        )
      );
    }
    const isOutOfFlow = effectiveStyles.position === "fixed" || effectiveStyles.position === "absolute";
    const extremeSides = ["top", "right", "bottom", "left"].filter(
      (side) => typeof resolvedBox[side] === "string" && isExtremeOffset(resolvedBox[side])
    );
    const hasExtremeEdge = extremeSides.length > 0;
    const hasExtremeTransform = typeof effectiveStyles.transform === "string" && parseTransformAnalysis(effectiveStyles.transform).some((i) => i.code === "EXTREME_TRANSFORM_OFFSET");
    if (isOutOfFlow && (hasExtremeEdge || hasExtremeTransform)) {
      const offscreenProps = ["position"];
      if (hasExtremeEdge) {
        for (const side of extremeSides) {
          if (hasOwn(effectiveStyles, side) && isExtremeOffset(effectiveStyles[side])) {
            offscreenProps.push(side);
          }
        }
        if (hasOwn(effectiveStyles, "inset")) {
          const expanded = expandInsetShorthand(effectiveStyles.inset);
          if (expanded && extremeSides.some((side) => isExtremeOffset(expanded[side]))) {
            offscreenProps.push("inset");
          }
        }
      }
      if (hasExtremeTransform) {
        offscreenProps.push("transform");
      }
      const severity = targetTier === TARGET_TIERS.DECORATIVE ? PRESERVATION_SEVERITIES.WARNING : PRESERVATION_SEVERITIES.ERROR;
      const target = severity === PRESERVATION_SEVERITIES.ERROR ? violations : warnings;
      target.push(
        makeFinding(
          "COMBINED_OFFSCREEN_POSITIONING",
          severity,
          "combined",
          `${effectiveStyles.position} positioning combined with extreme offset moves element off-screen`,
          { properties: uniqueStrings(offscreenProps), targetTier }
        )
      );
    }
    const coversW = coversViewportAxis(effectiveStyles.width, resolvedBox.left, resolvedBox.right, "vw");
    const coversH = coversViewportAxis(effectiveStyles.height, resolvedBox.top, resolvedBox.bottom, "vh");
    const zVal = typeof effectiveStyles.zIndex === "string" && /^[+-]?\d+$/.test(effectiveStyles.zIndex) ? Number(effectiveStyles.zIndex) : null;
    if (isOutOfFlow && coversW && coversH && zVal !== null && zVal >= POLICY_THRESHOLDS.OVERLAY_MIN_Z_INDEX) {
      const overlayProps = ["position", "zIndex"];
      const expandedInset = hasOwn(effectiveStyles, "inset") ? expandInsetShorthand(effectiveStyles.inset) : null;
      const wExplicitSize = typeof effectiveStyles.width === "string" && effectiveStyles.width !== "" && effectiveStyles.width !== "auto";
      const hExplicitSize = typeof effectiveStyles.height === "string" && effectiveStyles.height !== "" && effectiveStyles.height !== "auto";
      if (wExplicitSize) {
        overlayProps.push("width");
      } else {
        if (hasOwn(effectiveStyles, "left") && isZeroDimension(effectiveStyles.left)) overlayProps.push("left");
        if (hasOwn(effectiveStyles, "right") && isZeroDimension(effectiveStyles.right)) overlayProps.push("right");
        if (expandedInset && isZeroDimension(expandedInset.left) && isZeroDimension(expandedInset.right)) {
          overlayProps.push("inset");
        }
      }
      if (hExplicitSize) {
        overlayProps.push("height");
      } else {
        if (hasOwn(effectiveStyles, "top") && isZeroDimension(effectiveStyles.top)) overlayProps.push("top");
        if (hasOwn(effectiveStyles, "bottom") && isZeroDimension(effectiveStyles.bottom)) overlayProps.push("bottom");
        if (expandedInset && isZeroDimension(expandedInset.top) && isZeroDimension(expandedInset.bottom)) {
          overlayProps.push("inset");
        }
      }
      if (hasVisuallyObscuringBackground(effectiveStyles, resolvedBgColor)) {
        const obscuringBgProps = [];
        if (typeof resolvedBgColor === "string") {
          const parsed = parseColor(resolvedBgColor);
          if (parsed && parsed[3] >= POLICY_THRESHOLDS.OVERLAY_MIN_OPAQUE_ALPHA) {
            if (hasOwn(effectiveStyles, "backgroundColor") && (parseColor(effectiveStyles.backgroundColor)?.[3] ?? 0) >= POLICY_THRESHOLDS.OVERLAY_MIN_OPAQUE_ALPHA) {
              obscuringBgProps.push("backgroundColor");
            } else if (hasOwn(effectiveStyles, "background")) {
              obscuringBgProps.push("background");
            }
          }
        }
        if (obscuringBgProps.length === 0 && typeof effectiveStyles.background === "string" && effectiveStyles.background && effectiveStyles.background !== "none" && effectiveStyles.background !== "transparent") {
          obscuringBgProps.push("background");
        }
        violations.push(
          makeFinding(
            "COMBINED_FULLSCREEN_OVERLAY",
            PRESERVATION_SEVERITIES.ERROR,
            "combined",
            "Full-viewport opaque positioned overlay with high z-index can obscure page content",
            { properties: uniqueStrings([...overlayProps, ...obscuringBgProps]), targetTier }
          )
        );
      } else if (effectiveStyles.pointerEvents !== "none") {
        violations.push(
          makeFinding(
            "COMBINED_FULLSCREEN_INTERACTION_BLOCK",
            PRESERVATION_SEVERITIES.ERROR,
            "combined",
            "Full-viewport positioned layer with high z-index can intercept pointer interactions even without an opaque background",
            { properties: uniqueStrings(overlayProps), targetTier }
          )
        );
      } else {
        warnings.push(
          makeFinding(
            "SUSPICIOUS_TRANSPARENT_FULLSCREEN_LAYER",
            PRESERVATION_SEVERITIES.WARNING,
            "suspicious",
            "Transparent full-viewport positioned layer with high z-index (pointer-events: none)",
            { properties: uniqueStrings([...overlayProps, "pointerEvents"]), targetTier }
          )
        );
      }
    }
    if (typeof effectiveStyles.color === "string" && typeof resolvedBgColor === "string") {
      if (colorsEqual(effectiveStyles.color, resolvedBgColor)) {
        const severity = targetTier === TARGET_TIERS.DECORATIVE ? PRESERVATION_SEVERITIES.WARNING : PRESERVATION_SEVERITIES.ERROR;
        const target = severity === PRESERVATION_SEVERITIES.ERROR ? violations : warnings;
        const bgProp = hasOwn(effectiveStyles, "backgroundColor") ? "backgroundColor" : "background";
        target.push(
          makeFinding(
            "COMBINED_SAME_COLOR_CONCEALMENT",
            severity,
            "combined",
            `Text color "${effectiveStyles.color}" matches ${bgProp} "${resolvedBgColor}" and hides text`,
            { properties: ["color", bgProp], targetTier }
          )
        );
      }
    }
    return {
      allowed: violations.length === 0,
      effectiveStyles,
      violations,
      warnings,
      resolutions
    };
  }
  function uniqueStrings(list) {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const item of list) {
      if (typeof item === "string" && !seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
    return out;
  }

  // Architecture/dom-mutation-primitives.js
  var INSPECTOR_ID_REGEX2 = /^e\d+$/;
  var CONTAINER_ID_REGEX2 = /^c\d+$/;
  var HAS_OWN4 = Object.prototype.hasOwnProperty;
  var SUPPORTED_SHORTHAND_PROPERTIES = Object.freeze([
    "margin",
    "padding",
    "border",
    "borderWidth",
    "borderStyle",
    "borderColor",
    "borderTop",
    "borderRight",
    "borderBottom",
    "borderLeft",
    "borderRadius",
    "outline",
    "overflow",
    "gap",
    "flex",
    "flexFlow",
    "placeItems",
    "placeContent",
    "placeSelf",
    "gridColumn",
    "gridRow",
    "gridArea",
    "listStyle",
    "background",
    "scrollPadding",
    "scrollMargin"
  ]);
  var DEFERRED_SHORTHAND_PROPERTIES = Object.freeze([
    "transition",
    "animation"
  ]);
  function isStrictPlainObject3(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function getErrMessage(err) {
    return err instanceof Error ? err.message : String(err);
  }
  function checkElementConnected(el) {
    try {
      if (el.isConnected === false) {
        return { ok: false, code: "TARGET_DISCONNECTED", message: "Target element is disconnected from the document" };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, code: "DOM_READ_ERROR", message: `Failed to read target connectivity: ${getErrMessage(err)}` };
    }
  }
  function camelToKebab(prop) {
    if (typeof prop !== "string") return "";
    if (prop.startsWith("--")) return prop;
    return prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
  }
  var SUPPORTED_SHORTHAND_KEBAB_SET = new Set(SUPPORTED_SHORTHAND_PROPERTIES.map(camelToKebab));
  var DEFERRED_SHORTHAND_KEBAB_SET = new Set(DEFERRED_SHORTHAND_PROPERTIES.map(camelToKebab));
  function resolveMixedTarget(targetId, context) {
    if (typeof targetId !== "string" || !INSPECTOR_ID_REGEX2.test(targetId) && !CONTAINER_ID_REGEX2.test(targetId)) {
      return {
        ok: false,
        error: { code: "INVALID_TARGET_ID", message: `Invalid target ID "${String(targetId)}"` }
      };
    }
    let registry;
    let runtimeContainers;
    try {
      if (!isStrictPlainObject3(context)) {
        return {
          ok: false,
          error: { code: "INVALID_CONTEXT", message: "Target resolution context must be a plain object" }
        };
      }
      registry = HAS_OWN4.call(context, "registry") ? context.registry : void 0;
      runtimeContainers = HAS_OWN4.call(context, "runtimeContainers") ? context.runtimeContainers : void 0;
    } catch (err) {
      return {
        ok: false,
        error: { code: "INVALID_CONTEXT", message: `Failed to read resolution context: ${getErrMessage(err)}` }
      };
    }
    if (CONTAINER_ID_REGEX2.test(targetId)) {
      if (!(runtimeContainers instanceof Map)) {
        return {
          ok: false,
          error: {
            code: "MISSING_CONTAINER_STORE",
            message: `A Map (runtimeContainers) is required to resolve container "${targetId}"`
          }
        };
      }
      let el2;
      try {
        el2 = runtimeContainers.get(targetId) ?? null;
      } catch (err) {
        return {
          ok: false,
          error: {
            code: "CONTAINER_RESOLVE_ERROR",
            message: `Failed to resolve container "${targetId}": ${getErrMessage(err)}`
          }
        };
      }
      if (!el2 || typeof el2 !== "object") {
        return {
          ok: false,
          error: { code: "TARGET_NOT_FOUND", message: `Container "${targetId}" not found in runtimeContainers` }
        };
      }
      const conn2 = checkElementConnected(el2);
      if (!conn2.ok) {
        return { ok: false, error: { code: conn2.code, message: conn2.message } };
      }
      return { ok: true, el: el2, targetKind: "container" };
    }
    let validRegistry = false;
    try {
      validRegistry = typeof registry === "object" && registry !== null && typeof registry.resolve === "function" && Number.isInteger(registry.epoch);
    } catch (_) {
      validRegistry = false;
    }
    if (!validRegistry) {
      return {
        ok: false,
        error: { code: "MISSING_REGISTRY", message: `A valid live registry is required to resolve "${targetId}"` }
      };
    }
    let el;
    try {
      el = registry.resolve(targetId) ?? null;
    } catch (err) {
      return {
        ok: false,
        error: { code: "REGISTRY_RESOLVE_ERROR", message: `Failed to resolve "${targetId}": ${getErrMessage(err)}` }
      };
    }
    if (!el || typeof el !== "object") {
      return {
        ok: false,
        error: { code: "TARGET_NOT_FOUND", message: `Element "${targetId}" not found in registry` }
      };
    }
    const conn = checkElementConnected(el);
    if (!conn.ok) {
      return { ok: false, error: { code: conn.code, message: conn.message } };
    }
    return { ok: true, el, targetKind: "site" };
  }

  // Architecture/structural-engine.js
  var STRUCTURAL_UNDO_SCHEMA_VERSION = 2;
  var SUPPORTED_STRUCTURAL_OPS_V2_1_1 = Object.freeze([
    V2_OPERATION_TYPES.CREATE_CONTAINER
  ]);
  var SUPPORTED_STRUCTURAL_OPS_V2_1_2 = Object.freeze([
    V2_OPERATION_TYPES.CREATE_CONTAINER,
    V2_OPERATION_TYPES.GROUP
  ]);
  var DISALLOWED_GROUP_PARENT_DISPLAYS = /* @__PURE__ */ new Set([
    "flex",
    "inline-flex",
    "grid",
    "inline-grid",
    "table",
    "inline-table",
    "table-row-group",
    "table-header-group",
    "table-footer-group",
    "table-row",
    "contents"
  ]);
  var IMPORTANT_PATTERN = /!\s*important\b/i;
  var VALID_SAFETY_ACTIONS = /* @__PURE__ */ new Set(["skip", "keep"]);
  var VALID_SAFETY_PROTECTS = /* @__PURE__ */ new Set(["frame", "editable", "sensitive"]);
  var V2_CONTAINER_ALLOWED_ATTRS2 = /* @__PURE__ */ new Set([
    "data-component",
    "aria-label",
    "role",
    "dir",
    "lang"
  ]);
  var HAS_OWN5 = Object.prototype.hasOwnProperty;
  var NATIVE_NODE_CTOR = typeof Node === "function" ? Node : null;
  var NATIVE_GET_ROOT_NODE = NATIVE_NODE_CTOR && typeof NATIVE_NODE_CTOR.prototype?.getRootNode === "function" ? NATIVE_NODE_CTOR.prototype.getRootNode : null;
  var NATIVE_OWNER_DOC_GETTER = NATIVE_NODE_CTOR ? Object.getOwnPropertyDescriptor(NATIVE_NODE_CTOR.prototype, "ownerDocument")?.get ?? null : null;
  function isStrictPlainObject4(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function isValidWeakSet(value) {
    return value instanceof WeakSet;
  }
  function isValidRegistry(registry) {
    return typeof registry === "object" && registry !== null && typeof registry.resolve === "function" && Number.isInteger(registry.epoch);
  }
  function isValidSafetyDecision(decision) {
    if (!isStrictPlainObject4(decision)) return false;
    if (!HAS_OWN5.call(decision, "action") || !VALID_SAFETY_ACTIONS.has(decision.action)) return false;
    if (!HAS_OWN5.call(decision, "descend") || typeof decision.descend !== "boolean") return false;
    if (!HAS_OWN5.call(decision, "protect")) return false;
    if (decision.protect !== null && !VALID_SAFETY_PROTECTS.has(decision.protect)) return false;
    return true;
  }
  function camelToKebab2(prop) {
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
  function getErrMessage2(err) {
    return err instanceof Error ? err.message : String(err);
  }
  function readStyleSnapshot(el) {
    const existed = Boolean(el.hasAttribute("style"));
    const value = existed ? el.getAttribute("style") : null;
    const cssText = typeof el.style?.cssText === "string" ? el.style.cssText : "";
    return { existed, value, cssText };
  }
  function styleSnapshotsEqual(a, b) {
    return Boolean(a && b) && a.existed === b.existed && a.value === b.value && a.cssText === b.cssText;
  }
  function readAllNonStyleAttrs(el) {
    const attrs = /* @__PURE__ */ new Map();
    if (el.attributes && typeof el.attributes.length === "number") {
      for (let i = 0; i < el.attributes.length; i++) {
        const attr = el.attributes[i];
        if (!attr || typeof attr.name !== "string") continue;
        if (attr.name === "style") continue;
        attrs.set(attr.name, typeof attr.value === "string" ? attr.value : "");
      }
      return attrs;
    }
    return attrs;
  }
  function attrMapsEqual(a, b) {
    if (!(a instanceof Map) || !(b instanceof Map)) return false;
    if (a.size !== b.size) return false;
    for (const [k, v] of a.entries()) {
      if (!b.has(k) || b.get(k) !== v) return false;
    }
    return true;
  }
  function isOwnedContainer(el, ownedContainers) {
    if (!el || typeof el !== "object" || !isValidWeakSet(ownedContainers)) {
      return false;
    }
    return ownedContainers.has(el);
  }
  function hasOwnedDescendant(rootEl, ownedContainers) {
    if (!rootEl || typeof rootEl !== "object" || !isValidWeakSet(ownedContainers)) {
      return false;
    }
    const visited = /* @__PURE__ */ new Set([rootEl]);
    const stack = [];
    const pushChildren = (node) => {
      const children = node.children;
      if (!children || typeof children.length !== "number") return;
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i];
        if (child && typeof child === "object" && !visited.has(child)) {
          visited.add(child);
          stack.push(child);
        }
      }
    };
    pushChildren(rootEl);
    while (stack.length > 0) {
      const cur = stack.pop();
      if (ownedContainers.has(cur)) {
        return true;
      }
      pushChildren(cur);
    }
    return false;
  }
  function checkOwnedDescendantSafe(rootEl, ownedContainers) {
    try {
      return { ok: true, found: hasOwnedDescendant(rootEl, ownedContainers) };
    } catch (err) {
      return { ok: false, error: getErrMessage2(err) };
    }
  }
  function findOwnedAncestorSafe(startParent, ownedContainers) {
    const visited = /* @__PURE__ */ new Set();
    let cur = startParent;
    try {
      while (cur && typeof cur === "object" && !visited.has(cur)) {
        visited.add(cur);
        if (ownedContainers.has(cur)) return { ok: true, ancestor: cur };
        cur = cur.parentNode || null;
      }
      return { ok: true, ancestor: null };
    } catch (err) {
      return { ok: false, ancestor: null, error: getErrMessage2(err) };
    }
  }
  function findProtectedAncestor2(startParent) {
    const visited = /* @__PURE__ */ new Set();
    let cur = startParent;
    while (cur && typeof cur === "object" && !visited.has(cur)) {
      visited.add(cur);
      if (cur.nodeType !== 1) break;
      let safety;
      try {
        safety = classifyElement(cur);
      } catch (err) {
        return {
          node: cur,
          code: "PROTECTION_CHECK_ERROR",
          message: `safety.js classifyElement() threw on ancestor <${cur.localName || "unknown"}>: ${getErrMessage2(err)}`
        };
      }
      if (!isValidSafetyDecision(safety)) {
        return {
          node: cur,
          code: "PROTECTION_CHECK_ERROR",
          message: `Malformed safety decision on ancestor <${cur.localName || "unknown"}>`
        };
      }
      if (safety.action === "skip" || safety.protect !== null) {
        return {
          node: cur,
          code: "PROTECTED_PARENT",
          reason: safety.protect ?? "skip",
          message: `Insertion parent/ancestor <${cur.localName || "unknown"}> is protected (${safety.protect ?? "skip"})`
        };
      }
      cur = cur.parentNode || null;
    }
    return null;
  }
  function preflightFailure(code, message, details = void 0, epoch = null, diagnostics = []) {
    const error = details !== void 0 ? { code, message, details } : { code, message };
    return {
      schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
      success: false,
      phase: "preflight",
      status: "failed",
      epoch,
      createdCount: 0,
      failedCount: 0,
      skippedCount: 0,
      createdContainerIds: [],
      results: [],
      diagnostics,
      requiresRuntimeVerification: false,
      verification: {
        status: "skipped",
        checkedCount: 0,
        unverifiableCount: 0,
        findings: [],
        rollbacks: []
      },
      error,
      undoRecord: null
    };
  }
  function checkLightDomRoot(node, expectedDoc, label) {
    if (!node || typeof node !== "object") {
      return { ok: false, code: "SHADOW_ROOT_UNSUPPORTED", message: `${label} is missing or invalid` };
    }
    if (!expectedDoc) {
      return { ok: false, code: "MISSING_DOCUMENT", message: "Expected Document is required for light-DOM verification" };
    }
    try {
      if (NATIVE_NODE_CTOR !== null) {
        if (!(node instanceof NATIVE_NODE_CTOR)) {
          return {
            ok: false,
            code: "SHADOW_ROOT_UNSUPPORTED",
            message: `${label} is not a real DOM Node; refusing light-DOM verification`
          };
        }
        if (!NATIVE_GET_ROOT_NODE) {
          return {
            ok: false,
            code: "SHADOW_ROOT_UNSUPPORTED",
            message: `Native Node.prototype.getRootNode is unavailable; failing closed for ${label}`
          };
        }
        const ownerDoc = NATIVE_OWNER_DOC_GETTER ? NATIVE_OWNER_DOC_GETTER.call(node) : node.ownerDocument;
        if (ownerDoc !== expectedDoc) {
          return { ok: false, code: "FOREIGN_DOCUMENT_ANCHOR", message: `${label} belongs to a foreign document` };
        }
        const root2 = NATIVE_GET_ROOT_NODE.call(node);
        if (root2 !== expectedDoc) {
          return {
            ok: false,
            code: "SHADOW_ROOT_UNSUPPORTED",
            message: `${label} resides inside a ShadowRoot or non-document root; V2.1.1 supports light DOM only`
          };
        }
        return { ok: true };
      }
      if (node.ownerDocument !== expectedDoc) {
        return { ok: false, code: "FOREIGN_DOCUMENT_ANCHOR", message: `${label} belongs to a foreign document` };
      }
      if (typeof node.getRootNode !== "function") {
        return {
          ok: false,
          code: "SHADOW_ROOT_UNSUPPORTED",
          message: `${label} does not expose a callable getRootNode(); failing closed`
        };
      }
      const root = node.getRootNode();
      if (root !== expectedDoc) {
        return {
          ok: false,
          code: "SHADOW_ROOT_UNSUPPORTED",
          message: `${label} resides inside a ShadowRoot or non-document root; V2.1.1 supports light DOM only`
        };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        code: "SHADOW_ROOT_UNSUPPORTED",
        message: `Failed to verify light-DOM root for ${label}: ${getErrMessage2(err)}`
      };
    }
  }
  function isElementNode(node) {
    return Boolean(
      node && typeof node === "object" && node.nodeType === 1 && typeof node.insertBefore === "function"
    );
  }
  function findProtectedDescendantLive(rootEl) {
    const visited = /* @__PURE__ */ new Set();
    const stack = [rootEl];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (!cur || typeof cur !== "object" || visited.has(cur)) continue;
      visited.add(cur);
      if (cur.nodeType !== 1) continue;
      let safety;
      try {
        safety = classifyElement(cur);
      } catch (err) {
        return {
          node: cur,
          code: "PROTECTION_CHECK_ERROR",
          message: `safety.js classifyElement() threw on <${cur.localName || "unknown"}>: ${getErrMessage2(err)}`
        };
      }
      if (!isValidSafetyDecision(safety)) {
        return {
          node: cur,
          code: "PROTECTION_CHECK_ERROR",
          message: `Malformed safety decision on <${cur.localName || "unknown"}>`
        };
      }
      if (safety.action === "skip" || safety.protect !== null) {
        const isRoot = cur === rootEl;
        return {
          node: cur,
          code: isRoot ? "PROTECTED_TARGET" : "PROTECTED_SUBTREE_TARGET",
          reason: safety.protect ?? "skip",
          message: isRoot ? `Group target <${cur.localName || "unknown"}> is protected or skipped (${safety.protect ?? "skip"})` : `Group target contains protected or skipped descendant <${cur.localName || "unknown"}> (${safety.protect ?? "skip"})`
        };
      }
      let children;
      try {
        children = cur.children;
      } catch (err) {
        return {
          node: cur,
          code: "PROTECTION_CHECK_ERROR",
          message: `Failed to inspect children of <${cur.localName || "unknown"}>: ${getErrMessage2(err)}`
        };
      }
      if (children && typeof children.length === "number") {
        for (let i = children.length - 1; i >= 0; i--) {
          const child = children[i];
          if (child && typeof child === "object" && !visited.has(child)) {
            stack.push(child);
          }
        }
      }
    }
    return null;
  }
  function isWhitespaceTextNode(node) {
    if (!node || node.nodeType !== 3) return false;
    const text = typeof node.nodeValue === "string" ? node.nodeValue : typeof node.textContent === "string" ? node.textContent : null;
    return text !== null && /^\s*$/.test(text);
  }
  function hasOnlyWhitespaceBetween(startNode, endNode) {
    if (!startNode) return false;
    let cur = startNode.nextSibling || null;
    const visited = /* @__PURE__ */ new Set();
    while (cur !== endNode) {
      if (cur === null || visited.has(cur)) return false;
      visited.add(cur);
      if (!isWhitespaceTextNode(cur)) return false;
      cur = cur.nextSibling || null;
    }
    return true;
  }
  function checkContiguousGroupSiblings(parentEl, targetEls) {
    if (!Array.isArray(targetEls) || targetEls.length === 0) {
      return { ok: false, code: "INVALID_GROUP_TARGETS", message: "Group targets must be a non-empty array" };
    }
    const targetSet = /* @__PURE__ */ new Set();
    for (let i = 0; i < targetEls.length; i++) {
      const el = targetEls[i];
      if (targetSet.has(el)) {
        return { ok: false, code: "DUPLICATE_GROUP_TARGET", message: "Group targets must refer to distinct DOM elements" };
      }
      targetSet.add(el);
      if (el.parentNode !== parentEl) {
        return { ok: false, code: "GROUP_TARGETS_PARENT_MISMATCH", message: "All group targets must share the exact same live parentNode" };
      }
    }
    const childNodes = parentEl.childNodes;
    if (!childNodes || typeof childNodes.length !== "number") {
      return { ok: false, code: "GROUP_TARGETS_NOT_CONTIGUOUS", message: "Parent childNodes is unavailable; failing closed" };
    }
    const indices = [];
    for (const el of targetEls) {
      let idx = -1;
      for (let i = 0; i < childNodes.length; i++) {
        if (childNodes[i] === el) {
          idx = i;
          break;
        }
      }
      if (idx < 0) {
        return { ok: false, code: "GROUP_TARGETS_NOT_DIRECT_CHILDREN", message: "Group target is not present in parent childNodes" };
      }
      indices.push(idx);
    }
    for (let i = 0; i < indices.length - 1; i++) {
      if (indices[i + 1] < indices[i]) {
        return { ok: false, code: "GROUP_TARGETS_OUT_OF_ORDER", message: "Group targets do not match live DOM order" };
      }
    }
    const start = indices[0];
    const end = indices[indices.length - 1];
    let expectedTargetIdx = 0;
    for (let i = start; i <= end; i++) {
      const node = childNodes[i];
      if (node === targetEls[expectedTargetIdx]) {
        expectedTargetIdx++;
        continue;
      }
      if (node && node.nodeType === 8) {
        return { ok: false, code: "INTERVENING_COMMENT_NODE", message: "Comment node sits between grouped targets; refusing to group" };
      }
      if (node && node.nodeType === 3) {
        const text = typeof node.nodeValue === "string" ? node.nodeValue : typeof node.textContent === "string" ? node.textContent : null;
        if (text === null || !/^\s*$/.test(text)) {
          return { ok: false, code: "INTERVENING_TEXT_NODE", message: "Non-whitespace text node sits between grouped targets; refusing to group" };
        }
        continue;
      }
      return { ok: false, code: "GROUP_TARGETS_NOT_CONTIGUOUS", message: "Unexpected intervening node sits between grouped targets" };
    }
    if (expectedTargetIdx !== targetEls.length) {
      return { ok: false, code: "GROUP_TARGETS_NOT_CONTIGUOUS", message: "Group targets could not be matched contiguously in parent" };
    }
    return { ok: true };
  }
  function checkParentComputedDisplay(parentEl, doc) {
    const view = doc?.defaultView ?? null;
    if (!view || typeof view.getComputedStyle !== "function") {
      return { ok: true };
    }
    let display;
    try {
      const cs = view.getComputedStyle(parentEl);
      display = typeof cs?.display === "string" ? cs.display.trim().toLowerCase() : "";
    } catch (err) {
      return { ok: false, code: "PRECONDITION_CHANGED", message: `Failed to read computed display for group parent: ${getErrMessage2(err)}` };
    }
    if (!display) {
      return { ok: false, code: "PRECONDITION_CHANGED", message: "Computed display for group parent is unavailable; failing closed" };
    }
    if (DISALLOWED_GROUP_PARENT_DISPLAYS.has(display)) {
      return {
        ok: false,
        code: "DISALLOWED_PARENT_DISPLAY",
        message: `Cannot group direct children inside parent with computed display "${display}"`
      };
    }
    return { ok: true };
  }
  function checkLiveGroupContentModel(parentEl, containerTag, containerRole, targetEls) {
    let parentTag;
    let parentRole;
    const childTags = [];
    const childRoles = [];
    try {
      parentTag = parentEl.localName;
      parentRole = typeof parentEl.getAttribute === "function" ? parentEl.getAttribute("role") : null;
      for (const el of targetEls) {
        childTags.push(el.localName);
        childRoles.push(typeof el.getAttribute === "function" ? el.getAttribute("role") : null);
      }
    } catch (err) {
      return { ok: false, code: "PRECONDITION_CHANGED", message: `Failed to read live group content-model metadata: ${getErrMessage2(err)}` };
    }
    const res = validateGroupContentModel({
      parentTag,
      parentRole,
      containerTag,
      containerRole,
      childTags,
      childRoles
    });
    if (!res.valid) {
      return {
        ok: false,
        code: res.errors[0]?.code || "INVALID_GROUP_CONTENT_MODEL",
        message: res.errors[0]?.message || "Live group violates HTML content model"
      };
    }
    return { ok: true };
  }
  function safeDeref(weakRef) {
    if (weakRef === null) return { ok: true, value: null };
    if (!weakRef || typeof weakRef.deref !== "function") {
      return { ok: false, value: void 0 };
    }
    try {
      return { ok: true, value: weakRef.deref() };
    } catch (_) {
      return { ok: false, value: void 0 };
    }
  }
  function isMoveEntryMovable(entry) {
    return entry && entry.uncertain !== true && entry.outcomeUnverified !== true && entry.containerRemoved !== true && entry.lastObservation?.state !== "unreachable_gc";
  }
  function isEntryObservable(entry) {
    return entry && entry.uncertain !== true && entry.outcomeUnverified !== true && entry.lastObservation?.state !== "unreachable_gc";
  }
  function isEntryMovable(entry) {
    if (!entry) return false;
    if (entry.kind === "move") return isMoveEntryMovable(entry);
    if (entry.kind === "createContainer") {
      return entry.uncertain !== true && entry.outcomeUnverified !== true;
    }
    return false;
  }
  function validateContext(context) {
    try {
      if (!isStrictPlainObject4(context)) {
        return { ok: false, code: "INVALID_CONTEXT", message: "Execution context must be a plain object" };
      }
      const { registry, expectedEpoch, expectedHost, rootElement, ownedContainers } = context;
      const explicitDoc = HAS_OWN5.call(context, "document") ? context.document : void 0;
      if (!isValidWeakSet(ownedContainers)) {
        return {
          ok: false,
          code: "MISSING_OWNERSHIP_STORE",
          message: "A valid caller-owned WeakSet (`ownedContainers`) is required"
        };
      }
      if (!isValidRegistry(registry)) {
        return {
          ok: false,
          code: "MISSING_REGISTRY",
          message: "A valid Inspector registry with resolve() and integer epoch is required"
        };
      }
      if (!Number.isInteger(expectedEpoch)) {
        return { ok: false, code: "INVALID_EXPECTED_EPOCH", message: "expectedEpoch must be an integer" };
      }
      if (registry.epoch !== expectedEpoch) {
        return {
          ok: false,
          code: "STALE_INSPECTION",
          message: `Inspection epoch mismatch (expected ${expectedEpoch}, registry ${registry.epoch})`,
          epoch: expectedEpoch
        };
      }
      if (expectedHost !== void 0 && typeof expectedHost !== "string") {
        return { ok: false, code: "INVALID_EXPECTED_HOST", message: "expectedHost must be a string when provided", epoch: expectedEpoch };
      }
      const doc = explicitDoc ?? rootElement?.ownerDocument ?? globalThis.document ?? null;
      if (!doc || typeof doc.createElement !== "function") {
        return {
          ok: false,
          code: "MISSING_DOCUMENT",
          message: "A valid Document with createElement() is required",
          epoch: expectedEpoch
        };
      }
      return {
        ok: true,
        registry,
        expectedEpoch,
        expectedHost,
        rootElement: rootElement ?? doc.documentElement ?? null,
        ownedContainers,
        doc
      };
    } catch (err) {
      return {
        ok: false,
        code: "INVALID_CONTEXT",
        message: `Failed to inspect execution context: ${getErrMessage2(err)}`
      };
    }
  }
  function readGlobalCssVarsFromSnapshot(globalConfig) {
    if (!isStrictPlainObject4(globalConfig)) {
      return { ok: false, code: "INVALID_GLOBAL_CONFIG", message: "Validated globalConfig snapshot must be a plain object" };
    }
    if (HAS_OWN5.call(globalConfig, "colorScheme") && globalConfig.colorScheme !== void 0 && (typeof globalConfig.colorScheme !== "string" || !ALLOWED_COLOR_SCHEMES.has(globalConfig.colorScheme))) {
      return { ok: false, code: "INVALID_GLOBAL_CONFIG", message: "Validated globalConfig.colorScheme is invalid" };
    }
    if (!HAS_OWN5.call(globalConfig, "cssVariables") || globalConfig.cssVariables === void 0) {
      return { ok: true, vars: {} };
    }
    const vars = globalConfig.cssVariables;
    if (!isStrictPlainObject4(vars)) {
      return { ok: false, code: "INVALID_GLOBAL_CONFIG", message: "Validated globalConfig.cssVariables must be a plain object" };
    }
    const out = {};
    for (const [k, v] of Object.entries(vars)) {
      if (!CSS_VARIABLE_NAME_REGEX.test(k) || typeof v !== "string") {
        return {
          ok: false,
          code: "INVALID_GLOBAL_CONFIG",
          message: `Invalid global CSS variable entry "${k}" in snapshot`
        };
      }
      out[k] = v;
    }
    return { ok: true, vars: Object.freeze(out) };
  }
  function rollbackCreateContainerEntry(entry, ownedContainers, mode = "undo", removedNextMap = null) {
    const errorPrefix = mode === "rollback" ? "ROLLBACK" : "UNDO";
    const containerId = typeof entry?.containerId === "string" ? entry.containerId : "";
    const operationId = typeof entry?.operationId === "string" ? entry.operationId : "";
    if (entry?.uncertain === true || entry?.outcomeUnverified === true) {
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "conflict",
        verified: false,
        error: {
          code: `${errorPrefix}_STRUCTURE_CONFLICT`,
          message: `Container "${containerId}" insertion outcome is uncertain; skipping destructive removal`
        }
      };
    }
    let el = null;
    try {
      el = entry?.containerRef && typeof entry.containerRef.deref === "function" ? entry.containerRef.deref() : null;
    } catch (err) {
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "failed",
        verified: false,
        error: { code: "INVALID_UNDO_RECORD", message: `Failed to dereference container "${containerId}": ${getErrMessage2(err)}` }
      };
    }
    if (!el) {
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "failed",
        verified: false,
        error: { code: "TARGET_GC", message: `Container "${containerId}" is no longer available in memory` }
      };
    }
    if (!ownedContainers.has(el)) {
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "conflict",
        verified: false,
        error: {
          code: "UNOWNED_CONTAINER",
          message: `Element for "${containerId}" is not registered in ownedContainers; refusing removal`
        }
      };
    }
    let isConnected;
    let currentParent;
    let expectedParent;
    let childCount;
    try {
      isConnected = el.isConnected !== false;
      currentParent = el.parentNode || null;
      expectedParent = entry.expectedParentRef && typeof entry.expectedParentRef.deref === "function" ? entry.expectedParentRef.deref() : null;
      childCount = el.childNodes && typeof el.childNodes.length === "number" ? el.childNodes.length : -1;
    } catch (err) {
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "conflict",
        verified: false,
        error: {
          code: `${errorPrefix}_STRUCTURE_CONFLICT`,
          message: `Failed to inspect live state for container "${containerId}": ${getErrMessage2(err)}`
        }
      };
    }
    if (!isConnected || currentParent === null) {
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "conflict",
        verified: false,
        error: {
          code: "TARGET_DISCONNECTED",
          message: `Container "${containerId}" is already disconnected or removed externally`
        }
      };
    }
    if (!expectedParent || currentParent !== expectedParent) {
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "conflict",
        verified: false,
        error: {
          code: `${errorPrefix}_STRUCTURE_CONFLICT`,
          message: `Container "${containerId}" was moved to a different parent externally; leaving untouched`
        }
      };
    }
    let currentNext = null;
    let expectedNext = null;
    try {
      currentNext = el.nextSibling || null;
      if (entry.expectedNextRef && typeof entry.expectedNextRef.deref === "function") {
        expectedNext = entry.expectedNextRef.deref() ?? void 0;
        if (expectedNext === void 0) {
          return {
            operationId,
            containerId,
            kind: "createContainer",
            status: "conflict",
            verified: false,
            error: {
              code: `${errorPrefix}_STRUCTURE_CONFLICT`,
              message: `Original next sibling for container "${containerId}" is no longer available in memory; leaving untouched`
            }
          };
        }
      } else if (entry.expectedNextRef !== null) {
        return {
          operationId,
          containerId,
          kind: "createContainer",
          status: "conflict",
          verified: false,
          error: {
            code: `${errorPrefix}_STRUCTURE_CONFLICT`,
            message: `Missing expectedNextRef for container "${containerId}"; leaving untouched`
          }
        };
      }
      if (removedNextMap instanceof Map) {
        const seen = /* @__PURE__ */ new Set();
        while (expectedNext && removedNextMap.has(expectedNext) && !seen.has(expectedNext)) {
          seen.add(expectedNext);
          expectedNext = removedNextMap.get(expectedNext);
        }
      }
    } catch (err) {
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "conflict",
        verified: false,
        error: {
          code: `${errorPrefix}_STRUCTURE_CONFLICT`,
          message: `Failed to verify sibling position for container "${containerId}": ${getErrMessage2(err)}`
        }
      };
    }
    if (currentNext !== expectedNext) {
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "conflict",
        verified: false,
        error: {
          code: `${errorPrefix}_STRUCTURE_CONFLICT`,
          message: `Container "${containerId}" sibling position changed (external reorder or anchor movement); leaving untouched`
        }
      };
    }
    if (childCount !== 0) {
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "conflict",
        verified: false,
        error: {
          code: `${errorPrefix}_CONTAINER_NOT_EMPTY`,
          message: `Container "${containerId}" contains ${childCount < 0 ? "unknown" : childCount} unexpected child node(s); refusing removal`
        }
      };
    }
    try {
      if (typeof el.localName !== "string" || el.localName.toLowerCase() !== entry.expectedTag) {
        return {
          operationId,
          containerId,
          kind: "createContainer",
          status: "conflict",
          verified: false,
          error: {
            code: `${errorPrefix}_CONTAINER_MODIFIED`,
            message: `Container "${containerId}" tag no longer matches expected <${entry.expectedTag}>`
          }
        };
      }
      const currentStyle = readStyleSnapshot(el);
      if (!styleSnapshotsEqual(currentStyle, entry.expectedStyle)) {
        return {
          operationId,
          containerId,
          kind: "createContainer",
          status: "conflict",
          verified: false,
          error: {
            code: `${errorPrefix}_CONTAINER_MODIFIED`,
            message: `Container "${containerId}" inline style was modified externally; leaving untouched`
          }
        };
      }
      const currentAttrs = readAllNonStyleAttrs(el);
      if (!attrMapsEqual(currentAttrs, entry.expectedAttrs)) {
        return {
          operationId,
          containerId,
          kind: "createContainer",
          status: "conflict",
          verified: false,
          error: {
            code: `${errorPrefix}_CONTAINER_MODIFIED`,
            message: `Container "${containerId}" attributes were modified externally; leaving untouched`
          }
        };
      }
    } catch (err) {
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "conflict",
        verified: false,
        error: {
          code: `${errorPrefix}_STRUCTURE_CONFLICT`,
          message: `Failed to verify container "${containerId}" integrity: ${getErrMessage2(err)}`
        }
      };
    }
    try {
      el.remove();
    } catch (err) {
      try {
        if (el.isConnected === false && el.parentNode === null) {
          return {
            operationId,
            containerId,
            kind: "createContainer",
            status: mode === "rollback" ? "rolled-back" : "restored",
            verified: true,
            partialThrow: true
          };
        }
      } catch (_) {
        return {
          operationId,
          containerId,
          kind: "createContainer",
          status: "conflict",
          verified: false,
          outcomeUnverified: true,
          error: {
            code: `${errorPrefix}_STRUCTURE_CONFLICT`,
            message: `Container "${containerId}" removal threw and post-removal state could not be verified: ${getErrMessage2(err)}`
          }
        };
      }
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "failed",
        verified: false,
        error: { code: "DOM_RESTORE_ERROR", message: getErrMessage2(err) }
      };
    }
    try {
      if (el.isConnected !== false || el.parentNode !== null) {
        return {
          operationId,
          containerId,
          kind: "createContainer",
          status: "failed",
          verified: false,
          error: {
            code: "ROLLBACK_VERIFICATION_FAILED",
            message: `Container "${containerId}" remained connected after remove()`
          }
        };
      }
    } catch (err) {
      return {
        operationId,
        containerId,
        kind: "createContainer",
        status: "conflict",
        verified: false,
        outcomeUnverified: true,
        error: {
          code: `${errorPrefix}_STRUCTURE_CONFLICT`,
          message: `Post-removal verification threw for "${containerId}": ${getErrMessage2(err)}`
        }
      };
    }
    return {
      operationId,
      containerId,
      kind: "createContainer",
      status: mode === "rollback" ? "rolled-back" : "restored",
      verified: true,
      _removedEl: el,
      _removedNext: currentNext
    };
  }
  function checkAlreadyRestoredPosition(entry, target, W, origParent, ownedContainers, groupEntries, expectedDoc) {
    let parentConnected;
    try {
      parentConnected = origParent.isConnected !== false;
    } catch (err) {
      return { status: "unverifiable", message: `Failed to read original parent connectivity: ${getErrMessage2(err)}` };
    }
    if (!parentConnected) {
      return { status: "unproven", reason: "ORIGINAL_PARENT_DISCONNECTED" };
    }
    const targetRoot = checkLightDomRoot(target, expectedDoc, `Target "${entry.targetId}"`);
    const parentRoot = checkLightDomRoot(origParent, expectedDoc, `Original parent of "${entry.targetId}"`);
    if (!targetRoot.ok || !parentRoot.ok) {
      return { status: "unverifiable", message: !targetRoot.ok ? targetRoot.message : parentRoot.message };
    }
    let curNext;
    let curPrev;
    try {
      curNext = target.nextSibling || null;
      curPrev = target.previousSibling || null;
    } catch (err) {
      return { status: "unverifiable", message: `Failed to read live siblings of "${entry.targetId}": ${getErrMessage2(err)}` };
    }
    if (entry.originalNextRef === null) {
      if (curNext !== null) {
        return { status: "unproven", reason: "RIGHT_NEIGHBOR_MISMATCH" };
      }
    } else {
      const nextDeref = safeDeref(entry.originalNextRef);
      if (!nextDeref.ok || !nextDeref.value) {
        return { status: "unproven", reason: "RIGHT_NEIGHBOR_UNAVAILABLE" };
      }
      const origNext = nextDeref.value;
      let nextOk = false;
      try {
        nextOk = origNext.isConnected !== false && origNext.parentNode === origParent && curNext === origNext;
      } catch (err) {
        return { status: "unverifiable", message: `Failed to inspect original next sibling of "${entry.targetId}": ${getErrMessage2(err)}` };
      }
      if (!nextOk) {
        return { status: "unproven", reason: "RIGHT_NEIGHBOR_MISMATCH" };
      }
    }
    if (entry.originalPrevRef === null) {
      if (curPrev === null) {
        return { status: "already_restored" };
      }
      return { status: "unproven", reason: "LEFT_NEIGHBOR_MISMATCH" };
    }
    const prevDeref = safeDeref(entry.originalPrevRef);
    if (!prevDeref.ok || !prevDeref.value) {
      return { status: "unproven", reason: "LEFT_NEIGHBOR_UNAVAILABLE" };
    }
    const origPrev = prevDeref.value;
    try {
      if (origPrev.isConnected !== false && origPrev.parentNode === origParent && curPrev === origPrev) {
        return { status: "already_restored" };
      }
    } catch (err) {
      return { status: "unverifiable", message: `Failed to inspect original previous sibling of "${entry.targetId}": ${getErrMessage2(err)}` };
    }
    if (entry.containerRemoved === true || entry.moveIndex <= 0) {
      return { status: "unproven", reason: "LEFT_NEIGHBOR_MISMATCH" };
    }
    if (!W || !ownedContainers.has(W) || curPrev !== W) {
      return { status: "unproven", reason: "LEFT_NEIGHBOR_MISMATCH" };
    }
    let wConnected;
    let wParent;
    let wPrev;
    try {
      wConnected = W.isConnected !== false;
      wParent = W.parentNode || null;
      wPrev = W.previousSibling || null;
    } catch (err) {
      return { status: "unverifiable", message: `Failed to inspect container "${entry.containerId}": ${getErrMessage2(err)}` };
    }
    if (!wConnected || wParent !== origParent) {
      return { status: "unproven", reason: "CONTAINER_DISPLACED" };
    }
    const wRoot = checkLightDomRoot(W, expectedDoc, `Container "${entry.containerId}"`);
    if (!wRoot.ok) {
      return { status: "unverifiable", message: wRoot.message };
    }
    if (!Array.isArray(groupEntries) || groupEntries.length <= entry.moveIndex) {
      return { status: "unproven", reason: "PREFIX_INCOMPLETE" };
    }
    for (let j = 0; j < entry.moveIndex; j++) {
      const prefixEntry = groupEntries[j];
      if (!prefixEntry || prefixEntry.moveIndex !== j || prefixEntry.containerId !== entry.containerId) {
        return { status: "unproven", reason: "PREFIX_INCOMPLETE" };
      }
      const pDeref = safeDeref(prefixEntry.targetRef);
      if (!pDeref.ok || !pDeref.value) {
        return { status: "unproven", reason: "PREFIX_MEMBER_MISSING" };
      }
      const pEl = pDeref.value;
      let pOk = false;
      try {
        pOk = pEl.isConnected !== false && pEl.parentNode === W;
      } catch (err) {
        return { status: "unverifiable", message: `Failed to inspect prefix member "${prefixEntry.targetId}": ${getErrMessage2(err)}` };
      }
      if (!pOk) {
        return { status: "unproven", reason: "PREFIX_MEMBER_MISSING" };
      }
    }
    const firstEntry = groupEntries[0];
    const firstParentDeref = safeDeref(firstEntry.originalParentRef);
    if (!firstParentDeref.ok || firstParentDeref.value !== origParent) {
      return { status: "unproven", reason: "FIRST_MEMBER_PARENT_MISMATCH" };
    }
    if (firstEntry.originalPrevRef === null) {
      if (wPrev !== null) {
        return { status: "unproven", reason: "CONTAINER_LEFT_BOUNDARY_SHIFTED" };
      }
      return { status: "already_restored" };
    }
    const firstPrevDeref = safeDeref(firstEntry.originalPrevRef);
    if (!firstPrevDeref.ok || !firstPrevDeref.value) {
      return { status: "unproven", reason: "FIRST_MEMBER_PREV_UNAVAILABLE" };
    }
    const firstPrev = firstPrevDeref.value;
    let firstPrevOk = false;
    try {
      firstPrevOk = firstPrev.isConnected !== false && firstPrev.parentNode === origParent && wPrev === firstPrev;
    } catch (err) {
      return { status: "unverifiable", message: `Failed to inspect first member predecessor: ${getErrMessage2(err)}` };
    }
    if (!firstPrevOk) {
      return { status: "unproven", reason: "CONTAINER_LEFT_BOUNDARY_SHIFTED" };
    }
    return { status: "already_restored" };
  }
  function rollbackMoveEntry(entry, ownedContainers, mode, ctx) {
    const { removedNextMap, groupEntries, explicitDoc } = ctx;
    const errorPrefix = mode === "rollback" ? "ROLLBACK" : "UNDO";
    const operationId = typeof entry?.operationId === "string" ? entry.operationId : "";
    const containerId = typeof entry?.containerId === "string" ? entry.containerId : "";
    const targetId = typeof entry?.targetId === "string" ? entry.targetId : "";
    const now = Date.now();
    const makeOutcome = (status, classification, extra = {}) => ({
      operationId,
      containerId,
      targetId,
      kind: "move",
      status,
      classification,
      verified: status === "restored" || status === "rolled-back",
      mutated: extra.mutated ?? false,
      ...extra.outcomeUnverified ? { outcomeUnverified: true } : {},
      ...extra.possiblyChanged ? { possiblyChanged: true } : {},
      ...extra.partialThrow ? { partialThrow: true } : {},
      ...extra.error ? { error: extra.error } : {},
      _observedState: extra.observedState ?? classification,
      _observedCode: extra.error?.code ?? classification,
      _observedAt: now,
      _markUncertain: Boolean(extra.markUncertain)
    });
    if (entry?.uncertain === true || entry?.outcomeUnverified === true) {
      return makeOutcome("conflict", "unverifiable", {
        outcomeUnverified: true,
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Move of "${targetId}" has an uncertain outcome; refusing automatic restoration`
        }
      });
    }
    const targetDeref = safeDeref(entry.targetRef);
    const wDeref = safeDeref(entry.containerRef);
    const parentDeref = safeDeref(entry.originalParentRef);
    const prevDeref = safeDeref(entry.originalPrevRef);
    const target = targetDeref.ok ? targetDeref.value : void 0;
    const W = wDeref.ok ? wDeref.value : void 0;
    const origParent = parentDeref.ok ? parentDeref.value : void 0;
    const origPrev = prevDeref.ok ? prevDeref.value : void 0;
    if (target === void 0 || target === null) {
      return makeOutcome("conflict", "unreachable_gc", {
        error: {
          code: "TARGET_GC",
          message: `Target "${targetId}" is no longer reachable in memory; cannot restore`
        }
      });
    }
    let targetConnected;
    let targetParent;
    let expectedDoc = explicitDoc ?? null;
    try {
      targetConnected = target.isConnected !== false;
      targetParent = target.parentNode || null;
      if (!expectedDoc && origParent) {
        expectedDoc = origParent.ownerDocument ?? null;
      }
    } catch (err) {
      return makeOutcome("conflict", "unverifiable", {
        outcomeUnverified: true,
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Failed to inspect live state for target "${targetId}": ${getErrMessage2(err)}`
        }
      });
    }
    if (origParent && targetConnected && targetParent === origParent) {
      const posCheck = checkAlreadyRestoredPosition(
        entry,
        target,
        W,
        origParent,
        ownedContainers,
        groupEntries,
        expectedDoc
      );
      if (posCheck.status === "already_restored") {
        return makeOutcome(mode === "rollback" ? "rolled-back" : "restored", "already_restored", {
          mutated: false
        });
      }
      if (posCheck.status === "unverifiable") {
        return makeOutcome("conflict", "unverifiable", {
          outcomeUnverified: true,
          error: {
            code: `${errorPrefix}_MOVE_CONFLICT`,
            message: posCheck.message
          }
        });
      }
      return makeOutcome("conflict", "moved_elsewhere", {
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Target "${targetId}" is in original parent but original position is unproven (${posCheck.reason}); leaving untouched`
        }
      });
    }
    if (entry.containerRemoved === true) {
      if (!targetConnected && targetParent === W) {
        return makeOutcome("conflict", "in_detached_container", {
          error: {
            code: "CONTAINER_ALREADY_REMOVED",
            message: `Container "${containerId}" was already removed; refusing to pull "${targetId}" from detached container`
          }
        });
      }
      if (!targetConnected && targetParent === null) {
        return makeOutcome("conflict", "detached_current", {
          error: {
            code: "TARGET_DETACHED",
            message: `Target "${targetId}" is currently detached and container "${containerId}" was already removed`
          }
        });
      }
      return makeOutcome("conflict", "moved_elsewhere", {
        error: {
          code: targetParent === W ? "CONTAINER_REINSERTED_EXTERNALLY" : "CONTAINER_ALREADY_REMOVED",
          message: targetParent === W ? `Container "${containerId}" was reinserted externally after removal; leaving "${targetId}" untouched` : `Target "${targetId}" is outside removed container "${containerId}"; leaving untouched`
        }
      });
    }
    if (!targetConnected && targetParent === null) {
      return makeOutcome("conflict", "detached_current", {
        error: {
          code: "TARGET_DETACHED",
          message: `Target "${targetId}" is currently detached; never recreating or reinserting`
        }
      });
    }
    if (!targetConnected && targetParent === W) {
      return makeOutcome("conflict", "in_detached_container", {
        error: {
          code: "TARGET_DISCONNECTED",
          message: `Container "${containerId}" is detached while holding "${targetId}"; refusing to resurrect into live DOM`
        }
      });
    }
    if (!W || targetParent !== W) {
      return makeOutcome("conflict", "moved_elsewhere", {
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Target "${targetId}" was moved outside container "${containerId}" externally; leaving untouched`
        }
      });
    }
    if (!ownedContainers.has(W)) {
      return makeOutcome("conflict", "moved_elsewhere", {
        error: {
          code: "UNOWNED_CONTAINER",
          message: `Container "${containerId}" is not registered in ownedContainers; refusing move restoration`
        }
      });
    }
    if (!origParent) {
      return makeOutcome("conflict", "unreachable_gc", {
        error: {
          code: "TARGET_GC",
          message: `Original parent for "${targetId}" is no longer available in memory`
        }
      });
    }
    let wConnected;
    let wParent;
    let wPrev;
    let wNext;
    let origParentConnected;
    try {
      wConnected = W.isConnected !== false;
      wParent = W.parentNode || null;
      wPrev = W.previousSibling || null;
      wNext = W.nextSibling || null;
      origParentConnected = origParent.isConnected !== false;
    } catch (err) {
      return makeOutcome("conflict", "unverifiable", {
        outcomeUnverified: true,
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Failed to inspect live container/parent state for "${targetId}": ${getErrMessage2(err)}`
        }
      });
    }
    if (!wConnected || !origParentConnected || wParent !== origParent) {
      return makeOutcome("conflict", "moved_elsewhere", {
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Container "${containerId}" is no longer connected inside the original parent; leaving "${targetId}" untouched`
        }
      });
    }
    const tRoot = checkLightDomRoot(target, expectedDoc, `Target "${targetId}"`);
    const wRoot = checkLightDomRoot(W, expectedDoc, `Container "${containerId}"`);
    const pRoot = checkLightDomRoot(origParent, expectedDoc, `Original parent of "${targetId}"`);
    if (!tRoot.ok || !wRoot.ok || !pRoot.ok) {
      const bad = !tRoot.ok ? tRoot : !wRoot.ok ? wRoot : pRoot;
      return makeOutcome("conflict", "unverifiable", {
        outcomeUnverified: true,
        error: { code: bad.code, message: bad.message }
      });
    }
    if (entry.moveIndex === 0) {
      if (entry.originalPrevRef === null) {
        if (wPrev !== null) {
          return makeOutcome("conflict", "moved_elsewhere", {
            error: {
              code: `${errorPrefix}_MOVE_CONFLICT`,
              message: `Container "${containerId}" is no longer the first child where "${targetId}" originally sat`
            }
          });
        }
      } else {
        if (origPrev === void 0 || origPrev === null) {
          return makeOutcome("conflict", "moved_elsewhere", {
            error: {
              code: `${errorPrefix}_MOVE_CONFLICT`,
              message: `Original predecessor for first group member "${targetId}" is unavailable; refusing restoration`
            }
          });
        }
        let firstPrevOk = false;
        try {
          firstPrevOk = origPrev.isConnected !== false && origPrev.parentNode === origParent && wPrev === origPrev;
        } catch (err) {
          return makeOutcome("conflict", "unverifiable", {
            outcomeUnverified: true,
            error: {
              code: `${errorPrefix}_MOVE_CONFLICT`,
              message: `Failed to verify original predecessor for "${targetId}": ${getErrMessage2(err)}`
            }
          });
        }
        if (!firstPrevOk) {
          return makeOutcome("conflict", "moved_elsewhere", {
            error: {
              code: `${errorPrefix}_MOVE_CONFLICT`,
              message: `Container "${containerId}" no longer immediately follows "${targetId}"'s original predecessor; refusing restoration`
            }
          });
        }
      }
    }
    const nextDeref = safeDeref(entry.originalNextRef ?? null);
    if (!nextDeref.ok || nextDeref.value === void 0) {
      return makeOutcome("conflict", "moved_elsewhere", {
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Original next sibling for "${targetId}" is no longer available in memory; leaving untouched`
        }
      });
    }
    let resolvedNext = nextDeref.value;
    if (removedNextMap instanceof Map) {
      const seenNodes = /* @__PURE__ */ new Set();
      while (resolvedNext && removedNextMap.has(resolvedNext) && !seenNodes.has(resolvedNext)) {
        seenNodes.add(resolvedNext);
        resolvedNext = removedNextMap.get(resolvedNext);
      }
    }
    if (resolvedNext !== null) {
      let nextOk = false;
      try {
        nextOk = resolvedNext.isConnected !== false && resolvedNext.parentNode === origParent;
      } catch (err) {
        return makeOutcome("conflict", "unverifiable", {
          outcomeUnverified: true,
          error: {
            code: `${errorPrefix}_MOVE_CONFLICT`,
            message: `Failed to verify destination sibling for "${targetId}": ${getErrMessage2(err)}`
          }
        });
      }
      if (!nextOk) {
        return makeOutcome("conflict", "moved_elsewhere", {
          error: {
            code: `${errorPrefix}_MOVE_CONFLICT`,
            message: `Original next sibling for "${targetId}" is no longer inside the original parent; leaving untouched`
          }
        });
      }
    }
    let adjOk = wNext === resolvedNext || hasOnlyWhitespaceBetween(W, resolvedNext);
    if (!adjOk && origPrev !== void 0 && origPrev !== null) {
      try {
        const prevInParent = origPrev.isConnected !== false && origPrev.parentNode === origParent;
        if (prevInParent) {
          adjOk = resolvedNext === null ? origPrev.nextSibling === null : resolvedNext.previousSibling === origPrev;
        }
      } catch (err) {
        return makeOutcome("conflict", "unverifiable", {
          outcomeUnverified: true,
          error: {
            code: `${errorPrefix}_MOVE_CONFLICT`,
            message: `Failed to verify destination adjacency for "${targetId}": ${getErrMessage2(err)}`
          }
        });
      }
    }
    if (!adjOk) {
      return makeOutcome("conflict", "moved_elsewhere", {
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Destination slot for "${targetId}" changed externally; refusing to guess an insertion position`
        }
      });
    }
    try {
      origParent.insertBefore(target, resolvedNext);
    } catch (err) {
      let rereadOk = false;
      let postConnected = false;
      let postParent = null;
      let postNext = null;
      try {
        postConnected = target.isConnected !== false;
        postParent = target.parentNode || null;
        postNext = target.nextSibling || null;
        rereadOk = true;
      } catch (_) {
        rereadOk = false;
      }
      if (!rereadOk) {
        return makeOutcome("conflict", "unverifiable", {
          outcomeUnverified: true,
          possiblyChanged: true,
          markUncertain: true,
          error: {
            code: "DOM_RESTORE_ERROR",
            message: `Restoring "${targetId}" threw and post-failure state could not be verified: ${getErrMessage2(err)}`
          }
        });
      }
      if (postConnected && postParent === origParent && postNext === resolvedNext) {
        return makeOutcome(mode === "rollback" ? "rolled-back" : "restored", "restored", {
          mutated: true,
          partialThrow: true
        });
      }
      if (postConnected && postParent === W) {
        return makeOutcome("failed", "in_container", {
          error: { code: "DOM_RESTORE_ERROR", message: getErrMessage2(err) }
        });
      }
      return makeOutcome("conflict", "unverifiable", {
        outcomeUnverified: true,
        mutated: true,
        markUncertain: true,
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Restoring "${targetId}" threw and target ended in an unexpected state: ${getErrMessage2(err)}`
        }
      });
    }
    try {
      const postConnected = target.isConnected !== false;
      const postParent = target.parentNode || null;
      const postNext = target.nextSibling || null;
      if (!postConnected || postParent !== origParent || postNext !== resolvedNext) {
        return makeOutcome("conflict", "unverifiable", {
          outcomeUnverified: true,
          mutated: true,
          markUncertain: true,
          error: {
            code: "ROLLBACK_VERIFICATION_FAILED",
            message: `Target "${targetId}" did not settle at its expected original position after restoration`
          }
        });
      }
    } catch (err) {
      return makeOutcome("conflict", "unverifiable", {
        outcomeUnverified: true,
        possiblyChanged: true,
        markUncertain: true,
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Post-restoration verification threw for "${targetId}": ${getErrMessage2(err)}`
        }
      });
    }
    return makeOutcome(mode === "rollback" ? "rolled-back" : "restored", "restored", {
      mutated: true
    });
  }
  function unwindJournalReverse(journal, ownedContainers, mode = "rollback", explicitDoc = null) {
    const results = [];
    const retainedEntries = [];
    const newlyResolved = [];
    const removedNextMap = /* @__PURE__ */ new Map();
    const removedContainerIds = /* @__PURE__ */ new Set();
    const groupEntriesById = /* @__PURE__ */ new Map();
    let restoredCount = 0;
    let alreadyRestoredCount = 0;
    let conflictCount = 0;
    let failedCount = 0;
    for (const entry of journal) {
      if (entry && entry.kind === "move" && typeof entry.groupId === "string") {
        if (!groupEntriesById.has(entry.groupId)) {
          groupEntriesById.set(entry.groupId, []);
        }
        groupEntriesById.get(entry.groupId).push(entry);
      }
    }
    for (const list of groupEntriesById.values()) {
      list.sort((a, b) => (a.moveIndex ?? 0) - (b.moveIndex ?? 0));
    }
    for (let i = journal.length - 1; i >= 0; i--) {
      const entry = journal[i];
      if (!entry || entry.kind !== "createContainer" && entry.kind !== "move") {
        failedCount++;
        retainedEntries.push(entry);
        results.push({
          operationId: typeof entry?.operationId === "string" ? entry.operationId : "",
          containerId: typeof entry?.containerId === "string" ? entry.containerId : "",
          kind: typeof entry?.kind === "string" ? entry.kind : "unknown",
          status: "failed",
          verified: false,
          error: { code: "UNSUPPORTED_JOURNAL_ENTRY", message: `Unsupported journal entry kind "${String(entry?.kind)}"` }
        });
        continue;
      }
      if (entry.kind === "createContainer") {
        const res = rollbackCreateContainerEntry(entry, ownedContainers, mode, removedNextMap);
        const { _removedEl, _removedNext, ...publicRes } = res;
        results.push(publicRes);
        if (publicRes.status === "rolled-back" || publicRes.status === "restored") {
          restoredCount++;
          if (_removedEl) removedNextMap.set(_removedEl, _removedNext ?? null);
          if (entry.containerId) removedContainerIds.add(entry.containerId);
          newlyResolved.push({
            operationId: publicRes.operationId,
            containerId: publicRes.containerId,
            kind: "createContainer",
            finalStatus: "removed",
            mutated: true
          });
        } else if (publicRes.status === "conflict") {
          conflictCount++;
          retainedEntries.push({
            ...entry,
            lastObservation: {
              state: publicRes.outcomeUnverified ? "unverifiable" : "conflict",
              code: publicRes.error?.code ?? "CONFLICT",
              observedAt: Date.now()
            }
          });
        } else {
          failedCount++;
          retainedEntries.push({
            ...entry,
            lastObservation: {
              state: "failed",
              code: publicRes.error?.code ?? "FAILED",
              observedAt: Date.now()
            }
          });
        }
        continue;
      }
      const moveRes = rollbackMoveEntry(entry, ownedContainers, mode, {
        removedNextMap,
        groupEntries: groupEntriesById.get(entry.groupId) ?? null,
        explicitDoc
      });
      const {
        _observedState,
        _observedCode,
        _observedAt,
        _markUncertain,
        ...publicMoveRes
      } = moveRes;
      results.push(publicMoveRes);
      if (publicMoveRes.status === "rolled-back" || publicMoveRes.status === "restored") {
        if (publicMoveRes.classification === "already_restored") {
          alreadyRestoredCount++;
        } else {
          restoredCount++;
        }
        newlyResolved.push({
          operationId: publicMoveRes.operationId,
          containerId: publicMoveRes.containerId,
          targetId: publicMoveRes.targetId,
          kind: "move",
          finalStatus: publicMoveRes.classification === "already_restored" ? "already_restored" : "restored",
          mutated: Boolean(publicMoveRes.mutated)
        });
      } else {
        if (publicMoveRes.status === "conflict") {
          conflictCount++;
        } else {
          failedCount++;
        }
        retainedEntries.push({
          ...entry,
          ..._markUncertain ? { uncertain: true, outcomeUnverified: true } : {},
          lastObservation: {
            state: _observedState,
            code: _observedCode,
            observedAt: _observedAt
          }
        });
      }
    }
    retainedEntries.reverse();
    if (removedContainerIds.size > 0) {
      for (let i = 0; i < retainedEntries.length; i++) {
        const e = retainedEntries[i];
        if (e && e.kind === "move" && removedContainerIds.has(e.containerId)) {
          retainedEntries[i] = { ...e, containerRemoved: true };
        }
      }
    }
    const movable = retainedEntries.some(isEntryMovable);
    const retryable = movable || retainedEntries.some(isEntryObservable);
    return {
      results,
      retainedEntries,
      newlyResolved,
      restoredCount,
      alreadyRestoredCount,
      conflictCount,
      failedCount,
      movable,
      retryable
    };
  }
  function executeCreateContainerStep(spec) {
    const {
      operationId,
      containerId,
      opName,
      tag,
      role,
      attrs,
      style,
      anchorEl,
      insertionParent,
      doc,
      ownedContainers
    } = spec;
    let wrapper;
    let expectedStyle;
    let expectedAttrs;
    try {
      wrapper = doc.createElement(tag);
      if (role !== void 0) {
        wrapper.setAttribute("role", role);
      }
      if (attrs !== void 0) {
        for (const [attrName, attrValue] of Object.entries(attrs)) {
          wrapper.setAttribute(attrName, attrValue);
        }
      }
      if (style !== void 0) {
        for (const [prop, val] of Object.entries(style)) {
          wrapper.style.setProperty(camelToKebab2(prop), val);
        }
      }
      if (wrapper.childNodes && wrapper.childNodes.length !== 0) {
        throw new Error("Newly created container is unexpectedly non-empty");
      }
      const descCheck = checkOwnedDescendantSafe(wrapper, ownedContainers);
      if (!descCheck.ok) {
        throw new Error(`Ownership descendant check failed: ${descCheck.error}`);
      }
      if (descCheck.found) {
        throw new Error("Newly created container unexpectedly contains an owned descendant");
      }
      expectedStyle = readStyleSnapshot(wrapper);
      expectedAttrs = readAllNonStyleAttrs(wrapper);
    } catch (err) {
      return {
        ok: false,
        wrapper: null,
        mutated: false,
        uncertain: false,
        journalEntry: null,
        finding: null,
        result: {
          operationId,
          containerId,
          op: opName,
          status: "failed",
          changed: false,
          error: { code: "CONTAINER_CREATION_ERROR", message: getErrMessage2(err) }
        }
      };
    }
    try {
      insertionParent.insertBefore(wrapper, anchorEl);
    } catch (err) {
      let rereadOk = false;
      let isConnected = false;
      let actualParent = null;
      let actualPrev = null;
      let actualNext = null;
      try {
        isConnected = wrapper.isConnected !== false;
        actualParent = wrapper.parentNode || null;
        actualPrev = wrapper.previousSibling || null;
        actualNext = wrapper.nextSibling || null;
        rereadOk = true;
      } catch (_) {
        rereadOk = false;
      }
      if (!rereadOk) {
        return {
          ok: false,
          wrapper,
          mutated: false,
          uncertain: true,
          journalEntry: {
            kind: "createContainer",
            operationId,
            containerId,
            containerRef: new WeakRef(wrapper),
            expectedParentRef: new WeakRef(insertionParent),
            expectedAnchorRef: new WeakRef(anchorEl),
            expectedPrevRef: null,
            expectedNextRef: null,
            expectedTag: tag,
            expectedStyle,
            expectedAttrs,
            inserted: null,
            ownershipRegistered: false,
            uncertain: true,
            outcomeUnverified: true,
            failureReason: "INSERT_STATE_REREAD_FAILED"
          },
          finding: {
            operationId,
            containerId,
            severity: "unverifiable",
            code: "RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED",
            message: `insertBefore() threw for "${containerId}" and post-failure DOM state could not be reread`
          },
          result: {
            operationId,
            containerId,
            op: opName,
            status: "failed",
            changed: false,
            possiblyChanged: true,
            outcomeUnverified: true,
            error: { code: "INSERT_EXECUTION_ERROR", message: getErrMessage2(err) }
          }
        };
      }
      if (!isConnected && actualParent === null) {
        return {
          ok: false,
          wrapper,
          mutated: false,
          uncertain: false,
          journalEntry: null,
          finding: null,
          result: {
            operationId,
            containerId,
            op: opName,
            status: "failed",
            changed: false,
            error: { code: "INSERT_EXECUTION_ERROR", message: getErrMessage2(err) }
          }
        };
      }
      if (isConnected && actualParent === insertionParent && actualNext === anchorEl) {
        ownedContainers.add(wrapper);
        return {
          ok: false,
          wrapper,
          mutated: true,
          uncertain: false,
          journalEntry: {
            kind: "createContainer",
            operationId,
            containerId,
            containerRef: new WeakRef(wrapper),
            expectedParentRef: new WeakRef(insertionParent),
            expectedAnchorRef: new WeakRef(anchorEl),
            expectedPrevRef: actualPrev ? new WeakRef(actualPrev) : null,
            expectedNextRef: new WeakRef(anchorEl),
            expectedTag: tag,
            expectedStyle,
            expectedAttrs,
            inserted: true,
            partialThrow: true,
            ownershipRegistered: true,
            uncertain: false,
            outcomeUnverified: false
          },
          finding: null,
          result: {
            operationId,
            containerId,
            op: opName,
            status: "failed",
            changed: true,
            error: { code: "INSERT_PARTIAL_FAILURE", message: getErrMessage2(err) }
          }
        };
      }
      const actuallyMutated = isConnected || actualParent !== null;
      return {
        ok: false,
        wrapper,
        mutated: actuallyMutated,
        uncertain: true,
        journalEntry: {
          kind: "createContainer",
          operationId,
          containerId,
          containerRef: new WeakRef(wrapper),
          expectedParentRef: new WeakRef(insertionParent),
          expectedAnchorRef: new WeakRef(anchorEl),
          expectedPrevRef: actualPrev ? new WeakRef(actualPrev) : null,
          expectedNextRef: actualNext ? new WeakRef(actualNext) : null,
          expectedTag: tag,
          expectedStyle,
          expectedAttrs,
          inserted: actuallyMutated ? true : null,
          ownershipRegistered: false,
          uncertain: true,
          outcomeUnverified: true,
          failureReason: isConnected && actualParent === insertionParent ? "INSERT_UNEXPECTED_POSITION" : "INSERT_UNEXPECTED_PARENT"
        },
        finding: {
          operationId,
          containerId,
          severity: "unverifiable",
          code: "RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED",
          message: isConnected && actualParent === insertionParent ? `insertBefore() threw for "${containerId}" and wrapper settled at an unexpected sibling position` : `insertBefore() threw for "${containerId}" and wrapper ended in an unexpected parent`
        },
        result: {
          operationId,
          containerId,
          op: opName,
          status: "failed",
          changed: actuallyMutated,
          outcomeUnverified: true,
          error: {
            code: isConnected && actualParent === insertionParent ? "INSERT_UNEXPECTED_POSITION" : "INSERT_UNEXPECTED_PARENT",
            message: getErrMessage2(err)
          }
        }
      };
    }
    let postConnected = false;
    let postParent = null;
    let postPrev = null;
    let postNext = null;
    try {
      postConnected = wrapper.isConnected !== false;
      postParent = wrapper.parentNode || null;
      postPrev = wrapper.previousSibling || null;
      postNext = wrapper.nextSibling || null;
    } catch (err) {
      return {
        ok: false,
        wrapper,
        mutated: false,
        uncertain: true,
        journalEntry: {
          kind: "createContainer",
          operationId,
          containerId,
          containerRef: new WeakRef(wrapper),
          expectedParentRef: new WeakRef(insertionParent),
          expectedAnchorRef: new WeakRef(anchorEl),
          expectedPrevRef: null,
          expectedNextRef: null,
          expectedTag: tag,
          expectedStyle,
          expectedAttrs,
          inserted: null,
          ownershipRegistered: false,
          uncertain: true,
          outcomeUnverified: true,
          failureReason: "POST_INSERT_VERIFY_FAILED"
        },
        finding: {
          operationId,
          containerId,
          severity: "unverifiable",
          code: "RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED",
          message: `Post-insertion verification threw for "${containerId}": ${getErrMessage2(err)}`
        },
        result: {
          operationId,
          containerId,
          op: opName,
          status: "failed",
          changed: false,
          possiblyChanged: true,
          outcomeUnverified: true,
          error: { code: "POST_INSERT_VERIFY_FAILED", message: getErrMessage2(err) }
        }
      };
    }
    if (!postConnected || postParent !== insertionParent || postNext !== anchorEl) {
      const actuallyMutated = postConnected || postParent !== null;
      const reasonCode = postConnected && postParent === insertionParent && postNext !== anchorEl ? "POST_INSERT_POSITION_MISMATCH" : "POST_INSERT_PARENT_MISMATCH";
      return {
        ok: false,
        wrapper,
        mutated: actuallyMutated,
        uncertain: true,
        journalEntry: {
          kind: "createContainer",
          operationId,
          containerId,
          containerRef: new WeakRef(wrapper),
          expectedParentRef: new WeakRef(insertionParent),
          expectedAnchorRef: new WeakRef(anchorEl),
          expectedPrevRef: postPrev ? new WeakRef(postPrev) : null,
          expectedNextRef: postNext ? new WeakRef(postNext) : null,
          expectedTag: tag,
          expectedStyle,
          expectedAttrs,
          inserted: actuallyMutated ? true : null,
          ownershipRegistered: false,
          uncertain: true,
          outcomeUnverified: true,
          failureReason: reasonCode
        },
        finding: {
          operationId,
          containerId,
          severity: "unverifiable",
          code: "RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED",
          message: reasonCode === "POST_INSERT_POSITION_MISMATCH" ? `Container "${containerId}" was not positioned immediately before anchor after insertBefore()` : `Container "${containerId}" was not found inside expected parent immediately after insertBefore()`
        },
        result: {
          operationId,
          containerId,
          op: opName,
          status: "failed",
          changed: actuallyMutated,
          outcomeUnverified: true,
          error: {
            code: reasonCode,
            message: reasonCode === "POST_INSERT_POSITION_MISMATCH" ? `Container "${containerId}" settled at an unexpected sibling position` : `Container "${containerId}" did not settle in expected parent`
          }
        }
      };
    }
    ownedContainers.add(wrapper);
    return {
      ok: true,
      wrapper,
      mutated: true,
      uncertain: false,
      journalEntry: {
        kind: "createContainer",
        operationId,
        containerId,
        containerRef: new WeakRef(wrapper),
        expectedParentRef: new WeakRef(insertionParent),
        expectedAnchorRef: new WeakRef(anchorEl),
        expectedPrevRef: postPrev ? new WeakRef(postPrev) : null,
        expectedNextRef: postNext ? new WeakRef(postNext) : null,
        expectedTag: tag,
        expectedStyle,
        expectedAttrs,
        inserted: true,
        ownershipRegistered: true,
        uncertain: false,
        outcomeUnverified: false
      },
      finding: null,
      result: {
        operationId,
        containerId,
        op: opName,
        status: "applied",
        changed: true
      }
    };
  }
  function executeMoveStep(spec) {
    const {
      operationId,
      groupOperationId,
      groupOpName,
      containerId,
      targetId,
      moveIndex,
      targetEl,
      wrapper,
      insertionParent,
      origPrev,
      origNext,
      originalNextEntryId,
      tag,
      role,
      doc,
      ownedContainers,
      groupMovedHere,
      createMutated
    } = spec;
    let movePreOk = false;
    let movePreCode = "PRECONDITION_CHANGED";
    let movePreMsg = `Live preconditions changed before moving "${targetId}" into "${containerId}"`;
    let prevChildCount = 0;
    try {
      const okBasic = Boolean(
        targetEl.isConnected !== false && targetEl.parentNode === insertionParent && wrapper.isConnected !== false && wrapper.parentNode === insertionParent && insertionParent.isConnected !== false && ownedContainers.has(wrapper) && hasOnlyWhitespaceBetween(wrapper, targetEl)
      );
      if (okBasic) {
        prevChildCount = wrapper.childNodes && typeof wrapper.childNodes.length === "number" ? wrapper.childNodes.length : -1;
        movePreOk = prevChildCount >= 0;
      }
    } catch (err) {
      movePreOk = false;
      movePreMsg = `Failed to inspect live state before moving "${targetId}": ${getErrMessage2(err)}`;
    }
    if (movePreOk) {
      const tRoot = checkLightDomRoot(targetEl, doc, `Group target "${targetId}"`);
      const wRoot = checkLightDomRoot(wrapper, doc, `Container "${containerId}"`);
      const pRoot = checkLightDomRoot(insertionParent, doc, `Group parent of "${targetId}"`);
      if (!tRoot.ok || !wRoot.ok || !pRoot.ok) {
        const bad = !tRoot.ok ? tRoot : !wRoot.ok ? wRoot : pRoot;
        movePreOk = false;
        movePreCode = bad.code;
        movePreMsg = bad.message;
      }
    }
    if (movePreOk) {
      const ownedAnc = findOwnedAncestorSafe(insertionParent, ownedContainers);
      if (!ownedAnc.ok || ownedAnc.ancestor !== null) {
        movePreOk = false;
        movePreCode = !ownedAnc.ok ? "OWNERSHIP_CHECK_ERROR" : "MAX_ADDED_DEPTH_EXCEEDED";
        movePreMsg = !ownedAnc.ok ? ownedAnc.error : `Group parent became owned before moving "${targetId}"`;
      }
    }
    if (movePreOk) {
      const protAnc = findProtectedAncestor2(insertionParent);
      if (protAnc !== null) {
        movePreOk = false;
        movePreCode = protAnc.code;
        movePreMsg = protAnc.message;
      }
    }
    if (movePreOk) {
      const tProt = findProtectedDescendantLive(targetEl);
      if (tProt !== null) {
        movePreOk = false;
        movePreCode = tProt.code;
        movePreMsg = tProt.message;
      }
    }
    if (movePreOk) {
      const tOwnedDesc = checkOwnedDescendantSafe(targetEl, ownedContainers);
      if (!tOwnedDesc.ok || tOwnedDesc.found) {
        movePreOk = false;
        movePreCode = !tOwnedDesc.ok ? "OWNERSHIP_CHECK_ERROR" : "MAX_ADDED_DEPTH_EXCEEDED";
        movePreMsg = !tOwnedDesc.ok ? tOwnedDesc.error : `Group target "${targetId}" gained an owned descendant`;
      }
    }
    if (movePreOk) {
      const disp = checkParentComputedDisplay(insertionParent, doc);
      if (!disp.ok) {
        movePreOk = false;
        movePreCode = disp.code;
        movePreMsg = disp.message;
      }
    }
    if (movePreOk) {
      const cm = checkLiveGroupContentModel(insertionParent, tag, role, [targetEl]);
      if (!cm.ok) {
        movePreOk = false;
        movePreCode = cm.code;
        movePreMsg = cm.message;
      }
    }
    if (!movePreOk) {
      return {
        ok: false,
        mutated: false,
        uncertain: false,
        journalEntry: null,
        finding: null,
        failureResult: {
          operationId: groupOperationId,
          containerId,
          targetId,
          op: groupOpName,
          status: "failed",
          changed: groupMovedHere > 0 || createMutated,
          movedCount: groupMovedHere,
          error: { code: movePreCode, message: movePreMsg }
        }
      };
    }
    const baseMoveEntry = {
      kind: "move",
      operationId,
      groupId: groupOperationId,
      containerId,
      targetId,
      moveIndex,
      targetRef: new WeakRef(targetEl),
      containerRef: new WeakRef(wrapper),
      originalParentRef: new WeakRef(insertionParent),
      originalPrevRef: origPrev ? new WeakRef(origPrev) : null,
      originalNextRef: origNext ? new WeakRef(origNext) : null,
      originalNextEntryId,
      containerRemoved: false,
      uncertain: false,
      outcomeUnverified: false,
      lastObservation: null
    };
    try {
      wrapper.appendChild(targetEl);
    } catch (err) {
      let rereadOk = false;
      let actualConnected = false;
      let actualParent = null;
      let actualNext = null;
      let actualWrapperNext = null;
      let actualLen = -1;
      try {
        actualConnected = targetEl.isConnected !== false;
        actualParent = targetEl.parentNode || null;
        actualNext = targetEl.nextSibling || null;
        actualWrapperNext = wrapper.nextSibling || null;
        actualLen = wrapper.childNodes && typeof wrapper.childNodes.length === "number" ? wrapper.childNodes.length : -1;
        rereadOk = true;
      } catch (_) {
        rereadOk = false;
      }
      if (!rereadOk) {
        return {
          ok: false,
          mutated: false,
          uncertain: true,
          journalEntry: {
            ...baseMoveEntry,
            uncertain: true,
            outcomeUnverified: true,
            failureReason: "MOVE_STATE_REREAD_FAILED"
          },
          finding: {
            operationId,
            containerId,
            severity: "unverifiable",
            code: "RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED",
            message: `appendChild() threw for "${targetId}" and post-failure DOM state could not be reread`
          },
          failureResult: {
            operationId: groupOperationId,
            containerId,
            targetId,
            op: groupOpName,
            status: "failed",
            changed: groupMovedHere > 0 || createMutated,
            possiblyChanged: true,
            outcomeUnverified: true,
            movedCount: groupMovedHere,
            error: { code: "MOVE_EXECUTION_ERROR", message: getErrMessage2(err) }
          }
        };
      }
      if (actualConnected && actualParent === insertionParent && hasOnlyWhitespaceBetween(wrapper, targetEl)) {
        return {
          ok: false,
          mutated: false,
          uncertain: false,
          journalEntry: null,
          finding: null,
          failureResult: {
            operationId: groupOperationId,
            containerId,
            targetId,
            op: groupOpName,
            status: "failed",
            changed: groupMovedHere > 0 || createMutated,
            movedCount: groupMovedHere,
            error: { code: "MOVE_EXECUTION_ERROR", message: getErrMessage2(err) }
          }
        };
      }
      if (actualConnected && actualParent === wrapper && actualNext === null && actualLen === prevChildCount + 1) {
        return {
          ok: false,
          mutated: true,
          uncertain: false,
          journalEntry: {
            ...baseMoveEntry,
            partialThrow: true,
            uncertain: false,
            outcomeUnverified: false
          },
          finding: null,
          failureResult: {
            operationId: groupOperationId,
            containerId,
            targetId,
            op: groupOpName,
            status: "failed",
            changed: true,
            movedCount: groupMovedHere,
            error: { code: "MOVE_PARTIAL_FAILURE", message: getErrMessage2(err) }
          }
        };
      }
      const actuallyMutated = actualConnected || actualParent !== null;
      return {
        ok: false,
        mutated: actuallyMutated,
        uncertain: true,
        journalEntry: {
          ...baseMoveEntry,
          uncertain: true,
          outcomeUnverified: true,
          failureReason: "MOVE_UNEXPECTED_STATE"
        },
        finding: {
          operationId,
          containerId,
          severity: "unverifiable",
          code: "RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED",
          message: `appendChild() threw for "${targetId}" and target ended in an unexpected state`
        },
        failureResult: {
          operationId: groupOperationId,
          containerId,
          targetId,
          op: groupOpName,
          status: "failed",
          changed: actuallyMutated || groupMovedHere > 0 || createMutated,
          outcomeUnverified: true,
          movedCount: groupMovedHere,
          error: { code: "MOVE_UNEXPECTED_STATE", message: getErrMessage2(err) }
        }
      };
    }
    let postConnected = false;
    let postParent = null;
    let postNext = null;
    let postLen = -1;
    try {
      postConnected = targetEl.isConnected !== false;
      postParent = targetEl.parentNode || null;
      postNext = targetEl.nextSibling || null;
      postLen = wrapper.childNodes && typeof wrapper.childNodes.length === "number" ? wrapper.childNodes.length : -1;
    } catch (err) {
      return {
        ok: false,
        mutated: false,
        uncertain: true,
        journalEntry: {
          ...baseMoveEntry,
          uncertain: true,
          outcomeUnverified: true,
          failureReason: "POST_MOVE_VERIFY_FAILED"
        },
        finding: {
          operationId,
          containerId,
          severity: "unverifiable",
          code: "RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED",
          message: `Post-move verification threw for "${targetId}": ${getErrMessage2(err)}`
        },
        failureResult: {
          operationId: groupOperationId,
          containerId,
          targetId,
          op: groupOpName,
          status: "failed",
          changed: groupMovedHere > 0 || createMutated,
          possiblyChanged: true,
          outcomeUnverified: true,
          movedCount: groupMovedHere,
          error: { code: "POST_MOVE_VERIFY_FAILED", message: getErrMessage2(err) }
        }
      };
    }
    if (!postConnected || postParent !== wrapper || postNext !== null || postLen !== prevChildCount + 1) {
      const reasonCode = postConnected && postParent === wrapper ? "POST_MOVE_POSITION_MISMATCH" : "POST_MOVE_PARENT_MISMATCH";
      return {
        ok: false,
        mutated: true,
        uncertain: true,
        journalEntry: {
          ...baseMoveEntry,
          uncertain: true,
          outcomeUnverified: true,
          failureReason: reasonCode
        },
        finding: {
          operationId,
          containerId,
          severity: "unverifiable",
          code: "RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED",
          message: `Target "${targetId}" did not settle at the expected end of container "${containerId}"`
        },
        failureResult: {
          operationId: groupOperationId,
          containerId,
          targetId,
          op: groupOpName,
          status: "failed",
          changed: true,
          outcomeUnverified: true,
          movedCount: groupMovedHere,
          error: { code: reasonCode, message: `Target "${targetId}" settled unexpectedly after appendChild()` }
        }
      };
    }
    return {
      ok: true,
      mutated: true,
      uncertain: false,
      journalEntry: baseMoveEntry,
      finding: null,
      failureResult: null
    };
  }
  var STRUCTURAL_TRANSACTION_ADAPTER = Object.freeze({
    validateContext,
    resolveTarget(targetId, context) {
      return resolveMixedTarget(targetId, context);
    },
    checkLightDomRoot,
    isElementNode,
    findOwnedAncestorSafe,
    findProtectedAncestor: findProtectedAncestor2,
    findProtectedDescendantLive,
    checkOwnedDescendantSafe,
    checkContiguousGroupSiblings,
    checkParentComputedDisplay,
    checkLiveGroupContentModel,
    readGlobalCssVarsFromSnapshot,
    executeCreateContainerStep,
    executeMoveStep,
    rollbackCreateContainerEntry,
    rollbackMoveEntry,
    unwindJournalReverse,
    isEntryMovable,
    isEntryObservable
  });
  function applyStructuralPlan(plan, blueprint, context) {
    const ctx = validateContext(context);
    if (!ctx.ok) {
      return preflightFailure(ctx.code, ctx.message, void 0, ctx.epoch ?? null);
    }
    const { registry, expectedEpoch, expectedHost, ownedContainers, doc } = ctx;
    let bpEpoch;
    let bpHost;
    try {
      bpEpoch = blueprint?.meta?.epoch;
      bpHost = blueprint?.meta?.host;
    } catch (err) {
      return preflightFailure("INVALID_BLUEPRINT", `Failed to read blueprint metadata: ${getErrMessage2(err)}`, void 0, expectedEpoch);
    }
    if (!Number.isInteger(bpEpoch)) {
      return preflightFailure(
        "MISSING_BLUEPRINT_EPOCH",
        "blueprint.meta.epoch must be an integer matching expectedEpoch",
        { expectedEpoch, blueprintEpoch: bpEpoch ?? null },
        expectedEpoch
      );
    }
    if (bpEpoch !== expectedEpoch) {
      return preflightFailure(
        "STALE_INSPECTION",
        `Blueprint epoch mismatch (expected ${expectedEpoch}, blueprint ${bpEpoch})`,
        { expectedEpoch, blueprintEpoch: bpEpoch },
        expectedEpoch
      );
    }
    if (expectedHost !== void 0) {
      if (typeof bpHost !== "string" || bpHost.length === 0 || bpHost !== expectedHost) {
        return preflightFailure(
          "HOST_MISMATCH",
          `Hostname mismatch (expected "${expectedHost}", blueprint "${String(bpHost ?? "")}")`,
          { expectedHost, blueprintHost: bpHost ?? null },
          expectedEpoch
        );
      }
    }
    const vt = validateVirtualTree(plan, blueprint);
    const diagnostics = [
      ...vt.errors.map((e) => ({ ...e, level: "error" })),
      ...vt.warnings.map((w) => ({ ...w, level: "warning" }))
    ];
    if (!vt.valid) {
      return preflightFailure(
        "STRUCTURAL_VALIDATION_FAILED",
        `Structural validation failed with ${vt.errors.length} error(s)`,
        { errorCodes: vt.errors.map((e) => e.code) },
        expectedEpoch,
        diagnostics
      );
    }
    const orderedOps = Array.isArray(vt.orderedOperations) ? vt.orderedOperations : [];
    let containerOpCount = 0;
    for (const op of orderedOps) {
      if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER || op.op === V2_OPERATION_TYPES.GROUP) {
        containerOpCount++;
      }
    }
    if (containerOpCount > V2_MAX_CONTAINERS) {
      return preflightFailure(
        "MAX_CONTAINERS_EXCEEDED",
        `Container-creating operation count (${containerOpCount}) exceeds MAX_CONTAINERS (${V2_MAX_CONTAINERS})`,
        void 0,
        expectedEpoch,
        diagnostics
      );
    }
    const globalCheck = readGlobalCssVarsFromSnapshot(vt.globalConfig);
    if (!globalCheck.ok) {
      return preflightFailure(
        globalCheck.code,
        globalCheck.message,
        void 0,
        expectedEpoch,
        diagnostics
      );
    }
    const globalCssVars = globalCheck.vars;
    const declaredContainerOps = /* @__PURE__ */ new Map();
    for (const op of orderedOps) {
      if (op.op !== V2_OPERATION_TYPES.CREATE_CONTAINER && op.op !== V2_OPERATION_TYPES.GROUP) {
        return preflightFailure(
          "UNSUPPORTED_STRUCTURAL_OPERATION",
          `Operation "${op.operationId}" uses "${op.op}", which is not supported in V2.1.2 (createContainer and group only)`,
          { operationId: op.operationId, op: op.op },
          expectedEpoch,
          diagnostics
        );
      }
      if (op.placement !== "before") {
        return preflightFailure(
          "UNSUPPORTED_PLACEMENT",
          `Operation "${op.operationId}" uses unsupported placement "${String(op.placement)}" (only "before" is allowed)`,
          { operationId: op.operationId, placement: op.placement },
          expectedEpoch,
          diagnostics
        );
      }
      const tagCheck = validateContainerTag(op.tag);
      if (!tagCheck.valid) {
        return preflightFailure("DISALLOWED_CONTAINER_TAG", tagCheck.error, { operationId: op.operationId }, expectedEpoch, diagnostics);
      }
      if (op.role !== void 0) {
        const roleCheck = validateContainerRole(op.role);
        if (!roleCheck.valid) {
          return preflightFailure("DISALLOWED_CONTAINER_ROLE", roleCheck.error, { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
      }
      if (op.attrs !== void 0) {
        for (const [k, v] of Object.entries(op.attrs)) {
          if (!V2_CONTAINER_ALLOWED_ATTRS2.has(k) || typeof v !== "string") {
            return preflightFailure(
              "DISALLOWED_CONTAINER_ATTR",
              `Container attribute "${k}" is not allowed or has a non-string value`,
              { operationId: op.operationId, attribute: k },
              expectedEpoch,
              diagnostics
            );
          }
          if (k === "role") {
            const roleCheck = validateContainerRole(v);
            if (!roleCheck.valid) {
              return preflightFailure("DISALLOWED_CONTAINER_ROLE", roleCheck.error, { operationId: op.operationId }, expectedEpoch, diagnostics);
            }
            if (op.role !== void 0 && op.role !== v) {
              return preflightFailure(
                "CONFLICTING_CONTAINER_ROLE",
                `Conflicting role declarations between role ("${op.role}") and attrs.role ("${v}")`,
                { operationId: op.operationId },
                expectedEpoch,
                diagnostics
              );
            }
          }
        }
      }
      if (op.style !== void 0) {
        for (const [prop, value] of Object.entries(op.style)) {
          if (!ALLOWED_STYLE_PROPERTIES.has(prop)) {
            return preflightFailure(
              "DISALLOWED_CSS_PROPERTY",
              `Disallowed CSS property "${prop}" on container "${op.containerId}"`,
              { operationId: op.operationId, property: prop },
              expectedEpoch,
              diagnostics
            );
          }
          const cssCheck = validateCssValue(prop, value);
          if (!cssCheck.valid) {
            return preflightFailure(
              "INVALID_CSS_VALUE",
              `Invalid CSS value for "${prop}": ${cssCheck.warning}`,
              { operationId: op.operationId, property: prop },
              expectedEpoch,
              diagnostics
            );
          }
          if (containsImportant(value)) {
            return preflightFailure(
              "IMPORTANT_NOT_ALLOWED",
              `!important is not allowed on container "${op.containerId}" property "${prop}"`,
              { operationId: op.operationId, property: prop },
              expectedEpoch,
              diagnostics
            );
          }
        }
        const policy = evaluateStyleSet(op.style, {
          targetTier: "structural-container",
          cssVariables: globalCssVars
        });
        if (!policy.allowed) {
          return preflightFailure(
            "PRESERVATION_POLICY_VIOLATION",
            `Preservation policy rejected style on container "${op.containerId}"`,
            {
              operationId: op.operationId,
              violations: policy.violations.map((v) => ({ code: v.code, message: v.message }))
            },
            expectedEpoch,
            [
              ...diagnostics,
              ...policy.violations.map((v) => ({
                level: "error",
                code: v.code,
                message: v.message,
                operationId: op.operationId,
                containerId: op.containerId
              }))
            ]
          );
        }
        for (const w of policy.warnings) {
          diagnostics.push({
            level: "warning",
            code: w.code,
            message: w.message,
            operationId: op.operationId,
            containerId: op.containerId
          });
        }
      }
      declaredContainerOps.set(op.containerId, op);
    }
    const preResolvedSiteAnchors = /* @__PURE__ */ new Map();
    const preResolvedGroups = /* @__PURE__ */ new Map();
    for (const op of orderedOps) {
      if (op.op === V2_OPERATION_TYPES.GROUP) {
        const lowered = vt.loweredGroups instanceof Map ? vt.loweredGroups.get(op.operationId) : null;
        if (!Array.isArray(lowered) || lowered.length < 2 || lowered[0]?.type !== V2_OPERATION_TYPES.CREATE_CONTAINER) {
          return preflightFailure(
            "INVALID_LOWERED_GROUP",
            `Group operation "${op.operationId}" is missing valid lowered instructions`,
            { operationId: op.operationId },
            expectedEpoch,
            diagnostics
          );
        }
        const targetEls = [];
        const seenTargetEls = /* @__PURE__ */ new Set();
        for (let i = 0; i < op.targets.length; i++) {
          const tid = op.targets[i];
          if (!INSPECTOR_ID_REGEX.test(tid)) {
            return preflightFailure(
              CONTAINER_ID_REGEX.test(tid) ? "NESTED_GROUPING_NOT_ALLOWED" : "INVALID_GROUP_TARGET",
              `Group target "${tid}" must match /^e\\d+$/`,
              { operationId: op.operationId, targetId: tid },
              expectedEpoch,
              diagnostics
            );
          }
          let targetEl = null;
          try {
            targetEl = registry.resolve(tid);
          } catch (err) {
            return preflightFailure(
              "REGISTRY_RESOLVE_ERROR",
              `Failed to resolve group target "${tid}": ${getErrMessage2(err)}`,
              { operationId: op.operationId, targetId: tid },
              expectedEpoch,
              diagnostics
            );
          }
          if (!targetEl) {
            return preflightFailure(
              "TARGET_NOT_FOUND",
              `Group target "${tid}" could not be resolved from registry`,
              { operationId: op.operationId, targetId: tid },
              expectedEpoch,
              diagnostics
            );
          }
          if (seenTargetEls.has(targetEl)) {
            return preflightFailure(
              "DUPLICATE_GROUP_TARGET",
              `Group target "${tid}" resolves to the same DOM element as another target`,
              { operationId: op.operationId, targetId: tid },
              expectedEpoch,
              diagnostics
            );
          }
          seenTargetEls.add(targetEl);
          if (targetEl.isConnected === false) {
            return preflightFailure(
              "TARGET_DISCONNECTED",
              `Group target "${tid}" is disconnected from the document`,
              { operationId: op.operationId, targetId: tid },
              expectedEpoch,
              diagnostics
            );
          }
          const targetRootCheck = checkLightDomRoot(targetEl, doc, `Group target "${tid}"`);
          if (!targetRootCheck.ok) {
            return preflightFailure(
              targetRootCheck.code,
              targetRootCheck.message,
              { operationId: op.operationId, targetId: tid },
              expectedEpoch,
              diagnostics
            );
          }
          if (ownedContainers.has(targetEl)) {
            return preflightFailure(
              "NESTED_GROUPING_NOT_ALLOWED",
              `Group target "${tid}" is an existing owned container; refusing nested grouping`,
              { operationId: op.operationId, targetId: tid },
              expectedEpoch,
              diagnostics
            );
          }
          const targetProt = findProtectedDescendantLive(targetEl);
          if (targetProt !== null) {
            return preflightFailure(
              targetProt.code,
              targetProt.message,
              { operationId: op.operationId, targetId: tid },
              expectedEpoch,
              diagnostics
            );
          }
          const targetOwnedDesc = checkOwnedDescendantSafe(targetEl, ownedContainers);
          if (!targetOwnedDesc.ok) {
            return preflightFailure(
              "OWNERSHIP_CHECK_ERROR",
              `Failed to inspect owned descendants for "${tid}": ${targetOwnedDesc.error}`,
              { operationId: op.operationId, targetId: tid },
              expectedEpoch,
              diagnostics
            );
          }
          if (targetOwnedDesc.found) {
            return preflightFailure(
              "MAX_ADDED_DEPTH_EXCEEDED",
              `Group target "${tid}" contains an existing owned container (MAX_ADDED_DEPTH = ${V2_MAX_ADDED_DEPTH})`,
              { operationId: op.operationId, containerId: op.containerId, targetId: tid },
              expectedEpoch,
              diagnostics
            );
          }
          targetEls.push(targetEl);
        }
        const insertionParent2 = targetEls[0].parentNode || null;
        if (!isElementNode(insertionParent2) || insertionParent2.isConnected === false) {
          return preflightFailure(
            "INVALID_INSERTION_PARENT",
            `Group target "${op.targets[0]}" does not have a connected Element parentNode`,
            { operationId: op.operationId, targetId: op.targets[0] },
            expectedEpoch,
            diagnostics
          );
        }
        const parentRootCheck2 = checkLightDomRoot(insertionParent2, doc, `Group parent of "${op.targets[0]}"`);
        if (!parentRootCheck2.ok) {
          return preflightFailure(
            parentRootCheck2.code,
            parentRootCheck2.message,
            { operationId: op.operationId, containerId: op.containerId },
            expectedEpoch,
            diagnostics
          );
        }
        const ownedAncestorCheck2 = findOwnedAncestorSafe(insertionParent2, ownedContainers);
        if (!ownedAncestorCheck2.ok) {
          return preflightFailure(
            "OWNERSHIP_CHECK_ERROR",
            `Failed to inspect owned ancestors for group "${op.containerId}": ${ownedAncestorCheck2.error}`,
            { operationId: op.operationId, containerId: op.containerId },
            expectedEpoch,
            diagnostics
          );
        }
        if (ownedAncestorCheck2.ancestor !== null) {
          return preflightFailure(
            "MAX_ADDED_DEPTH_EXCEEDED",
            `Cannot group elements inside an existing owned container (MAX_ADDED_DEPTH = ${V2_MAX_ADDED_DEPTH})`,
            { operationId: op.operationId, containerId: op.containerId },
            expectedEpoch,
            diagnostics
          );
        }
        const protectedAncestor2 = findProtectedAncestor2(insertionParent2);
        if (protectedAncestor2 !== null) {
          return preflightFailure(
            protectedAncestor2.code,
            protectedAncestor2.message,
            { operationId: op.operationId, containerId: op.containerId },
            expectedEpoch,
            diagnostics
          );
        }
        let contigCheck;
        try {
          contigCheck = checkContiguousGroupSiblings(insertionParent2, targetEls);
        } catch (err) {
          return preflightFailure(
            "PRECONDITION_CHANGED",
            `Failed to inspect sibling contiguity for group "${op.containerId}": ${getErrMessage2(err)}`,
            { operationId: op.operationId, containerId: op.containerId },
            expectedEpoch,
            diagnostics
          );
        }
        if (!contigCheck.ok) {
          return preflightFailure(
            contigCheck.code,
            contigCheck.message,
            { operationId: op.operationId, containerId: op.containerId },
            expectedEpoch,
            diagnostics
          );
        }
        const displayCheck = checkParentComputedDisplay(insertionParent2, doc);
        if (!displayCheck.ok) {
          return preflightFailure(
            displayCheck.code,
            displayCheck.message,
            { operationId: op.operationId, containerId: op.containerId },
            expectedEpoch,
            diagnostics
          );
        }
        const liveGroupCm = checkLiveGroupContentModel(insertionParent2, op.tag, op.role, targetEls);
        if (!liveGroupCm.ok) {
          return preflightFailure(
            liveGroupCm.code,
            liveGroupCm.message,
            { operationId: op.operationId, containerId: op.containerId },
            expectedEpoch,
            diagnostics
          );
        }
        preResolvedGroups.set(op.operationId, {
          targetEls,
          insertionParent: insertionParent2,
          anchorEl: targetEls[0],
          lowered
        });
        continue;
      }
      if (CONTAINER_ID_REGEX.test(op.anchor)) {
        if (!declaredContainerOps.has(op.anchor)) {
          return preflightFailure(
            "CONTAINER_NOT_DECLARED",
            `Anchor container "${op.anchor}" was not declared in this plan`,
            { operationId: op.operationId, anchor: op.anchor },
            expectedEpoch,
            diagnostics
          );
        }
        continue;
      }
      if (!INSPECTOR_ID_REGEX.test(op.anchor)) {
        return preflightFailure(
          "INVALID_ANCHOR",
          `Anchor "${op.anchor}" is not a valid target ID`,
          { operationId: op.operationId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      let anchorEl = null;
      try {
        anchorEl = registry.resolve(op.anchor);
      } catch (err) {
        return preflightFailure(
          "REGISTRY_RESOLVE_ERROR",
          `Failed to resolve anchor "${op.anchor}": ${getErrMessage2(err)}`,
          { operationId: op.operationId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      if (!anchorEl) {
        return preflightFailure(
          "TARGET_NOT_FOUND",
          `Anchor element "${op.anchor}" could not be resolved from registry`,
          { operationId: op.operationId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      if (anchorEl.isConnected === false) {
        return preflightFailure(
          "TARGET_DISCONNECTED",
          `Anchor "${op.anchor}" is disconnected from the document`,
          { operationId: op.operationId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      const anchorRootCheck = checkLightDomRoot(anchorEl, doc, `Anchor "${op.anchor}"`);
      if (!anchorRootCheck.ok) {
        return preflightFailure(
          anchorRootCheck.code,
          anchorRootCheck.message,
          { operationId: op.operationId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      let anchorSafety;
      try {
        anchorSafety = classifyElement(anchorEl);
      } catch (err) {
        return preflightFailure(
          "PROTECTION_CHECK_ERROR",
          `safety.js classifyElement() threw on anchor "${op.anchor}": ${getErrMessage2(err)}`,
          { operationId: op.operationId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      if (!isValidSafetyDecision(anchorSafety)) {
        return preflightFailure(
          "PROTECTION_CHECK_ERROR",
          `Malformed safety decision on anchor "${op.anchor}"`,
          { operationId: op.operationId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      if (anchorSafety.action === "skip" || anchorSafety.protect !== null) {
        return preflightFailure(
          "PROTECTED_TARGET",
          `Anchor "${op.anchor}" is protected or skipped (${anchorSafety.protect ?? "skip"})`,
          { operationId: op.operationId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      const insertionParent = anchorEl.parentNode || null;
      if (!isElementNode(insertionParent) || insertionParent.isConnected === false) {
        return preflightFailure(
          "INVALID_INSERTION_PARENT",
          `Anchor "${op.anchor}" does not have a connected Element parentNode`,
          { operationId: op.operationId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      const parentRootCheck = checkLightDomRoot(insertionParent, doc, `Insertion parent of "${op.anchor}"`);
      if (!parentRootCheck.ok) {
        return preflightFailure(
          parentRootCheck.code,
          parentRootCheck.message,
          { operationId: op.operationId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      const ownedAncestorCheck = findOwnedAncestorSafe(insertionParent, ownedContainers);
      if (!ownedAncestorCheck.ok) {
        return preflightFailure(
          "OWNERSHIP_CHECK_ERROR",
          `Failed to inspect owned ancestors for "${op.anchor}": ${ownedAncestorCheck.error}`,
          { operationId: op.operationId, containerId: op.containerId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      if (ownedAncestorCheck.ancestor !== null) {
        return preflightFailure(
          "MAX_ADDED_DEPTH_EXCEEDED",
          `Cannot insert container "${op.containerId}" inside an existing owned container (MAX_ADDED_DEPTH = ${V2_MAX_ADDED_DEPTH})`,
          { operationId: op.operationId, containerId: op.containerId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      const protectedAncestor = findProtectedAncestor2(insertionParent);
      if (protectedAncestor !== null) {
        return preflightFailure(
          protectedAncestor.code,
          protectedAncestor.message,
          { operationId: op.operationId, containerId: op.containerId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      const parentRole = typeof insertionParent.getAttribute === "function" ? insertionParent.getAttribute("role") : null;
      const liveCm = validateContainerInsertion({
        parentTag: insertionParent.localName,
        parentRole,
        containerTag: op.tag,
        containerRole: op.role
      });
      if (!liveCm.valid) {
        return preflightFailure(
          liveCm.errors[0]?.code || "INVALID_PARENT_CONTENT_MODEL",
          liveCm.errors[0]?.message || "Live parent violates HTML content model",
          { operationId: op.operationId, containerId: op.containerId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      preResolvedSiteAnchors.set(op.containerId, { anchorEl, insertionParent });
    }
    const createdContainers = /* @__PURE__ */ new Map();
    const succeededOpIds = /* @__PURE__ */ new Set();
    const journal = [];
    const results = [];
    const createdContainerIds = [];
    const verificationFindings = [];
    let createdCount = 0;
    let movedCount = 0;
    let failedCount = 0;
    let skippedCount = 0;
    let anyMutated = false;
    let hasUncertain = false;
    let aborted = false;
    for (const op of orderedOps) {
      const graphNode = vt.graphNodes && HAS_OWN5.call(vt.graphNodes, op.operationId) ? vt.graphNodes[op.operationId] : null;
      const deps = graphNode?.dependencies ?? [];
      if (aborted || deps.some((d) => !succeededOpIds.has(d))) {
        skippedCount++;
        results.push({
          operationId: op.operationId,
          containerId: op.containerId,
          op: op.op,
          status: "skipped",
          changed: false,
          error: {
            code: aborted ? "TRANSACTION_ABORTED" : "DEPENDENCY_FAILED",
            message: aborted ? `Operation "${op.operationId}" skipped because an earlier structural operation failed` : `Operation "${op.operationId}" skipped because a prerequisite failed`
          }
        });
        continue;
      }
      if (op.op === V2_OPERATION_TYPES.GROUP) {
        const pre = preResolvedGroups.get(op.operationId);
        const { targetEls, insertionParent: insertionParent2, anchorEl: anchorEl2, lowered } = pre;
        const createOp = lowered[0];
        let groupPreOk = false;
        let groupPreCode = "PRECONDITION_CHANGED";
        let groupPreMsg = `Live preconditions changed before executing group "${op.containerId}"`;
        let origPrevEls = [];
        let origNextEls = [];
        try {
          let allConnected = insertionParent2.isConnected !== false;
          for (const tEl of targetEls) {
            if (!tEl || tEl.isConnected === false || tEl.parentNode !== insertionParent2) {
              allConnected = false;
              break;
            }
          }
          if (allConnected) {
            groupPreOk = true;
          }
        } catch (err) {
          groupPreOk = false;
          groupPreMsg = `Failed to inspect live group targets before "${op.containerId}": ${getErrMessage2(err)}`;
        }
        if (groupPreOk) {
          const pRoot = checkLightDomRoot(insertionParent2, doc, `Group parent of "${op.targets[0]}"`);
          if (!pRoot.ok) {
            groupPreOk = false;
            groupPreCode = pRoot.code;
            groupPreMsg = pRoot.message;
          }
        }
        if (groupPreOk) {
          for (let i = 0; i < targetEls.length; i++) {
            const tEl = targetEls[i];
            const tRoot = checkLightDomRoot(tEl, doc, `Group target "${op.targets[i]}"`);
            if (!tRoot.ok) {
              groupPreOk = false;
              groupPreCode = tRoot.code;
              groupPreMsg = tRoot.message;
              break;
            }
            if (ownedContainers.has(tEl)) {
              groupPreOk = false;
              groupPreCode = "NESTED_GROUPING_NOT_ALLOWED";
              groupPreMsg = `Group target "${op.targets[i]}" became an owned container before grouping`;
              break;
            }
            const tProt = findProtectedDescendantLive(tEl);
            if (tProt !== null) {
              groupPreOk = false;
              groupPreCode = tProt.code;
              groupPreMsg = tProt.message;
              break;
            }
            const tOwnedDesc = checkOwnedDescendantSafe(tEl, ownedContainers);
            if (!tOwnedDesc.ok || tOwnedDesc.found) {
              groupPreOk = false;
              groupPreCode = !tOwnedDesc.ok ? "OWNERSHIP_CHECK_ERROR" : "MAX_ADDED_DEPTH_EXCEEDED";
              groupPreMsg = !tOwnedDesc.ok ? tOwnedDesc.error : `Group target "${op.targets[i]}" contains an owned container`;
              break;
            }
          }
        }
        if (groupPreOk) {
          const ownedAnc = findOwnedAncestorSafe(insertionParent2, ownedContainers);
          if (!ownedAnc.ok || ownedAnc.ancestor !== null) {
            groupPreOk = false;
            groupPreCode = !ownedAnc.ok ? "OWNERSHIP_CHECK_ERROR" : "MAX_ADDED_DEPTH_EXCEEDED";
            groupPreMsg = !ownedAnc.ok ? ownedAnc.error : `Group parent became owned before "${op.containerId}"`;
          }
        }
        if (groupPreOk) {
          const protAnc = findProtectedAncestor2(insertionParent2);
          if (protAnc !== null) {
            groupPreOk = false;
            groupPreCode = protAnc.code;
            groupPreMsg = protAnc.message;
          }
        }
        if (groupPreOk) {
          let contig;
          try {
            contig = checkContiguousGroupSiblings(insertionParent2, targetEls);
          } catch (err) {
            contig = { ok: false, code: "PRECONDITION_CHANGED", message: getErrMessage2(err) };
          }
          if (!contig.ok) {
            groupPreOk = false;
            groupPreCode = contig.code;
            groupPreMsg = contig.message;
          }
        }
        if (groupPreOk) {
          const disp = checkParentComputedDisplay(insertionParent2, doc);
          if (!disp.ok) {
            groupPreOk = false;
            groupPreCode = disp.code;
            groupPreMsg = disp.message;
          }
        }
        if (groupPreOk) {
          const cm = checkLiveGroupContentModel(insertionParent2, op.tag, op.role, targetEls);
          if (!cm.ok) {
            groupPreOk = false;
            groupPreCode = cm.code;
            groupPreMsg = cm.message;
          }
        }
        if (groupPreOk) {
          try {
            origPrevEls = targetEls.map((el) => el.previousSibling || null);
            origNextEls = targetEls.map((el) => el.nextSibling || null);
          } catch (err) {
            groupPreOk = false;
            groupPreCode = "PRECONDITION_CHANGED";
            groupPreMsg = `Failed to snapshot original sibling links for "${op.containerId}": ${getErrMessage2(err)}`;
          }
        }
        if (!groupPreOk) {
          failedCount++;
          aborted = true;
          results.push({
            operationId: op.operationId,
            containerId: op.containerId,
            op: op.op,
            status: "failed",
            changed: false,
            error: { code: groupPreCode, message: groupPreMsg }
          });
          continue;
        }
        const createRes2 = executeCreateContainerStep({
          operationId: createOp.id,
          containerId: op.containerId,
          opName: V2_OPERATION_TYPES.CREATE_CONTAINER,
          tag: op.tag,
          role: op.role,
          attrs: op.attrs,
          style: op.style,
          anchorEl: anchorEl2,
          insertionParent: insertionParent2,
          doc,
          ownedContainers
        });
        if (createRes2.mutated) anyMutated = true;
        if (createRes2.uncertain) hasUncertain = true;
        if (createRes2.journalEntry) journal.push(createRes2.journalEntry);
        if (createRes2.finding) verificationFindings.push(createRes2.finding);
        if (!createRes2.ok) {
          failedCount++;
          aborted = true;
          results.push({
            ...createRes2.result,
            operationId: op.operationId,
            op: op.op
          });
          continue;
        }
        const wrapper = createRes2.wrapper;
        createdContainers.set(op.containerId, wrapper);
        createdContainerIds.push(op.containerId);
        createdCount++;
        let groupMoveFailed = false;
        let groupMovedHere = 0;
        let groupFailureResult = null;
        for (let i = 0; i < targetEls.length; i++) {
          const moveOp = lowered[i + 1];
          const moveRes = executeMoveStep({
            operationId: moveOp.id,
            groupOperationId: op.operationId,
            groupOpName: op.op,
            containerId: op.containerId,
            targetId: moveOp.targetId,
            moveIndex: i,
            targetEl: targetEls[i],
            wrapper,
            insertionParent: insertionParent2,
            origPrev: origPrevEls[i],
            origNext: origNextEls[i],
            originalNextEntryId: i < targetEls.length - 1 ? lowered[i + 2].id : null,
            tag: op.tag,
            role: op.role,
            doc,
            ownedContainers,
            groupMovedHere,
            createMutated: createRes2.mutated
          });
          if (moveRes.mutated) anyMutated = true;
          if (moveRes.uncertain) hasUncertain = true;
          if (moveRes.journalEntry) journal.push(moveRes.journalEntry);
          if (moveRes.finding) verificationFindings.push(moveRes.finding);
          if (!moveRes.ok) {
            groupMoveFailed = true;
            groupFailureResult = moveRes.failureResult;
            break;
          }
          groupMovedHere++;
          movedCount++;
        }
        if (groupMoveFailed) {
          failedCount++;
          aborted = true;
          results.push(groupFailureResult);
        } else {
          succeededOpIds.add(op.operationId);
          results.push({
            operationId: op.operationId,
            containerId: op.containerId,
            op: op.op,
            status: "applied",
            changed: true,
            movedCount: groupMovedHere
          });
        }
        continue;
      }
      let anchorEl = null;
      let insertionParent = null;
      if (CONTAINER_ID_REGEX.test(op.anchor)) {
        anchorEl = createdContainers.get(op.anchor) || null;
        if (!anchorEl) {
          failedCount++;
          aborted = true;
          results.push({
            operationId: op.operationId,
            containerId: op.containerId,
            op: op.op,
            status: "failed",
            changed: false,
            error: { code: "CONTAINER_NOT_FOUND", message: `Transaction-local container "${op.anchor}" is unavailable` }
          });
          continue;
        }
        try {
          insertionParent = anchorEl.parentNode || null;
        } catch (err) {
          failedCount++;
          aborted = true;
          results.push({
            operationId: op.operationId,
            containerId: op.containerId,
            op: op.op,
            status: "failed",
            changed: false,
            error: { code: "PRECONDITION_CHANGED", message: `Failed to inspect parent of "${op.anchor}": ${getErrMessage2(err)}` }
          });
          continue;
        }
      } else {
        const pre = preResolvedSiteAnchors.get(op.containerId);
        anchorEl = pre?.anchorEl || null;
        insertionParent = pre?.insertionParent || null;
      }
      let anchorOk = false;
      try {
        anchorOk = Boolean(
          anchorEl && anchorEl.isConnected !== false && isElementNode(insertionParent) && insertionParent.isConnected !== false && anchorEl.parentNode === insertionParent
        );
      } catch (_) {
        anchorOk = false;
      }
      if (!anchorOk) {
        failedCount++;
        aborted = true;
        results.push({
          operationId: op.operationId,
          containerId: op.containerId,
          op: op.op,
          status: "failed",
          changed: false,
          error: { code: "PRECONDITION_CHANGED", message: `Live anchor "${op.anchor}" or insertion parent shifted before insertion` }
        });
        continue;
      }
      const preAnchorRoot = checkLightDomRoot(anchorEl, doc, `Anchor "${op.anchor}"`);
      const preParentRoot = checkLightDomRoot(insertionParent, doc, `Insertion parent of "${op.anchor}"`);
      if (!preAnchorRoot.ok || !preParentRoot.ok) {
        const bad = !preAnchorRoot.ok ? preAnchorRoot : preParentRoot;
        failedCount++;
        aborted = true;
        results.push({
          operationId: op.operationId,
          containerId: op.containerId,
          op: op.op,
          status: "failed",
          changed: false,
          error: { code: bad.code, message: bad.message }
        });
        continue;
      }
      const preOwnedAncestor = findOwnedAncestorSafe(insertionParent, ownedContainers);
      if (!preOwnedAncestor.ok) {
        failedCount++;
        aborted = true;
        results.push({
          operationId: op.operationId,
          containerId: op.containerId,
          op: op.op,
          status: "failed",
          changed: false,
          error: { code: "OWNERSHIP_CHECK_ERROR", message: preOwnedAncestor.error }
        });
        continue;
      }
      if (preOwnedAncestor.ancestor !== null) {
        failedCount++;
        aborted = true;
        results.push({
          operationId: op.operationId,
          containerId: op.containerId,
          op: op.op,
          status: "failed",
          changed: false,
          error: {
            code: "MAX_ADDED_DEPTH_EXCEEDED",
            message: `Insertion parent became owned before "${op.containerId}" insertion`
          }
        });
        continue;
      }
      const protCheck = findProtectedAncestor2(insertionParent);
      if (protCheck !== null) {
        failedCount++;
        aborted = true;
        results.push({
          operationId: op.operationId,
          containerId: op.containerId,
          op: op.op,
          status: "failed",
          changed: false,
          error: { code: protCheck.code, message: protCheck.message }
        });
        continue;
      }
      let liveParentTag;
      let liveParentRole;
      try {
        liveParentTag = insertionParent.localName;
        liveParentRole = typeof insertionParent.getAttribute === "function" ? insertionParent.getAttribute("role") : null;
      } catch (err) {
        failedCount++;
        aborted = true;
        results.push({
          operationId: op.operationId,
          containerId: op.containerId,
          op: op.op,
          status: "failed",
          changed: false,
          error: { code: "PRECONDITION_CHANGED", message: `Failed to read live insertion parent metadata: ${getErrMessage2(err)}` }
        });
        continue;
      }
      const liveCmNow = validateContainerInsertion({
        parentTag: liveParentTag,
        parentRole: liveParentRole,
        containerTag: op.tag,
        containerRole: op.role
      });
      if (!liveCmNow.valid) {
        failedCount++;
        aborted = true;
        results.push({
          operationId: op.operationId,
          containerId: op.containerId,
          op: op.op,
          status: "failed",
          changed: false,
          error: {
            code: liveCmNow.errors[0]?.code || "INVALID_PARENT_CONTENT_MODEL",
            message: liveCmNow.errors[0]?.message || "Live insertion parent no longer satisfies HTML content model"
          }
        });
        continue;
      }
      const createRes = executeCreateContainerStep({
        operationId: op.operationId,
        containerId: op.containerId,
        opName: op.op,
        tag: op.tag,
        role: op.role,
        attrs: op.attrs,
        style: op.style,
        anchorEl,
        insertionParent,
        doc,
        ownedContainers
      });
      if (createRes.mutated) anyMutated = true;
      if (createRes.uncertain) hasUncertain = true;
      if (createRes.journalEntry) journal.push(createRes.journalEntry);
      if (createRes.finding) verificationFindings.push(createRes.finding);
      results.push(createRes.result);
      if (!createRes.ok) {
        failedCount++;
        aborted = true;
        continue;
      }
      createdContainers.set(op.containerId, createRes.wrapper);
      succeededOpIds.add(op.operationId);
      createdContainerIds.push(op.containerId);
      createdCount++;
    }
    let rollbacks = [];
    let remainingJournal = journal;
    let resolvedSummary = [];
    let rollbackStatus = "skipped";
    let residualMovable = journal.some(isEntryMovable);
    let residualRetryable = residualMovable || journal.some(isEntryObservable);
    const nowTs = Date.now();
    if (failedCount > 0 && journal.length > 0) {
      const rb = unwindJournalReverse(journal, ownedContainers, "rollback", doc);
      rollbacks = rb.results;
      remainingJournal = rb.retainedEntries;
      resolvedSummary = rb.newlyResolved;
      residualMovable = rb.movable;
      residualRetryable = rb.retryable;
      if (rb.conflictCount === 0 && rb.failedCount === 0 && (rb.restoredCount > 0 || rb.alreadyRestoredCount > 0)) {
        rollbackStatus = "rolled-back";
      } else if (rb.restoredCount > 0 || rb.alreadyRestoredCount > 0) {
        rollbackStatus = "rollback-partial";
      } else if (rb.conflictCount > 0) {
        rollbackStatus = "rollback-conflict";
      } else {
        rollbackStatus = "failed";
      }
    }
    const undoRecord = remainingJournal.length > 0 ? {
      schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
      epoch: expectedEpoch,
      createdAt: nowTs,
      lastAttemptAt: nowTs,
      attemptCount: failedCount > 0 ? 1 : 0,
      movable: residualMovable,
      retryable: residualRetryable,
      journal: remainingJournal,
      resolvedSummary
    } : null;
    let verificationStatus;
    if (hasUncertain) {
      verificationStatus = "unverifiable";
    } else if (failedCount > 0) {
      verificationStatus = rollbackStatus;
    } else if (anyMutated) {
      verificationStatus = "passed";
    } else {
      verificationStatus = "skipped";
    }
    let status;
    if (failedCount === 0) {
      status = anyMutated ? "applied" : "noop";
    } else if (rollbackStatus === "rolled-back" && remainingJournal.length === 0) {
      status = "rolled-back";
    } else if (remainingJournal.length > 0 && anyMutated) {
      status = "partial";
    } else {
      status = "failed";
    }
    return {
      schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
      success: failedCount === 0,
      phase: "execution",
      status,
      epoch: expectedEpoch,
      createdCount,
      movedCount,
      failedCount,
      skippedCount,
      createdContainerIds: failedCount === 0 ? createdContainerIds : [],
      results,
      diagnostics,
      requiresRuntimeVerification: hasUncertain || vt.requiresLivePreflight,
      verification: {
        status: verificationStatus,
        checkedCount: createdCount + movedCount,
        unverifiableCount: verificationFindings.filter((f) => f.severity === "unverifiable").length,
        findings: verificationFindings,
        rollbacks
      },
      undoRecord
    };
  }
  function undoStructuralTransformation(undoRecord, context) {
    let ownedContainers;
    let explicitDoc = null;
    try {
      if (!isStrictPlainObject4(context) || !isValidWeakSet(context.ownedContainers)) {
        return {
          schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
          success: false,
          status: "failed",
          epoch: Number.isInteger(undoRecord?.epoch) ? undoRecord.epoch : null,
          restoredCount: 0,
          alreadyRestoredCount: 0,
          conflictCount: 0,
          failedCount: 1,
          movable: false,
          retryable: false,
          results: [
            {
              operationId: "",
              containerId: "",
              kind: "record",
              status: "failed",
              verified: false,
              error: {
                code: "MISSING_OWNERSHIP_STORE",
                message: "A valid caller-owned WeakSet (`ownedContainers`) is required for structural undo"
              }
            }
          ],
          resolvedSummary: [],
          undoRecord: null
        };
      }
      ownedContainers = context.ownedContainers;
      explicitDoc = HAS_OWN5.call(context, "document") ? context.document ?? null : null;
    } catch (err) {
      return {
        schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
        success: false,
        status: "failed",
        epoch: null,
        restoredCount: 0,
        alreadyRestoredCount: 0,
        conflictCount: 0,
        failedCount: 1,
        movable: false,
        retryable: false,
        results: [
          {
            operationId: "",
            containerId: "",
            kind: "record",
            status: "failed",
            verified: false,
            error: { code: "INVALID_CONTEXT", message: getErrMessage2(err) }
          }
        ],
        resolvedSummary: [],
        undoRecord: null
      };
    }
    if (!isStrictPlainObject4(undoRecord) || undoRecord.schemaVersion !== STRUCTURAL_UNDO_SCHEMA_VERSION || !Number.isInteger(undoRecord.epoch) || !Array.isArray(undoRecord.journal)) {
      return {
        schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
        success: false,
        status: "failed",
        epoch: null,
        restoredCount: 0,
        alreadyRestoredCount: 0,
        conflictCount: 0,
        failedCount: 1,
        movable: false,
        retryable: false,
        results: [
          {
            operationId: "",
            containerId: "",
            kind: "record",
            status: "failed",
            verified: false,
            error: { code: "INVALID_UNDO_RECORD", message: "Structural UndoRecord is invalid or has unsupported schemaVersion" }
          }
        ],
        resolvedSummary: [],
        undoRecord: null
      };
    }
    const {
      results,
      retainedEntries,
      newlyResolved,
      restoredCount,
      alreadyRestoredCount,
      conflictCount,
      failedCount,
      movable,
      retryable
    } = unwindJournalReverse(undoRecord.journal, ownedContainers, "undo", explicitDoc);
    const priorSummary = Array.isArray(undoRecord.resolvedSummary) ? undoRecord.resolvedSummary : [];
    const resolvedSummary = [...priorSummary, ...newlyResolved];
    const totalResolved = restoredCount + alreadyRestoredCount;
    let status;
    if (failedCount === 0 && conflictCount === 0) {
      status = totalResolved > 0 ? "restored" : "noop";
    } else if (totalResolved > 0) {
      status = "partial";
    } else if (conflictCount > 0 && failedCount === 0) {
      status = "conflict";
    } else {
      status = "failed";
    }
    const residualRecord = retainedEntries.length > 0 ? {
      schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
      epoch: undoRecord.epoch,
      createdAt: Number.isFinite(undoRecord.createdAt) ? undoRecord.createdAt : Date.now(),
      lastAttemptAt: Date.now(),
      attemptCount: (Number.isInteger(undoRecord.attemptCount) ? undoRecord.attemptCount : 0) + 1,
      movable,
      retryable,
      journal: retainedEntries,
      resolvedSummary
    } : null;
    return {
      schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
      success: failedCount === 0 && conflictCount === 0,
      status,
      epoch: undoRecord.epoch,
      restoredCount,
      alreadyRestoredCount,
      conflictCount,
      failedCount,
      movable,
      retryable,
      results,
      resolvedSummary,
      undoRecord: residualRecord
    };
  }
  return __toCommonJS(structural_engine_exports);
})();
globalThis.TransformerStructuralEngine = TransformerStructuralEngine; }
