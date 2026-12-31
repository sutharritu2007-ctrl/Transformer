if (!globalThis.TransformerMixedEngine) {
var TransformerMixedEngine = (() => {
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

  // Architecture/mixed-engine.js
  var mixed_engine_exports = {};
  __export(mixed_engine_exports, {
    MIXED_UNDO_SCHEMA_VERSION: () => MIXED_UNDO_SCHEMA_VERSION,
    SUPPORTED_MIXED_OPS_V3: () => SUPPORTED_MIXED_OPS_V3,
    applyMixedPlan: () => applyMixedPlan,
    undoMixedTransformation: () => undoMixedTransformation,
    undoSharedTopRecord: () => undoSharedTopRecord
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
  function isCssIdentChar(ch) {
    const code = ch.codePointAt(0);
    if (code >= 128) return true;
    return code >= 48 && code <= 57 || // 0-9
    code >= 65 && code <= 90 || // A-Z
    code >= 97 && code <= 122 || // a-z
    code === 95 || // _
    code === 45;
  }
  function readCssEscapeAt(input, idx) {
    if (idx + 1 >= input.length) {
      return { consumed: 1, decoded: "\\" };
    }
    const next = input[idx + 1];
    if (next === "\r") {
      const consumed = input[idx + 2] === "\n" ? 3 : 2;
      return { consumed, decoded: "" };
    }
    if (next === "\n" || next === "\f") {
      return { consumed: 2, decoded: "" };
    }
    if (isHexDigit(next)) {
      let j = idx + 1;
      let count = 0;
      while (j < input.length && count < 6 && isHexDigit(input[j])) {
        j++;
        count++;
      }
      if (j < input.length && isCssEscapeWhitespace(input[j])) {
        j += input[j] === "\r" && input[j + 1] === "\n" ? 2 : 1;
      }
      const raw = input.slice(idx, j);
      return { consumed: j - idx, decoded: decodeCssEscapes(raw) };
    }
    return { consumed: 2, decoded: decodeCssEscapes(input.slice(idx, idx + 2)) };
  }
  function readCssIdentAt(input, start) {
    let j = start;
    let decoded = "";
    while (j < input.length) {
      const ch = input[j];
      if (ch === "\\") {
        const esc = readCssEscapeAt(input, j);
        decoded += esc.decoded;
        j += esc.consumed;
        continue;
      }
      if (isCssIdentChar(ch)) {
        const cp = input.codePointAt(j);
        const step = cp > 65535 ? 2 : 1;
        decoded += input.slice(j, j + step);
        j += step;
        continue;
      }
      break;
    }
    return { end: j, decoded };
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
  var DEFAULT_V3_MIXED_EXECUTABLE_OPS = Object.freeze([
    V2_OPERATION_TYPES.CREATE_CONTAINER,
    V2_OPERATION_TYPES.GROUP,
    V2_OPERATION_TYPES.STYLE,
    V2_OPERATION_TYPES.ADD_CLASS,
    V2_OPERATION_TYPES.REMOVE_CLASS,
    V2_OPERATION_TYPES.SET_ATTR,
    V2_OPERATION_TYPES.REMOVE_ATTR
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

  // Architecture/v3-mixed-limits.js
  var HAS_OWN2 = Object.prototype.hasOwnProperty;
  var V3_MIXED_LIMITS = Object.freeze({
    MAX_OPERATIONS: 150,
    MAX_PLAN_BYTES: 262144,
    // 256 KB UTF-8 serialized JSON
    MAX_GLOBAL_CSS_VARS: 80,
    MAX_STYLE_PROPS_PER_OP: 40,
    MAX_GROUP_TARGETS: 60,
    MAX_DEPENDS_ON_PER_OP: 30,
    MAX_ATTRS_PER_OP: 20,
    MAX_PREVIEW_JSON_BYTES: 65536
    // 64 KB displayed JSON preview only
  });
  var UTF8_ENCODER = typeof TextEncoder === "function" ? new TextEncoder() : null;
  function isStrictPlainObject2(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function getUtf8ByteLength(str) {
    if (typeof str !== "string") return 0;
    if (UTF8_ENCODER) return UTF8_ENCODER.encode(str).length;
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.codePointAt(i);
      if (code > 65535) i++;
      if (code <= 127) bytes += 1;
      else if (code <= 2047) bytes += 2;
      else if (code <= 65535) bytes += 3;
      else bytes += 4;
    }
    return bytes;
  }
  function validateV3MixedLimits(plan) {
    const errors = [];
    const pushError = (code, message, path, operationId = void 0) => {
      const entry = { level: "error", code, message, path };
      if (typeof operationId === "string" && operationId.length > 0) {
        entry.operationId = operationId;
      }
      errors.push(entry);
    };
    if (!isStrictPlainObject2(plan)) {
      pushError("INVALID_PLAN", "Plan must be a plain object", "plan");
      return { valid: false, bytes: 0, errors };
    }
    let bytes = 0;
    try {
      const serialized = JSON.stringify(plan);
      if (typeof serialized !== "string") {
        pushError("PLAN_NOT_SERIALIZABLE", "Plan could not be serialized to JSON", "plan");
        return { valid: false, bytes: 0, errors };
      }
      bytes = getUtf8ByteLength(serialized);
    } catch (err) {
      pushError(
        "PLAN_NOT_SERIALIZABLE",
        `Plan JSON serialization failed: ${err instanceof Error ? err.message : String(err)}`,
        "plan"
      );
      return { valid: false, bytes: 0, errors };
    }
    if (bytes > V3_MIXED_LIMITS.MAX_PLAN_BYTES) {
      pushError(
        "MAX_PLAN_BYTES_EXCEEDED",
        `Serialized plan size (${bytes} bytes) exceeds V3 limit MAX_PLAN_BYTES (${V3_MIXED_LIMITS.MAX_PLAN_BYTES} bytes)`,
        "plan"
      );
    }
    if (HAS_OWN2.call(plan, "global") && isStrictPlainObject2(plan.global) && HAS_OWN2.call(plan.global, "cssVariables") && isStrictPlainObject2(plan.global.cssVariables)) {
      const varCount = Object.keys(plan.global.cssVariables).length;
      if (varCount > V3_MIXED_LIMITS.MAX_GLOBAL_CSS_VARS) {
        pushError(
          "MAX_GLOBAL_CSS_VARS_EXCEEDED",
          `global.cssVariables defines ${varCount} variables, exceeding V3 limit MAX_GLOBAL_CSS_VARS (${V3_MIXED_LIMITS.MAX_GLOBAL_CSS_VARS})`,
          "global.cssVariables"
        );
      }
    }
    if (Array.isArray(plan.operations)) {
      if (plan.operations.length > V3_MIXED_LIMITS.MAX_OPERATIONS) {
        pushError(
          "MAX_OPERATIONS_EXCEEDED",
          `Plan contains ${plan.operations.length} operations, exceeding V3 limit MAX_OPERATIONS (${V3_MIXED_LIMITS.MAX_OPERATIONS})`,
          "operations"
        );
      }
      for (let i = 0; i < plan.operations.length; i++) {
        const op = plan.operations[i];
        if (!isStrictPlainObject2(op)) continue;
        const opId = typeof op.operationId === "string" ? op.operationId : void 0;
        const prefix = `operations[${i}]`;
        if (HAS_OWN2.call(op, "dependsOn") && Array.isArray(op.dependsOn)) {
          if (op.dependsOn.length > V3_MIXED_LIMITS.MAX_DEPENDS_ON_PER_OP) {
            pushError(
              "MAX_DEPENDS_ON_EXCEEDED",
              `${prefix}.dependsOn has ${op.dependsOn.length} dependencies, exceeding V3 limit MAX_DEPENDS_ON_PER_OP (${V3_MIXED_LIMITS.MAX_DEPENDS_ON_PER_OP})`,
              `${prefix}.dependsOn`,
              opId
            );
          }
        }
        if (HAS_OWN2.call(op, "targets") && Array.isArray(op.targets)) {
          if (op.targets.length > V3_MIXED_LIMITS.MAX_GROUP_TARGETS) {
            pushError(
              "MAX_GROUP_TARGETS_EXCEEDED",
              `${prefix}.targets has ${op.targets.length} targets, exceeding V3 limit MAX_GROUP_TARGETS (${V3_MIXED_LIMITS.MAX_GROUP_TARGETS})`,
              `${prefix}.targets`,
              opId
            );
          }
        }
        if (HAS_OWN2.call(op, "style") && isStrictPlainObject2(op.style)) {
          const count = Object.keys(op.style).length;
          if (count > V3_MIXED_LIMITS.MAX_STYLE_PROPS_PER_OP) {
            pushError(
              "MAX_STYLE_PROPS_EXCEEDED",
              `${prefix}.style defines ${count} properties, exceeding V3 limit MAX_STYLE_PROPS_PER_OP (${V3_MIXED_LIMITS.MAX_STYLE_PROPS_PER_OP})`,
              `${prefix}.style`,
              opId
            );
          }
        }
        if (HAS_OWN2.call(op, "set") && isStrictPlainObject2(op.set)) {
          const count = Object.keys(op.set).length;
          if (count > V3_MIXED_LIMITS.MAX_STYLE_PROPS_PER_OP) {
            pushError(
              "MAX_STYLE_PROPS_EXCEEDED",
              `${prefix}.set defines ${count} properties, exceeding V3 limit MAX_STYLE_PROPS_PER_OP (${V3_MIXED_LIMITS.MAX_STYLE_PROPS_PER_OP})`,
              `${prefix}.set`,
              opId
            );
          }
        }
        if (HAS_OWN2.call(op, "attrs")) {
          if (Array.isArray(op.attrs)) {
            if (op.attrs.length > V3_MIXED_LIMITS.MAX_ATTRS_PER_OP) {
              pushError(
                "MAX_ATTRS_EXCEEDED",
                `${prefix}.attrs has ${op.attrs.length} attributes, exceeding V3 limit MAX_ATTRS_PER_OP (${V3_MIXED_LIMITS.MAX_ATTRS_PER_OP})`,
                `${prefix}.attrs`,
                opId
              );
            }
          } else if (isStrictPlainObject2(op.attrs)) {
            const count = Object.keys(op.attrs).length;
            if (count > V3_MIXED_LIMITS.MAX_ATTRS_PER_OP) {
              pushError(
                "MAX_ATTRS_EXCEEDED",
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
  var FORBIDDEN_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype", "el"]);
  var HAS_OWN3 = Object.prototype.hasOwnProperty;
  var MERGE_RANK = /* @__PURE__ */ new Map([
    [TARGET_TIERS.DECORATIVE, 0],
    [null, 1],
    [TARGET_TIERS.STRUCTURAL_CONTAINER, 2],
    [TARGET_TIERS.CONTENT_BEARING, 3],
    [TARGET_TIERS.INTERACTIVE, 4]
  ]);
  var INTERACTIVE_TAGS = /* @__PURE__ */ new Set([
    "button",
    "input",
    "select",
    "textarea",
    "summary",
    "label",
    "details",
    "option",
    "optgroup",
    "area"
  ]);
  var INTERACTIVE_ROLES = /* @__PURE__ */ new Set([
    "button",
    "link",
    "checkbox",
    "radio",
    "switch",
    "tab",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "slider",
    "spinbutton",
    "combobox",
    "textbox",
    "searchbox",
    "listbox",
    "gridcell"
  ]);
  var CONTENT_TAGS = /* @__PURE__ */ new Set([
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "p",
    "li",
    "dt",
    "dd",
    "blockquote",
    "pre",
    "code",
    "figcaption",
    "caption",
    "th",
    "td",
    "img",
    "picture",
    "video",
    "audio",
    "canvas",
    "svg",
    "iframe",
    "frame",
    "object",
    "embed",
    "math",
    "map",
    "table",
    "time",
    "address",
    "legend"
  ]);
  var CONTENT_ROLES = /* @__PURE__ */ new Set([
    "heading",
    "img",
    "figure",
    "document",
    "article",
    "listitem",
    "term",
    "definition",
    "cell",
    "rowheader",
    "columnheader",
    "alert",
    "status",
    "log",
    "marquee",
    "timer"
  ]);
  var STRUCTURAL_TAGS = /* @__PURE__ */ new Set([
    "body",
    "main",
    "header",
    "footer",
    "nav",
    "aside",
    "section",
    "article",
    "form",
    "fieldset",
    "dialog",
    "ul",
    "ol",
    "dl",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "figure"
  ]);
  var STRUCTURAL_ROLES = /* @__PURE__ */ new Set([
    "banner",
    "navigation",
    "main",
    "complementary",
    "contentinfo",
    "region",
    "form",
    "search",
    "dialog",
    "alertdialog",
    "article",
    "list",
    "menu",
    "menubar",
    "tablist",
    "tabpanel",
    "toolbar",
    "tree",
    "grid",
    "feed",
    "application",
    "group"
  ]);
  var OPAQUE_MEDIA_TAGS = /* @__PURE__ */ new Set([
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
  var ALLOWED_META_KEYS = /* @__PURE__ */ new Set([
    "tier",
    "hasOwnText",
    "hasInteractiveDescendant",
    "hasContentDescendant",
    "isAccessibilityHidden",
    "isExplicitlyDecorative",
    "protect",
    "complete"
  ]);
  var NODE_ID_RE = /^e\d+$/;
  function isStrictPlainObject3(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function hasOwn(obj, key) {
    return HAS_OWN3.call(obj, key);
  }
  function isValidNodeId(id) {
    return typeof id === "string" && NODE_ID_RE.test(id);
  }
  function isValidNonNegativeInt(value) {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
  }
  function readProtectField(obj, key, allowAbsent) {
    if (!hasOwn(obj, key)) {
      return allowAbsent ? { protect: null, protectUnknown: false } : { protect: null, protectUnknown: true };
    }
    const value = obj[key];
    if (value === null) {
      return { protect: null, protectUnknown: false };
    }
    if (typeof value === "string" && VALID_PROTECT_VALUES.has(value)) {
      return { protect: value, protectUnknown: false };
    }
    return { protect: null, protectUnknown: true };
  }
  function hasBlueprintNodeIncompleteness(node, tag) {
    if (typeof tag !== "string" || tag.length === 0) return true;
    if (OPAQUE_MEDIA_TAGS.has(tag)) return true;
    const { protectUnknown } = readProtectField(node, "p", true);
    if (protectUnknown) return true;
    if (hasOwn(node, "omit") && (!isValidNonNegativeInt(node.omit) || node.omit > 0)) return true;
    if (hasOwn(node, "rep") && (!isValidNonNegativeInt(node.rep) || node.rep > 0)) return true;
    if (hasOwn(node, "cw") && (!isValidNonNegativeInt(node.cw) || node.cw > 0)) return true;
    if (hasOwn(node, "sr") && node.sr !== null) return true;
    if (hasOwn(node, "v") && node.v !== "visible") return true;
    if (hasOwn(node, "drop") && node.drop !== false) return true;
    if (hasOwn(node, "collapsed") && node.collapsed !== false) return true;
    if (hasOwn(node, "descend") && node.descend !== true) return true;
    if (hasOwn(node, "hiddenSubtree") && node.hiddenSubtree !== false) return true;
    if (hasOwn(node, "opacityHidden") && node.opacityHidden !== false) return true;
    if (hasOwn(node, "c") && !Array.isArray(node.c)) return true;
    return false;
  }
  function isValidTargetTier(tier) {
    return typeof tier === "string" && INTERNAL_VALID_TARGET_TIERS.has(tier);
  }
  function isValidProtectValue(value) {
    return typeof value === "string" && VALID_PROTECT_VALUES.has(value);
  }
  function validateTargetMeta(meta) {
    if (!isStrictPlainObject3(meta)) {
      return { valid: false, error: "Target metadata must be a plain object" };
    }
    for (const key of Object.keys(meta)) {
      if (FORBIDDEN_KEYS.has(key)) {
        return { valid: false, error: `Forbidden metadata key "${key}"` };
      }
      if (!ALLOWED_META_KEYS.has(key)) {
        return { valid: false, error: `Unexpected metadata key "${key}"` };
      }
    }
    if (!hasOwn(meta, "tier") || meta.tier !== null && !isValidTargetTier(meta.tier)) {
      return { valid: false, error: `Invalid target tier "${String(meta.tier)}"` };
    }
    for (const boolKey of [
      "hasOwnText",
      "hasInteractiveDescendant",
      "hasContentDescendant",
      "isAccessibilityHidden",
      "isExplicitlyDecorative",
      "complete"
    ]) {
      if (!hasOwn(meta, boolKey) || typeof meta[boolKey] !== "boolean") {
        return { valid: false, error: `Metadata field "${boolKey}" must be a boolean` };
      }
    }
    if (!hasOwn(meta, "protect") || meta.protect !== null && (typeof meta.protect !== "string" || !VALID_PROTECT_VALUES.has(meta.protect))) {
      return { valid: false, error: `Invalid metadata protect value "${String(meta.protect)}"` };
    }
    if (meta.tier === TARGET_TIERS.DECORATIVE) {
      if (!meta.complete) {
        return { valid: false, error: "Decorative tier requires complete === true" };
      }
      if (!meta.isExplicitlyDecorative) {
        return { valid: false, error: "Decorative tier requires isExplicitlyDecorative === true" };
      }
      if (meta.hasOwnText) {
        return { valid: false, error: "Decorative tier cannot have hasOwnText === true" };
      }
      if (meta.hasContentDescendant) {
        return { valid: false, error: "Decorative tier cannot have hasContentDescendant === true" };
      }
      if (meta.hasInteractiveDescendant) {
        return { valid: false, error: "Decorative tier cannot have hasInteractiveDescendant === true" };
      }
      if (meta.protect !== null) {
        return { valid: false, error: "Decorative tier cannot be protected" };
      }
    }
    if (meta.protect !== null && meta.tier !== TARGET_TIERS.INTERACTIVE && meta.tier !== null) {
      return { valid: false, error: `Protected metadata (${meta.protect}) must have tier "interactive" or null` };
    }
    if (meta.isExplicitlyDecorative && meta.protect !== null) {
      return { valid: false, error: "Protected metadata cannot claim isExplicitlyDecorative === true" };
    }
    if (meta.isExplicitlyDecorative && meta.hasOwnText) {
      return { valid: false, error: "Metadata with own text cannot claim isExplicitlyDecorative === true" };
    }
    if (meta.isExplicitlyDecorative && meta.hasContentDescendant) {
      return { valid: false, error: "Metadata with content descendants cannot claim isExplicitlyDecorative === true" };
    }
    if (meta.isExplicitlyDecorative && meta.hasInteractiveDescendant) {
      return { valid: false, error: "Metadata with interactive descendants cannot claim isExplicitlyDecorative === true" };
    }
    return { valid: true };
  }
  function freezeTargetMeta(meta) {
    const check = validateTargetMeta(meta);
    if (!check.valid) {
      throw new TypeError(`freezeTargetMeta(): invalid target metadata - ${check.error}`);
    }
    return Object.freeze({
      tier: meta.tier,
      hasOwnText: meta.hasOwnText,
      hasInteractiveDescendant: meta.hasInteractiveDescendant,
      hasContentDescendant: meta.hasContentDescendant,
      isAccessibilityHidden: meta.isAccessibilityHidden,
      isExplicitlyDecorative: meta.isExplicitlyDecorative,
      protect: meta.protect,
      complete: meta.complete
    });
  }
  function classifyBlueprintNode(nodeId, blueprint) {
    if (!isValidNodeId(nodeId)) return null;
    if (!isStrictPlainObject3(blueprint) || !isStrictPlainObject3(blueprint.nodes)) return null;
    if (!hasOwn(blueprint.nodes, nodeId)) return null;
    const node = blueprint.nodes[nodeId];
    if (!isStrictPlainObject3(node)) return null;
    const tag = typeof node.t === "string" ? node.t.trim().toLowerCase() : "";
    const role = typeof node.r === "string" ? node.r.trim().toLowerCase() : "";
    const { protect } = readProtectField(node, "p", true);
    const childIds = hasOwn(node, "c") && Array.isArray(node.c) ? node.c : [];
    const hasOwnText = Boolean(
      typeof node.tx === "string" && node.tx.trim().length > 0 || typeof node.tl === "number" && node.tl > 0
    );
    const hasAccessibleName = typeof node.n === "string" && node.n.trim().length > 0;
    const isAccessibilityHidden = role === "presentation" || role === "none";
    const ownInteractive = Boolean(
      node.ik || INTERACTIVE_TAGS.has(tag) || INTERACTIVE_ROLES.has(role) || protect !== null
    );
    const ownContent = Boolean(
      hasOwnText || hasAccessibleName || CONTENT_TAGS.has(tag) || CONTENT_ROLES.has(role)
    );
    let complete = !hasBlueprintNodeIncompleteness(node, tag);
    if (complete && childIds.length > 0) {
      const visited = /* @__PURE__ */ new Set([nodeId]);
      const queue = [...childIds];
      while (queue.length > 0) {
        const cid = queue.shift();
        if (!isValidNodeId(cid) || cid === nodeId || !hasOwn(blueprint.nodes, cid)) {
          complete = false;
          break;
        }
        if (visited.has(cid)) {
          complete = false;
          break;
        }
        visited.add(cid);
        const childNode = blueprint.nodes[cid];
        if (!isStrictPlainObject3(childNode)) {
          complete = false;
          break;
        }
        const childTag = typeof childNode.t === "string" ? childNode.t.trim().toLowerCase() : "";
        if (hasBlueprintNodeIncompleteness(childNode, childTag)) {
          complete = false;
          break;
        }
        if (hasOwn(childNode, "c")) {
          if (!Array.isArray(childNode.c)) {
            complete = false;
            break;
          }
          for (const grandChildId of childNode.c) {
            queue.push(grandChildId);
          }
        }
      }
    }
    let inRegionOrGroup = false;
    if (isStrictPlainObject3(blueprint.inferred)) {
      if (Array.isArray(blueprint.inferred.regions)) {
        inRegionOrGroup = blueprint.inferred.regions.some(
          (r) => isStrictPlainObject3(r) && Array.isArray(r.nodes) && r.nodes.includes(nodeId)
        );
      }
      if (!inRegionOrGroup && Array.isArray(blueprint.inferred.groups)) {
        inRegionOrGroup = blueprint.inferred.groups.some(
          (g) => isStrictPlainObject3(g) && (g.parent === nodeId || Array.isArray(g.members) && g.members.includes(nodeId))
        );
      }
    }
    let tier = null;
    if (ownInteractive) {
      tier = TARGET_TIERS.INTERACTIVE;
    } else if (ownContent) {
      tier = TARGET_TIERS.CONTENT_BEARING;
    } else if (childIds.length > 0 || STRUCTURAL_TAGS.has(tag) || STRUCTURAL_ROLES.has(role) || inRegionOrGroup || !complete) {
      tier = TARGET_TIERS.STRUCTURAL_CONTAINER;
    } else {
      tier = null;
    }
    return freezeTargetMeta({
      tier,
      hasOwnText,
      hasInteractiveDescendant: false,
      hasContentDescendant: false,
      isAccessibilityHidden,
      isExplicitlyDecorative: false,
      protect,
      complete
    });
  }

  // Architecture/structural-graph.js
  var HAS_OWN4 = Object.prototype.hasOwnProperty;
  var OP_PHASE = Object.freeze({
    [V2_OPERATION_TYPES.CREATE_CONTAINER]: 0,
    [V2_OPERATION_TYPES.GROUP]: 1,
    [V2_OPERATION_TYPES.STYLE]: 2,
    [V2_OPERATION_TYPES.ADD_CLASS]: 2,
    [V2_OPERATION_TYPES.REMOVE_CLASS]: 2,
    [V2_OPERATION_TYPES.SET_ATTR]: 2,
    [V2_OPERATION_TYPES.REMOVE_ATTR]: 2
  });
  function isStrictPlainObject4(value) {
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
      if (!isStrictPlainObject4(rawOp)) {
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
    if (!HAS_OWN4.call(rawNode, key)) return { present: false, valid: true, value: 0 };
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
      blueprintIsPlain = isStrictPlainObject4(blueprint);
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
      rawNodes = HAS_OWN4.call(blueprint, "nodes") ? blueprint.nodes : void 0;
      if (!isStrictPlainObject4(rawNodes)) {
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
        rawNodeIsPlain = isStrictPlainObject4(rawNode);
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
        if (HAS_OWN4.call(rawNode, "p")) {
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
        if (HAS_OWN4.call(rawNode, "sr")) {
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
        if (HAS_OWN4.call(rawNode, "c")) {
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
        rawTag = HAS_OWN4.call(rawNode, "t") ? rawNode.t : null;
        if (HAS_OWN4.call(rawNode, "r")) {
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
  var CSS_WIDE_KEYWORDS = /* @__PURE__ */ new Set(["initial", "inherit", "unset", "revert", "revert-layer"]);
  var NARROW_OPACITY_LITERAL_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))(%?)$/;
  var MAX_COMPOSITE_VAR_SUBSTITUTIONS = 16;
  var MAX_RESOLVED_LENGTH = 2e3;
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
  var FORBIDDEN_KEYS2 = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
  var HAS_OWN5 = Object.prototype.hasOwnProperty;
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
  function hasOwn2(obj, key) {
    return HAS_OWN5.call(obj, key);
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
    if (FORBIDDEN_KEYS2.has(exactName)) return { found: false, key: null, value: void 0 };
    if (hasOwn2(cssVariables, exactName)) {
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
  function hasCommentDelimiterInQuotes(rawValue) {
    let i = 0;
    let quote = null;
    while (i < rawValue.length) {
      const ch = rawValue[i];
      if (ch === "\\") {
        const esc = readCssEscapeAt(rawValue, i);
        i += esc.consumed;
        continue;
      }
      if (quote !== null) {
        if (ch === quote) {
          quote = null;
        } else if (ch === "/" && rawValue[i + 1] === "*") {
          return true;
        }
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      }
      i++;
    }
    return false;
  }
  function isSafeCompositeBoundaryChar(ch) {
    return ch === void 0 || ch === " " || ch === "	" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "(" || ch === ")" || ch === "," || ch === "/";
  }
  function isCompositeTokenSafe(valClean) {
    if (!valClean || valClean.endsWith("\\")) return false;
    if (/;\s*|\{|\}|!\s*important\b/i.test(valClean)) return false;
    if (hasUnterminatedQuote(valClean)) return false;
    let depth = 0;
    let i = 0;
    while (i < valClean.length) {
      const ch = valClean[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const closed = findClosingQuote(valClean, i);
        if (closed.unterminated) return false;
        i = closed.index + 1;
        continue;
      }
      if (ch === "(") depth++;
      else if (ch === ")") {
        depth--;
        if (depth < 0) return false;
      }
      i++;
    }
    return depth === 0;
  }
  function readStrictCompositeIdentAt(input, start) {
    let j = start;
    let decoded = "";
    let hadEscape = false;
    while (j < input.length) {
      const ch = input[j];
      if (ch === "\\") {
        if (j + 1 >= input.length) {
          return { end: j + 1, decoded, hadEscape: true, malformed: true };
        }
        const next = input[j + 1];
        if (next === "\n" || next === "\r" || next === "\f") {
          return { end: j + 2, decoded, hadEscape: true, malformed: true };
        }
        const esc = readCssEscapeAt(input, j);
        decoded += esc.decoded;
        j += esc.consumed;
        hadEscape = true;
        continue;
      }
      if (isCssIdentChar(ch)) {
        const cp = input.codePointAt(j);
        const step = cp > 65535 ? 2 : 1;
        decoded += input.slice(j, j + step);
        j += step;
        continue;
      }
      break;
    }
    return { end: j, decoded, hadEscape, malformed: false };
  }
  function tryResolveFilterOpacityVar(rawValue, withoutComments, cssVariables) {
    const trimmed = withoutComments.trim();
    const fnIdent = readStrictCompositeIdentAt(trimmed, 0);
    if (fnIdent.malformed || fnIdent.hadEscape || fnIdent.decoded.toLowerCase() !== "opacity") {
      return null;
    }
    if (trimmed[fnIdent.end] !== "(") return null;
    const outerClose = findMatchingParen(trimmed, fnIdent.end);
    if (outerClose === -1 || outerClose !== trimmed.length - 1) return null;
    const innerArg = trimmed.slice(fnIdent.end + 1, outerClose).trim();
    const parsedInner = parseDirectVarCall(innerArg);
    if (!parsedInner || parsedInner.malformed || parsedInner.trailingTokens || parsedInner.fallback !== null) {
      return null;
    }
    const innerIdent = readStrictCompositeIdentAt(innerArg, 0);
    if (innerIdent.malformed || innerIdent.hadEscape || innerIdent.decoded.toLowerCase() !== "var") {
      return null;
    }
    const entry = findCssVarEntry(cssVariables, parsedInner.name);
    if (!entry.found || typeof entry.value !== "string" || entry.value.trim().length === 0) {
      return null;
    }
    if (analyzeVarCycle(entry.key, cssVariables) !== "none") {
      return null;
    }
    if (hasDangerousCssPattern(entry.value)) {
      return {
        raw: rawValue,
        resolved: cleanCssValuePreserveCase(rawValue),
        substituted: false,
        status: "malformed",
        variable: entry.key,
        warnings: [`Invalid value for CSS variable "${entry.key}": ${hasDangerousCssPattern(entry.value)}`]
      };
    }
    if (entry.value.includes("/*")) return null;
    const cleanedToken = cleanCssValuePreserveCase(stripCssComments(entry.value));
    const match = NARROW_OPACITY_LITERAL_RE.exec(cleanedToken);
    if (!match) return null;
    const rawNum = Number(match[1]);
    if (!Number.isFinite(rawNum)) return null;
    const converted = match[2] === "%" ? rawNum / 100 : rawNum;
    if (!Number.isFinite(converted)) return null;
    return {
      raw: rawValue,
      resolved: `opacity(${cleanedToken})`,
      substituted: true,
      status: "resolved",
      compositeResolved: true,
      resolvedDependencies: [entry.key],
      warnings: []
    };
  }
  function trySubstituteCompositeVars(rawValue, withoutComments, cssVariables, property) {
    if (hasCommentDelimiterInQuotes(rawValue)) return null;
    if (property === "filter") {
      const opacityRes = tryResolveFilterOpacityVar(rawValue, withoutComments, cssVariables);
      if (opacityRes) return opacityRes;
    }
    let out = "";
    let i = 0;
    let substitutions = 0;
    const resolvedDeps = [];
    const seenDeps = /* @__PURE__ */ new Set();
    while (i < withoutComments.length) {
      const ch = withoutComments[i];
      if (ch === '"' || ch === "'") {
        const closed = findClosingQuote(withoutComments, i);
        if (closed.unterminated) return null;
        out += withoutComments.slice(i, closed.index + 1);
        i = closed.index + 1;
        continue;
      }
      if (isCssIdentChar(ch) || ch === "\\") {
        const ident = readStrictCompositeIdentAt(withoutComments, i);
        if (ident.malformed) return null;
        const afterIdent = withoutComments[ident.end];
        if (afterIdent === "(") {
          const lowerFn = ident.decoded.toLowerCase();
          if (lowerFn === "var") {
            if (ident.hadEscape) return null;
            const closeIdx2 = findMatchingParen(withoutComments, ident.end);
            if (closeIdx2 === -1) return null;
            const prevCh = i > 0 ? withoutComments[i - 1] : void 0;
            const nextCh = closeIdx2 + 1 < withoutComments.length ? withoutComments[closeIdx2 + 1] : void 0;
            if (!isSafeCompositeBoundaryChar(prevCh) || !isSafeCompositeBoundaryChar(nextCh)) {
              return null;
            }
            substitutions += 1;
            if (substitutions > MAX_COMPOSITE_VAR_SUBSTITUTIONS) return null;
            const inner = withoutComments.slice(ident.end + 1, closeIdx2).trim();
            if (!inner) return null;
            const [rawName, rawFallback] = splitTopLevelComma(inner);
            if (rawFallback !== null) return null;
            const name = decodeCssEscapes(rawName.trim()).trim();
            if (!CSS_VAR_NAME_REGEX.test(name)) return null;
            const entry = findCssVarEntry(cssVariables, name);
            if (!entry.found || typeof entry.value !== "string" || entry.value.trim().length === 0) {
              return null;
            }
            if (analyzeVarCycle(entry.key, cssVariables) !== "none") {
              return null;
            }
            const danger = hasDangerousCssPattern(entry.value);
            if (danger) {
              return {
                raw: rawValue,
                resolved: cleanCssValuePreserveCase(rawValue),
                substituted: false,
                status: "malformed",
                variable: entry.key,
                warnings: [`Invalid value for CSS variable "${entry.key}": ${danger}`]
              };
            }
            if (hasCommentDelimiterInQuotes(entry.value)) {
              return null;
            }
            const valWithoutComments = stripCssComments(entry.value);
            if (extractVarDependencies(valWithoutComments).foundAny) {
              return null;
            }
            const valClean = cleanCssValuePreserveCase(entry.value);
            if (CSS_WIDE_KEYWORDS.has(valClean.toLowerCase())) {
              return null;
            }
            if (!isCompositeTokenSafe(valClean)) {
              return null;
            }
            if (out.length + valClean.length > MAX_RESOLVED_LENGTH) {
              return null;
            }
            out += valClean;
            if (!seenDeps.has(entry.key)) {
              seenDeps.add(entry.key);
              resolvedDeps.push(entry.key);
            }
            i = closeIdx2 + 1;
            continue;
          }
          const closeIdx = findMatchingParen(withoutComments, ident.end);
          if (closeIdx === -1) return null;
          const fnSlice = withoutComments.slice(i, closeIdx + 1);
          if (extractVarDependencies(fnSlice).foundAny) {
            return null;
          }
          out += fnSlice;
          i = closeIdx + 1;
          continue;
        }
        out += withoutComments.slice(i, ident.end);
        i = ident.end;
        continue;
      }
      out += ch;
      i += 1;
    }
    if (substitutions === 0) return null;
    const resolved = out.replace(/\s+/g, " ").trim();
    if (resolved.length > MAX_RESOLVED_LENGTH) return null;
    return {
      raw: rawValue,
      resolved,
      substituted: true,
      status: "resolved",
      compositeResolved: true,
      resolvedDependencies: resolvedDeps,
      warnings: []
    };
  }
  function hasDisguisedVarOrBadIdentEscape(withoutComments) {
    let i = 0;
    while (i < withoutComments.length) {
      const ch = withoutComments[i];
      if (ch === '"' || ch === "'") {
        const closed = findClosingQuote(withoutComments, i);
        if (closed.unterminated) return false;
        i = closed.index + 1;
        continue;
      }
      if (isCssIdentChar(ch) || ch === "\\") {
        const ident = readStrictCompositeIdentAt(withoutComments, i);
        if (ident.malformed) return true;
        if (ident.hadEscape && withoutComments[ident.end] === "(" && ident.decoded.toLowerCase() === "var") {
          return true;
        }
        i = ident.end;
        continue;
      }
      i += 1;
    }
    return false;
  }
  function resolveCssVariableValue(rawValue, cssVariables = {}, options = {}) {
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
      if (options && options.resolveComposite === true && hasDisguisedVarOrBadIdentEscape(withoutComments)) {
        return {
          raw: rawValue,
          resolved: cleanCssValuePreserveCase(rawValue),
          substituted: false,
          status: "composite",
          warnings: []
        };
      }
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
      if (options && options.resolveComposite === true) {
        const property = typeof options.property === "string" ? options.property : null;
        const compositeRes = trySubstituteCompositeVars(rawValue, withoutComments, cssVariables, property);
        if (compositeRes) return compositeRes;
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
    if (hasOwn2(NAMED_COLORS, v)) {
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
    if (FORBIDDEN_KEYS2.has(rawPropTrimmed) || FORBIDDEN_KEYS2.has(property)) {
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
    const resolveComposite = options.resolveComposite === true;
    const resolution = resolveVars ? resolveCssVariableValue(rawValue, cssVariables, { resolveComposite, property }) : {
      raw: typeof rawValue === "string" ? rawValue : "",
      resolved: normalizeCssValue(rawValue),
      substituted: false,
      status: typeof rawValue === "string" ? "literal" : "invalid-input",
      warnings: typeof rawValue === "string" ? [] : ["CSS value must be a string"]
    };
    const value = resolution.resolved.toLowerCase();
    if (resolution.status === "invalid-input") {
      violations.push(
        makeFinding("INVALID_CSS_VALUE", PRESERVATION_SEVERITIES.ERROR, "unconditional", "CSS value must be a string", { property })
      );
      return { allowed: false, property, normalizedValue: "", resolution, violations, warnings };
    }
    if (hasOwn2(UNVERIFIED_VAR_FINDINGS, resolution.status)) {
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
  function evaluateAttributeOperation(opType, attrName, value = void 0, options = {}) {
    const attribute = typeof attrName === "string" ? attrName.trim().toLowerCase() : "";
    const targetTier = normalizeTargetTier(options.targetTier);
    const hasOwnText = typeof options.hasOwnText === "boolean" ? options.hasOwnText : null;
    const violations = [];
    const warnings = [];
    if (!attribute) {
      violations.push(makeFinding("INVALID_ATTRIBUTE_NAME", PRESERVATION_SEVERITIES.ERROR, "unconditional", "Attribute name must be a non-empty string"));
      return { allowed: false, attribute, violations, warnings };
    }
    if (opType !== "setAttr" && opType !== "removeAttr") {
      violations.push(
        makeFinding(
          "UNSUPPORTED_ATTRIBUTE_OPERATION",
          PRESERVATION_SEVERITIES.ERROR,
          "unconditional",
          `Unsupported attribute operation "${String(opType)}"`,
          { attribute }
        )
      );
      return { allowed: false, attribute, violations, warnings };
    }
    const normalizedVal = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (opType === "setAttr") {
      if (attribute === "aria-hidden" && normalizedVal === "true") {
        if (targetTier === TARGET_TIERS.DECORATIVE) {
          warnings.push(makeFinding("DECORATIVE_ARIA_HIDDEN", PRESERVATION_SEVERITIES.WARNING, "target-aware", 'aria-hidden="true" hides decorative element from assistive tech', { attribute, targetTier }));
        } else {
          violations.push(
            makeFinding("DESTRUCTIVE_ARIA_HIDDEN", PRESERVATION_SEVERITIES.ERROR, targetTier ? "target-aware" : "unconditional", 'aria-hidden="true" hides content from assistive technology', { attribute, targetTier })
          );
        }
      } else if (attribute === "aria-disabled" && normalizedVal === "true") {
        if (targetTier === TARGET_TIERS.INTERACTIVE || targetTier === null) {
          violations.push(
            makeFinding("DESTRUCTIVE_ARIA_DISABLED", PRESERVATION_SEVERITIES.ERROR, targetTier ? "target-aware" : "unconditional", 'aria-disabled="true" marks control as disabled for assistive technology', { attribute, targetTier })
          );
        } else if (targetTier === TARGET_TIERS.DECORATIVE) {
          warnings.push(makeFinding("DECORATIVE_ARIA_DISABLED", PRESERVATION_SEVERITIES.WARNING, "target-aware", 'aria-disabled="true" set on decorative element', { attribute, targetTier }));
        } else {
          warnings.push(makeFinding("SUSPICIOUS_ARIA_DISABLED", PRESERVATION_SEVERITIES.WARNING, "suspicious", 'aria-disabled="true" set on non-interactive element', { attribute, targetTier }));
        }
      } else if (attribute === "tabindex") {
        if (/^[+-]?\d+$/.test(normalizedVal)) {
          const ti = Number(normalizedVal);
          if (ti < 0) {
            if (targetTier === TARGET_TIERS.INTERACTIVE) {
              violations.push(makeFinding("DESTRUCTIVE_TABINDEX_NEGATIVE", PRESERVATION_SEVERITIES.ERROR, "target-aware", `tabindex="${value}" removes interactive control from keyboard navigation`, { attribute, targetTier }));
            } else if (targetTier === TARGET_TIERS.DECORATIVE) {
              warnings.push(makeFinding("DECORATIVE_TABINDEX_NEGATIVE", PRESERVATION_SEVERITIES.WARNING, "target-aware", `tabindex="${value}" removes decorative element from keyboard tab order`, { attribute, targetTier }));
            } else {
              warnings.push(makeFinding("SUSPICIOUS_TABINDEX_NEGATIVE", PRESERVATION_SEVERITIES.WARNING, "suspicious", `tabindex="${value}" removes element from keyboard tab order`, { attribute, targetTier }));
            }
          } else if (ti > 0) {
            warnings.push(makeFinding("SUSPICIOUS_TABINDEX_POSITIVE", PRESERVATION_SEVERITIES.WARNING, "suspicious", `tabindex="${value}" overrides natural document focus order`, { attribute, targetTier }));
          }
        } else {
          warnings.push(makeFinding("INVALID_TABINDEX_VALUE", PRESERVATION_SEVERITIES.WARNING, "suspicious", `Non-integer tabindex value "${String(value)}"`, { attribute }));
        }
      } else if (attribute === "role" && (normalizedVal === "presentation" || normalizedVal === "none")) {
        if (targetTier === TARGET_TIERS.DECORATIVE) {
          warnings.push(makeFinding("DECORATIVE_ROLE_REMOVAL", PRESERVATION_SEVERITIES.WARNING, "target-aware", `role="${normalizedVal}" strips semantics from decorative element`, { attribute, targetTier }));
        } else {
          violations.push(
            makeFinding("DESTRUCTIVE_ROLE_REMOVAL", PRESERVATION_SEVERITIES.ERROR, targetTier ? "target-aware" : "unconditional", `role="${normalizedVal}" strips element semantics`, { attribute, targetTier })
          );
        }
      } else if ((attribute === "aria-label" || attribute === "aria-labelledby") && typeof value === "string" && value.trim().length === 0) {
        const isLabelledBy = attribute === "aria-labelledby";
        if (targetTier === TARGET_TIERS.INTERACTIVE) {
          violations.push(makeFinding(isLabelledBy ? "EMPTY_ARIA_LABELLEDBY" : "EMPTY_ARIA_LABEL", PRESERVATION_SEVERITIES.ERROR, "target-aware", `Empty ${attribute} removes accessible name from interactive control`, { attribute, targetTier }));
        } else if (targetTier === TARGET_TIERS.DECORATIVE) {
          warnings.push(makeFinding(isLabelledBy ? "DECORATIVE_EMPTY_ARIA_LABELLEDBY" : "DECORATIVE_EMPTY_ARIA_LABEL", PRESERVATION_SEVERITIES.WARNING, "target-aware", `Empty ${attribute} on decorative element`, { attribute, targetTier }));
        } else {
          warnings.push(makeFinding(isLabelledBy ? "SUSPICIOUS_EMPTY_ARIA_LABELLEDBY" : "SUSPICIOUS_EMPTY_ARIA_LABEL", PRESERVATION_SEVERITIES.WARNING, "suspicious", `Empty ${attribute} may degrade accessibility`, { attribute, targetTier }));
        }
      }
    } else if (opType === "removeAttr") {
      if (attribute === "aria-label" || attribute === "aria-labelledby") {
        const isLabelledBy = attribute === "aria-labelledby";
        if (targetTier === TARGET_TIERS.INTERACTIVE && hasOwnText === false) {
          violations.push(makeFinding(isLabelledBy ? "DESTRUCTIVE_REMOVE_ARIA_LABELLEDBY" : "DESTRUCTIVE_REMOVE_ARIA_LABEL", PRESERVATION_SEVERITIES.ERROR, "target-aware", `Removing ${attribute} from a control without visible text leaves it unnamed`, { attribute, targetTier }));
        } else if (targetTier === TARGET_TIERS.DECORATIVE) {
          warnings.push(makeFinding(isLabelledBy ? "DECORATIVE_REMOVE_ARIA_LABELLEDBY" : "DECORATIVE_REMOVE_ARIA_LABEL", PRESERVATION_SEVERITIES.WARNING, "target-aware", `Removing ${attribute} from decorative element`, { attribute, targetTier }));
        } else {
          warnings.push(makeFinding(isLabelledBy ? "SUSPICIOUS_REMOVE_ARIA_LABELLEDBY" : "SUSPICIOUS_REMOVE_ARIA_LABEL", PRESERVATION_SEVERITIES.WARNING, "suspicious", `Removing ${attribute} may degrade accessibility`, { attribute, targetTier }));
        }
      } else if (attribute === "role" && isProtectedTier(targetTier)) {
        warnings.push(makeFinding("SUSPICIOUS_REMOVE_ROLE", PRESERVATION_SEVERITIES.WARNING, "suspicious", "Removing role may degrade element semantics", { attribute, targetTier }));
      }
    }
    return {
      allowed: violations.length === 0,
      attribute,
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
      if (FORBIDDEN_KEYS2.has(trimmedRawProp) || FORBIDDEN_KEYS2.has(normProp)) {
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
          if (hasOwn2(effectiveStyles, side) && isExtremeOffset(effectiveStyles[side])) {
            offscreenProps.push(side);
          }
        }
        if (hasOwn2(effectiveStyles, "inset")) {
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
      const expandedInset = hasOwn2(effectiveStyles, "inset") ? expandInsetShorthand(effectiveStyles.inset) : null;
      const wExplicitSize = typeof effectiveStyles.width === "string" && effectiveStyles.width !== "" && effectiveStyles.width !== "auto";
      const hExplicitSize = typeof effectiveStyles.height === "string" && effectiveStyles.height !== "" && effectiveStyles.height !== "auto";
      if (wExplicitSize) {
        overlayProps.push("width");
      } else {
        if (hasOwn2(effectiveStyles, "left") && isZeroDimension(effectiveStyles.left)) overlayProps.push("left");
        if (hasOwn2(effectiveStyles, "right") && isZeroDimension(effectiveStyles.right)) overlayProps.push("right");
        if (expandedInset && isZeroDimension(expandedInset.left) && isZeroDimension(expandedInset.right)) {
          overlayProps.push("inset");
        }
      }
      if (hExplicitSize) {
        overlayProps.push("height");
      } else {
        if (hasOwn2(effectiveStyles, "top") && isZeroDimension(effectiveStyles.top)) overlayProps.push("top");
        if (hasOwn2(effectiveStyles, "bottom") && isZeroDimension(effectiveStyles.bottom)) overlayProps.push("bottom");
        if (expandedInset && isZeroDimension(expandedInset.top) && isZeroDimension(expandedInset.bottom)) {
          overlayProps.push("inset");
        }
      }
      if (hasVisuallyObscuringBackground(effectiveStyles, resolvedBgColor)) {
        const obscuringBgProps = [];
        if (typeof resolvedBgColor === "string") {
          const parsed = parseColor(resolvedBgColor);
          if (parsed && parsed[3] >= POLICY_THRESHOLDS.OVERLAY_MIN_OPAQUE_ALPHA) {
            if (hasOwn2(effectiveStyles, "backgroundColor") && (parseColor(effectiveStyles.backgroundColor)?.[3] ?? 0) >= POLICY_THRESHOLDS.OVERLAY_MIN_OPAQUE_ALPHA) {
              obscuringBgProps.push("backgroundColor");
            } else if (hasOwn2(effectiveStyles, "background")) {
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
        const bgProp = hasOwn2(effectiveStyles, "backgroundColor") ? "backgroundColor" : "background";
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
  function evaluateMergedTargetStyles(styleOperations, options = {}) {
    const mergedRaw = {};
    const forbiddenFindings = [];
    if (!Array.isArray(styleOperations)) {
      return {
        allowed: false,
        effectiveStyles: {},
        violations: [makeFinding("INVALID_STYLE_OPERATIONS", PRESERVATION_SEVERITIES.ERROR, "unconditional", "styleOperations must be an array")],
        warnings: [],
        resolutions: {}
      };
    }
    for (const op of styleOperations) {
      const styleSet = isPlainObject(op) && isPlainObject(op.set) ? op.set : op;
      if (!isPlainObject(styleSet)) continue;
      for (const rawProp of Object.keys(styleSet)) {
        const rawVal = styleSet[rawProp];
        const trimmedRawProp = rawProp.trim();
        const prop = normalizeCssPropertyName(rawProp);
        if (FORBIDDEN_KEYS2.has(trimmedRawProp) || FORBIDDEN_KEYS2.has(prop)) {
          forbiddenFindings.push(
            makeFinding(
              "FORBIDDEN_STYLE_PROPERTY",
              PRESERVATION_SEVERITIES.ERROR,
              "unconditional",
              `Forbidden prototype-related CSS property "${trimmedRawProp || prop}"`,
              { property: trimmedRawProp || prop }
            )
          );
          continue;
        }
        if (!prop) continue;
        if (prop === "inset") {
          delete mergedRaw.top;
          delete mergedRaw.right;
          delete mergedRaw.bottom;
          delete mergedRaw.left;
          delete mergedRaw.inset;
        } else if (prop === "background") {
          delete mergedRaw.backgroundColor;
          delete mergedRaw.background;
        }
        mergedRaw[prop] = rawVal;
      }
    }
    const result = evaluateStyleSet(mergedRaw, options);
    if (forbiddenFindings.length > 0) {
      result.violations = [...forbiddenFindings, ...result.violations];
      result.allowed = false;
    }
    return result;
  }
  var ACCESSIBILITY_NAME_ATTRS = /* @__PURE__ */ new Set(["aria-label", "aria-labelledby"]);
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
  function expandAttributeOperations(attributeOperations) {
    const hasExplicitOrder = attributeOperations.every(
      (op) => isPlainObject(op) && Number.isInteger(op.order)
    );
    const indexed = attributeOperations.map((op, index) => ({ op, index }));
    if (hasExplicitOrder) {
      indexed.sort((a, b) => {
        if (a.op.order !== b.op.order) return a.op.order - b.op.order;
        const sa = Number.isInteger(a.op.sourceIndex) ? a.op.sourceIndex : a.index;
        const sb = Number.isInteger(b.op.sourceIndex) ? b.op.sourceIndex : b.index;
        if (sa !== sb) return sa - sb;
        const ia = typeof a.op.id === "string" ? a.op.id : "";
        const ib = typeof b.op.id === "string" ? b.op.id : "";
        return ia < ib ? -1 : ia > ib ? 1 : 0;
      });
    }
    const expanded = [];
    for (const { op, index } of indexed) {
      if (!isPlainObject(op)) {
        expanded.push({
          operationId: `op-${index}`,
          index,
          opType: null,
          attribute: "",
          value: void 0,
          malformed: true
        });
        continue;
      }
      const opType = typeof op.op === "string" ? op.op : typeof op.type === "string" ? op.type : null;
      const operationId = typeof op.id === "string" && op.id.trim().length > 0 ? op.id.trim() : `op-${index}`;
      if (isPlainObject(op.payload)) {
        expanded.push({
          operationId,
          index,
          opType,
          attribute: typeof op.payload.name === "string" ? op.payload.name : "",
          value: op.payload.value,
          malformed: false
        });
        continue;
      }
      if (opType === "setAttr" && isPlainObject(op.attrs)) {
        const entries = Object.entries(op.attrs);
        if (entries.length === 0) {
          expanded.push({ operationId, index, opType, attribute: "", value: void 0, malformed: true });
        } else {
          for (const [name, value] of entries) {
            expanded.push({ operationId, index, opType, attribute: name, value, malformed: false });
          }
        }
        continue;
      }
      if (opType === "removeAttr" && Array.isArray(op.attrs)) {
        if (op.attrs.length === 0) {
          expanded.push({ operationId, index, opType, attribute: "", value: void 0, malformed: true });
        } else {
          for (const name of op.attrs) {
            expanded.push({
              operationId,
              index,
              opType,
              attribute: typeof name === "string" ? name : "",
              value: void 0,
              malformed: typeof name !== "string"
            });
          }
        }
        continue;
      }
      expanded.push({ operationId, index, opType, attribute: "", value: void 0, malformed: true });
    }
    return expanded;
  }
  function evaluateMergedTargetAttributes(attributeOperations, options = {}) {
    const opts = isPlainObject(options) ? options : {};
    const hasTierProp = hasOwn2(opts, "targetTier");
    const rawTier = hasTierProp ? normalizeTargetTier(opts.targetTier) : null;
    const hasProtectProp = hasOwn2(opts, "protect");
    const protectVal = hasProtectProp ? opts.protect : void 0;
    const protectIsExplicitNull = hasProtectProp && protectVal === null;
    const protectIsValidProtected = hasProtectProp && isValidProtectValue(protectVal);
    const protectInvalid = hasProtectProp && !protectIsExplicitNull && !protectIsValidProtected;
    const hasCompleteProp = hasOwn2(opts, "complete");
    const completeInvalid = hasCompleteProp && typeof opts.complete !== "boolean";
    const completeIsTrue = hasCompleteProp && opts.complete === true;
    const completeIsFalse = hasCompleteProp && opts.complete === false;
    let metadataStatus = "unknown";
    if (completeIsFalse || protectIsValidProtected || protectInvalid || completeInvalid) {
      metadataStatus = "incomplete";
    } else if (completeIsTrue && protectIsExplicitNull) {
      metadataStatus = "known-complete";
    }
    const targetTier = rawTier === TARGET_TIERS.DECORATIVE && metadataStatus !== "known-complete" ? null : rawTier;
    const effectiveHasOwnText = metadataStatus !== "known-complete" || !hasOwn2(opts, "hasOwnText") || typeof opts.hasOwnText !== "boolean" ? null : opts.hasOwnText;
    const violations = [];
    const warnings = [];
    const operationResults = [];
    const effectiveAttrs = {};
    const effectiveAttrMeta = /* @__PURE__ */ new Map();
    if (!Array.isArray(attributeOperations)) {
      violations.push(
        makeFinding(
          "INVALID_ATTRIBUTE_OPERATIONS",
          PRESERVATION_SEVERITIES.ERROR,
          "unconditional",
          "attributeOperations must be an array"
        )
      );
      return {
        allowed: false,
        effectiveTier: targetTier,
        metadataStatus,
        effectiveAttrs,
        operationResults,
        violations,
        warnings
      };
    }
    const hasExistingAttrs = isPlainObject(opts.existingAttrs);
    const existingNormalized = {};
    if (hasExistingAttrs) {
      for (const rawKey of Object.keys(opts.existingAttrs)) {
        const key = rawKey.trim().toLowerCase();
        if (!key || FORBIDDEN_KEYS2.has(key) || FORBIDDEN_KEYS2.has(rawKey.trim())) continue;
        const val = opts.existingAttrs[rawKey];
        if (typeof val === "string") {
          existingNormalized[key] = val;
          effectiveAttrs[key] = val;
          effectiveAttrMeta.set(key, { value: val, source: "existing", operationId: null });
        }
      }
    }
    const expanded = expandAttributeOperations(attributeOperations);
    const opIdsByAttr = /* @__PURE__ */ new Map();
    const trackAttrOp = (attr, kind, operationId) => {
      let record = opIdsByAttr.get(attr);
      if (!record) {
        record = { set: [], remove: [] };
        opIdsByAttr.set(attr, record);
      }
      record[kind].push(operationId);
    };
    for (const item of expanded) {
      const rawAttr = typeof item.attribute === "string" ? item.attribute.trim().toLowerCase() : "";
      if (item.malformed || FORBIDDEN_KEYS2.has(rawAttr)) {
        const code = FORBIDDEN_KEYS2.has(rawAttr) ? "FORBIDDEN_ATTRIBUTE_NAME" : "INVALID_ATTRIBUTE_OPERATION";
        const msg = FORBIDDEN_KEYS2.has(rawAttr) ? `Forbidden prototype-related attribute "${rawAttr}"` : "Malformed attribute operation entry";
        const finding = makeFinding(code, PRESERVATION_SEVERITIES.ERROR, "unconditional", msg, {
          operationId: item.operationId,
          attribute: rawAttr
        });
        violations.push(finding);
        operationResults.push({
          operationId: item.operationId,
          index: item.index,
          opType: item.opType,
          attribute: rawAttr,
          value: item.value,
          allowed: false,
          violations: [finding],
          warnings: []
        });
        continue;
      }
      const perOp = evaluateAttributeOperation(item.opType, item.attribute, item.value, {
        targetTier,
        hasOwnText: effectiveHasOwnText
      });
      const taggedViolations = perOp.violations.map((f) => ({ ...f, operationId: item.operationId }));
      const taggedWarnings = perOp.warnings.map((f) => ({ ...f, operationId: item.operationId }));
      violations.push(...taggedViolations);
      warnings.push(...taggedWarnings);
      operationResults.push({
        operationId: item.operationId,
        index: item.index,
        opType: item.opType,
        attribute: perOp.attribute,
        value: item.value,
        allowed: perOp.allowed,
        violations: taggedViolations,
        warnings: taggedWarnings
      });
      const attr = perOp.attribute;
      if (!attr) continue;
      if (item.opType === "setAttr" && typeof item.value === "string") {
        effectiveAttrs[attr] = item.value;
        effectiveAttrMeta.set(attr, {
          value: item.value,
          source: "operation",
          operationId: item.operationId
        });
        trackAttrOp(attr, "set", item.operationId);
      } else if (item.opType === "removeAttr") {
        effectiveAttrs[attr] = null;
        effectiveAttrMeta.set(attr, {
          value: null,
          source: "operation",
          operationId: item.operationId
        });
        trackAttrOp(attr, "remove", item.operationId);
      }
    }
    for (const [attr, record] of opIdsByAttr.entries()) {
      if (record.set.length > 0 && record.remove.length > 0) {
        warnings.push(
          makeFinding(
            "CONFLICT_ATTR_SET_REMOVE",
            PRESERVATION_SEVERITIES.WARNING,
            "suspicious",
            `Attribute "${attr}" is both set and removed on the same target - final state depends on order`,
            {
              attribute: attr,
              operationIds: uniqueStrings([...record.set, ...record.remove])
            }
          )
        );
      }
    }
    const collectFinalOpIds = (entries) => uniqueStrings(
      entries.filter((e) => e && e.source === "operation" && typeof e.operationId === "string").map((e) => e.operationId)
    );
    const collectExistingAttrs = (entries) => uniqueStrings(
      entries.filter((e) => e && e.source === "existing" && typeof e.attr === "string").map((e) => e.attr)
    );
    const getFinalEntry = (attr) => {
      const meta = effectiveAttrMeta.get(attr);
      return meta ? { attr, ...meta } : null;
    };
    const ariaHiddenEntry = getFinalEntry("aria-hidden");
    const finalAriaHidden = ariaHiddenEntry && typeof ariaHiddenEntry.value === "string" && ariaHiddenEntry.value.trim().toLowerCase() === "true" ? ariaHiddenEntry : null;
    const ariaDisabledEntry = getFinalEntry("aria-disabled");
    const finalAriaDisabled = ariaDisabledEntry && typeof ariaDisabledEntry.value === "string" && ariaDisabledEntry.value.trim().toLowerCase() === "true" ? ariaDisabledEntry : null;
    const roleEntry = getFinalEntry("role");
    const finalPresentationRole = roleEntry && typeof roleEntry.value === "string" && (roleEntry.value.trim().toLowerCase() === "presentation" || roleEntry.value.trim().toLowerCase() === "none") ? roleEntry : null;
    const tabindexEntry = getFinalEntry("tabindex");
    const finalNegativeTabindex = tabindexEntry && typeof tabindexEntry.value === "string" && /^[+-]?\d+$/.test(tabindexEntry.value.trim()) && Number(tabindexEntry.value.trim()) < 0 ? tabindexEntry : null;
    const finalRemovedOrEmptiedNameEntries = [];
    for (const nameAttr of ACCESSIBILITY_NAME_ATTRS) {
      const entry = getFinalEntry(nameAttr);
      if (!entry) continue;
      if (entry.value === null && entry.source === "operation") {
        finalRemovedOrEmptiedNameEntries.push(entry);
      } else if (typeof entry.value === "string" && entry.value.trim().length === 0) {
        finalRemovedOrEmptiedNameEntries.push(entry);
      }
    }
    const hasFinalAccessibleName = typeof effectiveAttrs["aria-label"] === "string" && effectiveAttrs["aria-label"].trim().length > 0 || typeof effectiveAttrs["aria-labelledby"] === "string" && effectiveAttrs["aria-labelledby"].trim().length > 0;
    if (finalAriaHidden && finalAriaHidden.source === "existing") {
      warnings.push(
        makeFinding(
          "EXISTING_ARIA_HIDDEN_STATE",
          PRESERVATION_SEVERITIES.WARNING,
          "existing-state",
          'Element has pre-existing aria-hidden="true" state (not introduced by a transformation operation)',
          {
            attribute: "aria-hidden",
            operationIds: []
          }
        )
      );
    }
    const finalRemovedNameEntries = finalRemovedOrEmptiedNameEntries.filter(
      (e) => e.value === null && e.source === "operation"
    );
    if (finalRemovedNameEntries.length > 0 && !hasFinalAccessibleName) {
      const previouslyNamed = hasExistingAttrs && (typeof existingNormalized["aria-label"] === "string" && existingNormalized["aria-label"].trim().length > 0 || typeof existingNormalized["aria-labelledby"] === "string" && existingNormalized["aria-labelledby"].trim().length > 0);
      const hasAlreadyFlaggedFinalRemoval = violations.some(
        (v) => (v.code === "DESTRUCTIVE_REMOVE_ARIA_LABEL" || v.code === "DESTRUCTIVE_REMOVE_ARIA_LABELLEDBY") && finalRemovedNameEntries.some((e) => e.operationId === v.operationId)
      );
      if (!hasAlreadyFlaggedFinalRemoval && targetTier !== TARGET_TIERS.DECORATIVE && (targetTier === TARGET_TIERS.INTERACTIVE || targetTier === null || previouslyNamed) && effectiveHasOwnText !== true) {
        violations.push(
          makeFinding(
            effectiveHasOwnText === false ? "DESTRUCTIVE_REMOVE_ACCESSIBLE_NAME" : "UNVERIFIED_REMOVE_ACCESSIBLE_NAME",
            PRESERVATION_SEVERITIES.ERROR,
            targetTier ? "target-aware" : "unconditional",
            effectiveHasOwnText === false ? "Removing accessible name attribute leaves target unnamed" : metadataStatus === "known-complete" ? "Removing accessible name attribute cannot be verified safe because targetTier or own-text evidence was not supplied" : "Removing accessible name attribute cannot be verified safe because protection/completeness metadata is unknown or incomplete",
            {
              targetTier,
              metadataStatus,
              previouslyNamed,
              operationIds: collectFinalOpIds(finalRemovedNameEntries)
            }
          )
        );
      }
    }
    const isDecorative = targetTier === TARGET_TIERS.DECORATIVE;
    const effectiveNameLossEntries = [
      ...finalPresentationRole ? [finalPresentationRole] : [],
      ...!hasFinalAccessibleName ? finalRemovedOrEmptiedNameEntries : []
    ];
    if (finalNegativeTabindex && effectiveNameLossEntries.length > 0) {
      const contributing = [...effectiveNameLossEntries, finalNegativeTabindex];
      const opIds = collectFinalOpIds(contributing);
      const existingStateAttrs = collectExistingAttrs(contributing);
      if (opIds.length > 0) {
        const severity = isDecorative ? PRESERVATION_SEVERITIES.WARNING : PRESERVATION_SEVERITIES.ERROR;
        const bucket = severity === PRESERVATION_SEVERITIES.ERROR ? violations : warnings;
        bucket.push(
          makeFinding(
            "COMBINED_A11Y_NAME_AND_FOCUS_LOSS",
            severity,
            "combined",
            "Final state combines accessible-name/role loss with negative tabindex",
            {
              targetTier,
              operationIds: opIds,
              ...existingStateAttrs.length > 0 ? { existingStateAttrs } : {}
            }
          )
        );
      }
    }
    const otherFinalA11yEntries = [
      ...finalNegativeTabindex ? [finalNegativeTabindex] : [],
      ...finalAriaDisabled ? [finalAriaDisabled] : [],
      ...finalPresentationRole ? [finalPresentationRole] : [],
      ...!hasFinalAccessibleName ? finalRemovedOrEmptiedNameEntries : []
    ];
    if (finalAriaHidden && otherFinalA11yEntries.length > 0) {
      const contributing = [finalAriaHidden, ...otherFinalA11yEntries];
      const opIds = collectFinalOpIds(contributing);
      const existingStateAttrs = collectExistingAttrs(contributing);
      if (opIds.length > 0) {
        const severity = isDecorative ? PRESERVATION_SEVERITIES.WARNING : PRESERVATION_SEVERITIES.ERROR;
        const bucket = severity === PRESERVATION_SEVERITIES.ERROR ? violations : warnings;
        bucket.push(
          makeFinding(
            "COMBINED_A11Y_HIDDEN_DEGRADATION",
            severity,
            "combined",
            'Final state combines aria-hidden="true" with additional accessibility-degrading attributes',
            {
              targetTier,
              operationIds: opIds,
              ...existingStateAttrs.length > 0 ? { existingStateAttrs } : {}
            }
          )
        );
      }
    }
    if (finalAriaDisabled && finalNegativeTabindex) {
      const contributing = [finalAriaDisabled, finalNegativeTabindex];
      const opIds = collectFinalOpIds(contributing);
      const existingStateAttrs = collectExistingAttrs(contributing);
      if (opIds.length > 0) {
        const severity = isDecorative ? PRESERVATION_SEVERITIES.WARNING : PRESERVATION_SEVERITIES.ERROR;
        const bucket = severity === PRESERVATION_SEVERITIES.ERROR ? violations : warnings;
        bucket.push(
          makeFinding(
            "COMBINED_A11Y_DISABLE_AND_UNFOCUSABLE",
            severity,
            "combined",
            'Final state combines aria-disabled="true" with negative tabindex',
            {
              targetTier,
              operationIds: opIds,
              ...existingStateAttrs.length > 0 ? { existingStateAttrs } : {}
            }
          )
        );
      }
    }
    return {
      allowed: violations.length === 0,
      effectiveTier: targetTier,
      metadataStatus,
      effectiveAttrs,
      operationResults,
      violations,
      warnings
    };
  }
  var RUNTIME_VERIFICATION_NOTE = "Static evaluation checks only the declared global CSS variable graph. It cannot establish safety against existing site stylesheets that consume these custom properties; runtime before/after verification is required.";
  function hasDangerousCssPattern(value) {
    const cleaned = cleanCssValuePreserveCase(value).toLowerCase();
    if (cleaned.includes("expression(")) return "CSS expression() is deprecated and unsafe";
    if (cleaned.includes("javascript:")) return "javascript: URLs in CSS values are prohibited";
    if (cleaned.includes("onload=") || cleaned.includes("onerror=") || cleaned.includes("onclick=")) {
      return "Event handlers in CSS values are prohibited";
    }
    return null;
  }
  function evaluateGlobalCssVariables(cssVariables, options = {}) {
    const opts = isPlainObject(options) ? options : {};
    const existingVars = isPlainObject(opts.existingVariables) ? opts.existingVariables : null;
    const violations = [];
    const warnings = [];
    const variables = {};
    if (!isPlainObject(cssVariables)) {
      violations.push(
        makeFinding(
          "INVALID_CSS_VARIABLES",
          PRESERVATION_SEVERITIES.ERROR,
          "unconditional",
          "global.cssVariables must be a plain object"
        )
      );
      return {
        allowed: false,
        variables,
        violations,
        warnings,
        requiresRuntimeVerification: false,
        runtimeVerificationNote: RUNTIME_VERIFICATION_NOTE
      };
    }
    let validVarCount = 0;
    for (const name of Object.keys(cssVariables)) {
      const rawValue = cssVariables[name];
      if (FORBIDDEN_KEYS2.has(name)) {
        violations.push(
          makeFinding(
            "FORBIDDEN_CSS_VARIABLE_NAME",
            PRESERVATION_SEVERITIES.ERROR,
            "unconditional",
            `Forbidden prototype-related CSS variable name "${name}"`,
            { variable: name }
          )
        );
        continue;
      }
      if (!CSS_VAR_NAME_REGEX.test(name)) {
        violations.push(
          makeFinding(
            "INVALID_CSS_VARIABLE_NAME",
            PRESERVATION_SEVERITIES.ERROR,
            "unconditional",
            `Invalid CSS custom property name "${name}"`,
            { variable: name }
          )
        );
        continue;
      }
      if (typeof rawValue !== "string" || rawValue.trim().length === 0) {
        violations.push(
          makeFinding(
            "INVALID_CSS_VARIABLE_VALUE",
            PRESERVATION_SEVERITIES.ERROR,
            "unconditional",
            `CSS variable "${name}" must have a non-empty string value`,
            { variable: name }
          )
        );
        continue;
      }
      if (rawValue.trim().length > 2e3) {
        violations.push(
          makeFinding(
            "INVALID_CSS_VARIABLE_VALUE",
            PRESERVATION_SEVERITIES.ERROR,
            "unconditional",
            `CSS variable "${name}" exceeds maximum length (2000 chars)`,
            { variable: name }
          )
        );
        continue;
      }
      const dangerousReason = hasDangerousCssPattern(rawValue);
      if (dangerousReason) {
        violations.push(
          makeFinding(
            "INVALID_CSS_VARIABLE_VALUE",
            PRESERVATION_SEVERITIES.ERROR,
            "unconditional",
            `Invalid value for CSS variable "${name}": ${dangerousReason}`,
            { variable: name }
          )
        );
        continue;
      }
      validVarCount++;
      const extracted = extractVarDependencies(stripCssComments(rawValue));
      const resolution = resolveCssVariableValue(rawValue, cssVariables);
      const cycleKind = extracted.valid ? analyzeVarCycle(name, cssVariables) : "none";
      const hasCycle = cycleKind !== "none";
      const effectiveCycleKind = hasCycle ? cycleKind : resolution.status === "cycle" ? resolution.cycleKind || "downstream" : void 0;
      const effectiveStatus = hasCycle && resolution.status !== "malformed" ? "cycle" : resolution.status;
      const unresolvedDependencies = extracted.valid ? extracted.dependencies.filter((dep) => !findCssVarEntry(cssVariables, dep).found) : [];
      const cycleMessage = effectiveCycleKind === "self" ? `Cyclic CSS variable reference detected for "${name}"` : `CSS variable "${name}" depends on a downstream cyclic reference${resolution.variable ? ` via "${resolution.variable}"` : ""}`;
      variables[name] = {
        name,
        raw: rawValue,
        resolved: resolution.resolved,
        status: effectiveStatus,
        substituted: effectiveStatus === "cycle" ? false : resolution.substituted,
        dependencies: [...extracted.dependencies],
        ...unresolvedDependencies.length > 0 ? { unresolvedDependencies } : {},
        ...resolution.variable !== void 0 ? { referencedVariable: resolution.variable } : {},
        ...effectiveCycleKind !== void 0 ? { cycleKind: effectiveCycleKind } : {},
        warnings: hasCycle && resolution.status !== "cycle" ? [cycleMessage, ...resolution.warnings] : [...resolution.warnings]
      };
      switch (effectiveStatus) {
        case "cycle":
          violations.push(
            makeFinding(
              "GLOBAL_CSS_VAR_CYCLE",
              PRESERVATION_SEVERITIES.ERROR,
              "unconditional",
              hasCycle ? cycleMessage : resolution.warnings[0] || cycleMessage,
              {
                variable: name,
                referencedVariable: resolution.variable,
                ...effectiveCycleKind !== void 0 ? { cycleKind: effectiveCycleKind } : {}
              }
            )
          );
          break;
        case "malformed":
          violations.push(
            makeFinding(
              "GLOBAL_CSS_VAR_MALFORMED",
              PRESERVATION_SEVERITIES.ERROR,
              "unconditional",
              resolution.warnings[0] || `Malformed var() reference in "${name}"`,
              { variable: name, referencedVariable: resolution.variable }
            )
          );
          break;
        case "unresolved":
          warnings.push(
            makeFinding(
              "GLOBAL_CSS_VAR_UNRESOLVED",
              PRESERVATION_SEVERITIES.WARNING,
              "suspicious",
              resolution.warnings[0] || `Unresolved CSS variable reference in "${name}"`,
              { variable: name, referencedVariable: resolution.variable, requiresRuntimeVerification: true }
            )
          );
          break;
        case "unresolved-indirect":
          warnings.push(
            makeFinding(
              "GLOBAL_CSS_VAR_INDIRECT",
              PRESERVATION_SEVERITIES.WARNING,
              "suspicious",
              resolution.warnings[0] || `Indirect CSS variable reference in "${name}" cannot be statically verified`,
              { variable: name, referencedVariable: resolution.variable, requiresRuntimeVerification: true }
            )
          );
          break;
        case "composite":
          warnings.push(
            makeFinding(
              "GLOBAL_CSS_VAR_COMPOSITE",
              PRESERVATION_SEVERITIES.WARNING,
              "suspicious",
              `Composite var() expression in "${name}" cannot be statically verified`,
              { variable: name, requiresRuntimeVerification: true }
            )
          );
          break;
        case "fallback":
          warnings.push(
            makeFinding(
              "GLOBAL_CSS_VAR_FALLBACK",
              PRESERVATION_SEVERITIES.WARNING,
              "suspicious",
              resolution.warnings[0] || `CSS variable "${name}" relies on a fallback value`,
              { variable: name, referencedVariable: resolution.variable, requiresRuntimeVerification: true }
            )
          );
          break;
        default:
          break;
      }
      if (existingVars && hasOwn2(existingVars, name)) {
        warnings.push(
          makeFinding(
            "GLOBAL_CSS_VAR_OVERRIDES_EXISTING",
            PRESERVATION_SEVERITIES.WARNING,
            "suspicious",
            `Global CSS variable "${name}" overrides an existing root custom property`,
            { variable: name, requiresRuntimeVerification: true }
          )
        );
      }
    }
    return {
      allowed: violations.length === 0,
      variables,
      violations,
      warnings,
      requiresRuntimeVerification: validVarCount > 0,
      runtimeVerificationNote: RUNTIME_VERIFICATION_NOTE
    };
  }

  // Architecture/mixed-policy.js
  var HAS_OWN6 = Object.prototype.hasOwnProperty;
  var V2_CONTAINER_ALLOWED_ATTR_SET2 = new Set(V2_CONTAINER_ALLOWED_ATTRS);
  var V2_CONTAINER_PROTECTED_REMOVE_ATTRS2 = /* @__PURE__ */ new Set([
    "data-component",
    "role",
    "aria-label"
  ]);
  function isStrictPlainObject5(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function makeDiag2(level, code, message, extra = {}) {
    const out = { level, code, message };
    if (typeof extra.operationId === "string") out.operationId = extra.operationId;
    if (typeof extra.containerId === "string") out.containerId = extra.containerId;
    if (typeof extra.targetId === "string") out.targetId = extra.targetId;
    if (typeof extra.variable === "string") out.variable = extra.variable;
    if (typeof extra.property === "string") out.property = extra.property;
    if (typeof extra.attribute === "string") out.attribute = extra.attribute;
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
      if (ch === "/" && input[j + 1] === "*") {
        const endIdx = input.indexOf("*/", j + 2);
        if (endIdx === -1) return input.length;
        j = endIdx + 2;
        continue;
      }
      break;
    }
    return j;
  }
  function extractCssVarRefs(rawValue) {
    if (typeof rawValue !== "string") return [];
    const refs = [];
    let inQuote = null;
    let i = 0;
    while (i < rawValue.length) {
      const ch = rawValue[i];
      if (inQuote) {
        if (ch === "\\") {
          const esc = readCssEscapeAt(rawValue, i);
          i += esc.consumed;
          continue;
        }
        if (ch === inQuote || ch === "\n" || ch === "\r" || ch === "\f") {
          inQuote = null;
        }
        i++;
        continue;
      }
      if (ch === "/" && rawValue[i + 1] === "*") {
        const endIdx = rawValue.indexOf("*/", i + 2);
        if (endIdx === -1) break;
        i = endIdx + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inQuote = ch;
        i++;
        continue;
      }
      if (ch === "\\" || isCssIdentChar(ch)) {
        const ident = readCssIdentAt(rawValue, i);
        if (ident.decoded.toLowerCase() === "var" && rawValue[ident.end] === "(") {
          const nameStart = skipCssWsAndComments(rawValue, ident.end + 1);
          const nameToken = readCssIdentAt(rawValue, nameStart);
          if (nameToken.decoded.startsWith("--") && nameToken.decoded.length > 2) {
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
  function resolveTargetPolicyMetadata(targetId, isContainer, blueprint, options) {
    if (isContainer) {
      return {
        targetTier: TARGET_TIERS.STRUCTURAL_CONTAINER,
        protect: null,
        complete: true,
        hasOwnText: false,
        source: "owned-container"
      };
    }
    if (isStrictPlainObject5(options) && HAS_OWN6.call(options, "getTargetMeta") && typeof options.getTargetMeta === "function") {
      const trusted = options.getTargetMeta(targetId);
      if (trusted !== void 0 && trusted !== null) {
        const check = validateTargetMeta(trusted);
        if (check.valid) {
          return {
            targetTier: trusted.tier,
            protect: trusted.protect,
            complete: trusted.complete,
            hasOwnText: trusted.hasOwnText,
            source: "registry-meta"
          };
        }
      }
    }
    const bpClass = classifyBlueprintNode(targetId, blueprint);
    const protectValid = bpClass && HAS_OWN6.call(bpClass, "protect") && (bpClass.protect === null || typeof bpClass.protect === "string");
    return {
      targetTier: bpClass?.tier ?? null,
      protect: protectValid ? bpClass.protect : void 0,
      complete: typeof bpClass?.complete === "boolean" ? bpClass.complete : false,
      hasOwnText: typeof bpClass?.hasOwnText === "boolean" ? bpClass.hasOwnText : null,
      source: "blueprint"
    };
  }
  function buildContainerInitialAttrs(op) {
    const attrs = {};
    if (typeof op.role === "string") {
      attrs.role = op.role;
    }
    if (isStrictPlainObject5(op.attrs)) {
      for (const [k, v] of Object.entries(op.attrs)) {
        if (typeof v === "string") {
          attrs[k] = v;
        }
      }
    }
    return attrs;
  }
  function validateContainerSetAttrEntry(attrs, operationId, containerId, pushError) {
    if (!isStrictPlainObject5(attrs)) {
      pushError("INVALID_CONTAINER_ATTRS", `Operation "${operationId}" attrs must be a plain object`, {
        operationId,
        containerId,
        targetId: containerId
      });
      return;
    }
    for (const [key, value] of Object.entries(attrs)) {
      if (!V2_CONTAINER_ALLOWED_ATTR_SET2.has(key)) {
        pushError(
          "DISALLOWED_CONTAINER_ATTR",
          key === "class" ? `Container "${containerId}" class must be modified via addClass/removeClass, not setAttr` : `Attribute "${key}" is not allowed on Transformer container "${containerId}". Allowed: ${V2_CONTAINER_ALLOWED_ATTRS.join(", ")}`,
          { operationId, containerId, targetId: containerId, attribute: key }
        );
        continue;
      }
      if (typeof value !== "string") {
        pushError(
          "INVALID_ATTR_VALUE",
          `Attribute "${key}" on container "${containerId}" must be a string`,
          { operationId, containerId, targetId: containerId, attribute: key }
        );
        continue;
      }
      if (key === "role") {
        const roleCheck = validateContainerRole(value);
        if (!roleCheck.valid) {
          pushError(
            "DISALLOWED_CONTAINER_ROLE",
            `Invalid role "${value}" on container "${containerId}": ${roleCheck.error}`,
            { operationId, containerId, targetId: containerId, attribute: "role" }
          );
        }
      } else if (key === "aria-label" && value.trim().length === 0) {
        pushError(
          "INVALID_ATTR_VALUE",
          `Attribute "aria-label" on container "${containerId}" must be a non-empty string`,
          { operationId, containerId, targetId: containerId, attribute: "aria-label" }
        );
      }
    }
  }
  function validateMixedPlanPolicy(plan, blueprint, virtualTreeResult = null, options = {}) {
    const diagnostics = [];
    const seenDiagKeys = /* @__PURE__ */ new Set();
    const pushDiag = (level, code, message, extra = {}) => {
      const diag2 = makeDiag2(level, code, message, extra);
      const key = `${diag2.level}\0${diag2.code}\0${diag2.operationId || ""}\0${diag2.targetId || ""}\0${diag2.property || ""}\0${diag2.attribute || ""}\0${diag2.variable || ""}\0${diag2.message}`;
      if (seenDiagKeys.has(key)) return;
      seenDiagKeys.add(key);
      diagnostics.push(diag2);
    };
    const pushError = (code, message, extra = {}) => pushDiag("error", code, message, extra);
    const pushWarning = (code, message, extra = {}) => pushDiag("warning", code, message, extra);
    const failClosed = (orderedIds = [], globalPolicy = { valid: false, colorScheme: null, cssVariables: {}, requiresDeferredNotice: false }) => {
      const errors = diagnostics.filter((d) => d.level === "error");
      const warnings = diagnostics.filter((d) => d.level === "warning");
      return {
        valid: false,
        executable: false,
        errors,
        warnings,
        diagnostics,
        orderedOperationIds: orderedIds,
        globalPolicy,
        targetSummaries: []
      };
    };
    try {
      const opts = options === void 0 ? {} : options;
      if (!isStrictPlainObject5(opts)) {
        pushError("INVALID_POLICY_OPTIONS", "Mixed-policy options must be a plain object");
        return failClosed();
      }
      const checkDeferredGlobalVars = HAS_OWN6.call(opts, "checkDeferredGlobalVars") && typeof opts.checkDeferredGlobalVars === "boolean" ? opts.checkDeferredGlobalVars : true;
      let resolveComposite = false;
      if (HAS_OWN6.call(opts, "resolveComposite") && opts.resolveComposite !== void 0) {
        if (typeof opts.resolveComposite !== "boolean") {
          pushError("INVALID_POLICY_OPTIONS", "options.resolveComposite must be a boolean when provided");
          return failClosed();
        }
        resolveComposite = opts.resolveComposite;
      }
      const vt = virtualTreeResult !== null && virtualTreeResult !== void 0 ? virtualTreeResult : validateVirtualTree(plan, blueprint);
      if (!isStrictPlainObject5(vt)) {
        pushError("INVALID_VIRTUAL_TREE", "validateVirtualTree() returned an invalid result");
        return failClosed();
      }
      if (Array.isArray(vt.errors)) {
        for (const err of vt.errors) {
          pushError(
            typeof err?.code === "string" ? err.code : "VIRTUAL_TREE_ERROR",
            typeof err?.message === "string" ? err.message : String(err ?? ""),
            err && typeof err === "object" ? err : {}
          );
        }
      }
      if (Array.isArray(vt.warnings)) {
        for (const warn of vt.warnings) {
          pushWarning(
            typeof warn?.code === "string" ? warn.code : "VIRTUAL_TREE_WARNING",
            typeof warn?.message === "string" ? warn.message : String(warn ?? ""),
            warn && typeof warn === "object" ? warn : {}
          );
        }
      }
      const orderedOperationIds = Array.isArray(vt.orderedOperationIds) ? [...vt.orderedOperationIds] : [];
      const orderedOps = Array.isArray(vt.orderedOperations) ? vt.orderedOperations : [];
      const globalConfig = isStrictPlainObject5(vt.globalConfig) ? vt.globalConfig : {};
      const hasColorScheme = HAS_OWN6.call(globalConfig, "colorScheme") && globalConfig.colorScheme !== void 0;
      const hasCssVariables = HAS_OWN6.call(globalConfig, "cssVariables") && globalConfig.cssVariables !== void 0;
      const requiresDeferredNotice = hasColorScheme || hasCssVariables;
      let globalValid = true;
      let colorScheme = null;
      let globalCssVars = {};
      if (requiresDeferredNotice) {
        pushWarning(
          "GLOBAL_THEME_DEFERRED",
          "Global theme settings are deferred to a later stage and are not applied during structural execution"
        );
      }
      if (hasColorScheme) {
        if (typeof globalConfig.colorScheme !== "string" || !ALLOWED_COLOR_SCHEMES.has(globalConfig.colorScheme)) {
          globalValid = false;
          pushError(
            "INVALID_COLOR_SCHEME",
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
        if (isStrictPlainObject5(globalConfig.cssVariables)) {
          globalCssVars = { ...globalConfig.cssVariables };
        }
      }
      const globalPolicy = {
        valid: globalValid,
        colorScheme,
        cssVariables: globalCssVars,
        requiresDeferredNotice
      };
      if (vt.valid !== true) {
        return failClosed([], globalPolicy);
      }
      const hasDeferredGlobalVars = Object.keys(globalCssVars).length > 0;
      const targetBuckets = /* @__PURE__ */ new Map();
      const getBucket = (targetId) => {
        let bucket = targetBuckets.get(targetId);
        if (!bucket) {
          bucket = {
            targetId,
            isContainer: CONTAINER_ID_REGEX.test(targetId),
            styleEntries: [],
            attrEntries: [],
            establishedAttrs: /* @__PURE__ */ new Set()
          };
          targetBuckets.set(targetId, bucket);
        }
        return bucket;
      };
      for (let dagIdx = 0; dagIdx < orderedOps.length; dagIdx++) {
        const op = orderedOps[dagIdx];
        if (!op || typeof op !== "object") {
          pushError("INVALID_OPERATION", `Invalid operation entry at DAG index ${dagIdx}`);
          continue;
        }
        const opId = typeof op.operationId === "string" ? op.operationId : `op-${dagIdx}`;
        if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER || op.op === V2_OPERATION_TYPES.GROUP) {
          const cId = op.containerId;
          if (typeof cId !== "string" || !CONTAINER_ID_REGEX.test(cId)) continue;
          const bucket = getBucket(cId);
          bucket.isContainer = true;
          if (op.style !== void 0) {
            bucket.styleEntries.push({
              id: opId,
              order: dagIdx,
              set: op.style,
              containerId: cId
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
              op: "setAttr",
              attrs: initialAttrs,
              containerId: cId
            });
          }
          continue;
        }
        if (op.op === V2_OPERATION_TYPES.STYLE) {
          if (typeof op.targetId !== "string") continue;
          const bucket = getBucket(op.targetId);
          bucket.styleEntries.push({
            id: opId,
            order: dagIdx,
            set: op.set,
            ...bucket.isContainer ? { containerId: op.targetId } : {}
          });
          continue;
        }
        if (op.op === V2_OPERATION_TYPES.SET_ATTR) {
          if (typeof op.targetId !== "string") continue;
          const bucket = getBucket(op.targetId);
          if (bucket.isContainer) {
            validateContainerSetAttrEntry(op.attrs, opId, op.targetId, pushError);
            if (isStrictPlainObject5(op.attrs)) {
              for (const attrKey of Object.keys(op.attrs)) {
                bucket.establishedAttrs.add(attrKey);
              }
            }
          }
          bucket.attrEntries.push({
            id: opId,
            order: dagIdx,
            op: "setAttr",
            attrs: op.attrs,
            ...bucket.isContainer ? { containerId: op.targetId } : {}
          });
          continue;
        }
        if (op.op === V2_OPERATION_TYPES.REMOVE_ATTR) {
          if (typeof op.targetId !== "string") continue;
          const bucket = getBucket(op.targetId);
          if (bucket.isContainer && Array.isArray(op.attrs)) {
            for (const attrKey of op.attrs) {
              if (typeof attrKey !== "string") continue;
              if (V2_CONTAINER_PROTECTED_REMOVE_ATTRS2.has(attrKey) || bucket.establishedAttrs.has(attrKey) && (attrKey === "role" || attrKey === "aria-label" || attrKey === "data-component")) {
                pushError(
                  "PROTECTED_CONTAINER_ATTR",
                  `Removing protected container attribute "${attrKey}" on "${op.targetId}" is not allowed`,
                  { operationId: opId, containerId: op.targetId, targetId: op.targetId, attribute: attrKey }
                );
              } else if (!V2_CONTAINER_ALLOWED_ATTR_SET2.has(attrKey)) {
                pushError(
                  "DISALLOWED_CONTAINER_ATTR",
                  `Attribute "${attrKey}" is not allowed on Transformer container "${op.targetId}". Allowed: ${V2_CONTAINER_ALLOWED_ATTRS.join(", ")}`,
                  { operationId: opId, containerId: op.targetId, targetId: op.targetId, attribute: attrKey }
                );
              }
            }
          }
          bucket.attrEntries.push({
            id: opId,
            order: dagIdx,
            op: "removeAttr",
            attrs: op.attrs,
            ...bucket.isContainer ? { containerId: op.targetId } : {}
          });
        }
      }
      const existingAttrsById = HAS_OWN6.call(opts, "existingAttrsById") && isStrictPlainObject5(opts.existingAttrsById) ? opts.existingAttrsById : null;
      const targetSummaries = [];
      const sortedTargetIds = [...targetBuckets.keys()].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
      for (const targetId of sortedTargetIds) {
        const bucket = targetBuckets.get(targetId);
        const meta = resolveTargetPolicyMetadata(targetId, bucket.isContainer, blueprint, opts);
        let targetValid = true;
        for (const entry of bucket.styleEntries) {
          const perOp = evaluateStyleSet(entry.set, {
            targetTier: meta.targetTier,
            cssVariables: globalCssVars,
            resolveComposite
          });
          if (!perOp.allowed) targetValid = false;
          for (const v of perOp.violations) {
            pushError(v.code, v.message, {
              operationId: entry.id,
              targetId,
              ...bucket.isContainer ? { containerId: targetId } : {},
              property: v.property
            });
          }
          for (const w of perOp.warnings) {
            pushWarning(w.code, w.message, {
              operationId: entry.id,
              targetId,
              ...bucket.isContainer ? { containerId: targetId } : {},
              property: w.property
            });
          }
          if (checkDeferredGlobalVars && hasDeferredGlobalVars && isStrictPlainObject5(entry.set)) {
            const seenDeferred = /* @__PURE__ */ new Set();
            for (const [prop, rawVal] of Object.entries(entry.set)) {
              for (const varName of extractCssVarRefs(rawVal)) {
                if (!HAS_OWN6.call(globalCssVars, varName)) continue;
                const dedupeKey = `${prop}\0${varName}`;
                if (seenDeferred.has(dedupeKey)) continue;
                seenDeferred.add(dedupeKey);
                targetValid = false;
                pushError(
                  "DEFERRED_GLOBAL_CSS_VAR",
                  `Style property "${prop}" references deferred global CSS variable "${varName}", which is not applied in this stage`,
                  {
                    operationId: entry.id,
                    targetId,
                    ...bucket.isContainer ? { containerId: targetId } : {},
                    property: prop,
                    variable: varName
                  }
                );
              }
            }
          }
        }
        if (bucket.styleEntries.length > 0) {
          const mergedStyleRes = evaluateMergedTargetStyles(bucket.styleEntries, {
            targetTier: meta.targetTier,
            cssVariables: globalCssVars,
            resolveComposite
          });
          if (!mergedStyleRes.allowed) targetValid = false;
          for (const v of mergedStyleRes.violations) {
            pushError(v.code, v.message, {
              targetId,
              ...bucket.isContainer ? { containerId: targetId } : {},
              property: v.property
            });
          }
          for (const w of mergedStyleRes.warnings) {
            pushWarning(w.code, w.message, {
              targetId,
              ...bucket.isContainer ? { containerId: targetId } : {},
              property: w.property
            });
          }
        }
        if (bucket.attrEntries.length > 0) {
          const attrOpts = {
            targetTier: meta.targetTier,
            complete: meta.complete
          };
          if (meta.protect !== void 0) {
            attrOpts.protect = meta.protect;
          }
          if (typeof meta.hasOwnText === "boolean") {
            attrOpts.hasOwnText = meta.hasOwnText;
          }
          if (!bucket.isContainer && existingAttrsById && HAS_OWN6.call(existingAttrsById, targetId) && isStrictPlainObject5(existingAttrsById[targetId])) {
            attrOpts.existingAttrs = existingAttrsById[targetId];
          }
          const attrRes = evaluateMergedTargetAttributes(bucket.attrEntries, attrOpts);
          if (!attrRes.allowed) targetValid = false;
          for (const v of attrRes.violations) {
            pushError(v.code, v.message, {
              operationId: v.operationId,
              targetId,
              ...bucket.isContainer ? { containerId: targetId } : {},
              attribute: v.attribute
            });
          }
          for (const w of attrRes.warnings) {
            pushWarning(w.code, w.message, {
              operationId: w.operationId,
              targetId,
              ...bucket.isContainer ? { containerId: targetId } : {},
              attribute: w.attribute
            });
          }
        }
        targetSummaries.push({
          targetId,
          targetKind: bucket.isContainer ? "container" : "site",
          metadataSource: meta.source,
          styleOperationCount: bucket.styleEntries.length,
          attrOperationCount: bucket.attrEntries.length,
          valid: targetValid
        });
      }
      const errors = diagnostics.filter((d) => d.level === "error");
      const warnings = diagnostics.filter((d) => d.level === "warning");
      const valid = errors.length === 0;
      return {
        valid,
        executable: valid,
        errors,
        warnings,
        diagnostics,
        orderedOperationIds,
        globalPolicy,
        targetSummaries
      };
    } catch (err) {
      pushError(
        "MIXED_POLICY_ERROR",
        `Mixed-plan policy validation failed unexpectedly: ${err instanceof Error ? err.message : String(err)}`
      );
      return failClosed();
    }
  }

  // Architecture/dom-mutation-primitives.js
  var INSPECTOR_ID_REGEX2 = /^e\d+$/;
  var CONTAINER_ID_REGEX2 = /^c\d+$/;
  var CSS_VAR_NAME_REGEX2 = /^--[^\s:;{}]+$/;
  var ALLOWED_COLOR_SCHEMES2 = /* @__PURE__ */ new Set(["light", "dark", "light dark", "auto"]);
  var FORBIDDEN_KEYS3 = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
  var HAS_OWN7 = Object.prototype.hasOwnProperty;
  var KNOWN_JOURNAL_KINDS = /* @__PURE__ */ new Set([
    "visualStyleProp",
    "visualStyleBundle",
    "visualClass",
    "visualAttr",
    "globalVar",
    "colorScheme"
  ]);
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
  var OVERLAPPING_PENDING_SHORTHANDS = Object.freeze({
    "background-color": Object.freeze(["background"]),
    "background-image": Object.freeze(["background"]),
    "background-size": Object.freeze(["background"]),
    "background-position": Object.freeze(["background"]),
    "background-repeat": Object.freeze(["background"]),
    "background-attachment": Object.freeze(["background"]),
    "background-origin": Object.freeze(["background"]),
    "background-clip": Object.freeze(["background"]),
    "margin-top": Object.freeze(["margin"]),
    "margin-right": Object.freeze(["margin"]),
    "margin-bottom": Object.freeze(["margin"]),
    "margin-left": Object.freeze(["margin"]),
    "padding-top": Object.freeze(["padding"]),
    "padding-right": Object.freeze(["padding"]),
    "padding-bottom": Object.freeze(["padding"]),
    "padding-left": Object.freeze(["padding"]),
    "flex-direction": Object.freeze(["flex-flow"]),
    "flex-wrap": Object.freeze(["flex-flow"]),
    "row-gap": Object.freeze(["gap"]),
    "column-gap": Object.freeze(["gap"]),
    "flex-grow": Object.freeze(["flex"]),
    "flex-shrink": Object.freeze(["flex"]),
    "flex-basis": Object.freeze(["flex"]),
    "grid-column": Object.freeze(["grid-area"]),
    "grid-row": Object.freeze(["grid-area"]),
    "grid-area": Object.freeze(["grid-column", "grid-row"]),
    "align-items": Object.freeze(["place-items"]),
    "align-content": Object.freeze(["place-content"]),
    "justify-content": Object.freeze(["place-content"]),
    "align-self": Object.freeze(["place-self"]),
    "overflow-x": Object.freeze(["overflow"]),
    "overflow-y": Object.freeze(["overflow"]),
    border: Object.freeze(["border-width", "border-style", "border-color", "border-top", "border-right", "border-bottom", "border-left"]),
    "border-width": Object.freeze(["border", "border-top", "border-right", "border-bottom", "border-left"]),
    "border-style": Object.freeze(["border", "border-top", "border-right", "border-bottom", "border-left"]),
    "border-color": Object.freeze(["border", "border-top", "border-right", "border-bottom", "border-left"]),
    "border-top": Object.freeze(["border", "border-color", "border-style", "border-width"]),
    "border-right": Object.freeze(["border", "border-color", "border-style", "border-width"]),
    "border-bottom": Object.freeze(["border", "border-color", "border-style", "border-width"]),
    "border-left": Object.freeze(["border", "border-color", "border-style", "border-width"]),
    "border-top-left-radius": Object.freeze(["border-radius"]),
    "border-top-right-radius": Object.freeze(["border-radius"]),
    "border-bottom-left-radius": Object.freeze(["border-radius"]),
    "border-bottom-right-radius": Object.freeze(["border-radius"]),
    "outline-width": Object.freeze(["outline"]),
    "outline-style": Object.freeze(["outline"]),
    "outline-color": Object.freeze(["outline"]),
    "list-style-type": Object.freeze(["list-style"]),
    "list-style-position": Object.freeze(["list-style"]),
    "list-style-image": Object.freeze(["list-style"])
  });
  function appendInvalidatedOverlappingShorthands(diff, beforeOverlaps, el, readSnapshot = readStylePropertySnapshot) {
    if (!beforeOverlaps) return;
    let added = false;
    for (const [overlapName, overlapBefore] of beforeOverlaps) {
      const overlapAfter = readSnapshot(el, overlapName);
      if (!diff.some((d) => d.name === overlapName) && !stylePropertySnapshotsEqual(overlapBefore, overlapAfter)) {
        diff.push({
          name: overlapName,
          original: { existed: overlapBefore.existed, value: overlapBefore.value, priority: overlapBefore.priority },
          applied: { existed: overlapAfter.existed, value: overlapAfter.value, priority: overlapAfter.priority },
          uncertain: false
        });
        added = true;
      }
    }
    if (added) {
      diff.sort((a, b) => compareNames(a.name, b.name));
    }
  }
  function isStrictPlainObject6(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function getErrMessage(err) {
    return err instanceof Error ? err.message : String(err);
  }
  function containsImportant(rawValue) {
    return typeof rawValue === "string" && /!\s*important\b/i.test(rawValue);
  }
  function containsVarCall(rawValue) {
    return typeof rawValue === "string" && /\bvar\s*\(/i.test(rawValue);
  }
  function compareNames(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  function isValidStyleElement(el) {
    return typeof el === "object" && el !== null && typeof el.style === "object" && el.style !== null && typeof el.style.getPropertyValue === "function" && typeof el.style.getPropertyPriority === "function" && typeof el.style.setProperty === "function" && typeof el.style.removeProperty === "function" && typeof el.hasAttribute === "function" && typeof el.getAttribute === "function" && typeof el.removeAttribute === "function";
  }
  function isValidClassElement(el) {
    return typeof el === "object" && el !== null && typeof el.classList === "object" && el.classList !== null && typeof el.classList.contains === "function" && typeof el.classList.add === "function" && typeof el.classList.remove === "function";
  }
  function isValidAttrElement(el) {
    return typeof el === "object" && el !== null && typeof el.hasAttribute === "function" && typeof el.getAttribute === "function" && typeof el.setAttribute === "function" && typeof el.removeAttribute === "function";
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
  function isValidWeakRef(ref) {
    return typeof ref === "object" && ref !== null && typeof ref.deref === "function";
  }
  function getOptionalCallerString(options, key) {
    if (isStrictPlainObject6(options) && HAS_OWN7.call(options, key) && typeof options[key] === "string") {
      return options[key];
    }
    return void 0;
  }
  function getOperationId(options) {
    return getOptionalCallerString(options, "operationId") ?? "";
  }
  function attachOptionalEntryId(entry, options) {
    const entryId = getOptionalCallerString(options, "entryId");
    if (entryId !== void 0 && entryId.length > 0) {
      entry.entryId = entryId;
    }
    return entry;
  }
  function makeWeakRef(el) {
    return new WeakRef(el);
  }
  function cleanupEmptyStyleAttrIfAdded(el, hadStyleAttr) {
    if (hadStyleAttr) return;
    try {
      const remaining = el.getAttribute("style");
      if (typeof remaining === "string" && remaining.trim() === "") {
        el.removeAttribute("style");
      }
    } catch (_) {
    }
  }
  function cleanupEmptyClassAttrIfAdded(el, hadClassAttr) {
    if (hadClassAttr !== false) return { ok: true, removed: false };
    if (typeof el.getAttribute !== "function" || typeof el.removeAttribute !== "function") {
      return {
        ok: false,
        uncertain: true,
        error: {
          code: "CLASS_ATTR_CLEANUP_FAILED",
          message: "Target element lacks getAttribute/removeAttribute to clean up added empty class attribute"
        }
      };
    }
    try {
      const remaining = el.getAttribute("class");
      if (typeof remaining === "string" && remaining.trim() === "") {
        el.removeAttribute("class");
        if (typeof el.hasAttribute === "function" && el.hasAttribute("class")) {
          return {
            ok: false,
            uncertain: true,
            error: {
              code: "CLASS_ATTR_CLEANUP_FAILED",
              message: 'Empty class attribute remained present after removeAttribute("class")'
            }
          };
        }
        return { ok: true, removed: true };
      }
      return { ok: true, removed: false };
    } catch (err) {
      return {
        ok: false,
        uncertain: true,
        error: {
          code: "CLASS_ATTR_CLEANUP_FAILED",
          message: `Failed to clean up added empty class attribute: ${getErrMessage(err)}`
        }
      };
    }
  }
  function camelToKebab(prop) {
    if (typeof prop !== "string") return "";
    if (prop.startsWith("--")) return prop;
    const converted = prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
    if (prop.startsWith("webkit") || prop.startsWith("moz") || prop.startsWith("ms")) {
      return `-${converted}`;
    }
    return converted;
  }
  var SUPPORTED_SHORTHAND_KEBAB_SET = new Set(SUPPORTED_SHORTHAND_PROPERTIES.map(camelToKebab));
  var DEFERRED_SHORTHAND_KEBAB_SET = new Set(DEFERRED_SHORTHAND_PROPERTIES.map(camelToKebab));
  function readStylePropertySnapshot(el, kebabProp) {
    const value = el.style.getPropertyValue(kebabProp);
    const priority = el.style.getPropertyPriority(kebabProp);
    const existed = value !== "" || priority !== "";
    return { existed, value, priority };
  }
  function stylePropertySnapshotsEqual(a, b) {
    return isStrictPlainObject6(a) && isStrictPlainObject6(b) && a.existed === b.existed && a.value === b.value && a.priority === b.priority;
  }
  function readAllInlineStyleDeclarations(el) {
    if (!el?.style || typeof el.style.length !== "number") {
      return null;
    }
    const hasItem = typeof el.style.item === "function";
    const map = /* @__PURE__ */ new Map();
    for (let i = 0; i < el.style.length; i++) {
      const name = hasItem ? el.style.item(i) : el.style[i];
      if (typeof name !== "string" || !name) continue;
      const snap = readStylePropertySnapshot(el, name);
      if (snap.existed) {
        map.set(name, snap);
      }
    }
    return map;
  }
  function readAttrSnapshot(el, attrName) {
    const existed = Boolean(el.hasAttribute(attrName));
    const value = existed ? el.getAttribute(attrName) : null;
    return { existed, value };
  }
  function attrSnapshotsEqual(a, b) {
    return isStrictPlainObject6(a) && isStrictPlainObject6(b) && a.existed === b.existed && a.value === b.value;
  }
  function isValidStylePropertySnapshot(snap) {
    if (!isStrictPlainObject6(snap) || !HAS_OWN7.call(snap, "existed") || typeof snap.existed !== "boolean" || !HAS_OWN7.call(snap, "value") || typeof snap.value !== "string" || !HAS_OWN7.call(snap, "priority") || typeof snap.priority !== "string") {
      return false;
    }
    if (!snap.existed) {
      return snap.value === "" && snap.priority === "";
    }
    return snap.value !== "" || snap.priority !== "";
  }
  function isValidClassSnapshot(snap) {
    return isStrictPlainObject6(snap) && HAS_OWN7.call(snap, "originalPresent") && typeof snap.originalPresent === "boolean" && HAS_OWN7.call(snap, "expectedPresent") && typeof snap.expectedPresent === "boolean";
  }
  function isValidAttrSnapshot(snap) {
    return isStrictPlainObject6(snap) && HAS_OWN7.call(snap, "existed") && typeof snap.existed === "boolean" && HAS_OWN7.call(snap, "value") && (snap.existed ? typeof snap.value === "string" : snap.value === null);
  }
  function isValidStylePropName(name) {
    return typeof name === "string" && name.length > 0 && !name.startsWith("--") && !FORBIDDEN_KEYS3.has(name) && !/\s/.test(name);
  }
  function isValidClassNameString(name) {
    return typeof name === "string" && name.trim().length > 0 && !/\s/.test(name);
  }
  function isValidTargetIdentity(targetKind, targetId, expectedKind = null) {
    if (expectedKind === "root") {
      return targetKind === "root" && targetId === "__root__";
    }
    if (expectedKind === "element") {
      if (targetKind === "site") return typeof targetId === "string" && INSPECTOR_ID_REGEX2.test(targetId);
      if (targetKind === "container") return typeof targetId === "string" && CONTAINER_ID_REGEX2.test(targetId);
      return false;
    }
    if (targetKind === "root") return targetId === "__root__";
    if (targetKind === "site") return typeof targetId === "string" && INSPECTOR_ID_REGEX2.test(targetId);
    if (targetKind === "container") return typeof targetId === "string" && CONTAINER_ID_REGEX2.test(targetId);
    return false;
  }
  function validateVisualJournalEntry(entry) {
    if (!isStrictPlainObject6(entry)) {
      return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: "Journal entry must be a plain object" };
    }
    if (!HAS_OWN7.call(entry, "kind") || typeof entry.kind !== "string" || !KNOWN_JOURNAL_KINDS.has(entry.kind)) {
      return {
        valid: false,
        code: "UNKNOWN_JOURNAL_KIND",
        message: `Unsupported journal entry kind "${String(entry.kind)}"`
      };
    }
    if (!HAS_OWN7.call(entry, "ref") || !isValidWeakRef(entry.ref)) {
      return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: "Journal entry is missing a valid WeakRef" };
    }
    const isGlobalKind = entry.kind === "globalVar" || entry.kind === "colorScheme";
    if (!HAS_OWN7.call(entry, "targetKind") || !HAS_OWN7.call(entry, "targetId")) {
      return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: "Journal entry is missing targetKind or targetId" };
    }
    if (!isValidTargetIdentity(entry.targetKind, entry.targetId, isGlobalKind ? "root" : "element")) {
      return {
        valid: false,
        code: "INVALID_JOURNAL_ENTRY",
        message: `Invalid targetKind/targetId ("${String(entry.targetKind)}" / "${String(entry.targetId)}") for "${entry.kind}"`
      };
    }
    if (HAS_OWN7.call(entry, "uncertain") && typeof entry.uncertain !== "boolean") {
      return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: 'Journal entry "uncertain" must be a boolean when present' };
    }
    if (HAS_OWN7.call(entry, "outcomeUnverified") && typeof entry.outcomeUnverified !== "boolean") {
      return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: 'Journal entry "outcomeUnverified" must be a boolean when present' };
    }
    if (entry.kind === "visualStyleProp") {
      if (!HAS_OWN7.call(entry, "property") || !isValidStylePropName(entry.property) || !HAS_OWN7.call(entry, "original") || !isValidStylePropertySnapshot(entry.original) || !HAS_OWN7.call(entry, "applied") || !isValidStylePropertySnapshot(entry.applied)) {
        return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: 'Malformed "visualStyleProp" journal entry' };
      }
      return { valid: true };
    }
    if (entry.kind === "visualStyleBundle") {
      if (!HAS_OWN7.call(entry, "hadStyleAttr") || typeof entry.hadStyleAttr !== "boolean" || !HAS_OWN7.call(entry, "props") || !Array.isArray(entry.props) || entry.props.length === 0) {
        return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: 'Malformed "visualStyleBundle" journal entry' };
      }
      const seenProps = /* @__PURE__ */ new Set();
      for (let i = 0; i < entry.props.length; i++) {
        if (!HAS_OWN7.call(entry.props, i)) {
          return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: 'Sparse props array in "visualStyleBundle"' };
        }
        const item = entry.props[i];
        if (!isStrictPlainObject6(item) || !HAS_OWN7.call(item, "name") || !isValidStylePropName(item.name) || seenProps.has(item.name) || !HAS_OWN7.call(item, "original") || !isValidStylePropertySnapshot(item.original) || !HAS_OWN7.call(item, "applied") || !isValidStylePropertySnapshot(item.applied) || HAS_OWN7.call(item, "uncertain") && typeof item.uncertain !== "boolean") {
          return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: `Malformed prop record at index ${i} in "visualStyleBundle"` };
        }
        seenProps.add(item.name);
      }
      if (HAS_OWN7.call(entry, "pendingShorthand") && entry.pendingShorthand !== null) {
        const ps = entry.pendingShorthand;
        if (!isStrictPlainObject6(ps) || !HAS_OWN7.call(ps, "name") || !isValidStylePropName(ps.name) || seenProps.has(ps.name) || !HAS_OWN7.call(ps, "applied") || !isValidStylePropertySnapshot(ps.applied) || HAS_OWN7.call(ps, "original") && !isValidStylePropertySnapshot(ps.original)) {
          return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: 'Malformed pendingShorthand in "visualStyleBundle"' };
        }
      }
      return { valid: true };
    }
    if (entry.kind === "visualClass") {
      if (!HAS_OWN7.call(entry, "className") || !isValidClassNameString(entry.className) || !isValidClassSnapshot(entry) || HAS_OWN7.call(entry, "hadClassAttr") && typeof entry.hadClassAttr !== "boolean") {
        return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: 'Malformed "visualClass" journal entry' };
      }
      return { valid: true };
    }
    if (entry.kind === "visualAttr") {
      if (!HAS_OWN7.call(entry, "name") || typeof entry.name !== "string" || entry.name.trim().length === 0 || FORBIDDEN_KEYS3.has(entry.name.trim()) || entry.name.trim().toLowerCase() === "style" || !HAS_OWN7.call(entry, "original") || !isValidAttrSnapshot(entry.original) || !HAS_OWN7.call(entry, "expected") || !isValidAttrSnapshot(entry.expected)) {
        return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: 'Malformed "visualAttr" journal entry' };
      }
      return { valid: true };
    }
    if (entry.kind === "globalVar") {
      if (!HAS_OWN7.call(entry, "name") || typeof entry.name !== "string" || !CSS_VAR_NAME_REGEX2.test(entry.name) || FORBIDDEN_KEYS3.has(entry.name) || !HAS_OWN7.call(entry, "original") || !isValidStylePropertySnapshot(entry.original) || !HAS_OWN7.call(entry, "applied") || !isValidStylePropertySnapshot(entry.applied)) {
        return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: 'Malformed "globalVar" journal entry' };
      }
      return { valid: true };
    }
    if (entry.kind === "colorScheme") {
      if (!HAS_OWN7.call(entry, "name") || entry.name !== "color-scheme" || !HAS_OWN7.call(entry, "original") || !isValidStylePropertySnapshot(entry.original) || !HAS_OWN7.call(entry, "applied") || !isValidStylePropertySnapshot(entry.applied)) {
        return { valid: false, code: "INVALID_JOURNAL_ENTRY", message: 'Malformed "colorScheme" journal entry' };
      }
      return { valid: true };
    }
    return { valid: false, code: "UNKNOWN_JOURNAL_KIND", message: `Unsupported journal entry kind "${String(entry.kind)}"` };
  }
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
      if (!isStrictPlainObject6(context)) {
        return {
          ok: false,
          error: { code: "INVALID_CONTEXT", message: "Target resolution context must be a plain object" }
        };
      }
      registry = HAS_OWN7.call(context, "registry") ? context.registry : void 0;
      runtimeContainers = HAS_OWN7.call(context, "runtimeContainers") ? context.runtimeContainers : void 0;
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
  function computeDeclarationDiff(beforeAll, afterAll) {
    const allNames = /* @__PURE__ */ new Set([...beforeAll.keys(), ...afterAll.keys()]);
    const sortedNames = [...allNames].sort(compareNames);
    const changed = [];
    for (const name of sortedNames) {
      const before = beforeAll.get(name) ?? { existed: false, value: "", priority: "" };
      const after = afterAll.get(name) ?? { existed: false, value: "", priority: "" };
      if (!stylePropertySnapshotsEqual(before, after)) {
        changed.push({
          name,
          original: { existed: before.existed, value: before.value, priority: before.priority },
          applied: { existed: after.existed, value: after.value, priority: after.priority },
          uncertain: false
        });
      }
    }
    return changed;
  }
  function buildUncertainShorthandBundle({
    el,
    kebab,
    value,
    original,
    beforeAll,
    knownAfterProp,
    hadStyleAttr,
    targetKind,
    targetId,
    operationId,
    options
  }) {
    const propNames = /* @__PURE__ */ new Set([...[...beforeAll.keys()].filter(isValidStylePropName), kebab]);
    const sortedNames = [...propNames].sort(compareNames);
    const allProps = sortedNames.map((name) => {
      const before = beforeAll.get(name) ?? (name === kebab ? original : { existed: false, value: "", priority: "" });
      const origSnap = { existed: before.existed, value: before.value, priority: before.priority };
      const appliedSnap = name === kebab && knownAfterProp ? { ...knownAfterProp } : { ...origSnap };
      return {
        name,
        original: origSnap,
        applied: appliedSnap,
        uncertain: true
      };
    });
    const canAttachPending = containsVarCall(value) && knownAfterProp !== null && knownAfterProp.existed && !stylePropertySnapshotsEqual(knownAfterProp, original) && allProps.some((p) => p.name !== kebab);
    const pendingShorthand = canAttachPending ? {
      name: kebab,
      applied: { ...knownAfterProp },
      ...original.existed && containsVarCall(original.value) ? { original: { ...original } } : {}
    } : null;
    const props = pendingShorthand ? allProps.filter((p) => p.name !== kebab) : allProps;
    return attachOptionalEntryId({
      kind: "visualStyleBundle",
      operationId,
      targetKind,
      targetId,
      ref: makeWeakRef(el),
      hadStyleAttr,
      pendingShorthand,
      props,
      uncertain: true
    }, options);
  }
  function applyStyleSetPrimitive(el, targetId, targetKind, styleMap, options = {}) {
    const operationId = getOperationId(options);
    if (!isValidStyleElement(el)) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntries: [],
        results: [],
        error: { code: "INVALID_ELEMENT", message: "Target element lacks required inline style APIs" }
      };
    }
    if (!isValidTargetIdentity(targetKind, targetId, "element")) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntries: [],
        results: [],
        error: { code: "INVALID_TARGET_ID", message: `Invalid target identity "${String(targetKind)}" / "${String(targetId)}"` }
      };
    }
    const conn = checkElementConnected(el);
    if (!conn.ok) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntries: [],
        results: [],
        error: { code: conn.code, message: conn.message }
      };
    }
    if (!isStrictPlainObject6(styleMap)) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntries: [],
        results: [],
        error: { code: "INVALID_STYLE_MAP", message: "styleMap must be a plain object" }
      };
    }
    let entries;
    try {
      entries = Object.entries(styleMap);
    } catch (err) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntries: [],
        results: [],
        error: { code: "INVALID_STYLE_MAP", message: `Failed to read styleMap: ${getErrMessage(err)}` }
      };
    }
    if (entries.length === 0) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntries: [],
        results: [],
        error: { code: "EMPTY_STYLE_MAP", message: "styleMap must contain at least one property" }
      };
    }
    const normalized = [];
    for (const [prop, value] of entries) {
      if (FORBIDDEN_KEYS3.has(prop) || prop.startsWith("--")) {
        return {
          ok: false,
          status: "failed",
          changed: false,
          uncertain: false,
          journalEntries: [],
          results: [],
          error: { code: "DISALLOWED_CSS_PROPERTY", message: `Disallowed inline style property "${prop}"` }
        };
      }
      if (!ALLOWED_STYLE_PROPERTIES.has(prop)) {
        return {
          ok: false,
          status: "failed",
          changed: false,
          uncertain: false,
          journalEntries: [],
          results: [],
          error: { code: "DISALLOWED_CSS_PROPERTY", message: `CSS property "${prop}" is not in ALLOWED_STYLE_PROPERTIES` }
        };
      }
      if (typeof value !== "string") {
        return {
          ok: false,
          status: "failed",
          changed: false,
          uncertain: false,
          journalEntries: [],
          results: [],
          error: { code: "INVALID_CSS_VALUE", message: `Value for "${prop}" must be a string` }
        };
      }
      if (containsImportant(value)) {
        return {
          ok: false,
          status: "failed",
          changed: false,
          uncertain: false,
          journalEntries: [],
          results: [],
          error: { code: "INVALID_STYLE_PRIORITY", message: `Style property "${prop}" must not contain !important` }
        };
      }
      const kebab = camelToKebab(prop);
      if (!kebab) {
        return {
          ok: false,
          status: "failed",
          changed: false,
          uncertain: false,
          journalEntries: [],
          results: [],
          error: { code: "INVALID_CSS_PROPERTY", message: `Invalid CSS property "${prop}"` }
        };
      }
      if (DEFERRED_SHORTHAND_KEBAB_SET.has(kebab)) {
        return {
          ok: false,
          status: "failed",
          changed: false,
          uncertain: false,
          journalEntries: [],
          results: [],
          error: {
            code: "DEFERRED_STYLE_SHORTHAND",
            message: `Shorthand property "${prop}" is deferred in mixed-mode journaling; use explicit longhands`
          }
        };
      }
      normalized.push([kebab, value]);
    }
    const journalEntries = [];
    const results = [];
    let anyChanged = false;
    let anyUncertain = false;
    for (const [kebab, value] of normalized) {
      const isShorthand = SUPPORTED_SHORTHAND_KEBAB_SET.has(kebab);
      const overlappingShorthands = HAS_OWN7.call(OVERLAPPING_PENDING_SHORTHANDS, kebab) ? OVERLAPPING_PENDING_SHORTHANDS[kebab] : null;
      let hadStyleAttr;
      let original;
      let beforeAll;
      let beforeOverlaps = null;
      try {
        hadStyleAttr = Boolean(el.hasAttribute("style"));
        original = readStylePropertySnapshot(el, kebab);
        beforeAll = readAllInlineStyleDeclarations(el);
        if (overlappingShorthands && beforeAll !== null) {
          for (const overlapName of overlappingShorthands) {
            if (beforeAll.has(overlapName)) continue;
            const overlapSnap = readStylePropertySnapshot(el, overlapName);
            if (overlapSnap.existed && containsVarCall(overlapSnap.value)) {
              if (!beforeOverlaps) beforeOverlaps = [];
              beforeOverlaps.push([overlapName, overlapSnap]);
            }
          }
        }
      } catch (err) {
        return {
          ok: false,
          status: "failed",
          changed: anyChanged,
          uncertain: anyUncertain,
          journalEntries,
          results,
          error: { code: "DOM_READ_ERROR", message: `Failed to read "${kebab}": ${getErrMessage(err)}` }
        };
      }
      if (isShorthand && beforeAll === null) {
        return {
          ok: false,
          status: "failed",
          changed: anyChanged,
          uncertain: anyUncertain,
          journalEntries,
          results,
          error: {
            code: "SHORTHAND_DIFF_UNAVAILABLE",
            message: `Element style does not support indexed declaration diff required for shorthand "${kebab}"`
          }
        };
      }
      if (original.value === value && original.priority === "" && !isShorthand) {
        results.push({ property: kebab, status: "noop", changed: false, uncertain: false });
        continue;
      }
      try {
        el.style.setProperty(kebab, value);
      } catch (err) {
        let partialChanged = false;
        let uncertain = false;
        try {
          const afterAll2 = readAllInlineStyleDeclarations(el);
          const actualProp = readStylePropertySnapshot(el, kebab);
          if (beforeAll !== null && afterAll2 !== null) {
            const diff = computeDeclarationDiff(beforeAll, afterAll2);
            appendInvalidatedOverlappingShorthands(diff, beforeOverlaps, el);
            if (diff.length > 0) {
              const isPendingVar = isShorthand && containsVarCall(value) && actualProp.existed && !stylePropertySnapshotsEqual(actualProp, original);
              const otherDiff = isPendingVar ? diff.filter((d) => d.name !== kebab) : diff;
              const pendingShorthand = isPendingVar && otherDiff.length > 0 ? {
                name: kebab,
                applied: actualProp,
                ...original.existed && containsVarCall(original.value) ? { original: { ...original } } : {}
              } : null;
              const bundle = attachOptionalEntryId({
                kind: "visualStyleBundle",
                operationId,
                targetKind,
                targetId,
                ref: makeWeakRef(el),
                hadStyleAttr,
                pendingShorthand,
                props: (pendingShorthand ? otherDiff : diff).map((d) => ({ ...d, uncertain: true })),
                uncertain: true
              }, options);
              journalEntries.push(bundle);
              partialChanged = true;
              uncertain = true;
              anyChanged = true;
              anyUncertain = true;
            }
          } else if (!stylePropertySnapshotsEqual(actualProp, original)) {
            const propEntry = attachOptionalEntryId({
              kind: "visualStyleProp",
              operationId,
              targetKind,
              targetId,
              ref: makeWeakRef(el),
              property: kebab,
              original: { ...original, hadStyleAttr },
              applied: actualProp,
              uncertain: true
            }, options);
            journalEntries.push(propEntry);
            partialChanged = true;
            uncertain = true;
            anyChanged = true;
            anyUncertain = true;
          }
        } catch (_) {
          const fallbackEntry = isShorthand && beforeAll !== null ? buildUncertainShorthandBundle({
            el,
            kebab,
            value,
            original,
            beforeAll,
            knownAfterProp: null,
            hadStyleAttr,
            targetKind,
            targetId,
            operationId,
            options
          }) : attachOptionalEntryId({
            kind: "visualStyleProp",
            operationId,
            targetKind,
            targetId,
            ref: makeWeakRef(el),
            property: kebab,
            original: { ...original, hadStyleAttr },
            applied: { ...original },
            uncertain: true
          }, options);
          journalEntries.push(fallbackEntry);
          uncertain = true;
          anyUncertain = true;
        }
        const error = {
          code: "DOM_MUTATION_ERROR",
          message: uncertain ? `${getErrMessage(err)} (mutation outcome for "${kebab}" is uncertain)` : getErrMessage(err)
        };
        results.push({ property: kebab, status: "failed", changed: partialChanged, uncertain, error });
        return {
          ok: false,
          status: "failed",
          changed: anyChanged,
          uncertain: anyUncertain,
          journalEntries,
          results,
          error
        };
      }
      let afterProp = null;
      let afterAll;
      let afterOverlaps = null;
      try {
        afterProp = readStylePropertySnapshot(el, kebab);
        afterAll = readAllInlineStyleDeclarations(el);
        if (beforeOverlaps) {
          afterOverlaps = beforeOverlaps.map(([overlapName, overlapBefore]) => [
            overlapName,
            overlapBefore,
            readStylePropertySnapshot(el, overlapName)
          ]);
        }
      } catch (err) {
        const uncertainEntry = isShorthand && beforeAll !== null ? buildUncertainShorthandBundle({
          el,
          kebab,
          value,
          original,
          beforeAll,
          knownAfterProp: afterProp,
          hadStyleAttr,
          targetKind,
          targetId,
          operationId,
          options
        }) : attachOptionalEntryId({
          kind: "visualStyleProp",
          operationId,
          targetKind,
          targetId,
          ref: makeWeakRef(el),
          property: kebab,
          original: { ...original, hadStyleAttr },
          applied: afterProp ? { ...afterProp } : { ...original },
          uncertain: true
        }, options);
        journalEntries.push(uncertainEntry);
        anyUncertain = true;
        const error = {
          code: "DOM_READ_ERROR",
          message: `Post-mutation read failed for "${kebab}": ${getErrMessage(err)}`
        };
        results.push({ property: kebab, status: "failed", changed: false, uncertain: true, error });
        return {
          ok: false,
          status: "failed",
          changed: anyChanged,
          uncertain: true,
          journalEntries,
          results,
          error
        };
      }
      if (beforeAll !== null && afterAll !== null) {
        const diff = computeDeclarationDiff(beforeAll, afterAll);
        const isPendingVar = isShorthand && containsVarCall(value) && afterProp.existed && !stylePropertySnapshotsEqual(afterProp, original);
        let pendingShorthand = null;
        if (isPendingVar) {
          pendingShorthand = {
            name: kebab,
            applied: afterProp,
            ...original.existed && containsVarCall(original.value) ? { original: { ...original } } : {}
          };
        }
        if (isShorthand && !pendingShorthand && original.existed && containsVarCall(original.value) && !beforeAll.has(kebab) && !diff.some((d) => d.name === kebab) && !stylePropertySnapshotsEqual(original, afterProp)) {
          diff.push({
            name: kebab,
            original: { existed: original.existed, value: original.value, priority: original.priority },
            applied: { existed: afterProp.existed, value: afterProp.value, priority: afterProp.priority },
            uncertain: false
          });
          diff.sort((a, b) => compareNames(a.name, b.name));
        }
        if (afterOverlaps) {
          let addedOverlap = false;
          for (const [overlapName, overlapBefore, overlapAfter] of afterOverlaps) {
            if (!diff.some((d) => d.name === overlapName) && !stylePropertySnapshotsEqual(overlapBefore, overlapAfter)) {
              diff.push({
                name: overlapName,
                original: { existed: overlapBefore.existed, value: overlapBefore.value, priority: overlapBefore.priority },
                applied: { existed: overlapAfter.existed, value: overlapAfter.value, priority: overlapAfter.priority },
                uncertain: false
              });
              addedOverlap = true;
            }
          }
          if (addedOverlap) {
            diff.sort((a, b) => compareNames(a.name, b.name));
          }
        }
        if (diff.length === 0 && !pendingShorthand) {
          results.push({ property: kebab, status: "noop", changed: false, uncertain: false });
          continue;
        }
        if (diff.length === 1 && diff[0].name === kebab && !pendingShorthand) {
          const d = diff[0];
          const entry2 = attachOptionalEntryId({
            kind: "visualStyleProp",
            operationId,
            targetKind,
            targetId,
            ref: makeWeakRef(el),
            property: kebab,
            original: { ...d.original, hadStyleAttr },
            applied: { ...d.applied },
            uncertain: false
          }, options);
          journalEntries.push(entry2);
          anyChanged = true;
          results.push({ property: kebab, status: "applied", changed: true, uncertain: false });
          continue;
        }
        const props = pendingShorthand ? diff.filter((d) => d.name !== pendingShorthand.name) : diff;
        const bundle = attachOptionalEntryId({
          kind: "visualStyleBundle",
          operationId,
          targetKind,
          targetId,
          ref: makeWeakRef(el),
          hadStyleAttr,
          pendingShorthand,
          props: props.length > 0 ? props : [{
            name: kebab,
            original: { ...original },
            applied: { ...afterProp },
            uncertain: false
          }],
          uncertain: false
        }, options);
        if (props.length === 0) {
          bundle.pendingShorthand = null;
        }
        journalEntries.push(bundle);
        anyChanged = true;
        results.push({ property: kebab, status: "applied", changed: true, uncertain: false });
        continue;
      }
      if (stylePropertySnapshotsEqual(afterProp, original)) {
        results.push({ property: kebab, status: "noop", changed: false, uncertain: false });
        continue;
      }
      const entry = attachOptionalEntryId({
        kind: "visualStyleProp",
        operationId,
        targetKind,
        targetId,
        ref: makeWeakRef(el),
        property: kebab,
        original: { ...original, hadStyleAttr },
        applied: afterProp,
        uncertain: false
      }, options);
      journalEntries.push(entry);
      anyChanged = true;
      results.push({ property: kebab, status: "applied", changed: true, uncertain: false });
    }
    return {
      ok: true,
      status: anyChanged ? "applied" : "noop",
      changed: anyChanged,
      uncertain: anyUncertain,
      journalEntries,
      results
    };
  }
  function applyClassPrimitive(el, targetId, targetKind, action, className, options = {}) {
    const operationId = getOperationId(options);
    if (!isValidClassElement(el)) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_ELEMENT", message: "Target element lacks classList APIs" }
      };
    }
    if (!isValidTargetIdentity(targetKind, targetId, "element")) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_TARGET_ID", message: `Invalid target identity "${String(targetKind)}" / "${String(targetId)}"` }
      };
    }
    const conn = checkElementConnected(el);
    if (!conn.ok) {
      return { ok: false, status: "failed", changed: false, uncertain: false, journalEntry: null, error: { code: conn.code, message: conn.message } };
    }
    if (action !== "add" && action !== "remove") {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_CLASS_ACTION", message: `Unsupported class action "${String(action)}"` }
      };
    }
    if (!isValidClassNameString(className)) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_CLASS_NAME", message: `Invalid class name "${String(className)}"` }
      };
    }
    let originalPresent;
    let hadClassAttr;
    try {
      originalPresent = Boolean(el.classList.contains(className));
      if (typeof el.hasAttribute === "function") {
        hadClassAttr = Boolean(el.hasAttribute("class"));
      }
    } catch (err) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "DOM_READ_ERROR", message: `Failed to read class "${className}": ${getErrMessage(err)}` }
      };
    }
    const desiredPresent = action === "add";
    if (originalPresent === desiredPresent) {
      return { ok: true, status: "noop", changed: false, uncertain: false, journalEntry: null };
    }
    const journalEntry = attachOptionalEntryId({
      kind: "visualClass",
      operationId,
      targetKind,
      targetId,
      ref: makeWeakRef(el),
      className,
      originalPresent,
      expectedPresent: originalPresent,
      ...typeof hadClassAttr === "boolean" ? { hadClassAttr } : {},
      uncertain: false
    }, options);
    try {
      if (desiredPresent) el.classList.add(className);
      else el.classList.remove(className);
      const actualPresent = Boolean(el.classList.contains(className));
      if (actualPresent !== desiredPresent) {
        journalEntry.expectedPresent = actualPresent;
        journalEntry.uncertain = true;
        return {
          ok: false,
          status: "failed",
          changed: actualPresent !== originalPresent,
          uncertain: true,
          journalEntry,
          error: {
            code: "MUTATION_VERIFICATION_FAILED",
            message: `Class "${className}" did not reach expected state after ${action}`
          }
        };
      }
      journalEntry.expectedPresent = actualPresent;
      return { ok: true, status: "applied", changed: true, uncertain: false, journalEntry };
    } catch (err) {
      let partialChanged = false;
      let uncertain = false;
      let keepEntry = false;
      try {
        const actualPresent = Boolean(el.classList.contains(className));
        if (actualPresent !== originalPresent) {
          journalEntry.expectedPresent = actualPresent;
          journalEntry.uncertain = true;
          partialChanged = true;
          uncertain = true;
          keepEntry = true;
        }
      } catch (_) {
        journalEntry.uncertain = true;
        uncertain = true;
        keepEntry = true;
      }
      return {
        ok: false,
        status: "failed",
        changed: partialChanged,
        uncertain,
        journalEntry: keepEntry ? journalEntry : null,
        error: {
          code: "DOM_MUTATION_ERROR",
          message: uncertain ? `${getErrMessage(err)} (class mutation outcome could not be verified)` : getErrMessage(err)
        }
      };
    }
  }
  function applyAttrPrimitive(el, targetId, targetKind, action, name, value = void 0, options = {}) {
    const operationId = getOperationId(options);
    if (!isValidAttrElement(el)) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_ELEMENT", message: "Target element lacks attribute APIs" }
      };
    }
    if (!isValidTargetIdentity(targetKind, targetId, "element")) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_TARGET_ID", message: `Invalid target identity "${String(targetKind)}" / "${String(targetId)}"` }
      };
    }
    const conn = checkElementConnected(el);
    if (!conn.ok) {
      return { ok: false, status: "failed", changed: false, uncertain: false, journalEntry: null, error: { code: conn.code, message: conn.message } };
    }
    if (action !== "set" && action !== "remove") {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_ATTR_ACTION", message: `Unsupported attribute action "${String(action)}"` }
      };
    }
    if (typeof name !== "string" || name.trim().length === 0 || FORBIDDEN_KEYS3.has(name.trim())) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_ATTR_NAME", message: `Invalid attribute name "${String(name)}"` }
      };
    }
    if (name.trim().toLowerCase() === "style") {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "DISALLOWED_ATTR_NAME", message: "Use applyStyleSetPrimitive() for inline style mutations" }
      };
    }
    if (action === "set" && typeof value !== "string") {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_ATTR_VALUE", message: `Attribute value for "${name}" must be a string` }
      };
    }
    let original;
    try {
      original = readAttrSnapshot(el, name);
    } catch (err) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "DOM_READ_ERROR", message: `Failed to read attribute "${name}": ${getErrMessage(err)}` }
      };
    }
    const desired = action === "set" ? { existed: true, value } : { existed: false, value: null };
    if (attrSnapshotsEqual(original, desired)) {
      return { ok: true, status: "noop", changed: false, uncertain: false, journalEntry: null };
    }
    const journalEntry = attachOptionalEntryId({
      kind: "visualAttr",
      operationId,
      targetKind,
      targetId,
      ref: makeWeakRef(el),
      name,
      original,
      expected: { ...original },
      uncertain: false
    }, options);
    try {
      if (action === "set") el.setAttribute(name, value);
      else el.removeAttribute(name);
      const actual = readAttrSnapshot(el, name);
      if (!attrSnapshotsEqual(actual, desired)) {
        journalEntry.expected = actual;
        journalEntry.uncertain = true;
        return {
          ok: false,
          status: "failed",
          changed: !attrSnapshotsEqual(actual, original),
          uncertain: true,
          journalEntry,
          error: {
            code: "MUTATION_VERIFICATION_FAILED",
            message: `Attribute "${name}" did not reach expected state after ${action}`
          }
        };
      }
      journalEntry.expected = actual;
      return { ok: true, status: "applied", changed: true, uncertain: false, journalEntry };
    } catch (err) {
      let partialChanged = false;
      let uncertain = false;
      let keepEntry = false;
      try {
        const actual = readAttrSnapshot(el, name);
        if (!attrSnapshotsEqual(actual, original)) {
          journalEntry.expected = actual;
          journalEntry.uncertain = true;
          partialChanged = true;
          uncertain = true;
          keepEntry = true;
        }
      } catch (_) {
        journalEntry.uncertain = true;
        uncertain = true;
        keepEntry = true;
      }
      return {
        ok: false,
        status: "failed",
        changed: partialChanged,
        uncertain,
        journalEntry: keepEntry ? journalEntry : null,
        error: {
          code: "DOM_MUTATION_ERROR",
          message: uncertain ? `${getErrMessage(err)} (attribute mutation outcome could not be verified)` : getErrMessage(err)
        }
      };
    }
  }
  function applyGlobalVarPrimitive(rootEl, name, value, options = {}) {
    const operationId = getOperationId(options);
    if (!isValidStyleElement(rootEl)) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_ROOT_ELEMENT", message: "rootElement lacks required inline style APIs" }
      };
    }
    const conn = checkElementConnected(rootEl);
    if (!conn.ok) {
      return { ok: false, status: "failed", changed: false, uncertain: false, journalEntry: null, error: { code: conn.code, message: conn.message } };
    }
    if (typeof name !== "string" || !CSS_VAR_NAME_REGEX2.test(name) || FORBIDDEN_KEYS3.has(name)) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_CSS_VARIABLE_NAME", message: `Invalid CSS variable name "${String(name)}"` }
      };
    }
    if (typeof value !== "string") {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_CSS_VARIABLE_VALUE", message: `Value for "${name}" must be a string` }
      };
    }
    if (containsImportant(value)) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_STYLE_PRIORITY", message: `Global CSS variable "${name}" must not contain !important` }
      };
    }
    let original;
    let hadStyleAttr;
    try {
      hadStyleAttr = Boolean(rootEl.hasAttribute("style"));
      original = readStylePropertySnapshot(rootEl, name);
    } catch (err) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "DOM_READ_ERROR", message: `Failed to read "${name}": ${getErrMessage(err)}` }
      };
    }
    if (original.value === value && original.priority === "") {
      return { ok: true, status: "noop", changed: false, uncertain: false, journalEntry: null };
    }
    const journalEntry = attachOptionalEntryId({
      kind: "globalVar",
      operationId,
      targetKind: "root",
      targetId: "__root__",
      ref: makeWeakRef(rootEl),
      name,
      original: { ...original, hadStyleAttr },
      applied: { ...original },
      uncertain: false
    }, options);
    try {
      rootEl.style.setProperty(name, value);
      const after = readStylePropertySnapshot(rootEl, name);
      if (stylePropertySnapshotsEqual(after, original)) {
        return { ok: true, status: "noop", changed: false, uncertain: false, journalEntry: null };
      }
      journalEntry.applied = after;
      return { ok: true, status: "applied", changed: true, uncertain: false, journalEntry };
    } catch (err) {
      let partialChanged = false;
      let uncertain = false;
      let keepEntry = false;
      try {
        const actual = readStylePropertySnapshot(rootEl, name);
        if (!stylePropertySnapshotsEqual(actual, original)) {
          journalEntry.applied = actual;
          journalEntry.uncertain = true;
          partialChanged = true;
          uncertain = true;
          keepEntry = true;
        }
      } catch (_) {
        journalEntry.uncertain = true;
        uncertain = true;
        keepEntry = true;
      }
      return {
        ok: false,
        status: "failed",
        changed: partialChanged,
        uncertain,
        journalEntry: keepEntry ? journalEntry : null,
        error: {
          code: "DOM_MUTATION_ERROR",
          message: uncertain ? `${getErrMessage(err)} (global variable mutation outcome could not be verified)` : getErrMessage(err)
        }
      };
    }
  }
  function applyColorSchemePrimitive(rootEl, requested, options = {}) {
    const operationId = getOperationId(options);
    if (!isValidStyleElement(rootEl)) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_ROOT_ELEMENT", message: "rootElement lacks required inline style APIs" }
      };
    }
    const conn = checkElementConnected(rootEl);
    if (!conn.ok) {
      return { ok: false, status: "failed", changed: false, uncertain: false, journalEntry: null, error: { code: conn.code, message: conn.message } };
    }
    if (typeof requested !== "string" || !ALLOWED_COLOR_SCHEMES2.has(requested)) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "INVALID_COLOR_SCHEME", message: `Invalid colorScheme value "${String(requested)}"` }
      };
    }
    let original;
    let hadStyleAttr;
    try {
      hadStyleAttr = Boolean(rootEl.hasAttribute("style"));
      original = readStylePropertySnapshot(rootEl, "color-scheme");
    } catch (err) {
      return {
        ok: false,
        status: "failed",
        changed: false,
        uncertain: false,
        journalEntry: null,
        error: { code: "DOM_READ_ERROR", message: `Failed to read color-scheme: ${getErrMessage(err)}` }
      };
    }
    const desired = requested === "auto" ? { existed: false, value: "", priority: "" } : { existed: true, value: requested, priority: "" };
    if (stylePropertySnapshotsEqual(original, desired)) {
      return { ok: true, status: "noop", changed: false, uncertain: false, journalEntry: null };
    }
    const journalEntry = attachOptionalEntryId({
      kind: "colorScheme",
      operationId,
      targetKind: "root",
      targetId: "__root__",
      ref: makeWeakRef(rootEl),
      name: "color-scheme",
      original: { ...original, hadStyleAttr },
      applied: { ...original },
      uncertain: false
    }, options);
    try {
      if (requested === "auto") rootEl.style.removeProperty("color-scheme");
      else rootEl.style.setProperty("color-scheme", requested);
      const after = readStylePropertySnapshot(rootEl, "color-scheme");
      if (!stylePropertySnapshotsEqual(after, desired)) {
        journalEntry.applied = after;
        journalEntry.uncertain = true;
        return {
          ok: false,
          status: "failed",
          changed: !stylePropertySnapshotsEqual(after, original),
          uncertain: true,
          journalEntry,
          error: {
            code: "MUTATION_VERIFICATION_FAILED",
            message: `color-scheme did not reach expected state "${requested}"`
          }
        };
      }
      journalEntry.applied = after;
      return { ok: true, status: "applied", changed: true, uncertain: false, journalEntry };
    } catch (err) {
      let partialChanged = false;
      let uncertain = false;
      let keepEntry = false;
      try {
        const actual = readStylePropertySnapshot(rootEl, "color-scheme");
        if (!stylePropertySnapshotsEqual(actual, original)) {
          journalEntry.applied = actual;
          journalEntry.uncertain = true;
          partialChanged = true;
          uncertain = true;
          keepEntry = true;
        }
      } catch (_) {
        journalEntry.uncertain = true;
        uncertain = true;
        keepEntry = true;
      }
      return {
        ok: false,
        status: "failed",
        changed: partialChanged,
        uncertain,
        journalEntry: keepEntry ? journalEntry : null,
        error: {
          code: "DOM_MUTATION_ERROR",
          message: uncertain ? `${getErrMessage(err)} (color-scheme mutation outcome could not be verified)` : getErrMessage(err)
        }
      };
    }
  }
  function restoreStyleBundle(el, entry) {
    let pendingShorthand = HAS_OWN7.call(entry, "pendingShorthand") ? entry.pendingShorthand ?? null : null;
    const sortedProps = [...entry.props].sort((a, b) => compareNames(a.name, b.name));
    const safeProps = [];
    const conflictProps = [];
    let hasUncertainOrUnreadable = false;
    let unreadableError = null;
    for (const item of sortedProps) {
      if (HAS_OWN7.call(item, "uncertain") && item.uncertain === true) {
        conflictProps.push(item);
        hasUncertainOrUnreadable = true;
        continue;
      }
      let current;
      try {
        current = readStylePropertySnapshot(el, item.name);
      } catch (err) {
        conflictProps.push(item);
        hasUncertainOrUnreadable = true;
        if (!unreadableError) unreadableError = err;
        continue;
      }
      if (!stylePropertySnapshotsEqual(current, item.applied)) {
        conflictProps.push(item);
      } else {
        safeProps.push(item);
      }
    }
    let pendingConflict = false;
    let pendingUnreadable = false;
    if (pendingShorthand) {
      try {
        const curPs = readStylePropertySnapshot(el, pendingShorthand.name);
        if (!stylePropertySnapshotsEqual(curPs, pendingShorthand.applied)) {
          pendingConflict = true;
        }
      } catch (err) {
        pendingUnreadable = true;
        hasUncertainOrUnreadable = true;
        if (!unreadableError) unreadableError = err;
      }
    }
    if (conflictProps.length > 0 || pendingConflict || pendingUnreadable) {
      const code = unreadableError ? "DOM_READ_ERROR" : hasUncertainOrUnreadable ? "UNCERTAIN_OUTCOME" : "UNDO_STYLE_CONFLICT";
      const message = unreadableError ? `Failed to read style bundle state during preflight: ${getErrMessage(unreadableError)}` : pendingConflict ? `Pending shorthand "${pendingShorthand.name}" was modified externally; skipping entire bundle restore` : hasUncertainOrUnreadable ? `Bundle contains uncertain declaration(s); skipping entire bundle restore` : `${conflictProps.length} declaration(s) in style bundle conflicted; skipping entire bundle restore`;
      return {
        status: "conflict",
        mutated: false,
        uncertain: hasUncertainOrUnreadable,
        residualEntry: entry,
        resolvedProps: [],
        error: { code, message }
      };
    }
    let anyMutated = false;
    let clearedPendingPs = null;
    if (pendingShorthand) {
      const psName = pendingShorthand.name;
      const priorPs = HAS_OWN7.call(pendingShorthand, "original") ? pendingShorthand.original : null;
      try {
        if (priorPs && priorPs.existed) {
          el.style.setProperty(psName, priorPs.value, priorPs.priority);
        } else {
          el.style.removeProperty(psName);
        }
        anyMutated = true;
        const afterPs = readStylePropertySnapshot(el, psName);
        const psOk = priorPs && priorPs.existed ? stylePropertySnapshotsEqual(afterPs, priorPs) : !afterPs.existed;
        if (!psOk) {
          return {
            status: "conflict",
            mutated: true,
            uncertain: true,
            residualEntry: { ...entry, uncertain: true },
            resolvedProps: [],
            error: {
              code: "RESTORE_VERIFICATION_FAILED",
              message: `Pending shorthand "${psName}" did not restore cleanly`
            }
          };
        }
        clearedPendingPs = {
          name: psName,
          hadPrior: Boolean(priorPs && priorPs.existed),
          expected: priorPs && priorPs.existed ? priorPs : { existed: false, value: "", priority: "" },
          removedApplied: pendingShorthand.applied
        };
        pendingShorthand = null;
      } catch (err) {
        return {
          status: "conflict",
          mutated: anyMutated,
          uncertain: true,
          residualEntry: { ...entry, uncertain: true },
          resolvedProps: [],
          error: { code: "DOM_RESTORE_ERROR", message: getErrMessage(err) }
        };
      }
    }
    const resolvedProps = [];
    const retainedProps = [];
    const restoredForVerify = [];
    for (const item of safeProps) {
      if (item.original.existed) continue;
      try {
        el.style.removeProperty(item.name);
        anyMutated = true;
        restoredForVerify.push(item);
      } catch (_) {
        retainedProps.push({ ...item, uncertain: true });
      }
    }
    for (const item of safeProps) {
      if (!item.original.existed) continue;
      try {
        el.style.setProperty(item.name, item.original.value, item.original.priority);
        anyMutated = true;
        restoredForVerify.push(item);
      } catch (_) {
        retainedProps.push({ ...item, uncertain: true });
      }
    }
    for (const item of restoredForVerify) {
      try {
        const after = readStylePropertySnapshot(el, item.name);
        if (stylePropertySnapshotsEqual(after, item.original)) {
          resolvedProps.push(item.name);
        } else {
          retainedProps.push({ ...item, applied: after, uncertain: true });
        }
      } catch (_) {
        retainedProps.push({ ...item, uncertain: true });
      }
    }
    let pendingDrift = false;
    if (clearedPendingPs) {
      try {
        const psAfter = readStylePropertySnapshot(el, clearedPendingPs.name);
        if (clearedPendingPs.hadPrior) {
          if (!stylePropertySnapshotsEqual(psAfter, clearedPendingPs.expected)) {
            pendingDrift = true;
          }
        } else if (psAfter.existed) {
          const restoredConcreteLonghands = retainedProps.length === 0 && restoredForVerify.some((item) => item.original.existed);
          const isPendingReappeared = stylePropertySnapshotsEqual(psAfter, clearedPendingPs.removedApplied) || containsVarCall(psAfter.value);
          if (isPendingReappeared || !restoredConcreteLonghands) {
            pendingDrift = true;
          }
        }
      } catch (_) {
        pendingDrift = true;
      }
    }
    retainedProps.sort((a, b) => compareNames(a.name, b.name));
    if (retainedProps.length === 0 && !pendingDrift) {
      cleanupEmptyStyleAttrIfAdded(el, entry.hadStyleAttr);
      return {
        status: "restored",
        mutated: anyMutated,
        uncertain: false,
        residualEntry: null,
        resolvedProps
      };
    }
    const residualEntry = retainedProps.length > 0 ? {
      ...entry,
      pendingShorthand,
      props: retainedProps,
      uncertain: true
    } : {
      ...entry,
      uncertain: true
    };
    return {
      status: "conflict",
      mutated: anyMutated,
      uncertain: true,
      residualEntry,
      resolvedProps,
      error: {
        code: "RESTORE_VERIFICATION_FAILED",
        message: pendingDrift ? `Pending shorthand "${clearedPendingPs.name}" changed during bundle restoration` : `${retainedProps.length} declaration(s) in style bundle could not be safely verified after restore`
      }
    };
  }
  function restoreVisualJournalEntry(entry) {
    const validation = validateVisualJournalEntry(entry);
    if (!validation.valid) {
      return {
        status: "failed",
        mutated: false,
        uncertain: false,
        error: { code: validation.code, message: validation.message }
      };
    }
    if (HAS_OWN7.call(entry, "uncertain") && entry.uncertain === true || HAS_OWN7.call(entry, "outcomeUnverified") && entry.outcomeUnverified === true) {
      return {
        status: "conflict",
        mutated: false,
        uncertain: true,
        error: {
          code: "UNCERTAIN_OUTCOME",
          message: `Skipping unsafe restore for "${entry.kind}" entry with uncertain mutation outcome`
        }
      };
    }
    let el;
    try {
      el = entry.ref.deref() ?? null;
    } catch (err) {
      return {
        status: "failed",
        mutated: false,
        uncertain: false,
        error: { code: "INVALID_JOURNAL_ENTRY", message: `Failed to dereference WeakRef: ${getErrMessage(err)}` }
      };
    }
    if (!el) {
      return {
        status: "failed",
        mutated: false,
        uncertain: false,
        error: { code: "TARGET_GC", message: `Target "${entry.targetId}" is no longer available in memory` }
      };
    }
    const conn = checkElementConnected(el);
    if (!conn.ok) {
      return {
        status: "failed",
        mutated: false,
        uncertain: false,
        error: { code: conn.code, message: conn.message }
      };
    }
    if (entry.kind === "visualStyleBundle") {
      if (!isValidStyleElement(el)) {
        return {
          status: "failed",
          mutated: false,
          uncertain: false,
          error: { code: "INVALID_ELEMENT", message: "Target element lacks required inline style APIs" }
        };
      }
      return restoreStyleBundle(el, entry);
    }
    if (entry.kind === "visualStyleProp" || entry.kind === "globalVar" || entry.kind === "colorScheme") {
      const propName = entry.kind === "visualStyleProp" ? entry.property : entry.name;
      if (!isValidStyleElement(el)) {
        return {
          status: "failed",
          mutated: false,
          uncertain: false,
          error: { code: "INVALID_ELEMENT", message: "Target element lacks required inline style APIs" }
        };
      }
      const conflictCode = entry.kind === "visualStyleProp" ? "UNDO_STYLE_CONFLICT" : "ROLLBACK_GLOBAL_VAR_CONFLICT";
      let mutationSucceeded2 = false;
      try {
        const current = readStylePropertySnapshot(el, propName);
        if (!stylePropertySnapshotsEqual(current, entry.applied)) {
          return {
            status: "conflict",
            mutated: false,
            uncertain: false,
            error: {
              code: conflictCode,
              message: `Style property "${propName}" was modified externally; skipping overwrite`
            }
          };
        }
        if (entry.original.existed) {
          el.style.setProperty(propName, entry.original.value, entry.original.priority);
        } else {
          el.style.removeProperty(propName);
          cleanupEmptyStyleAttrIfAdded(el, Boolean(entry.original.hadStyleAttr));
        }
        mutationSucceeded2 = true;
        const after = readStylePropertySnapshot(el, propName);
        if (!stylePropertySnapshotsEqual(after, entry.original)) {
          return {
            status: "conflict",
            mutated: true,
            uncertain: true,
            residualEntry: { ...entry, uncertain: true },
            error: {
              code: "RESTORE_VERIFICATION_FAILED",
              message: `Style property "${propName}" did not return to its original state`
            }
          };
        }
        return { status: "restored", mutated: true, uncertain: false };
      } catch (err) {
        let uncertain = mutationSucceeded2;
        let mutated = mutationSucceeded2;
        if (!mutationSucceeded2) {
          try {
            const actual = readStylePropertySnapshot(el, propName);
            if (!stylePropertySnapshotsEqual(actual, entry.applied)) {
              mutated = true;
              uncertain = true;
            }
          } catch (_) {
            uncertain = true;
          }
        }
        return {
          status: uncertain ? "conflict" : "failed",
          mutated,
          uncertain,
          ...uncertain ? { residualEntry: { ...entry, uncertain: true } } : {},
          error: { code: "DOM_RESTORE_ERROR", message: getErrMessage(err) }
        };
      }
    }
    if (entry.kind === "visualClass") {
      if (!isValidClassElement(el)) {
        return {
          status: "failed",
          mutated: false,
          uncertain: false,
          error: { code: "INVALID_ELEMENT", message: "Target element lacks classList APIs" }
        };
      }
      let mutationSucceeded2 = false;
      try {
        const currentPresent = Boolean(el.classList.contains(entry.className));
        if (currentPresent !== entry.expectedPresent) {
          return {
            status: "conflict",
            mutated: false,
            uncertain: false,
            error: {
              code: "UNDO_CLASS_CONFLICT",
              message: `Class "${entry.className}" was modified externally; skipping overwrite`
            }
          };
        }
        if (entry.originalPresent) el.classList.add(entry.className);
        else el.classList.remove(entry.className);
        mutationSucceeded2 = true;
        const afterPresent = Boolean(el.classList.contains(entry.className));
        if (afterPresent !== entry.originalPresent) {
          return {
            status: "conflict",
            mutated: true,
            uncertain: true,
            residualEntry: { ...entry, uncertain: true },
            error: {
              code: "RESTORE_VERIFICATION_FAILED",
              message: `Class "${entry.className}" did not return to its original presence`
            }
          };
        }
        if (!entry.originalPresent && entry.hadClassAttr === false) {
          const cleanup = cleanupEmptyClassAttrIfAdded(el, entry.hadClassAttr);
          if (!cleanup.ok) {
            return {
              status: "conflict",
              mutated: true,
              uncertain: true,
              residualEntry: { ...entry, expectedPresent: afterPresent, uncertain: true },
              error: cleanup.error
            };
          }
        }
        return { status: "restored", mutated: true, uncertain: false };
      } catch (err) {
        let uncertain = mutationSucceeded2;
        let mutated = mutationSucceeded2;
        if (!mutationSucceeded2) {
          try {
            if (Boolean(el.classList.contains(entry.className)) !== entry.expectedPresent) {
              mutated = true;
              uncertain = true;
            }
          } catch (_) {
            uncertain = true;
          }
        }
        return {
          status: uncertain ? "conflict" : "failed",
          mutated,
          uncertain,
          ...uncertain ? { residualEntry: { ...entry, uncertain: true } } : {},
          error: { code: "DOM_RESTORE_ERROR", message: getErrMessage(err) }
        };
      }
    }
    if (!isValidAttrElement(el)) {
      return {
        status: "failed",
        mutated: false,
        uncertain: false,
        error: { code: "INVALID_ELEMENT", message: "Target element lacks attribute APIs" }
      };
    }
    let mutationSucceeded = false;
    try {
      const current = readAttrSnapshot(el, entry.name);
      if (!attrSnapshotsEqual(current, entry.expected)) {
        return {
          status: "conflict",
          mutated: false,
          uncertain: false,
          error: {
            code: "UNDO_ATTR_CONFLICT",
            message: `Attribute "${entry.name}" was modified externally; skipping overwrite`
          }
        };
      }
      if (entry.original.existed) el.setAttribute(entry.name, entry.original.value);
      else el.removeAttribute(entry.name);
      mutationSucceeded = true;
      const after = readAttrSnapshot(el, entry.name);
      if (!attrSnapshotsEqual(after, entry.original)) {
        return {
          status: "conflict",
          mutated: true,
          uncertain: true,
          residualEntry: { ...entry, uncertain: true },
          error: {
            code: "RESTORE_VERIFICATION_FAILED",
            message: `Attribute "${entry.name}" did not return to its original state`
          }
        };
      }
      return { status: "restored", mutated: true, uncertain: false };
    } catch (err) {
      let uncertain = mutationSucceeded;
      let mutated = mutationSucceeded;
      if (!mutationSucceeded) {
        try {
          if (!attrSnapshotsEqual(readAttrSnapshot(el, entry.name), entry.expected)) {
            mutated = true;
            uncertain = true;
          }
        } catch (_) {
          uncertain = true;
        }
      }
      return {
        status: uncertain ? "conflict" : "failed",
        mutated,
        uncertain,
        ...uncertain ? { residualEntry: { ...entry, uncertain: true } } : {},
        error: { code: "DOM_RESTORE_ERROR", message: getErrMessage(err) }
      };
    }
  }

  // Architecture/structural-engine.js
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
  var VALID_SAFETY_ACTIONS = /* @__PURE__ */ new Set(["skip", "keep"]);
  var VALID_SAFETY_PROTECTS = /* @__PURE__ */ new Set(["frame", "editable", "sensitive"]);
  var HAS_OWN8 = Object.prototype.hasOwnProperty;
  var NATIVE_NODE_CTOR = typeof Node === "function" ? Node : null;
  var NATIVE_GET_ROOT_NODE = NATIVE_NODE_CTOR && typeof NATIVE_NODE_CTOR.prototype?.getRootNode === "function" ? NATIVE_NODE_CTOR.prototype.getRootNode : null;
  var NATIVE_OWNER_DOC_GETTER = NATIVE_NODE_CTOR ? Object.getOwnPropertyDescriptor(NATIVE_NODE_CTOR.prototype, "ownerDocument")?.get ?? null : null;
  function isStrictPlainObject7(value) {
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
    if (!isStrictPlainObject7(decision)) return false;
    if (!HAS_OWN8.call(decision, "action") || !VALID_SAFETY_ACTIONS.has(decision.action)) return false;
    if (!HAS_OWN8.call(decision, "descend") || typeof decision.descend !== "boolean") return false;
    if (!HAS_OWN8.call(decision, "protect")) return false;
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
      if (!isStrictPlainObject7(context)) {
        return { ok: false, code: "INVALID_CONTEXT", message: "Execution context must be a plain object" };
      }
      const { registry, expectedEpoch, expectedHost, rootElement, ownedContainers } = context;
      const explicitDoc = HAS_OWN8.call(context, "document") ? context.document : void 0;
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
    if (!isStrictPlainObject7(globalConfig)) {
      return { ok: false, code: "INVALID_GLOBAL_CONFIG", message: "Validated globalConfig snapshot must be a plain object" };
    }
    if (HAS_OWN8.call(globalConfig, "colorScheme") && globalConfig.colorScheme !== void 0 && (typeof globalConfig.colorScheme !== "string" || !ALLOWED_COLOR_SCHEMES.has(globalConfig.colorScheme))) {
      return { ok: false, code: "INVALID_GLOBAL_CONFIG", message: "Validated globalConfig.colorScheme is invalid" };
    }
    if (!HAS_OWN8.call(globalConfig, "cssVariables") || globalConfig.cssVariables === void 0) {
      return { ok: true, vars: {} };
    }
    const vars = globalConfig.cssVariables;
    if (!isStrictPlainObject7(vars)) {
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

  // Architecture/mixed-engine.js
  var MIXED_UNDO_SCHEMA_VERSION = 3;
  var SUPPORTED_MIXED_OPS_V3 = Object.freeze([
    V2_OPERATION_TYPES.CREATE_CONTAINER,
    V2_OPERATION_TYPES.GROUP,
    V2_OPERATION_TYPES.STYLE,
    V2_OPERATION_TYPES.ADD_CLASS,
    V2_OPERATION_TYPES.REMOVE_CLASS,
    V2_OPERATION_TYPES.SET_ATTR,
    V2_OPERATION_TYPES.REMOVE_ATTR
  ]);
  var SUPPORTED_MIXED_OP_SET = new Set(SUPPORTED_MIXED_OPS_V3);
  var V2_CONTAINER_ALLOWED_ATTR_SET3 = new Set(V2_CONTAINER_ALLOWED_ATTRS);
  var DEFERRED_SHORTHAND_KEBAB_SET2 = new Set(DEFERRED_SHORTHAND_PROPERTIES.map(camelToKebab));
  var IMPORTANT_PATTERN = /!\s*important\b/i;
  var VALID_SAFETY_ACTIONS2 = /* @__PURE__ */ new Set(["skip", "keep"]);
  var VALID_SAFETY_PROTECTS2 = /* @__PURE__ */ new Set(["frame", "editable", "sensitive"]);
  var HAS_OWN9 = Object.prototype.hasOwnProperty;
  var STRUCTURAL_JOURNAL_KINDS = /* @__PURE__ */ new Set(["createContainer", "move"]);
  var VISUAL_JOURNAL_KINDS = /* @__PURE__ */ new Set([
    "visualStyleProp",
    "visualStyleBundle",
    "visualClass",
    "visualAttr",
    "globalVar",
    "colorScheme"
  ]);
  var A11Y_ATTRS_TO_READ = Object.freeze([
    "aria-hidden",
    "aria-disabled",
    "aria-label",
    "aria-labelledby",
    "role",
    "tabindex"
  ]);
  var SEMANTIC_STRIPPING_ROLES = /* @__PURE__ */ new Set(["presentation", "none"]);
  function isStrictPlainObject8(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function getErrMessage3(err) {
    return err instanceof Error ? err.message : String(err);
  }
  function compareStrings(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  function containsImportant2(value) {
    return typeof value === "string" && IMPORTANT_PATTERN.test(decodeCssEscapes(value));
  }
  function isValidSafetyDecision2(decision) {
    if (!isStrictPlainObject8(decision)) return false;
    if (!HAS_OWN9.call(decision, "action") || !VALID_SAFETY_ACTIONS2.has(decision.action)) return false;
    if (!HAS_OWN9.call(decision, "descend") || typeof decision.descend !== "boolean") return false;
    if (!HAS_OWN9.call(decision, "protect")) return false;
    if (decision.protect !== null && !VALID_SAFETY_PROTECTS2.has(decision.protect)) return false;
    return true;
  }
  function isMixedEntryMovable(entry) {
    if (!entry || typeof entry !== "object") return false;
    if (STRUCTURAL_JOURNAL_KINDS.has(entry.kind)) {
      return STRUCTURAL_TRANSACTION_ADAPTER.isEntryMovable(entry);
    }
    if (VISUAL_JOURNAL_KINDS.has(entry.kind)) {
      return entry.uncertain !== true && entry.outcomeUnverified !== true && entry.lastObservation?.state !== "unreachable_gc";
    }
    return false;
  }
  function isMixedEntryObservable(entry) {
    if (!entry || typeof entry !== "object") return false;
    if (STRUCTURAL_JOURNAL_KINDS.has(entry.kind)) {
      return STRUCTURAL_TRANSACTION_ADAPTER.isEntryObservable(entry);
    }
    if (VISUAL_JOURNAL_KINDS.has(entry.kind)) {
      return entry.uncertain !== true && entry.outcomeUnverified !== true && entry.lastObservation?.state !== "unreachable_gc";
    }
    return false;
  }
  function makeResolvedSummaryEntry(entry, finalStatus, mutated) {
    const out = {
      entryId: typeof entry?.entryId === "string" ? entry.entryId : "",
      seq: Number.isInteger(entry?.seq) ? entry.seq : 0,
      kind: typeof entry?.kind === "string" ? entry.kind : "",
      operationId: typeof entry?.operationId === "string" ? entry.operationId : "",
      finalStatus,
      mutated: Boolean(mutated)
    };
    if (typeof entry?.containerId === "string" && entry.containerId.length > 0) {
      out.containerId = entry.containerId;
    }
    if (typeof entry?.targetId === "string" && entry.targetId.length > 0) {
      out.targetId = entry.targetId;
    }
    return out;
  }
  function preflightFailure(code, message, details = void 0, epoch = null, diagnostics = []) {
    const error = details !== void 0 ? { code, message, details } : { code, message };
    return {
      schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
      success: false,
      phase: "preflight",
      status: "failed",
      epoch,
      createdCount: 0,
      movedCount: 0,
      visualCount: 0,
      globalCount: 0,
      failedCount: 0,
      skippedCount: 0,
      createdContainerIds: [],
      executedOperationIds: [],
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
  function parseOpacity(raw) {
    if (typeof raw !== "string" || raw.trim() === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  function parseComputedColor(value) {
    if (typeof value !== "string") return null;
    const s = value.trim().toLowerCase();
    if (!s) return null;
    if (s === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
    const rgbMatch = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
    if (rgbMatch) {
      return {
        r: Number(rgbMatch[1]),
        g: Number(rgbMatch[2]),
        b: Number(rgbMatch[3]),
        a: rgbMatch[4] !== void 0 ? Number(rgbMatch[4]) : 1
      };
    }
    const hexMatch = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
    if (hexMatch) {
      const h = hexMatch[1];
      if (h.length === 3) {
        return {
          r: parseInt(h[0] + h[0], 16),
          g: parseInt(h[1] + h[1], 16),
          b: parseInt(h[2] + h[2], 16),
          a: 1
        };
      }
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: 1
      };
    }
    return null;
  }
  function colorsEqual2(aStr, bStr) {
    const a = parseComputedColor(aStr);
    const b = parseComputedColor(bStr);
    if (!a || !b || a.a === 0 || b.a === 0) return false;
    return Math.abs(a.r - b.r) < 1 && Math.abs(a.g - b.g) < 1 && Math.abs(a.b - b.b) < 1 && Math.abs(a.a - b.a) < 0.05;
  }
  function resolveGetComputedStyleFn(context, el) {
    if (isStrictPlainObject8(context) && typeof context.getComputedStyle === "function") {
      return context.getComputedStyle;
    }
    const view = el?.ownerDocument?.defaultView ?? globalThis;
    return typeof view?.getComputedStyle === "function" ? view.getComputedStyle.bind(view) : null;
  }
  function readComputedProp(cs, camel, kebab) {
    if (typeof cs.getPropertyValue === "function") {
      const v = cs.getPropertyValue(kebab);
      if (typeof v === "string" && v.length > 0) return v;
    }
    return typeof cs[camel] === "string" ? cs[camel] : "";
  }
  function capturePreservationSnapshot(el, targetId, scope, context, doc) {
    const snap = {
      targetId,
      scope,
      connected: false,
      hasComputedStyle: false,
      computed: null,
      hasRect: false,
      rect: null,
      attrs: null,
      flags: null
    };
    if (!el) return snap;
    try {
      snap.connected = el.isConnected !== false;
    } catch (_) {
      snap.connected = false;
      return snap;
    }
    if (!snap.connected) return snap;
    if (typeof el.hasAttribute === "function" && typeof el.getAttribute === "function") {
      try {
        const attrs = {};
        for (const name of A11Y_ATTRS_TO_READ) {
          if (el.hasAttribute(name)) {
            const val = el.getAttribute(name);
            if (typeof val === "string") attrs[name] = val;
          }
        }
        snap.attrs = attrs;
      } catch (_) {
        snap.attrs = null;
      }
    }
    const getCS = resolveGetComputedStyleFn(context, el);
    if (getCS) {
      try {
        const cs = getCS(el);
        if (cs && typeof cs === "object") {
          snap.hasComputedStyle = true;
          snap.computed = {
            display: readComputedProp(cs, "display", "display"),
            visibility: readComputedProp(cs, "visibility", "visibility"),
            opacity: readComputedProp(cs, "opacity", "opacity"),
            color: readComputedProp(cs, "color", "color"),
            backgroundColor: readComputedProp(cs, "backgroundColor", "background-color"),
            position: readComputedProp(cs, "position", "position"),
            zIndex: readComputedProp(cs, "zIndex", "z-index")
          };
        }
      } catch (_) {
        snap.hasComputedStyle = false;
        snap.computed = null;
      }
    }
    if (typeof el.getBoundingClientRect === "function") {
      try {
        const r2 = el.getBoundingClientRect();
        if (r2 && Number.isFinite(r2.left) && Number.isFinite(r2.top) && Number.isFinite(r2.right) && Number.isFinite(r2.bottom) && Number.isFinite(r2.width) && Number.isFinite(r2.height)) {
          snap.hasRect = true;
          snap.rect = {
            left: r2.left,
            top: r2.top,
            right: r2.right,
            bottom: r2.bottom,
            width: r2.width,
            height: r2.height
          };
        }
      } catch (_) {
        snap.hasRect = false;
        snap.rect = null;
      }
    }
    const view = doc?.defaultView ?? globalThis;
    const vw = Number.isFinite(context?.viewport?.width) ? context.viewport.width : Number.isFinite(view?.innerWidth) ? view.innerWidth : null;
    const vh = Number.isFinite(context?.viewport?.height) ? context.viewport.height : Number.isFinite(view?.innerHeight) ? view.innerHeight : null;
    const c = snap.computed;
    const opacity = c ? parseOpacity(c.opacity) : null;
    const r = snap.rect;
    const roleVal = snap.attrs?.role ? snap.attrs.role.trim().toLowerCase() : "";
    const tabVal = snap.attrs?.tabindex !== void 0 ? Number(snap.attrs.tabindex) : NaN;
    const zVal = c && c.zIndex !== "" && c.zIndex !== "auto" ? Number(c.zIndex) : NaN;
    snap.flags = {
      hiddenDisplay: Boolean(c && c.display.trim().toLowerCase() === "none"),
      hiddenVisibility: Boolean(c && ["hidden", "collapse"].includes(c.visibility.trim().toLowerCase())),
      zeroOpacity: opacity !== null && opacity === 0,
      sameColor: Boolean(c && colorsEqual2(c.color, c.backgroundColor)),
      meaningfulBox: Boolean(r && r.width >= 20 && r.height >= 12),
      collapsed: Boolean(r && (r.width === 0 || r.height === 0)),
      offscreen: Boolean(
        r && vw !== null && vh !== null && (r.right < -50 || r.bottom < -50 || r.left > vw + 50 || r.top > vh + 50)
      ),
      overlayObstructing: Boolean(
        r && c && ["fixed", "absolute"].includes(c.position.trim().toLowerCase()) && Number.isFinite(zVal) && zVal >= 100 && vw !== null && vh !== null && r.width >= vw * 0.5 && r.height >= vh * 0.5
      ),
      ariaHidden: Boolean(snap.attrs && String(snap.attrs["aria-hidden"]).trim().toLowerCase() === "true"),
      ariaDisabled: Boolean(snap.attrs && String(snap.attrs["aria-disabled"]).trim().toLowerCase() === "true"),
      presentationRole: SEMANTIC_STRIPPING_ROLES.has(roleVal),
      negativeTabindex: Number.isFinite(tabVal) && tabVal < 0
    };
    return snap;
  }
  function compareBaselineSnapshot(before, after) {
    const findings = [];
    const targetId = before.targetId;
    const scope = before.scope;
    const push = (severity, code, message, beforeVal, afterVal) => {
      findings.push({ targetId, scope, severity, code, message, before: beforeVal, after: afterVal });
    };
    if (!before.connected) {
      push("unverifiable", "RUNTIME_BASELINE_DISCONNECTED", `Target "${targetId}" was disconnected during baseline capture`, { connected: false }, { connected: after?.connected ?? false });
      return findings;
    }
    if (!after || !after.connected) {
      push("unverifiable", "RUNTIME_TARGET_DISCONNECTED", `Target "${targetId}" became disconnected before runtime verification`, { connected: true }, { connected: false });
      return findings;
    }
    if (!before.hasComputedStyle || !after.hasComputedStyle) {
      push("unverifiable", "RUNTIME_COMPUTED_STYLE_UNAVAILABLE", `Computed style unavailable for target "${targetId}"`, { hasComputedStyle: before.hasComputedStyle }, { hasComputedStyle: after.hasComputedStyle });
    } else {
      const bf = before.flags;
      const af = after.flags;
      if (!bf.hiddenDisplay && af.hiddenDisplay) {
        push("confirmed", "RUNTIME_DISPLAY_NONE", `Target "${targetId}" became display: none`, { display: before.computed.display }, { display: after.computed.display });
      }
      if (!bf.hiddenVisibility && af.hiddenVisibility) {
        push("confirmed", "RUNTIME_VISIBILITY_HIDDEN", `Target "${targetId}" became visibility: ${after.computed.visibility}`, { visibility: before.computed.visibility }, { visibility: after.computed.visibility });
      }
      if (!bf.zeroOpacity && af.zeroOpacity) {
        push("confirmed", "RUNTIME_OPACITY_ZERO", `Target "${targetId}" opacity collapsed to 0`, { opacity: before.computed.opacity }, { opacity: after.computed.opacity });
      }
      if (!bf.sameColor && af.sameColor) {
        push("confirmed", "RUNTIME_SAME_COLOR_CONCEALMENT", `Target "${targetId}" color matches backgroundColor`, { color: before.computed.color, backgroundColor: before.computed.backgroundColor }, { color: after.computed.color, backgroundColor: after.computed.backgroundColor });
      }
    }
    if (!before.hasRect || !after.hasRect) {
      push(
        "unverifiable",
        "RUNTIME_RECT_UNAVAILABLE",
        `Bounding rectangle was unavailable for target "${targetId}"; geometry regression checks could not run`,
        { hasRect: before.hasRect },
        { hasRect: after.hasRect }
      );
    } else {
      const bf = before.flags;
      const af = after.flags;
      if (bf.meaningfulBox && af.collapsed && !af.hiddenDisplay) {
        push("confirmed", "RUNTIME_BOX_COLLAPSED", `Target "${targetId}" collapsed to zero size`, before.rect, after.rect);
      }
      if (bf.meaningfulBox && !bf.offscreen && af.offscreen && !af.hiddenDisplay) {
        push("confirmed", "RUNTIME_OFFSCREEN_DISPLACEMENT", `Target "${targetId}" moved off-screen`, before.rect, after.rect);
      }
      if (!bf.overlayObstructing && af.overlayObstructing) {
        push("suspicious", "RUNTIME_INTERACTION_OBSTRUCTION", `Target "${targetId}" became a large high-z-index overlay`, { zIndex: before.computed?.zIndex ?? null }, { zIndex: after.computed?.zIndex ?? null });
      }
    }
    if (scope === "target" && before.attrs && after.attrs) {
      const bf = before.flags;
      const af = after.flags;
      if (!bf.ariaHidden && af.ariaHidden) {
        push("confirmed", "RUNTIME_A11Y_DEGRADATION", `Target "${targetId}" newly gained aria-hidden="true"`, { "aria-hidden": before.attrs["aria-hidden"] ?? null }, { "aria-hidden": after.attrs["aria-hidden"] ?? null });
      }
      if (!bf.presentationRole && af.presentationRole) {
        push("confirmed", "RUNTIME_A11Y_DEGRADATION", `Target "${targetId}" newly gained role="${after.attrs.role}"`, { role: before.attrs.role ?? null }, { role: after.attrs.role ?? null });
      }
      if (!bf.ariaDisabled && af.ariaDisabled) {
        push("confirmed", "RUNTIME_A11Y_DEGRADATION", `Target "${targetId}" newly gained aria-disabled="true"`, { "aria-disabled": before.attrs["aria-disabled"] ?? null }, { "aria-disabled": after.attrs["aria-disabled"] ?? null });
      }
      if (!bf.negativeTabindex && af.negativeTabindex) {
        push("suspicious", "RUNTIME_NEGATIVE_TABINDEX", `Target "${targetId}" newly gained negative tabindex`, { tabindex: before.attrs.tabindex ?? null }, { tabindex: after.attrs.tabindex ?? null });
      }
    }
    return findings;
  }
  function verifyCreatedContainerLive(containerId, after) {
    const findings = [];
    const push = (severity, code, message, afterVal) => {
      findings.push({ targetId: containerId, scope: "container", severity, code, message, before: null, after: afterVal });
    };
    if (!after || !after.connected) {
      push("unverifiable", "RUNTIME_TARGET_DISCONNECTED", `Container "${containerId}" is disconnected during verification`, { connected: false });
      return findings;
    }
    if (!after.hasComputedStyle) {
      push("unverifiable", "RUNTIME_COMPUTED_STYLE_UNAVAILABLE", `Computed style unavailable for new container "${containerId}"`, { hasComputedStyle: false });
    } else {
      if (after.flags.hiddenDisplay) {
        push("confirmed", "RUNTIME_CONTAINER_HIDDEN", `New container "${containerId}" has display: none`, { display: after.computed.display });
      }
      if (after.flags.hiddenVisibility) {
        push("confirmed", "RUNTIME_CONTAINER_HIDDEN", `New container "${containerId}" has visibility: ${after.computed.visibility}`, { visibility: after.computed.visibility });
      }
      if (after.flags.zeroOpacity) {
        push("confirmed", "RUNTIME_CONTAINER_HIDDEN", `New container "${containerId}" has opacity: 0`, { opacity: after.computed.opacity });
      }
      if (after.flags.sameColor) {
        push("confirmed", "RUNTIME_SAME_COLOR_CONCEALMENT", `New container "${containerId}" color matches backgroundColor`, { color: after.computed.color, backgroundColor: after.computed.backgroundColor });
      }
    }
    if (after.attrs) {
      if (after.flags.ariaHidden) {
        push("confirmed", "RUNTIME_A11Y_DEGRADATION", `New container "${containerId}" has aria-hidden="true"`, { "aria-hidden": after.attrs["aria-hidden"] });
      }
      if (after.flags.presentationRole) {
        push("confirmed", "RUNTIME_A11Y_DEGRADATION", `New container "${containerId}" has semantic-stripping role="${after.attrs.role}"`, { role: after.attrs.role });
      }
    }
    return findings;
  }
  function unwindMixedJournalReverse(journal, ownedContainers, mode = "undo", explicitDoc = null) {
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
      if (!entry || !STRUCTURAL_JOURNAL_KINDS.has(entry.kind) && !VISUAL_JOURNAL_KINDS.has(entry.kind)) {
        failedCount++;
        retainedEntries.push(entry);
        results.push({
          entryId: typeof entry?.entryId === "string" ? entry.entryId : "",
          seq: Number.isInteger(entry?.seq) ? entry.seq : 0,
          operationId: typeof entry?.operationId === "string" ? entry.operationId : "",
          kind: typeof entry?.kind === "string" ? entry.kind : "unknown",
          status: "failed",
          verified: false,
          mutated: false,
          error: { code: "UNSUPPORTED_JOURNAL_ENTRY", message: `Unsupported composite journal kind "${String(entry?.kind)}"` }
        });
        continue;
      }
      if (entry.kind === "createContainer") {
        const res = STRUCTURAL_TRANSACTION_ADAPTER.rollbackCreateContainerEntry(
          entry,
          ownedContainers,
          mode,
          removedNextMap
        );
        const { _removedEl, _removedNext, ...publicRes } = res;
        results.push({ ...publicRes, entryId: entry.entryId, seq: entry.seq });
        if (publicRes.status === "rolled-back" || publicRes.status === "restored") {
          restoredCount++;
          if (_removedEl) removedNextMap.set(_removedEl, _removedNext ?? null);
          if (entry.containerId) removedContainerIds.add(entry.containerId);
          newlyResolved.push(makeResolvedSummaryEntry(entry, "removed", true));
        } else if (publicRes.status === "conflict") {
          conflictCount++;
          retainedEntries.push({
            ...entry,
            ...publicRes.outcomeUnverified ? { uncertain: true, outcomeUnverified: true } : {},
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
      if (entry.kind === "move") {
        const moveRes = STRUCTURAL_TRANSACTION_ADAPTER.rollbackMoveEntry(entry, ownedContainers, mode, {
          removedNextMap,
          groupEntries: groupEntriesById.get(entry.groupId) ?? null,
          explicitDoc
        });
        const { _observedState, _observedCode, _observedAt, _markUncertain, ...publicMoveRes } = moveRes;
        results.push({ ...publicMoveRes, entryId: entry.entryId, seq: entry.seq });
        if (publicMoveRes.status === "rolled-back" || publicMoveRes.status === "restored") {
          if (publicMoveRes.classification === "already_restored") {
            alreadyRestoredCount++;
            newlyResolved.push(makeResolvedSummaryEntry(entry, "already_restored", Boolean(publicMoveRes.mutated)));
          } else {
            restoredCount++;
            newlyResolved.push(makeResolvedSummaryEntry(entry, "restored", Boolean(publicMoveRes.mutated)));
          }
        } else {
          if (publicMoveRes.status === "conflict") conflictCount++;
          else failedCount++;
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
        continue;
      }
      const visRes = restoreVisualJournalEntry(entry);
      const outRes = {
        entryId: entry.entryId,
        seq: entry.seq,
        operationId: entry.operationId ?? "",
        targetId: entry.targetId ?? "",
        targetKind: entry.targetKind ?? "",
        kind: entry.kind,
        status: visRes.status === "restored" && mode === "rollback" ? "rolled-back" : visRes.status,
        verified: visRes.status === "restored",
        mutated: Boolean(visRes.mutated),
        ...visRes.uncertain ? { uncertain: true } : {},
        ...visRes.error ? { error: visRes.error } : {}
      };
      results.push(outRes);
      if (visRes.status === "restored") {
        restoredCount++;
        newlyResolved.push(makeResolvedSummaryEntry(entry, "restored", Boolean(visRes.mutated)));
      } else {
        if (visRes.status === "conflict") conflictCount++;
        else failedCount++;
        const residualBase = visRes.residualEntry ? visRes.residualEntry : entry;
        const markUncertain = Boolean(visRes.uncertain || residualBase.uncertain === true || entry.uncertain === true);
        const isGc = visRes.error?.code === "TARGET_GC";
        retainedEntries.push({
          ...residualBase,
          entryId: entry.entryId,
          seq: entry.seq,
          ...markUncertain ? { uncertain: true, outcomeUnverified: true } : {},
          lastObservation: {
            state: isGc ? "unreachable_gc" : markUncertain ? "unverifiable" : visRes.status,
            code: visRes.error?.code ?? visRes.status.toUpperCase(),
            observedAt: Date.now()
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
    const movable = retainedEntries.some(isMixedEntryMovable);
    const retryable = movable || retainedEntries.some(isMixedEntryObservable);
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
  function checkSiteTargetSafe(el, targetId, doc) {
    const rootCheck = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(el, doc, `Target "${targetId}"`);
    if (!rootCheck.ok) {
      return { ok: false, code: rootCheck.code, message: rootCheck.message };
    }
    let safety;
    try {
      safety = classifyElement(el);
    } catch (err) {
      return {
        ok: false,
        code: "PROTECTION_CHECK_ERROR",
        message: `safety.js classifyElement() threw on "${targetId}": ${getErrMessage3(err)}`
      };
    }
    if (!isValidSafetyDecision2(safety)) {
      return {
        ok: false,
        code: "PROTECTION_CHECK_ERROR",
        message: `Malformed safety decision on "${targetId}"`
      };
    }
    if (safety.action === "skip" || safety.protect !== null) {
      return {
        ok: false,
        code: "PROTECTED_TARGET",
        message: `Target "${targetId}" is protected or skipped (${safety.protect ?? "skip"})`
      };
    }
    return { ok: true };
  }
  function validateStaticStyleMap(styleMap, label) {
    if (!isStrictPlainObject8(styleMap)) {
      return { ok: false, code: "INVALID_STYLE_MAP", message: `${label} style must be a plain object` };
    }
    const entries = Object.entries(styleMap);
    if (entries.length === 0) {
      return { ok: false, code: "EMPTY_STYLE_MAP", message: `${label} style must contain at least one property` };
    }
    for (const [prop, value] of entries) {
      if (!ALLOWED_STYLE_PROPERTIES.has(prop)) {
        return { ok: false, code: "DISALLOWED_CSS_PROPERTY", message: `CSS property "${prop}" is not allowed on ${label}` };
      }
      const cssCheck = validateCssValue(prop, value);
      if (!cssCheck.valid) {
        return { ok: false, code: "INVALID_CSS_VALUE", message: `Invalid CSS value for "${prop}": ${cssCheck.warning}` };
      }
      if (containsImportant2(value)) {
        return { ok: false, code: "IMPORTANT_NOT_ALLOWED", message: `!important is not allowed on ${label} property "${prop}"` };
      }
      if (DEFERRED_SHORTHAND_KEBAB_SET2.has(camelToKebab(prop))) {
        return {
          ok: false,
          code: "DEFERRED_STYLE_SHORTHAND",
          message: `Shorthand property "${prop}" is deferred in mixed-mode execution; use explicit longhands`
        };
      }
    }
    return { ok: true };
  }
  function applyMixedPlan(plan, blueprint, context) {
    const ctx = STRUCTURAL_TRANSACTION_ADAPTER.validateContext(context);
    if (!ctx.ok) {
      return preflightFailure(ctx.code, ctx.message, void 0, ctx.epoch ?? null);
    }
    const { registry, expectedEpoch, expectedHost, rootElement, ownedContainers, doc } = ctx;
    let bpEpoch;
    let bpHost;
    try {
      bpEpoch = blueprint?.meta?.epoch;
      bpHost = blueprint?.meta?.host;
    } catch (err) {
      return preflightFailure("INVALID_BLUEPRINT", `Failed to read blueprint metadata: ${getErrMessage3(err)}`, void 0, expectedEpoch);
    }
    if (!Number.isInteger(bpEpoch)) {
      return preflightFailure("MISSING_BLUEPRINT_EPOCH", "blueprint.meta.epoch must be an integer matching expectedEpoch", { expectedEpoch, blueprintEpoch: bpEpoch ?? null }, expectedEpoch);
    }
    if (bpEpoch !== expectedEpoch) {
      return preflightFailure("STALE_INSPECTION", `Blueprint epoch mismatch (expected ${expectedEpoch}, blueprint ${bpEpoch})`, { expectedEpoch, blueprintEpoch: bpEpoch }, expectedEpoch);
    }
    if (expectedHost !== void 0 && (typeof bpHost !== "string" || bpHost.length === 0 || bpHost !== expectedHost)) {
      return preflightFailure("HOST_MISMATCH", `Hostname mismatch (expected "${expectedHost}", blueprint "${String(bpHost ?? "")}")`, { expectedHost, blueprintHost: bpHost ?? null }, expectedEpoch);
    }
    const snap = validateAndSnapshotPlanV2(plan);
    if (!snap.valid || !snap.snapshot) {
      const snapDiagnostics = snap.errorDetails.map((d) => ({
        level: "error",
        code: d.code,
        message: d.message,
        ...d.operationId ? { operationId: d.operationId } : {}
      }));
      return preflightFailure(
        "STRUCTURAL_VALIDATION_FAILED",
        `Mixed plan validation failed with ${snap.errorDetails.length} error(s)`,
        { errorCodes: snap.errorDetails.map((e) => e.code) },
        expectedEpoch,
        snapDiagnostics
      );
    }
    const safePlan = snap.snapshot;
    const limitCheck = validateV3MixedLimits(safePlan);
    if (!limitCheck.valid) {
      return preflightFailure(
        limitCheck.errors[0].code,
        limitCheck.errors[0].message,
        { errorCodes: limitCheck.errors.map((e) => e.code), planBytes: limitCheck.bytes },
        expectedEpoch,
        limitCheck.errors
      );
    }
    const vt = validateVirtualTree(safePlan, blueprint);
    const diagnostics = [
      ...vt.errors.map((e) => ({ ...e, level: "error" })),
      ...vt.warnings.map((w) => ({ ...w, level: "warning" }))
    ];
    if (!vt.valid) {
      return preflightFailure(
        "STRUCTURAL_VALIDATION_FAILED",
        `Mixed plan validation failed with ${vt.errors.length} error(s)`,
        { errorCodes: vt.errors.map((e) => e.code) },
        expectedEpoch,
        diagnostics
      );
    }
    const orderedOps = Array.isArray(vt.orderedOperations) ? vt.orderedOperations : [];
    let containerOpCount = 0;
    for (const op of orderedOps) {
      if (!SUPPORTED_MIXED_OP_SET.has(op.op)) {
        return preflightFailure(
          "UNSUPPORTED_MIXED_OPERATION",
          `Operation "${op.operationId}" uses unsupported op "${String(op.op)}"`,
          { operationId: op.operationId, op: op.op },
          expectedEpoch,
          diagnostics
        );
      }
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
    const globalCheck = STRUCTURAL_TRANSACTION_ADAPTER.readGlobalCssVarsFromSnapshot(vt.globalConfig);
    if (!globalCheck.ok) {
      return preflightFailure(globalCheck.code, globalCheck.message, void 0, expectedEpoch, diagnostics);
    }
    const globalCssVars = globalCheck.vars;
    const globalColorScheme = isStrictPlainObject8(vt.globalConfig) && HAS_OWN9.call(vt.globalConfig, "colorScheme") && vt.globalConfig.colorScheme !== void 0 ? vt.globalConfig.colorScheme : null;
    const hasGlobalMutations = globalColorScheme !== null || Object.keys(globalCssVars).length > 0;
    if (hasGlobalMutations && !rootElement) {
      return preflightFailure("MISSING_ROOT_ELEMENT", "A valid rootElement is required for global theme mutations", void 0, expectedEpoch, diagnostics);
    }
    const getTargetMeta = typeof registry.getMeta === "function" ? (id) => registry.getMeta(id) : void 0;
    const policyOpts = { checkDeferredGlobalVars: false, resolveComposite: true };
    if (getTargetMeta) policyOpts.getTargetMeta = getTargetMeta;
    if (HAS_OWN9.call(context, "existingAttrsById") && isStrictPlainObject8(context.existingAttrsById)) {
      policyOpts.existingAttrsById = context.existingAttrsById;
    }
    const policy = validateMixedPlanPolicy(safePlan, blueprint, vt, policyOpts);
    for (const d of policy.diagnostics) {
      if (d.code === "GLOBAL_THEME_DEFERRED") continue;
      diagnostics.push(d);
    }
    if (!policy.valid) {
      return preflightFailure(
        "PRESERVATION_POLICY_VIOLATION",
        `Mixed-plan preservation policy failed with ${policy.errors.length} error(s)`,
        { errorCodes: policy.errors.map((e) => e.code) },
        expectedEpoch,
        diagnostics
      );
    }
    const declaredContainers = /* @__PURE__ */ new Map();
    const preResolvedSiteAnchors = /* @__PURE__ */ new Map();
    const preResolvedGroups = /* @__PURE__ */ new Map();
    const preResolvedSiteTargets = /* @__PURE__ */ new Map();
    const touchedSiteTargetIds = /* @__PURE__ */ new Set();
    const runtimeContainers = /* @__PURE__ */ new Map();
    const resolveCtx = { registry, runtimeContainers };
    const resolveAndCheckSiteTarget = (tid, opId) => {
      if (preResolvedSiteTargets.has(tid)) {
        return { ok: true, el: preResolvedSiteTargets.get(tid) };
      }
      const r = STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget(tid, resolveCtx);
      if (!r.ok) {
        return { ok: false, code: r.error.code, message: r.error.message, opId, tid };
      }
      const safe = checkSiteTargetSafe(r.el, tid, doc);
      if (!safe.ok) {
        return { ok: false, code: safe.code, message: safe.message, opId, tid };
      }
      preResolvedSiteTargets.set(tid, r.el);
      return { ok: true, el: r.el };
    };
    for (const op of orderedOps) {
      if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER || op.op === V2_OPERATION_TYPES.GROUP) {
        if (op.placement !== "before") {
          return preflightFailure("UNSUPPORTED_PLACEMENT", `Operation "${op.operationId}" uses unsupported placement "${String(op.placement)}"`, { operationId: op.operationId }, expectedEpoch, diagnostics);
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
            if (!V2_CONTAINER_ALLOWED_ATTR_SET3.has(k) || typeof v !== "string") {
              return preflightFailure("DISALLOWED_CONTAINER_ATTR", `Container attribute "${k}" is not allowed`, { operationId: op.operationId, attribute: k }, expectedEpoch, diagnostics);
            }
            if (k === "role") {
              const roleCheck = validateContainerRole(v);
              if (!roleCheck.valid) {
                return preflightFailure("DISALLOWED_CONTAINER_ROLE", roleCheck.error, { operationId: op.operationId }, expectedEpoch, diagnostics);
              }
              if (op.role !== void 0 && op.role !== v) {
                return preflightFailure("CONFLICTING_CONTAINER_ROLE", `Conflicting role declarations on "${op.containerId}"`, { operationId: op.operationId }, expectedEpoch, diagnostics);
              }
            }
          }
        }
        if (op.style !== void 0) {
          const styleCheck = validateStaticStyleMap(op.style, `container "${op.containerId}"`);
          if (!styleCheck.ok) {
            return preflightFailure(styleCheck.code, styleCheck.message, { operationId: op.operationId, containerId: op.containerId }, expectedEpoch, diagnostics);
          }
        }
        if (op.op === V2_OPERATION_TYPES.GROUP) {
          const lowered = vt.loweredGroups instanceof Map ? vt.loweredGroups.get(op.operationId) : null;
          if (!Array.isArray(lowered) || lowered.length < 2 || lowered[0]?.type !== V2_OPERATION_TYPES.CREATE_CONTAINER) {
            return preflightFailure("INVALID_LOWERED_GROUP", `Group "${op.operationId}" is missing lowered instructions`, { operationId: op.operationId }, expectedEpoch, diagnostics);
          }
          const targetEls = [];
          const seen = /* @__PURE__ */ new Set();
          for (const tid2 of op.targets) {
            if (!INSPECTOR_ID_REGEX.test(tid2)) {
              return preflightFailure(CONTAINER_ID_REGEX.test(tid2) ? "NESTED_GROUPING_NOT_ALLOWED" : "INVALID_GROUP_TARGET", `Group target "${tid2}" must match /^e\\d+$/`, { operationId: op.operationId, targetId: tid2 }, expectedEpoch, diagnostics);
            }
            const tRes = STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget(tid2, resolveCtx);
            if (!tRes.ok) {
              return preflightFailure(tRes.error.code, tRes.error.message, { operationId: op.operationId, targetId: tid2 }, expectedEpoch, diagnostics);
            }
            const el = tRes.el;
            if (seen.has(el)) {
              return preflightFailure("DUPLICATE_GROUP_TARGET", `Group target "${tid2}" duplicates another target`, { operationId: op.operationId, targetId: tid2 }, expectedEpoch, diagnostics);
            }
            seen.add(el);
            const rootOk = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(el, doc, `Group target "${tid2}"`);
            if (!rootOk.ok) {
              return preflightFailure(rootOk.code, rootOk.message, { operationId: op.operationId, targetId: tid2 }, expectedEpoch, diagnostics);
            }
            if (ownedContainers.has(el)) {
              return preflightFailure("NESTED_GROUPING_NOT_ALLOWED", `Group target "${tid2}" is already an owned container`, { operationId: op.operationId, targetId: tid2 }, expectedEpoch, diagnostics);
            }
            const prot = STRUCTURAL_TRANSACTION_ADAPTER.findProtectedDescendantLive(el);
            if (prot !== null) {
              return preflightFailure(prot.code, prot.message, { operationId: op.operationId, targetId: tid2 }, expectedEpoch, diagnostics);
            }
            const ownedDesc = STRUCTURAL_TRANSACTION_ADAPTER.checkOwnedDescendantSafe(el, ownedContainers);
            if (!ownedDesc.ok || ownedDesc.found) {
              return preflightFailure(!ownedDesc.ok ? "OWNERSHIP_CHECK_ERROR" : "MAX_ADDED_DEPTH_EXCEEDED", !ownedDesc.ok ? ownedDesc.error : `Group target "${tid2}" contains an owned container`, { operationId: op.operationId, targetId: tid2 }, expectedEpoch, diagnostics);
            }
            preResolvedSiteTargets.set(tid2, el);
            touchedSiteTargetIds.add(tid2);
            targetEls.push(el);
          }
          const insertionParent = targetEls[0].parentNode || null;
          if (!STRUCTURAL_TRANSACTION_ADAPTER.isElementNode(insertionParent) || insertionParent.isConnected === false) {
            return preflightFailure("INVALID_INSERTION_PARENT", `Group target "${op.targets[0]}" lacks a connected Element parentNode`, { operationId: op.operationId }, expectedEpoch, diagnostics);
          }
          const pRoot = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(insertionParent, doc, `Group parent of "${op.targets[0]}"`);
          if (!pRoot.ok) {
            return preflightFailure(pRoot.code, pRoot.message, { operationId: op.operationId }, expectedEpoch, diagnostics);
          }
          const ownedAnc = STRUCTURAL_TRANSACTION_ADAPTER.findOwnedAncestorSafe(insertionParent, ownedContainers);
          if (!ownedAnc.ok || ownedAnc.ancestor !== null) {
            return preflightFailure(!ownedAnc.ok ? "OWNERSHIP_CHECK_ERROR" : "MAX_ADDED_DEPTH_EXCEEDED", !ownedAnc.ok ? ownedAnc.error : `Cannot group inside an existing owned container`, { operationId: op.operationId }, expectedEpoch, diagnostics);
          }
          const protAnc = STRUCTURAL_TRANSACTION_ADAPTER.findProtectedAncestor(insertionParent);
          if (protAnc !== null) {
            return preflightFailure(protAnc.code, protAnc.message, { operationId: op.operationId }, expectedEpoch, diagnostics);
          }
          const contig = STRUCTURAL_TRANSACTION_ADAPTER.checkContiguousGroupSiblings(insertionParent, targetEls);
          if (!contig.ok) {
            return preflightFailure(contig.code, contig.message, { operationId: op.operationId }, expectedEpoch, diagnostics);
          }
          const disp = STRUCTURAL_TRANSACTION_ADAPTER.checkParentComputedDisplay(insertionParent, doc);
          if (!disp.ok) {
            return preflightFailure(disp.code, disp.message, { operationId: op.operationId }, expectedEpoch, diagnostics);
          }
          const cm = STRUCTURAL_TRANSACTION_ADAPTER.checkLiveGroupContentModel(insertionParent, op.tag, op.role, targetEls);
          if (!cm.ok) {
            return preflightFailure(cm.code, cm.message, { operationId: op.operationId }, expectedEpoch, diagnostics);
          }
          preResolvedGroups.set(op.operationId, { targetEls, insertionParent, anchorEl: targetEls[0], lowered });
          declaredContainers.set(op.containerId, op);
          continue;
        }
        if (CONTAINER_ID_REGEX.test(op.anchor)) {
          if (!declaredContainers.has(op.anchor)) {
            return preflightFailure("CONTAINER_NOT_DECLARED", `Anchor container "${op.anchor}" was not declared earlier in DAG order`, { operationId: op.operationId, anchor: op.anchor }, expectedEpoch, diagnostics);
          }
        } else if (INSPECTOR_ID_REGEX.test(op.anchor)) {
          const aRes = resolveAndCheckSiteTarget(op.anchor, op.operationId);
          if (!aRes.ok) {
            return preflightFailure(aRes.code, aRes.message, { operationId: op.operationId, anchor: op.anchor }, expectedEpoch, diagnostics);
          }
          const anchorEl = aRes.el;
          const insertionParent = anchorEl.parentNode || null;
          if (!STRUCTURAL_TRANSACTION_ADAPTER.isElementNode(insertionParent) || insertionParent.isConnected === false) {
            return preflightFailure("INVALID_INSERTION_PARENT", `Anchor "${op.anchor}" lacks a connected Element parentNode`, { operationId: op.operationId, anchor: op.anchor }, expectedEpoch, diagnostics);
          }
          const pRoot = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(insertionParent, doc, `Insertion parent of "${op.anchor}"`);
          if (!pRoot.ok) {
            return preflightFailure(pRoot.code, pRoot.message, { operationId: op.operationId, anchor: op.anchor }, expectedEpoch, diagnostics);
          }
          const ownedAnc = STRUCTURAL_TRANSACTION_ADAPTER.findOwnedAncestorSafe(insertionParent, ownedContainers);
          if (!ownedAnc.ok || ownedAnc.ancestor !== null) {
            return preflightFailure(!ownedAnc.ok ? "OWNERSHIP_CHECK_ERROR" : "MAX_ADDED_DEPTH_EXCEEDED", !ownedAnc.ok ? ownedAnc.error : `Cannot insert container "${op.containerId}" inside an existing owned container`, { operationId: op.operationId, containerId: op.containerId }, expectedEpoch, diagnostics);
          }
          const protAnc = STRUCTURAL_TRANSACTION_ADAPTER.findProtectedAncestor(insertionParent);
          if (protAnc !== null) {
            return preflightFailure(protAnc.code, protAnc.message, { operationId: op.operationId, containerId: op.containerId }, expectedEpoch, diagnostics);
          }
          const parentRole = typeof insertionParent.getAttribute === "function" ? insertionParent.getAttribute("role") : null;
          const liveCm = validateContainerInsertion({
            parentTag: insertionParent.localName,
            parentRole,
            containerTag: op.tag,
            containerRole: op.role
          });
          if (!liveCm.valid) {
            return preflightFailure(liveCm.errors[0]?.code || "INVALID_PARENT_CONTENT_MODEL", liveCm.errors[0]?.message || "Live parent violates HTML content model", { operationId: op.operationId }, expectedEpoch, diagnostics);
          }
          preResolvedSiteAnchors.set(op.containerId, { anchorEl, insertionParent });
        } else {
          return preflightFailure("INVALID_ANCHOR", `Invalid anchor "${String(op.anchor)}"`, { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        declaredContainers.set(op.containerId, op);
        continue;
      }
      const tid = op.targetId;
      if (CONTAINER_ID_REGEX.test(tid)) {
        if (!declaredContainers.has(tid)) {
          return preflightFailure("CONTAINER_NOT_DECLARED", `Operation "${op.operationId}" targets container "${tid}" before it is declared in DAG order`, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
        }
      } else if (INSPECTOR_ID_REGEX.test(tid)) {
        const sRes = resolveAndCheckSiteTarget(tid, op.operationId);
        if (!sRes.ok) {
          return preflightFailure(sRes.code, sRes.message, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
        }
        touchedSiteTargetIds.add(tid);
      } else {
        return preflightFailure("INVALID_TARGET_ID", `Operation "${op.operationId}" has invalid targetId "${String(tid)}"`, { operationId: op.operationId }, expectedEpoch, diagnostics);
      }
      if (op.op === V2_OPERATION_TYPES.STYLE) {
        const styleCheck = validateStaticStyleMap(op.set, `operation "${op.operationId}"`);
        if (!styleCheck.ok) {
          return preflightFailure(styleCheck.code, styleCheck.message, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
        }
      } else if (op.op === V2_OPERATION_TYPES.SET_ATTR) {
        if (!isStrictPlainObject8(op.attrs)) {
          return preflightFailure("INVALID_ATTRS", `Operation "${op.operationId}" attrs must be a plain object`, { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        const isContainerTarget = CONTAINER_ID_REGEX.test(tid);
        for (const [k, v] of Object.entries(op.attrs)) {
          if (k.trim().toLowerCase() === "style") {
            return preflightFailure("DISALLOWED_ATTR_NAME", "Cannot mutate inline style attribute via setAttr", { operationId: op.operationId, attribute: k }, expectedEpoch, diagnostics);
          }
          if (isContainerTarget ? !V2_CONTAINER_ALLOWED_ATTR_SET3.has(k) : !ALLOWED_ATTRIBUTES.has(k)) {
            return preflightFailure(isContainerTarget ? "DISALLOWED_CONTAINER_ATTR" : "DISALLOWED_ATTRIBUTE", `Attribute "${k}" is not allowed on "${tid}"`, { operationId: op.operationId, attribute: k, targetId: tid }, expectedEpoch, diagnostics);
          }
          if (typeof v !== "string") {
            return preflightFailure("INVALID_ATTR_VALUE", `Attribute "${k}" must have a string value`, { operationId: op.operationId, attribute: k }, expectedEpoch, diagnostics);
          }
        }
      } else if (op.op === V2_OPERATION_TYPES.REMOVE_ATTR) {
        if (!Array.isArray(op.attrs)) {
          return preflightFailure("INVALID_ATTRS", `Operation "${op.operationId}" attrs must be an array`, { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        const isContainerTarget = CONTAINER_ID_REGEX.test(tid);
        for (const k of op.attrs) {
          if (typeof k !== "string") {
            return preflightFailure("INVALID_ATTR_NAME", "Attribute name must be a string", { operationId: op.operationId }, expectedEpoch, diagnostics);
          }
          if (k.trim().toLowerCase() === "style") {
            return preflightFailure("DISALLOWED_ATTR_NAME", "Cannot mutate inline style attribute via removeAttr", { operationId: op.operationId, attribute: k }, expectedEpoch, diagnostics);
          }
          if (isContainerTarget ? !V2_CONTAINER_ALLOWED_ATTR_SET3.has(k) : !ALLOWED_ATTRIBUTES.has(k)) {
            return preflightFailure(isContainerTarget ? "DISALLOWED_CONTAINER_ATTR" : "DISALLOWED_ATTRIBUTE", `Attribute "${k}" is not allowed on "${tid}"`, { operationId: op.operationId, attribute: k, targetId: tid }, expectedEpoch, diagnostics);
          }
        }
      }
    }
    const baselineSnapshots = /* @__PURE__ */ new Map();
    const sortedTouchedIds = [...touchedSiteTargetIds].sort(compareStrings);
    for (const tid of sortedTouchedIds) {
      const el = preResolvedSiteTargets.get(tid);
      baselineSnapshots.set(tid, capturePreservationSnapshot(el, tid, "target", context, doc));
    }
    const rootBaseline = hasGlobalMutations && rootElement ? capturePreservationSnapshot(rootElement, "__root__", "root", context, doc) : null;
    let nextSeq = 1;
    const appendJournal = (entry) => {
      const seq = nextSeq++;
      const stamped = {
        ...entry,
        entryId: typeof entry.entryId === "string" && entry.entryId.length > 0 ? entry.entryId : `mxe-${seq}`,
        seq
      };
      journal.push(stamped);
      return stamped;
    };
    const allocateEntryId = () => `mxe-${nextSeq}`;
    const journal = [];
    const results = [];
    const createdContainerIds = [];
    const executedOperationIds = [];
    const succeededOpIds = /* @__PURE__ */ new Set();
    const verificationFindings = [];
    let createdCount = 0;
    let movedCount = 0;
    let visualCount = 0;
    let globalCount = 0;
    let failedCount = 0;
    let skippedCount = 0;
    let anyMutated = false;
    let hasUncertain = false;
    let aborted = false;
    if (hasGlobalMutations) {
      if (globalColorScheme !== null) {
        const csRes = applyColorSchemePrimitive(rootElement, globalColorScheme, {
          operationId: "",
          entryId: allocateEntryId()
        });
        if (csRes.journalEntry) appendJournal(csRes.journalEntry);
        if (csRes.changed) {
          anyMutated = true;
          globalCount++;
        }
        if (csRes.uncertain) hasUncertain = true;
        if (!csRes.ok) {
          failedCount++;
          aborted = true;
          results.push({
            operationId: "",
            op: "global.colorScheme",
            status: "failed",
            changed: csRes.changed,
            ...csRes.uncertain ? { outcomeUnverified: true } : {},
            error: csRes.error
          });
        }
      }
      if (!aborted) {
        const sortedVarNames = Object.keys(globalCssVars).sort(compareStrings);
        for (const varName of sortedVarNames) {
          const gvRes = applyGlobalVarPrimitive(rootElement, varName, globalCssVars[varName], {
            operationId: "",
            entryId: allocateEntryId()
          });
          if (gvRes.journalEntry) appendJournal(gvRes.journalEntry);
          if (gvRes.changed) {
            anyMutated = true;
            globalCount++;
          }
          if (gvRes.uncertain) hasUncertain = true;
          if (!gvRes.ok) {
            failedCount++;
            aborted = true;
            results.push({
              operationId: "",
              op: "global.cssVariables",
              variable: varName,
              status: "failed",
              changed: gvRes.changed,
              ...gvRes.uncertain ? { outcomeUnverified: true } : {},
              error: gvRes.error
            });
            break;
          }
        }
      }
    }
    for (const op of orderedOps) {
      const graphNode = vt.graphNodes && HAS_OWN9.call(vt.graphNodes, op.operationId) ? vt.graphNodes[op.operationId] : null;
      const deps = graphNode?.dependencies ?? [];
      if (aborted || deps.some((d) => !succeededOpIds.has(d))) {
        skippedCount++;
        results.push({
          operationId: op.operationId,
          ...op.containerId ? { containerId: op.containerId } : {},
          ...op.targetId ? { targetId: op.targetId } : {},
          op: op.op,
          status: "skipped",
          changed: false,
          error: {
            code: aborted ? "TRANSACTION_ABORTED" : "DEPENDENCY_FAILED",
            message: aborted ? `Operation "${op.operationId}" skipped because an earlier operation failed` : `Operation "${op.operationId}" skipped because a prerequisite failed`
          }
        });
        continue;
      }
      if (op.op === V2_OPERATION_TYPES.GROUP) {
        const pre = preResolvedGroups.get(op.operationId);
        const { targetEls, insertionParent, anchorEl, lowered } = pre;
        const createOp = lowered[0];
        let groupPreOk = false;
        let groupPreCode = "PRECONDITION_CHANGED";
        let groupPreMsg = `Live preconditions changed before executing group "${op.containerId}"`;
        let origPrevEls = [];
        let origNextEls = [];
        try {
          let allOk = insertionParent.isConnected !== false;
          for (const tEl of targetEls) {
            if (!tEl || tEl.isConnected === false || tEl.parentNode !== insertionParent) {
              allOk = false;
              break;
            }
          }
          if (allOk) groupPreOk = true;
        } catch (err) {
          groupPreOk = false;
          groupPreMsg = `Failed to inspect live group targets before "${op.containerId}": ${getErrMessage3(err)}`;
        }
        if (groupPreOk) {
          const pRoot = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(insertionParent, doc, `Group parent of "${op.targets[0]}"`);
          if (!pRoot.ok) {
            groupPreOk = false;
            groupPreCode = pRoot.code;
            groupPreMsg = pRoot.message;
          }
        }
        if (groupPreOk) {
          for (let i = 0; i < targetEls.length; i++) {
            const tEl = targetEls[i];
            const tRoot = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(tEl, doc, `Group target "${op.targets[i]}"`);
            if (!tRoot.ok) {
              groupPreOk = false;
              groupPreCode = tRoot.code;
              groupPreMsg = tRoot.message;
              break;
            }
            if (ownedContainers.has(tEl)) {
              groupPreOk = false;
              groupPreCode = "NESTED_GROUPING_NOT_ALLOWED";
              groupPreMsg = `Target "${op.targets[i]}" became owned`;
              break;
            }
            const tProt = STRUCTURAL_TRANSACTION_ADAPTER.findProtectedDescendantLive(tEl);
            if (tProt !== null) {
              groupPreOk = false;
              groupPreCode = tProt.code;
              groupPreMsg = tProt.message;
              break;
            }
            const tOwnedDesc = STRUCTURAL_TRANSACTION_ADAPTER.checkOwnedDescendantSafe(tEl, ownedContainers);
            if (!tOwnedDesc.ok || tOwnedDesc.found) {
              groupPreOk = false;
              groupPreCode = !tOwnedDesc.ok ? "OWNERSHIP_CHECK_ERROR" : "MAX_ADDED_DEPTH_EXCEEDED";
              groupPreMsg = !tOwnedDesc.ok ? tOwnedDesc.error : `Target "${op.targets[i]}" contains an owned container`;
              break;
            }
          }
        }
        if (groupPreOk) {
          const ownedAnc = STRUCTURAL_TRANSACTION_ADAPTER.findOwnedAncestorSafe(insertionParent, ownedContainers);
          if (!ownedAnc.ok || ownedAnc.ancestor !== null) {
            groupPreOk = false;
            groupPreCode = !ownedAnc.ok ? "OWNERSHIP_CHECK_ERROR" : "MAX_ADDED_DEPTH_EXCEEDED";
            groupPreMsg = !ownedAnc.ok ? ownedAnc.error : `Group parent became owned`;
          }
        }
        if (groupPreOk) {
          const protAnc = STRUCTURAL_TRANSACTION_ADAPTER.findProtectedAncestor(insertionParent);
          if (protAnc !== null) {
            groupPreOk = false;
            groupPreCode = protAnc.code;
            groupPreMsg = protAnc.message;
          }
        }
        if (groupPreOk) {
          const contig = STRUCTURAL_TRANSACTION_ADAPTER.checkContiguousGroupSiblings(insertionParent, targetEls);
          if (!contig.ok) {
            groupPreOk = false;
            groupPreCode = contig.code;
            groupPreMsg = contig.message;
          }
        }
        if (groupPreOk) {
          const disp = STRUCTURAL_TRANSACTION_ADAPTER.checkParentComputedDisplay(insertionParent, doc);
          if (!disp.ok) {
            groupPreOk = false;
            groupPreCode = disp.code;
            groupPreMsg = disp.message;
          }
        }
        if (groupPreOk) {
          const cm = STRUCTURAL_TRANSACTION_ADAPTER.checkLiveGroupContentModel(insertionParent, op.tag, op.role, targetEls);
          if (!cm.ok) {
            groupPreOk = false;
            groupPreCode = cm.code;
            groupPreMsg = cm.message;
          }
        }
        if (groupPreOk) {
          try {
            origPrevEls = targetEls.map((el2) => el2.previousSibling || null);
            origNextEls = targetEls.map((el2) => el2.nextSibling || null);
          } catch (err) {
            groupPreOk = false;
            groupPreCode = "PRECONDITION_CHANGED";
            groupPreMsg = `Failed to snapshot original sibling links: ${getErrMessage3(err)}`;
          }
        }
        if (!groupPreOk) {
          failedCount++;
          aborted = true;
          results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: "failed", changed: false, error: { code: groupPreCode, message: groupPreMsg } });
          continue;
        }
        const createRes = STRUCTURAL_TRANSACTION_ADAPTER.executeCreateContainerStep({
          operationId: createOp.id,
          containerId: op.containerId,
          opName: V2_OPERATION_TYPES.CREATE_CONTAINER,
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
        if (createRes.journalEntry) appendJournal(createRes.journalEntry);
        if (createRes.finding) verificationFindings.push(createRes.finding);
        if (!createRes.ok) {
          failedCount++;
          aborted = true;
          results.push({ ...createRes.result, operationId: op.operationId, op: op.op });
          continue;
        }
        const wrapper = createRes.wrapper;
        runtimeContainers.set(op.containerId, wrapper);
        createdContainerIds.push(op.containerId);
        createdCount++;
        let groupMoveFailed = false;
        let groupMovedHere = 0;
        let groupFailureResult = null;
        for (let i = 0; i < targetEls.length; i++) {
          const moveOp = lowered[i + 1];
          const moveRes = STRUCTURAL_TRANSACTION_ADAPTER.executeMoveStep({
            operationId: moveOp.id,
            groupOperationId: op.operationId,
            groupOpName: op.op,
            containerId: op.containerId,
            targetId: moveOp.targetId,
            moveIndex: i,
            targetEl: targetEls[i],
            wrapper,
            insertionParent,
            origPrev: origPrevEls[i],
            origNext: origNextEls[i],
            originalNextEntryId: i < targetEls.length - 1 ? lowered[i + 2].id : null,
            tag: op.tag,
            role: op.role,
            doc,
            ownedContainers,
            groupMovedHere,
            createMutated: createRes.mutated
          });
          if (moveRes.mutated) anyMutated = true;
          if (moveRes.uncertain) hasUncertain = true;
          if (moveRes.journalEntry) appendJournal(moveRes.journalEntry);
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
          executedOperationIds.push(op.operationId);
          results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: "applied", changed: true, movedCount: groupMovedHere });
        }
        continue;
      }
      if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER) {
        let anchorEl = null;
        let insertionParent = null;
        if (CONTAINER_ID_REGEX.test(op.anchor)) {
          const cAnchor = STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget(op.anchor, resolveCtx);
          if (!cAnchor.ok) {
            failedCount++;
            aborted = true;
            results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: "failed", changed: false, error: cAnchor.error });
            continue;
          }
          anchorEl = cAnchor.el;
          try {
            insertionParent = anchorEl.parentNode || null;
          } catch (err) {
            failedCount++;
            aborted = true;
            results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: "failed", changed: false, error: { code: "PRECONDITION_CHANGED", message: getErrMessage3(err) } });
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
            anchorEl && anchorEl.isConnected !== false && STRUCTURAL_TRANSACTION_ADAPTER.isElementNode(insertionParent) && insertionParent.isConnected !== false && anchorEl.parentNode === insertionParent
          );
        } catch (_) {
          anchorOk = false;
        }
        if (!anchorOk) {
          failedCount++;
          aborted = true;
          results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: "failed", changed: false, error: { code: "PRECONDITION_CHANGED", message: `Live anchor "${op.anchor}" shifted before insertion` } });
          continue;
        }
        const aRoot = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(anchorEl, doc, `Anchor "${op.anchor}"`);
        const pRoot = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(insertionParent, doc, `Insertion parent of "${op.anchor}"`);
        if (!aRoot.ok || !pRoot.ok) {
          const bad = !aRoot.ok ? aRoot : pRoot;
          failedCount++;
          aborted = true;
          results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: "failed", changed: false, error: { code: bad.code, message: bad.message } });
          continue;
        }
        const ownedAnc = STRUCTURAL_TRANSACTION_ADAPTER.findOwnedAncestorSafe(insertionParent, ownedContainers);
        if (!ownedAnc.ok || ownedAnc.ancestor !== null) {
          failedCount++;
          aborted = true;
          results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: "failed", changed: false, error: { code: !ownedAnc.ok ? "OWNERSHIP_CHECK_ERROR" : "MAX_ADDED_DEPTH_EXCEEDED", message: !ownedAnc.ok ? ownedAnc.error : `Insertion parent became owned` } });
          continue;
        }
        const protAnc = STRUCTURAL_TRANSACTION_ADAPTER.findProtectedAncestor(insertionParent);
        if (protAnc !== null) {
          failedCount++;
          aborted = true;
          results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: "failed", changed: false, error: { code: protAnc.code, message: protAnc.message } });
          continue;
        }
        const createRes = STRUCTURAL_TRANSACTION_ADAPTER.executeCreateContainerStep({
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
        if (createRes.journalEntry) appendJournal(createRes.journalEntry);
        if (createRes.finding) verificationFindings.push(createRes.finding);
        results.push(createRes.result);
        if (!createRes.ok) {
          failedCount++;
          aborted = true;
          continue;
        }
        runtimeContainers.set(op.containerId, createRes.wrapper);
        succeededOpIds.add(op.operationId);
        executedOperationIds.push(op.operationId);
        createdContainerIds.push(op.containerId);
        createdCount++;
        continue;
      }
      const tRes = STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget(op.targetId, resolveCtx);
      if (!tRes.ok) {
        failedCount++;
        aborted = true;
        results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: "failed", changed: false, error: tRes.error });
        continue;
      }
      const { el, targetKind } = tRes;
      if (targetKind === "site") {
        const safe = checkSiteTargetSafe(el, op.targetId, doc);
        if (!safe.ok) {
          failedCount++;
          aborted = true;
          results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: "failed", changed: false, error: { code: safe.code, message: safe.message } });
          continue;
        }
      } else if (!ownedContainers.has(el)) {
        failedCount++;
        aborted = true;
        results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: "failed", changed: false, error: { code: "UNOWNED_CONTAINER", message: `Container "${op.targetId}" is not registered in ownedContainers` } });
        continue;
      }
      if (op.op === V2_OPERATION_TYPES.STYLE) {
        const sRes = applyStyleSetPrimitive(el, op.targetId, targetKind, op.set, {
          operationId: op.operationId,
          entryId: allocateEntryId()
        });
        for (const je of sRes.journalEntries) {
          appendJournal({ ...je, entryId: allocateEntryId() });
        }
        if (sRes.changed) {
          anyMutated = true;
          visualCount++;
        }
        if (sRes.uncertain) hasUncertain = true;
        if (!sRes.ok) {
          failedCount++;
          aborted = true;
          results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: "failed", changed: sRes.changed, ...sRes.uncertain ? { outcomeUnverified: true } : {}, error: sRes.error });
          continue;
        }
        succeededOpIds.add(op.operationId);
        executedOperationIds.push(op.operationId);
        results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: sRes.status, changed: sRes.changed });
        continue;
      }
      if (op.op === V2_OPERATION_TYPES.ADD_CLASS || op.op === V2_OPERATION_TYPES.REMOVE_CLASS) {
        const action = op.op === V2_OPERATION_TYPES.ADD_CLASS ? "add" : "remove";
        const classList = typeof op.class === "string" ? [op.class] : Array.isArray(op.classes) ? op.classes : null;
        if (!classList) {
          failedCount++;
          aborted = true;
          results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: "failed", changed: false, error: { code: "INVALID_CLASS_NAME", message: `Operation "${op.operationId}" is missing a valid class name` } });
          continue;
        }
        let opChanged = false;
        let opFailed = false;
        let opUncertain = false;
        let opError = null;
        for (const cls of classList) {
          const cRes = applyClassPrimitive(el, op.targetId, targetKind, action, cls, {
            operationId: op.operationId,
            entryId: allocateEntryId()
          });
          if (cRes.journalEntry) appendJournal(cRes.journalEntry);
          if (cRes.changed) {
            anyMutated = true;
            opChanged = true;
            visualCount++;
          }
          if (cRes.uncertain) {
            hasUncertain = true;
            opUncertain = true;
          }
          if (!cRes.ok) {
            opFailed = true;
            opError = cRes.error;
            break;
          }
        }
        if (opFailed) {
          failedCount++;
          aborted = true;
          results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: "failed", changed: opChanged, ...opUncertain ? { outcomeUnverified: true } : {}, error: opError });
          continue;
        }
        succeededOpIds.add(op.operationId);
        executedOperationIds.push(op.operationId);
        results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: opChanged ? "applied" : "noop", changed: opChanged });
        continue;
      }
      if (op.op === V2_OPERATION_TYPES.SET_ATTR || op.op === V2_OPERATION_TYPES.REMOVE_ATTR) {
        const isSet = op.op === V2_OPERATION_TYPES.SET_ATTR;
        const items = isSet ? Object.entries(op.attrs) : op.attrs.map((k) => [k, void 0]);
        let opChanged = false;
        let opFailed = false;
        let opUncertain = false;
        let opError = null;
        for (const [name, val] of items) {
          const aRes = applyAttrPrimitive(el, op.targetId, targetKind, isSet ? "set" : "remove", name, val, {
            operationId: op.operationId,
            entryId: allocateEntryId()
          });
          if (aRes.journalEntry) appendJournal(aRes.journalEntry);
          if (aRes.changed) {
            anyMutated = true;
            opChanged = true;
            visualCount++;
          }
          if (aRes.uncertain) {
            hasUncertain = true;
            opUncertain = true;
          }
          if (!aRes.ok) {
            opFailed = true;
            opError = aRes.error;
            break;
          }
        }
        if (opFailed) {
          failedCount++;
          aborted = true;
          results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: "failed", changed: opChanged, ...opUncertain ? { outcomeUnverified: true } : {}, error: opError });
          continue;
        }
        succeededOpIds.add(op.operationId);
        executedOperationIds.push(op.operationId);
        results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: opChanged ? "applied" : "noop", changed: opChanged });
      }
    }
    let checkedCount = 0;
    let hasConfirmedRegression = false;
    if (failedCount === 0 && anyMutated) {
      for (const tid of sortedTouchedIds) {
        const before = baselineSnapshots.get(tid);
        const el = preResolvedSiteTargets.get(tid);
        const after = capturePreservationSnapshot(el, tid, "target", context, doc);
        checkedCount++;
        const f = compareBaselineSnapshot(before, after);
        for (const item of f) {
          verificationFindings.push(item);
          if (item.severity === "confirmed") hasConfirmedRegression = true;
        }
      }
      if (rootBaseline) {
        const rootAfter = capturePreservationSnapshot(rootElement, "__root__", "root", context, doc);
        checkedCount++;
        const f = compareBaselineSnapshot(rootBaseline, rootAfter);
        for (const item of f) {
          verificationFindings.push(item);
          if (item.severity === "confirmed") hasConfirmedRegression = true;
        }
      }
      for (const cId of createdContainerIds) {
        const cEl = runtimeContainers.get(cId);
        const cAfter = capturePreservationSnapshot(cEl, cId, "container", context, doc);
        checkedCount++;
        const f = verifyCreatedContainerLive(cId, cAfter);
        for (const item of f) {
          verificationFindings.push(item);
          if (item.severity === "confirmed") hasConfirmedRegression = true;
        }
      }
    }
    const shouldRollback = (failedCount > 0 || hasConfirmedRegression) && journal.length > 0;
    let rollbacks = [];
    let remainingJournal = journal;
    let resolvedSummary = [];
    let rollbackStatus = "skipped";
    let residualMovable = journal.some(isMixedEntryMovable);
    let residualRetryable = residualMovable || journal.some(isMixedEntryObservable);
    const nowTs = Date.now();
    if (shouldRollback) {
      const rb = unwindMixedJournalReverse(journal, ownedContainers, "rollback", doc);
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
      schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
      epoch: expectedEpoch,
      createdAt: nowTs,
      lastAttemptAt: nowTs,
      attemptCount: shouldRollback ? 1 : 0,
      movable: residualMovable,
      retryable: residualRetryable,
      journal: remainingJournal,
      resolvedSummary
    } : null;
    const unverifiableCount = verificationFindings.filter((f) => f.severity === "unverifiable").length;
    let verificationStatus;
    if (hasUncertain) {
      verificationStatus = "unverifiable";
    } else if (shouldRollback) {
      verificationStatus = rollbackStatus;
    } else if (unverifiableCount > 0) {
      verificationStatus = "unverifiable";
    } else if (anyMutated) {
      verificationStatus = "passed";
    } else {
      verificationStatus = "skipped";
    }
    const success = failedCount === 0 && !hasConfirmedRegression;
    let status;
    if (success) {
      status = anyMutated ? "applied" : "noop";
    } else if (rollbackStatus === "rolled-back" && remainingJournal.length === 0) {
      status = "rolled-back";
    } else if (remainingJournal.length > 0 && anyMutated) {
      status = "partial";
    } else {
      status = "failed";
    }
    return {
      schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
      success,
      phase: "execution",
      status,
      epoch: expectedEpoch,
      createdCount,
      movedCount,
      visualCount,
      globalCount,
      failedCount,
      skippedCount,
      createdContainerIds: success ? createdContainerIds : [],
      executedOperationIds,
      results,
      diagnostics,
      requiresRuntimeVerification: hasUncertain || unverifiableCount > 0 || vt.requiresLivePreflight,
      verification: {
        status: verificationStatus,
        checkedCount,
        unverifiableCount,
        findings: verificationFindings,
        rollbacks
      },
      ...hasConfirmedRegression && failedCount === 0 ? {
        error: {
          code: "RUNTIME_PRESERVATION_VIOLATION",
          message: "Runtime preservation verification detected a newly introduced regression; rolled back transaction"
        }
      } : {},
      undoRecord
    };
  }
  function undoMixedTransformation(undoRecord, context) {
    let ownedContainers;
    let explicitDoc = null;
    try {
      if (!isStrictPlainObject8(context) || !(context.ownedContainers instanceof WeakSet)) {
        return {
          schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
          success: false,
          status: "failed",
          epoch: Number.isInteger(undoRecord?.epoch) ? undoRecord.epoch : null,
          restoredCount: 0,
          alreadyRestoredCount: 0,
          conflictCount: 0,
          failedCount: 1,
          movable: false,
          retryable: false,
          results: [{ kind: "record", status: "failed", verified: false, error: { code: "MISSING_OWNERSHIP_STORE", message: "A valid WeakSet (`ownedContainers`) is required for mixed undo" } }],
          resolvedSummary: [],
          undoRecord: null
        };
      }
      ownedContainers = context.ownedContainers;
      explicitDoc = HAS_OWN9.call(context, "document") ? context.document ?? null : null;
    } catch (err) {
      return {
        schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
        success: false,
        status: "failed",
        epoch: null,
        restoredCount: 0,
        alreadyRestoredCount: 0,
        conflictCount: 0,
        failedCount: 1,
        movable: false,
        retryable: false,
        results: [{ kind: "record", status: "failed", verified: false, error: { code: "INVALID_CONTEXT", message: getErrMessage3(err) } }],
        resolvedSummary: [],
        undoRecord: null
      };
    }
    if (!isStrictPlainObject8(undoRecord) || undoRecord.schemaVersion !== MIXED_UNDO_SCHEMA_VERSION || !Number.isInteger(undoRecord.epoch) || !Array.isArray(undoRecord.journal)) {
      return {
        schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
        success: false,
        status: "failed",
        epoch: null,
        restoredCount: 0,
        alreadyRestoredCount: 0,
        conflictCount: 0,
        failedCount: 1,
        movable: false,
        retryable: false,
        results: [{ kind: "record", status: "failed", verified: false, error: { code: "INVALID_UNDO_RECORD", message: "Mixed UndoRecord is invalid or has unsupported schemaVersion" } }],
        resolvedSummary: [],
        undoRecord: null
      };
    }
    const uw = unwindMixedJournalReverse(undoRecord.journal, ownedContainers, "undo", explicitDoc);
    const priorSummary = Array.isArray(undoRecord.resolvedSummary) ? undoRecord.resolvedSummary : [];
    const resolvedSummary = [...priorSummary, ...uw.newlyResolved];
    const totalResolved = uw.restoredCount + uw.alreadyRestoredCount;
    let status;
    if (uw.failedCount === 0 && uw.conflictCount === 0) {
      status = totalResolved > 0 ? "restored" : "noop";
    } else if (totalResolved > 0) {
      status = "partial";
    } else if (uw.conflictCount > 0 && uw.failedCount === 0) {
      status = "conflict";
    } else {
      status = "failed";
    }
    const residualRecord = uw.retainedEntries.length > 0 ? {
      schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
      epoch: undoRecord.epoch,
      createdAt: Number.isFinite(undoRecord.createdAt) ? undoRecord.createdAt : Date.now(),
      lastAttemptAt: Date.now(),
      attemptCount: (Number.isInteger(undoRecord.attemptCount) ? undoRecord.attemptCount : 0) + 1,
      movable: uw.movable,
      retryable: uw.retryable,
      journal: uw.retainedEntries,
      resolvedSummary
    } : null;
    return {
      schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
      success: uw.failedCount === 0 && uw.conflictCount === 0,
      status,
      epoch: undoRecord.epoch,
      restoredCount: uw.restoredCount,
      alreadyRestoredCount: uw.alreadyRestoredCount,
      conflictCount: uw.conflictCount,
      failedCount: uw.failedCount,
      movable: uw.movable,
      retryable: uw.retryable,
      results: uw.results,
      resolvedSummary,
      undoRecord: residualRecord
    };
  }
  function undoSharedTopRecord(undoStack, context = {}) {
    if (!Array.isArray(undoStack) || undoStack.length === 0) {
      return {
        success: false,
        status: "empty",
        remainingDepth: Array.isArray(undoStack) ? undoStack.length : 0,
        error: { code: "NOTHING_TO_UNDO", message: "Undo stack is empty" }
      };
    }
    const top = undoStack[undoStack.length - 1];
    const version = top && typeof top === "object" ? top.schemaVersion : null;
    if (version === MIXED_UNDO_SCHEMA_VERSION) {
      const res2 = undoMixedTransformation(top, context);
      if (res2.undoRecord) {
        undoStack[undoStack.length - 1] = res2.undoRecord;
      } else if (res2.success) {
        undoStack.pop();
      }
      return { ...res2, remainingDepth: undoStack.length };
    }
    if (version === 2) {
      if (typeof context.undoV2 !== "function") {
        return {
          success: false,
          status: "failed",
          remainingDepth: undoStack.length,
          error: { code: "MISSING_V2_UNDO", message: "context.undoV2 is required to undo a V2 record" }
        };
      }
      const res2 = context.undoV2(top);
      if (res2 && res2.undoRecord) {
        undoStack[undoStack.length - 1] = res2.undoRecord;
      } else if (res2 && res2.success) {
        undoStack.pop();
      }
      return { ...res2, remainingDepth: undoStack.length };
    }
    if (typeof context.undoV1 !== "function") {
      return {
        success: false,
        status: "failed",
        remainingDepth: undoStack.length,
        error: { code: "MISSING_V1_UNDO", message: "context.undoV1 is required to undo a V1 record" }
      };
    }
    const res = context.undoV1(top);
    if (res && res.success && !res.undoRecord) {
      undoStack.pop();
    }
    return { ...res, remainingDepth: undoStack.length };
  }
  return __toCommonJS(mixed_engine_exports);
})();
globalThis.TransformerMixedEngine = TransformerMixedEngine; }
