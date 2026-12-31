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
  function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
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
  var V2_ALLOWED_OP_SET = new Set(Object.values(V2_OPERATION_TYPES));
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
  var FORBIDDEN_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype", "el"]);
  var HAS_OWN = Object.prototype.hasOwnProperty;
  var MERGE_RANK = /* @__PURE__ */ new Map([
    [TARGET_TIERS.DECORATIVE, 0],
    [null, 1],
    [TARGET_TIERS.STRUCTURAL_CONTAINER, 2],
    [TARGET_TIERS.CONTENT_BEARING, 3],
    [TARGET_TIERS.INTERACTIVE, 4]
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
  function isStrictPlainObject(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function hasOwn(obj, key) {
    return HAS_OWN.call(obj, key);
  }
  function isValidTargetTier(tier) {
    return typeof tier === "string" && INTERNAL_VALID_TARGET_TIERS.has(tier);
  }
  function isValidProtectValue(value) {
    return typeof value === "string" && VALID_PROTECT_VALUES.has(value);
  }
  function validateTargetMeta(meta) {
    if (!isStrictPlainObject(meta)) {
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
  var FORBIDDEN_KEYS2 = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
  var HAS_OWN2 = Object.prototype.hasOwnProperty;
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
  function isPlainObject2(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function hasOwn2(obj, key) {
    return HAS_OWN2.call(obj, key);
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
    if (!isPlainObject2(cssVariables)) return { found: false, key: null, value: void 0 };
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
    const cssVariables = isPlainObject2(options.cssVariables) ? options.cssVariables : {};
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
    if (!isPlainObject2(styleSet)) {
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
      const styleSet = isPlainObject2(op) && isPlainObject2(op.set) ? op.set : op;
      if (!isPlainObject2(styleSet)) continue;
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
      (op) => isPlainObject2(op) && Number.isInteger(op.order)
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
      if (!isPlainObject2(op)) {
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
      if (isPlainObject2(op.payload)) {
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
      if (opType === "setAttr" && isPlainObject2(op.attrs)) {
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
    const opts = isPlainObject2(options) ? options : {};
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
    const hasExistingAttrs = isPlainObject2(opts.existingAttrs);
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
    const opts = isPlainObject2(options) ? options : {};
    const existingVars = isPlainObject2(opts.existingVariables) ? opts.existingVariables : null;
    const violations = [];
    const warnings = [];
    const variables = {};
    if (!isPlainObject2(cssVariables)) {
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
  function readAttrSnapshot(el, attrName) {
    const existed = Boolean(el.hasAttribute(attrName));
    const value = existed ? el.getAttribute(attrName) : null;
    return { existed, value };
  }
  function attrSnapshotsEqual(a, b) {
    return a.existed === b.existed && a.value === b.value;
  }
  function isValidClassSnapshot(snap) {
    return isPlainObject(snap) && hasOwn3(snap, "originalPresent") && typeof snap.originalPresent === "boolean" && hasOwn3(snap, "expectedPresent") && typeof snap.expectedPresent === "boolean";
  }
  function isValidAttrSnapshot(snap) {
    return isPlainObject(snap) && hasOwn3(snap, "original") && isPlainObject(snap.original) && typeof snap.original.existed === "boolean" && (snap.original.value === null || typeof snap.original.value === "string") && hasOwn3(snap, "expected") && isPlainObject(snap.expected) && typeof snap.expected.existed === "boolean" && (snap.expected.value === null || typeof snap.expected.value === "string");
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
  var EXISTING_ATTRS_TO_READ = Object.freeze([
    "aria-hidden",
    "aria-disabled",
    "aria-label",
    "aria-labelledby",
    "role",
    "tabindex"
  ]);
  var METADATA_STATUS_RANK = /* @__PURE__ */ new Map([
    ["known-complete", 0],
    ["incomplete", 1],
    ["unknown", 2]
  ]);
  function hasOwn3(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }
  function isStrictPlainObject2(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function sortUniqueStrings(values) {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    for (const v of values) {
      if (typeof v === "string" && v.length > 0 && !seen.has(v)) {
        seen.add(v);
        out.push(v);
      }
    }
    out.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    return out;
  }
  function resolveLiveTargetMetadata(targetId, registry) {
    if (!registry || typeof registry.getMeta !== "function") {
      return {
        metaOpts: {},
        effectiveTier: null,
        evidenceStatus: "unknown"
      };
    }
    let candidate = null;
    try {
      candidate = registry.getMeta(targetId);
    } catch (_) {
      return {
        metaOpts: {},
        effectiveTier: null,
        evidenceStatus: "unknown"
      };
    }
    let valid = false;
    try {
      valid = Boolean(candidate && isStrictPlainObject2(candidate) && validateTargetMeta(candidate).valid);
    } catch (_) {
      valid = false;
    }
    if (!valid) {
      return {
        metaOpts: {},
        effectiveTier: null,
        evidenceStatus: "unknown"
      };
    }
    const hasOwnProtect = hasOwn3(candidate, "protect");
    const protectIsNull = hasOwnProtect && candidate.protect === null;
    const knownComplete = hasOwn3(candidate, "complete") && candidate.complete === true && protectIsNull;
    const metaOpts = {
      targetTier: candidate.tier,
      protect: candidate.protect,
      complete: candidate.complete
    };
    if (knownComplete) {
      metaOpts.hasOwnText = candidate.hasOwnText;
    }
    return {
      metaOpts,
      effectiveTier: knownComplete || candidate.tier !== "decorative" ? candidate.tier : null,
      evidenceStatus: knownComplete ? "known-complete" : "incomplete"
    };
  }
  function readLiveExistingAttrs(targetId, registry) {
    let el = null;
    try {
      el = registry.resolve(targetId);
    } catch (_) {
      return null;
    }
    if (!el) return null;
    try {
      if (el.isConnected === false) return null;
    } catch (_) {
      return null;
    }
    let safety;
    try {
      safety = classifyElement(el);
    } catch (_) {
      return null;
    }
    if (!isValidSafetyDecision(safety) || safety.action === "skip" || safety.protect !== null) {
      return null;
    }
    if (typeof el.hasAttribute !== "function" || typeof el.getAttribute !== "function") {
      return null;
    }
    try {
      const existing = {};
      let foundAny = false;
      for (const attrName of EXISTING_ATTRS_TO_READ) {
        if (el.hasAttribute(attrName)) {
          const val = el.getAttribute(attrName);
          if (typeof val === "string") {
            existing[attrName] = val;
            foundAny = true;
          }
        }
      }
      return foundAny ? existing : null;
    } catch (_) {
      return null;
    }
  }
  function mapPolicyFinding(finding, context = {}) {
    const diag = {
      level: finding.severity === "error" ? "error" : "warning",
      code: finding.code,
      message: finding.message
    };
    if (context.targetId !== void 0) diag.targetId = context.targetId;
    if (context.scope !== void 0) diag.scope = context.scope;
    if (context.operationIndex !== void 0) diag.operationIndex = context.operationIndex;
    const opIds = [];
    if (Array.isArray(finding.operationIds)) opIds.push(...finding.operationIds);
    if (typeof finding.operationId === "string") opIds.push(finding.operationId);
    if (Array.isArray(context.operationIds)) opIds.push(...context.operationIds);
    const uniqueOpIds = sortUniqueStrings(opIds);
    if (uniqueOpIds.length > 0) diag.operationIds = uniqueOpIds;
    if (typeof finding.property === "string") diag.property = finding.property;
    if (typeof finding.attribute === "string") diag.attribute = finding.attribute;
    if (typeof finding.variable === "string") diag.variable = finding.variable;
    if (typeof finding.referencedVariable === "string") diag.referencedVariable = finding.referencedVariable;
    if (typeof finding.cycleKind === "string") diag.cycleKind = finding.cycleKind;
    if (typeof context.evidenceStatus === "string") diag.evidenceStatus = context.evidenceStatus;
    if (hasOwn3(finding, "targetTier") && finding.targetTier !== void 0) {
      diag.targetTier = finding.targetTier;
    }
    if (finding.requiresRuntimeVerification === true || context.requiresRuntimeVerification === true) {
      diag.requiresRuntimeVerification = true;
    }
    const details = {};
    if (typeof finding.category === "string") details.category = finding.category;
    if (Array.isArray(finding.properties)) details.properties = [...finding.properties];
    if (Array.isArray(finding.existingStateAttrs)) details.existingStateAttrs = [...finding.existingStateAttrs];
    if (typeof finding.previouslyNamed === "boolean") details.previouslyNamed = finding.previouslyNamed;
    if (typeof finding.metadataStatus === "string") details.metadataStatus = finding.metadataStatus;
    if (Object.keys(details).length > 0) diag.details = details;
    return diag;
  }
  function cloneDiagnosticDetails(details) {
    if (!isPlainObject(details)) return void 0;
    const copy = { ...details };
    for (const key of ["properties", "existingStateAttrs", "variables"]) {
      if (Array.isArray(details[key])) {
        copy[key] = sortUniqueStrings(details[key]);
      }
    }
    return copy;
  }
  function mergeDiagnosticDetails(existing, incoming) {
    if (!isPlainObject(incoming)) return existing;
    if (!isPlainObject(existing)) return cloneDiagnosticDetails(incoming);
    const merged = { ...existing };
    for (const key of ["properties", "existingStateAttrs", "variables"]) {
      if (Array.isArray(existing[key]) || Array.isArray(incoming[key])) {
        merged[key] = sortUniqueStrings([
          ...Array.isArray(existing[key]) ? existing[key] : [],
          ...Array.isArray(incoming[key]) ? incoming[key] : []
        ]);
      }
    }
    if (typeof incoming.firstOperationIndex === "number") {
      if (typeof merged.firstOperationIndex !== "number" || incoming.firstOperationIndex < merged.firstOperationIndex) {
        merged.firstOperationIndex = incoming.firstOperationIndex;
      }
    }
    if (typeof incoming.metadataStatus === "string") {
      if (typeof merged.metadataStatus !== "string") {
        merged.metadataStatus = incoming.metadataStatus;
      } else {
        const existingRank = METADATA_STATUS_RANK.get(merged.metadataStatus) ?? 2;
        const incomingRank = METADATA_STATUS_RANK.get(incoming.metadataStatus) ?? 2;
        if (incomingRank > existingRank) {
          merged.metadataStatus = incoming.metadataStatus;
        }
      }
    }
    for (const [key, val] of Object.entries(incoming)) {
      if (merged[key] === void 0 && val !== void 0) {
        merged[key] = Array.isArray(val) ? [...val] : val;
      }
    }
    return merged;
  }
  function deduplicateDiagnostics(diagnostics) {
    const byKey = /* @__PURE__ */ new Map();
    const out = [];
    for (const diag of diagnostics) {
      const scope = diag.scope ?? (diag.targetId ? "target" : "");
      const prop = diag.property ?? diag.details?.property ?? "";
      const attr = diag.attribute ?? diag.details?.attribute ?? "";
      const variable = diag.variable ?? diag.details?.variable ?? "";
      const key = [
        diag.level,
        diag.code,
        scope,
        diag.targetId ?? "",
        prop,
        attr,
        variable
      ].join("|");
      const existing = byKey.get(key);
      if (!existing) {
        const copy = { ...diag };
        if (Array.isArray(diag.operationIds)) {
          copy.operationIds = sortUniqueStrings(diag.operationIds);
        }
        if (isPlainObject(diag.details)) {
          copy.details = cloneDiagnosticDetails(diag.details);
        }
        byKey.set(key, copy);
        out.push(copy);
        continue;
      }
      if (typeof diag.operationIndex === "number" && (typeof existing.operationIndex !== "number" || diag.operationIndex < existing.operationIndex)) {
        existing.operationIndex = diag.operationIndex;
      }
      if (Array.isArray(diag.operationIds) || Array.isArray(existing.operationIds)) {
        existing.operationIds = sortUniqueStrings([
          ...Array.isArray(existing.operationIds) ? existing.operationIds : [],
          ...Array.isArray(diag.operationIds) ? diag.operationIds : []
        ]);
      }
      if (existing.requiresRuntimeVerification !== true && diag.requiresRuntimeVerification === true) {
        existing.requiresRuntimeVerification = true;
      }
      if (!existing.referencedVariable && diag.referencedVariable) {
        existing.referencedVariable = diag.referencedVariable;
      }
      if (!existing.cycleKind && diag.cycleKind) {
        existing.cycleKind = diag.cycleKind;
      }
      if (!existing.evidenceStatus && diag.evidenceStatus) {
        existing.evidenceStatus = diag.evidenceStatus;
      }
      if (!hasOwn3(existing, "targetTier") && hasOwn3(diag, "targetTier") && diag.targetTier !== void 0) {
        existing.targetTier = diag.targetTier;
      }
      if (isPlainObject(diag.details)) {
        existing.details = mergeDiagnosticDetails(existing.details, diag.details);
      }
    }
    return out;
  }
  function evaluateEnginePreservationPolicies(sortedInstructions, globalPlan, registry) {
    const diagnostics = [];
    const cssVariables = isPlainObject(globalPlan?.cssVariables) ? globalPlan.cssVariables : {};
    if (Object.keys(cssVariables).length > 0) {
      const globalEval = evaluateGlobalCssVariables(cssVariables);
      for (const f of globalEval.violations) {
        diagnostics.push(
          mapPolicyFinding(f, {
            scope: "global",
            requiresRuntimeVerification: globalEval.requiresRuntimeVerification
          })
        );
      }
      for (const f of globalEval.warnings) {
        diagnostics.push(
          mapPolicyFinding(f, {
            scope: "global",
            requiresRuntimeVerification: true
          })
        );
      }
      if (globalEval.requiresRuntimeVerification === true && globalEval.violations.length === 0 && globalEval.warnings.length === 0) {
        diagnostics.push({
          level: "warning",
          code: "GLOBAL_CSS_VARS_REQUIRE_RUNTIME_VERIFICATION",
          message: globalEval.runtimeVerificationNote,
          scope: "global",
          requiresRuntimeVerification: true,
          details: {
            category: "runtime-verification",
            variables: sortUniqueStrings(Object.keys(cssVariables))
          }
        });
      }
    }
    const byTarget = /* @__PURE__ */ new Map();
    for (const instr of sortedInstructions) {
      let list = byTarget.get(instr.targetId);
      if (!list) {
        list = [];
        byTarget.set(instr.targetId, list);
      }
      list.push(instr);
    }
    const targetIds = [...byTarget.keys()].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    for (const targetId of targetIds) {
      const targetInstrs = byTarget.get(targetId);
      const { metaOpts, effectiveTier, evidenceStatus } = resolveLiveTargetMetadata(targetId, registry);
      const styleInstrs = targetInstrs.filter((i) => i.type === OPERATION_TYPES.STYLE);
      const attrInstrs = targetInstrs.filter(
        (i) => i.type === OPERATION_TYPES.SET_ATTR || i.type === OPERATION_TYPES.REMOVE_ATTR
      );
      const classInstrs = targetInstrs.filter(
        (i) => i.type === OPERATION_TYPES.ADD_CLASS || i.type === OPERATION_TYPES.REMOVE_CLASS
      );
      for (const instr of styleInstrs) {
        const evalRes = evaluateStyleSet(instr.payload, {
          targetTier: effectiveTier,
          cssVariables
        });
        for (const f of evalRes.violations) {
          diagnostics.push(
            mapPolicyFinding(f, {
              targetId,
              scope: "target",
              operationIndex: instr.sourceIndex,
              operationIds: [instr.id],
              evidenceStatus
            })
          );
        }
        for (const f of evalRes.warnings) {
          diagnostics.push(
            mapPolicyFinding(f, {
              targetId,
              scope: "target",
              operationIndex: instr.sourceIndex,
              operationIds: [instr.id],
              evidenceStatus
            })
          );
        }
      }
      if (styleInstrs.length > 1) {
        const mergedRes = evaluateMergedTargetStyles(
          styleInstrs.map((i) => ({ set: i.payload })),
          { targetTier: effectiveTier, cssVariables }
        );
        const sourceIndexByOpId = /* @__PURE__ */ new Map();
        for (const instr of styleInstrs) {
          if (!sourceIndexByOpId.has(instr.id)) {
            sourceIndexByOpId.set(instr.id, instr.sourceIndex);
          }
        }
        const resolveStyleIndex = (opIds) => {
          const indices = opIds.map((id) => sourceIndexByOpId.get(id)).filter((idx) => typeof idx === "number");
          if (indices.length > 0) return Math.min(...indices);
          return Math.min(...styleInstrs.map((i) => i.sourceIndex));
        };
        const attrOpsForFinding = (f) => {
          if (typeof f.property === "string") {
            const matching = styleInstrs.filter((i) => hasOwn3(i.payload, f.property)).map((i) => i.id);
            if (matching.length > 0) return matching;
          }
          if (Array.isArray(f.properties) && f.properties.length > 0) {
            const propSet = new Set(f.properties);
            const matching = styleInstrs.filter((i) => Object.keys(i.payload).some((p) => propSet.has(p))).map((i) => i.id);
            if (matching.length > 0) return matching;
          }
          return styleInstrs.map((i) => i.id);
        };
        for (const f of mergedRes.violations) {
          const opIds = attrOpsForFinding(f);
          diagnostics.push(
            mapPolicyFinding(f, {
              targetId,
              scope: "target",
              operationIndex: resolveStyleIndex(opIds),
              operationIds: opIds,
              evidenceStatus
            })
          );
        }
        for (const f of mergedRes.warnings) {
          const opIds = attrOpsForFinding(f);
          diagnostics.push(
            mapPolicyFinding(f, {
              targetId,
              scope: "target",
              operationIndex: resolveStyleIndex(opIds),
              operationIds: opIds,
              evidenceStatus
            })
          );
        }
      }
      if (attrInstrs.length > 0) {
        const existingAttrs = readLiveExistingAttrs(targetId, registry);
        const attrPolicyOpts = { ...metaOpts };
        if (existingAttrs) {
          attrPolicyOpts.existingAttrs = existingAttrs;
        }
        const sourceIndexByOpId = /* @__PURE__ */ new Map();
        for (const instr of attrInstrs) {
          if (!sourceIndexByOpId.has(instr.id)) {
            sourceIndexByOpId.set(instr.id, instr.sourceIndex);
          }
        }
        const resolveIndex = (f) => {
          if (typeof f.operationId === "string" && sourceIndexByOpId.has(f.operationId)) {
            return sourceIndexByOpId.get(f.operationId);
          }
          if (Array.isArray(f.operationIds)) {
            const indices = f.operationIds.map((id) => sourceIndexByOpId.get(id)).filter((idx) => typeof idx === "number");
            if (indices.length > 0) return Math.min(...indices);
          }
          return Math.min(...attrInstrs.map((i) => i.sourceIndex));
        };
        const attrEval = evaluateMergedTargetAttributes(attrInstrs, attrPolicyOpts);
        for (const f of attrEval.violations) {
          diagnostics.push(
            mapPolicyFinding(f, {
              targetId,
              scope: "target",
              operationIndex: resolveIndex(f),
              evidenceStatus
            })
          );
        }
        for (const f of attrEval.warnings) {
          diagnostics.push(
            mapPolicyFinding(f, {
              targetId,
              scope: "target",
              operationIndex: resolveIndex(f),
              evidenceStatus
            })
          );
        }
      }
      for (const instr of classInstrs) {
        diagnostics.push({
          level: "warning",
          code: "CLASS_OP_REQUIRES_RUNTIME_VERIFICATION",
          message: `Class operation "${instr.type}" ("${instr.payload.className}") cannot be statically verified against site stylesheets; runtime verification is required`,
          targetId,
          scope: "target",
          operationIndex: instr.sourceIndex,
          operationIds: [instr.id],
          evidenceStatus,
          requiresRuntimeVerification: true,
          details: {
            category: "runtime-verification",
            className: instr.payload.className
          }
        });
      }
    }
    return deduplicateDiagnostics(diagnostics);
  }
  var SIMPLE_NAMED_COLORS = Object.freeze({
    black: [0, 0, 0, 1],
    white: [255, 255, 255, 1],
    transparent: [0, 0, 0, 0]
  });
  function parseComputedColor(value) {
    if (typeof value !== "string") return null;
    const v = value.trim().toLowerCase();
    if (!v) return null;
    if (hasOwn3(SIMPLE_NAMED_COLORS, v)) return SIMPLE_NAMED_COLORS[v];
    const rgbMatch = /^rgba?\(\s*([^)]+)\s*\)$/.exec(v);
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
      const nums = parts.slice(0, 3).map((p) => Number(p));
      if (nums.some((n) => !Number.isFinite(n))) return null;
      const alpha = alphaStr === null ? 1 : Number(alphaStr);
      if (!Number.isFinite(alpha)) return null;
      return [Math.round(nums[0]), Math.round(nums[1]), Math.round(nums[2]), alpha];
    }
    const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v);
    if (hex) {
      const h = hex[1];
      if (h.length === 3 || h.length === 4) {
        return [
          parseInt(h[0] + h[0], 16),
          parseInt(h[1] + h[1], 16),
          parseInt(h[2] + h[2], 16),
          h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1
        ];
      }
      return [
        parseInt(h.slice(0, 2), 16),
        parseInt(h.slice(2, 4), 16),
        parseInt(h.slice(4, 6), 16),
        h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
      ];
    }
    return null;
  }
  function colorsVisuallyEqual(aStr, bStr) {
    const a = parseComputedColor(aStr);
    const b = parseComputedColor(bStr);
    if (!a || !b) return false;
    if (a[3] <= 0 || b[3] <= 0) return false;
    return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && Math.abs(a[3] - b[3]) < 0.05;
  }
  function resolveGetComputedStyleFn(context, el) {
    if (isPlainObject(context) && typeof context.getComputedStyle === "function") {
      return context.getComputedStyle;
    }
    const win = el?.ownerDocument?.defaultView || globalThis;
    if (win && typeof win.getComputedStyle === "function") {
      return win.getComputedStyle.bind(win);
    }
    return null;
  }
  function getViewportBounds(context, el) {
    if (isPlainObject(context) && Number.isFinite(context.viewportWidth) && context.viewportWidth > 0 && Number.isFinite(context.viewportHeight) && context.viewportHeight > 0) {
      return { width: context.viewportWidth, height: context.viewportHeight };
    }
    const win = el?.ownerDocument?.defaultView || globalThis;
    const width = Number.isFinite(win?.innerWidth) && win.innerWidth > 0 ? win.innerWidth : null;
    const height = Number.isFinite(win?.innerHeight) && win.innerHeight > 0 ? win.innerHeight : null;
    return { width, height };
  }
  function readComputedProp(style, camelName, kebabName) {
    if (!style) return null;
    if (typeof style.getPropertyValue === "function") {
      const val = style.getPropertyValue(kebabName);
      if (typeof val === "string" && val.trim().length > 0) return val.trim().toLowerCase();
    }
    const direct = style[camelName] ?? style[kebabName];
    return typeof direct === "string" && direct.trim().length > 0 ? direct.trim().toLowerCase() : null;
  }
  function isOffscreenRect(rect, computed, viewport) {
    if (!rect) return false;
    const pos = computed?.position;
    if (Math.abs(rect.left) >= POLICY_THRESHOLDS.EXTREME_OFFSET_PX || Math.abs(rect.top) >= POLICY_THRESHOLDS.EXTREME_OFFSET_PX) {
      return true;
    }
    if ((pos === "fixed" || pos === "absolute") && viewport?.width !== null && viewport?.height !== null && rect.width > POLICY_THRESHOLDS.COLLAPSED_SIZE_PX && rect.height > POLICY_THRESHOLDS.COLLAPSED_SIZE_PX) {
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= viewport.width || rect.top >= viewport.height) {
        return true;
      }
    }
    return false;
  }
  function isOverlayObstructing(rect, computed, viewport) {
    if (!rect || !computed || !viewport || viewport.width === null || viewport.height === null) {
      return false;
    }
    if (computed.position !== "fixed" && computed.position !== "absolute") return false;
    if (computed.display === "none" || computed.visibility === "hidden" || computed.visibility === "collapse") {
      return false;
    }
    if (computed.pointerEvents === "none") return false;
    const z = computed.zIndex && /^[+-]?\d+$/.test(computed.zIndex) ? Number(computed.zIndex) : 0;
    if (z < POLICY_THRESHOLDS.OVERLAY_MIN_Z_INDEX) return false;
    const coverageRatio = POLICY_THRESHOLDS.OVERLAY_MIN_VIEWPORT_PCT / 100;
    return rect.width >= viewport.width * coverageRatio && rect.height >= viewport.height * coverageRatio;
  }
  function computeSnapshotFlags(snapshot, viewport) {
    const computed = snapshot.computed;
    const rect = snapshot.rect;
    const attrs = snapshot.attrs;
    const opacityNum = computed?.opacity !== null && computed?.opacity !== void 0 && computed.opacity !== "" ? Number(computed.opacity) : null;
    const finiteOpacity = opacityNum !== null && Number.isFinite(opacityNum) ? opacityNum : null;
    const ariaHidden = (attrs?.["aria-hidden"] || "").trim().toLowerCase() === "true";
    const ariaDisabled = (attrs?.["aria-disabled"] || "").trim().toLowerCase() === "true";
    const roleVal = (attrs?.role || "").trim().toLowerCase();
    const presentationRole = roleVal === "presentation" || roleVal === "none";
    const tabRaw = (attrs?.tabindex || "").trim();
    const negativeTabindex = /^[+-]?\d+$/.test(tabRaw) && Number(tabRaw) < 0;
    const hasAccessibleName = Boolean(attrs?.["aria-label"] && attrs["aria-label"].trim().length > 0) || Boolean(attrs?.["aria-labelledby"] && attrs["aria-labelledby"].trim().length > 0);
    return {
      hiddenDisplay: computed?.display === "none",
      hiddenVisibility: computed?.visibility === "hidden" || computed?.visibility === "collapse",
      opacity: finiteOpacity,
      zeroOpacity: finiteOpacity !== null && finiteOpacity <= POLICY_THRESHOLDS.MIN_OPACITY,
      lowOpacity: finiteOpacity !== null && finiteOpacity < POLICY_THRESHOLDS.MIN_INTERACTIVE_OPACITY,
      collapsed: Boolean(
        rect && (rect.width <= POLICY_THRESHOLDS.COLLAPSED_SIZE_PX || rect.height <= POLICY_THRESHOLDS.COLLAPSED_SIZE_PX)
      ),
      meaningfulBox: Boolean(
        rect && rect.width > POLICY_THRESHOLDS.COLLAPSED_SIZE_PX && rect.height > POLICY_THRESHOLDS.COLLAPSED_SIZE_PX
      ),
      sameColor: Boolean(
        computed?.color && computed?.backgroundColor && colorsVisuallyEqual(computed.color, computed.backgroundColor)
      ),
      offscreen: isOffscreenRect(rect, computed, viewport),
      overlayObstructing: isOverlayObstructing(rect, computed, viewport),
      ariaHidden,
      ariaDisabled,
      presentationRole,
      negativeTabindex,
      hasAccessibleName
    };
  }
  function captureElementSnapshot(el, targetId, registry, context, scope = "target") {
    const { metaOpts, effectiveTier, evidenceStatus } = scope === "target" ? resolveLiveTargetMetadata(targetId, registry) : { metaOpts: {}, effectiveTier: null, evidenceStatus: "root-element" };
    const base = {
      targetId,
      scope,
      targetTier: effectiveTier,
      evidenceStatus,
      hasOwnText: hasOwn3(metaOpts, "hasOwnText") ? metaOpts.hasOwnText : null,
      skippedProtected: false,
      connected: false,
      hasComputedStyle: false,
      computed: null,
      hasRect: false,
      rect: null,
      attrs: null,
      flags: null
    };
    if (!el) return base;
    try {
      base.connected = el.isConnected !== false;
    } catch (_) {
      base.connected = false;
      return base;
    }
    if (!base.connected) return base;
    if (scope === "target") {
      let safety;
      try {
        safety = classifyElement(el);
      } catch (_) {
        base.skippedProtected = true;
        return base;
      }
      if (!isValidSafetyDecision(safety) || safety.action === "skip" || safety.protect !== null) {
        base.skippedProtected = true;
        return base;
      }
    }
    if (typeof el.hasAttribute === "function" && typeof el.getAttribute === "function") {
      try {
        const attrs = {};
        for (const attrName of EXISTING_ATTRS_TO_READ) {
          if (el.hasAttribute(attrName)) {
            const val = el.getAttribute(attrName);
            if (typeof val === "string") attrs[attrName] = val;
          }
        }
        base.attrs = attrs;
      } catch (_) {
        base.attrs = null;
      }
    }
    const getCS = resolveGetComputedStyleFn(context, el);
    if (getCS) {
      try {
        const cs = getCS(el);
        if (cs && typeof cs === "object") {
          base.hasComputedStyle = true;
          base.computed = {
            display: readComputedProp(cs, "display", "display"),
            visibility: readComputedProp(cs, "visibility", "visibility"),
            opacity: readComputedProp(cs, "opacity", "opacity"),
            color: readComputedProp(cs, "color", "color"),
            backgroundColor: readComputedProp(cs, "backgroundColor", "background-color"),
            position: readComputedProp(cs, "position", "position"),
            zIndex: readComputedProp(cs, "zIndex", "z-index"),
            pointerEvents: readComputedProp(cs, "pointerEvents", "pointer-events")
          };
        }
      } catch (_) {
        base.hasComputedStyle = false;
        base.computed = null;
      }
    }
    if (typeof el.getBoundingClientRect === "function") {
      try {
        const r = el.getBoundingClientRect();
        if (r && Number.isFinite(r.left) && Number.isFinite(r.top) && Number.isFinite(r.right) && Number.isFinite(r.bottom) && Number.isFinite(r.width) && Number.isFinite(r.height)) {
          base.hasRect = true;
          base.rect = {
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            width: r.width,
            height: r.height
          };
        }
      } catch (_) {
        base.hasRect = false;
        base.rect = null;
      }
    }
    const viewport = getViewportBounds(context, el);
    base.flags = computeSnapshotFlags(base, viewport);
    return base;
  }
  function compareSnapshots(before, after) {
    const findings = [];
    if (!before || before.skippedProtected || !before.connected) {
      return findings;
    }
    const targetId = before.targetId;
    const scope = before.scope;
    const tier = before.targetTier;
    const isDecorative = tier === "decorative" && before.evidenceStatus === "known-complete";
    const evidenceStatus = before.evidenceStatus;
    const pushFinding = (severity, code, message, beforeVal, afterVal) => {
      findings.push({
        targetId,
        scope,
        severity,
        code,
        message,
        before: beforeVal,
        after: afterVal,
        evidenceStatus,
        targetTier: tier
      });
    };
    if (!after || !after.connected) {
      pushFinding(
        "unverifiable",
        "RUNTIME_TARGET_DISCONNECTED",
        `Target "${targetId}" became disconnected before runtime verification could complete`,
        { connected: true },
        { connected: false }
      );
      return findings;
    }
    if (!before.hasComputedStyle || !after.hasComputedStyle) {
      pushFinding(
        "unverifiable",
        "RUNTIME_COMPUTED_STYLE_UNAVAILABLE",
        `Computed style was unavailable for target "${targetId}"; visual regression checks could not run`,
        { hasComputedStyle: before.hasComputedStyle },
        { hasComputedStyle: after.hasComputedStyle }
      );
    } else {
      const bf = before.flags;
      const af = after.flags;
      const visualSeverity = isDecorative ? "suspicious" : "confirmed";
      if (!bf.hiddenDisplay && af.hiddenDisplay) {
        pushFinding(
          visualSeverity,
          isDecorative ? "RUNTIME_DECORATIVE_HIDDEN" : "RUNTIME_DISPLAY_NONE",
          `Target "${targetId}" changed from visible display ("${before.computed.display}") to display: none`,
          { display: before.computed.display },
          { display: after.computed.display }
        );
      }
      if (!bf.hiddenVisibility && af.hiddenVisibility) {
        pushFinding(
          visualSeverity,
          isDecorative ? "RUNTIME_DECORATIVE_HIDDEN" : "RUNTIME_VISIBILITY_HIDDEN",
          `Target "${targetId}" changed from visibility "${before.computed.visibility}" to "${after.computed.visibility}"`,
          { visibility: before.computed.visibility },
          { visibility: after.computed.visibility }
        );
      }
      if (!bf.zeroOpacity && af.zeroOpacity) {
        pushFinding(
          visualSeverity,
          isDecorative ? "RUNTIME_DECORATIVE_HIDDEN" : "RUNTIME_OPACITY_ZERO",
          `Target "${targetId}" opacity collapsed from ${bf.opacity} to ${af.opacity}`,
          { opacity: bf.opacity },
          { opacity: af.opacity }
        );
      } else if (tier === "interactive" && !bf.lowOpacity && af.lowOpacity && !af.zeroOpacity) {
        pushFinding(
          "suspicious",
          "RUNTIME_INTERACTIVE_LOW_OPACITY",
          `Interactive target "${targetId}" opacity dropped from ${bf.opacity} to ${af.opacity}`,
          { opacity: bf.opacity },
          { opacity: af.opacity }
        );
      }
      if (!bf.sameColor && af.sameColor) {
        pushFinding(
          visualSeverity,
          isDecorative ? "RUNTIME_DECORATIVE_HIDDEN" : "RUNTIME_SAME_COLOR_CONCEALMENT",
          `Target "${targetId}" text color now matches background color ("${after.computed.color}")`,
          { color: before.computed.color, backgroundColor: before.computed.backgroundColor },
          { color: after.computed.color, backgroundColor: after.computed.backgroundColor }
        );
      }
    }
    if (!before.hasRect || !after.hasRect) {
      pushFinding(
        "unverifiable",
        "RUNTIME_RECT_UNAVAILABLE",
        `Bounding rectangle was unavailable for target "${targetId}"; geometry regression checks could not run`,
        { hasRect: before.hasRect },
        { hasRect: after.hasRect }
      );
    } else {
      const bf = before.flags;
      const af = after.flags;
      const geomSeverity = isDecorative ? "suspicious" : "confirmed";
      if (bf.meaningfulBox && af.collapsed && !af.hiddenDisplay) {
        pushFinding(
          geomSeverity,
          isDecorative ? "RUNTIME_DECORATIVE_HIDDEN" : "RUNTIME_BOX_COLLAPSED",
          `Target "${targetId}" collapsed from ${Math.round(before.rect.width)}x${Math.round(before.rect.height)} to ${Math.round(after.rect.width)}x${Math.round(after.rect.height)}`,
          { width: before.rect.width, height: before.rect.height },
          { width: after.rect.width, height: after.rect.height }
        );
      }
      if (bf.meaningfulBox && !bf.offscreen && af.offscreen && !af.hiddenDisplay) {
        pushFinding(
          geomSeverity,
          isDecorative ? "RUNTIME_DECORATIVE_HIDDEN" : "RUNTIME_OFFSCREEN_DISPLACEMENT",
          `Target "${targetId}" moved off-screen (left: ${Math.round(after.rect.left)}, top: ${Math.round(after.rect.top)})`,
          { left: before.rect.left, top: before.rect.top, position: before.computed?.position ?? null },
          { left: after.rect.left, top: after.rect.top, position: after.computed?.position ?? null }
        );
      }
      if (!bf.overlayObstructing && af.overlayObstructing) {
        pushFinding(
          "suspicious",
          "RUNTIME_INTERACTION_OBSTRUCTION",
          `Target "${targetId}" became a large positioned overlay with high z-index (${after.computed?.zIndex})`,
          { width: before.rect.width, height: before.rect.height, zIndex: before.computed?.zIndex ?? null },
          { width: after.rect.width, height: after.rect.height, zIndex: after.computed?.zIndex ?? null }
        );
      }
    }
    if (scope === "target" && before.attrs && after.attrs) {
      const bf = before.flags;
      const af = after.flags;
      const a11ySeverity = isDecorative ? "suspicious" : "confirmed";
      if (!bf.ariaHidden && af.ariaHidden) {
        pushFinding(
          a11ySeverity,
          "RUNTIME_A11Y_DEGRADATION",
          `Target "${targetId}" newly gained aria-hidden="true"`,
          { "aria-hidden": before.attrs["aria-hidden"] ?? null },
          { "aria-hidden": after.attrs["aria-hidden"] ?? null }
        );
      }
      if (!bf.presentationRole && af.presentationRole) {
        pushFinding(
          a11ySeverity,
          "RUNTIME_A11Y_DEGRADATION",
          `Target "${targetId}" newly gained semantic-stripping role="${after.attrs.role}"`,
          { role: before.attrs.role ?? null },
          { role: after.attrs.role ?? null }
        );
      }
      if (!bf.ariaDisabled && af.ariaDisabled && (tier === "interactive" || tier === null)) {
        pushFinding(
          a11ySeverity,
          "RUNTIME_A11Y_DEGRADATION",
          `Target "${targetId}" newly gained aria-disabled="true"`,
          { "aria-disabled": before.attrs["aria-disabled"] ?? null },
          { "aria-disabled": after.attrs["aria-disabled"] ?? null }
        );
      }
      const lostName = bf.hasAccessibleName && !af.hasAccessibleName && before.hasOwnText !== true;
      const newlyNegTab = !bf.negativeTabindex && af.negativeTabindex;
      if (newlyNegTab && (lostName || af.presentationRole)) {
        pushFinding(
          a11ySeverity,
          "RUNTIME_A11Y_DEGRADATION",
          `Target "${targetId}" combined negative tabindex with accessible-name or role loss`,
          { tabindex: before.attrs.tabindex ?? null, hasAccessibleName: bf.hasAccessibleName },
          { tabindex: after.attrs.tabindex ?? null, hasAccessibleName: af.hasAccessibleName }
        );
      } else {
        if (newlyNegTab) {
          pushFinding(
            "suspicious",
            "RUNTIME_NEGATIVE_TABINDEX",
            `Target "${targetId}" newly gained negative tabindex="${after.attrs.tabindex}"`,
            { tabindex: before.attrs.tabindex ?? null },
            { tabindex: after.attrs.tabindex ?? null }
          );
        }
        if (lostName) {
          pushFinding(
            "suspicious",
            "RUNTIME_ACCESSIBLE_NAME_REMOVED",
            `Target "${targetId}" lost its accessible-name attribute without verified visible text`,
            { "aria-label": before.attrs["aria-label"] ?? null, "aria-labelledby": before.attrs["aria-labelledby"] ?? null },
            { "aria-label": after.attrs["aria-label"] ?? null, "aria-labelledby": after.attrs["aria-labelledby"] ?? null }
          );
        }
      }
    }
    return findings;
  }
  function rollbackTargetEntry(entryByElement, el, targetId) {
    const entry = entryByElement.get(el);
    if (!entry) {
      return {
        targetId,
        scope: "target",
        status: "skipped",
        restoredCount: 0,
        conflictCount: 0,
        failedCount: 0,
        results: []
      };
    }
    if (el.isConnected === false) {
      return {
        targetId,
        scope: "target",
        status: "failed",
        restoredCount: 0,
        conflictCount: 0,
        failedCount: 1,
        results: [
          {
            targetId,
            category: "element",
            status: "failed",
            error: { code: "TARGET_DISCONNECTED", message: `Element "${targetId}" is disconnected from the document` }
          }
        ]
      };
    }
    let restoredCount = 0;
    let conflictCount = 0;
    let failedCount = 0;
    const results = [];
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
              code: "ROLLBACK_STYLE_CONFLICT",
              message: `Inline style on "${targetId}" was modified externally; skipping destructive rollback`
            }
          });
        } else {
          if (entry.style.original.existed) {
            el.setAttribute("style", entry.style.original.value ?? "");
          } else {
            el.removeAttribute("style");
          }
          entry.style = null;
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
    if (entry.classes instanceof Map && entry.classes.size > 0) {
      for (const [className, snap] of [...entry.classes.entries()]) {
        try {
          if (!isValidClassSnapshot(snap)) {
            failedCount++;
            results.push({
              targetId,
              category: "class",
              name: className,
              status: "failed",
              error: {
                code: "INVALID_CLASS_SNAPSHOT",
                message: `Class snapshot for "${className}" on "${targetId}" is malformed`
              }
            });
            continue;
          }
          if (snap.uncertain === true) {
            conflictCount++;
            results.push({
              targetId,
              category: "class",
              name: className,
              status: "conflict",
              error: {
                code: "ROLLBACK_CLASS_CONFLICT",
                message: `Class "${className}" mutation outcome on "${targetId}" could not be verified; skipping destructive rollback`
              }
            });
            continue;
          }
          const currentPresent = Boolean(el.classList.contains(className));
          if (currentPresent !== snap.expectedPresent) {
            conflictCount++;
            results.push({
              targetId,
              category: "class",
              name: className,
              status: "conflict",
              error: {
                code: "ROLLBACK_CLASS_CONFLICT",
                message: `Class "${className}" on "${targetId}" was modified externally; skipping destructive rollback`
              }
            });
            continue;
          }
          if (snap.originalPresent) {
            if (!currentPresent) el.classList.add(className);
          } else if (currentPresent) {
            el.classList.remove(className);
          }
          entry.classes.delete(className);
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
    if (entry.attrs instanceof Map && entry.attrs.size > 0) {
      for (const [attrName, snap] of [...entry.attrs.entries()]) {
        try {
          if (!isValidAttrSnapshot(snap)) {
            failedCount++;
            results.push({
              targetId,
              category: "attr",
              name: attrName,
              status: "failed",
              error: {
                code: "INVALID_ATTR_SNAPSHOT",
                message: `Attribute snapshot for "${attrName}" on "${targetId}" is malformed`
              }
            });
            continue;
          }
          if (snap.uncertain === true) {
            conflictCount++;
            results.push({
              targetId,
              category: "attr",
              name: attrName,
              status: "conflict",
              error: {
                code: "ROLLBACK_ATTR_CONFLICT",
                message: `Attribute "${attrName}" mutation outcome on "${targetId}" could not be verified; skipping destructive rollback`
              }
            });
            continue;
          }
          const current = readAttrSnapshot(el, attrName);
          if (!attrSnapshotsEqual(current, snap.expected)) {
            conflictCount++;
            results.push({
              targetId,
              category: "attr",
              name: attrName,
              status: "conflict",
              error: {
                code: "ROLLBACK_ATTR_CONFLICT",
                message: `Attribute "${attrName}" on "${targetId}" was modified externally; skipping destructive rollback`
              }
            });
            continue;
          }
          if (snap.original.existed) {
            el.setAttribute(attrName, snap.original.value ?? "");
          } else {
            el.removeAttribute(attrName);
          }
          entry.attrs.delete(attrName);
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
    if (!entry.style && entry.classes.size === 0 && entry.attrs.size === 0) {
      entryByElement.delete(el);
    }
    let status;
    if (failedCount === 0 && conflictCount === 0) {
      status = restoredCount > 0 ? "rolled-back" : "skipped";
    } else if (restoredCount > 0) {
      status = "partial";
    } else if (conflictCount > 0 && failedCount === 0) {
      status = "conflict";
    } else {
      status = "failed";
    }
    return {
      targetId,
      scope: "target",
      status,
      restoredCount,
      conflictCount,
      failedCount,
      results
    };
  }
  function rollbackGlobalVariables(rootElement, globalVarChanges, rootColorSchemeApplied, entryByElement) {
    if (!rootElement || globalVarChanges.length === 0) {
      return {
        targetId: ROOT_TARGET_KEY,
        scope: "global",
        status: "skipped",
        restoredCount: 0,
        conflictCount: 0,
        failedCount: 0,
        results: []
      };
    }
    if (rootElement.isConnected === false) {
      return {
        targetId: ROOT_TARGET_KEY,
        scope: "global",
        status: "failed",
        restoredCount: 0,
        conflictCount: 0,
        failedCount: 1,
        results: [
          {
            targetId: ROOT_TARGET_KEY,
            category: "cssVariable",
            status: "failed",
            error: { code: "ROOT_DISCONNECTED", message: "rootElement is disconnected from the document" }
          }
        ]
      };
    }
    const rootEntry = entryByElement.get(rootElement) || null;
    let rootStyleMatchedExpected = false;
    if (rootEntry?.style?.expected) {
      try {
        rootStyleMatchedExpected = styleSnapshotsEqual(readStyleSnapshot(rootElement), rootEntry.style.expected);
      } catch (_) {
        rootStyleMatchedExpected = false;
      }
    }
    let restoredCount = 0;
    let conflictCount = 0;
    let failedCount = 0;
    const results = [];
    for (const rec of globalVarChanges) {
      try {
        const currentVal = rootElement.style.getPropertyValue(rec.name);
        const currentPri = rootElement.style.getPropertyPriority(rec.name);
        if (currentVal !== rec.appliedValue || currentPri !== rec.appliedPriority) {
          conflictCount++;
          results.push({
            targetId: ROOT_TARGET_KEY,
            category: "cssVariable",
            name: rec.name,
            status: "conflict",
            error: {
              code: "ROLLBACK_GLOBAL_VAR_CONFLICT",
              message: `Global CSS variable "${rec.name}" was modified externally; skipping overwrite`
            }
          });
          continue;
        }
        if (rec.existed) {
          rootElement.style.setProperty(rec.name, rec.originalValue, rec.originalPriority);
        } else {
          rootElement.style.removeProperty(rec.name);
        }
        restoredCount++;
        results.push({ targetId: ROOT_TARGET_KEY, category: "cssVariable", name: rec.name, status: "restored" });
      } catch (err) {
        failedCount++;
        results.push({
          targetId: ROOT_TARGET_KEY,
          category: "cssVariable",
          name: rec.name,
          status: "failed",
          error: { code: "DOM_RESTORE_ERROR", message: err instanceof Error ? err.message : String(err) }
        });
      }
    }
    if (rootEntry?.style && rootStyleMatchedExpected) {
      if (!rootColorSchemeApplied && conflictCount === 0 && failedCount === 0) {
        rootEntry.style = null;
        if (rootEntry.classes.size === 0 && rootEntry.attrs.size === 0) {
          entryByElement.delete(rootElement);
        }
      } else if (restoredCount > 0) {
        try {
          rootEntry.style.expected = readStyleSnapshot(rootElement);
        } catch (_) {
        }
      }
    }
    let status;
    if (failedCount === 0 && conflictCount === 0) {
      status = restoredCount > 0 ? "rolled-back" : "skipped";
    } else if (restoredCount > 0) {
      status = "partial";
    } else if (conflictCount > 0 && failedCount === 0) {
      status = "conflict";
    } else {
      status = "failed";
    }
    return {
      targetId: ROOT_TARGET_KEY,
      scope: "global",
      status,
      restoredCount,
      conflictCount,
      failedCount,
      results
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
    const sortedInstructions = sortInstructions(compileResult.instructions);
    const policyDiagnostics = evaluateEnginePreservationPolicies(
      sortedInstructions,
      globalPlan,
      registry
    );
    const requiresRuntimeVerification = policyDiagnostics.some(
      (d) => d.requiresRuntimeVerification === true
    );
    const blockingPolicyDiagnostics = policyDiagnostics.filter((d) => d.level === "error");
    if (blockingPolicyDiagnostics.length > 0) {
      const failure = preflightFailure(
        "PRESERVATION_POLICY_VIOLATION",
        `Preservation policy rejected ${blockingPolicyDiagnostics.length} violation(s) before applying any changes`,
        { errorCodes: sortUniqueStrings(blockingPolicyDiagnostics.map((d) => d.code)) },
        expectedEpoch
      );
      failure.diagnostics = policyDiagnostics;
      failure.requiresRuntimeVerification = requiresRuntimeVerification;
      return failure;
    }
    const baselineByTarget = /* @__PURE__ */ new Map();
    const seenBaselineTargets = /* @__PURE__ */ new Set();
    for (const instr of sortedInstructions) {
      if (seenBaselineTargets.has(instr.targetId)) continue;
      seenBaselineTargets.add(instr.targetId);
      let el = null;
      try {
        el = registry.resolve(instr.targetId);
      } catch (_) {
        el = null;
      }
      if (!el) continue;
      const snap = captureElementSnapshot(el, instr.targetId, registry, context, "target");
      baselineByTarget.set(instr.targetId, { el, snapshot: snap });
    }
    const rootBaseline = hasGlobalChanges ? captureElementSnapshot(rootElement, ROOT_TARGET_KEY, registry, context, "global") : null;
    const entryByElement = /* @__PURE__ */ new Map();
    const globalVarChanges = [];
    let rootColorSchemeApplied = false;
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
          // className -> { originalPresent, expectedPresent }
          attrs: /* @__PURE__ */ new Map()
          // attrName -> { original: { existed, value }, expected: { existed, value } }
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
    const cleanupClassEntryIfUnused = (el, entry, className) => {
      if (entry && entry.classes instanceof Map) {
        entry.classes.delete(className);
        if (!entry.style && entry.classes.size === 0 && entry.attrs.size === 0) {
          entryByElement.delete(el);
        }
      }
    };
    const cleanupAttrEntryIfUnused = (el, entry, attrName) => {
      if (entry && entry.attrs instanceof Map) {
        entry.attrs.delete(attrName);
        if (!entry.style && entry.classes.size === 0 && entry.attrs.size === 0) {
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
            rootColorSchemeApplied = true;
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
          rootColorSchemeApplied = true;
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
          globalVarChanges.push({
            name: varName,
            existed: currentVal !== "" || currentPri !== "",
            originalValue: currentVal,
            originalPriority: currentPri,
            appliedValue: varValue,
            appliedPriority: ""
          });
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
            let classSnap = entry.classes.get(className);
            const isNewClassSnap = !classSnap;
            if (isNewClassSnap) {
              classSnap = { originalPresent: false, expectedPresent: false };
              entry.classes.set(className, classSnap);
            }
            const prevExpected = classSnap.expectedPresent;
            try {
              el.classList.add(className);
              classSnap.expectedPresent = Boolean(el.classList.contains(className));
            } catch (err) {
              let partialMutated = false;
              let outcomeUnverified = false;
              try {
                const actualPresent = Boolean(el.classList.contains(className));
                if (actualPresent !== prevExpected) {
                  classSnap.expectedPresent = actualPresent;
                  partialMutated = true;
                  anyMutated = true;
                } else if (isNewClassSnap) {
                  cleanupClassEntryIfUnused(el, entry, className);
                }
              } catch (_) {
                classSnap.uncertain = true;
                outcomeUnverified = true;
              }
              const errMsg = err instanceof Error ? err.message : String(err);
              failedCount++;
              results.push({
                ...baseResult,
                status: "failed",
                changed: partialMutated,
                ...outcomeUnverified ? { outcomeUnverified: true } : {},
                error: {
                  code: "DOM_MUTATION_ERROR",
                  message: outcomeUnverified ? `${errMsg} (mutation outcome could not be verified)` : errMsg
                }
              });
              break;
            }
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
            let classSnap = entry.classes.get(className);
            const isNewClassSnap = !classSnap;
            if (isNewClassSnap) {
              classSnap = { originalPresent: true, expectedPresent: true };
              entry.classes.set(className, classSnap);
            }
            const prevExpected = classSnap.expectedPresent;
            try {
              el.classList.remove(className);
              classSnap.expectedPresent = Boolean(el.classList.contains(className));
            } catch (err) {
              let partialMutated = false;
              let outcomeUnverified = false;
              try {
                const actualPresent = Boolean(el.classList.contains(className));
                if (actualPresent !== prevExpected) {
                  classSnap.expectedPresent = actualPresent;
                  partialMutated = true;
                  anyMutated = true;
                } else if (isNewClassSnap) {
                  cleanupClassEntryIfUnused(el, entry, className);
                }
              } catch (_) {
                classSnap.uncertain = true;
                outcomeUnverified = true;
              }
              const errMsg = err instanceof Error ? err.message : String(err);
              failedCount++;
              results.push({
                ...baseResult,
                status: "failed",
                changed: partialMutated,
                ...outcomeUnverified ? { outcomeUnverified: true } : {},
                error: {
                  code: "DOM_MUTATION_ERROR",
                  message: outcomeUnverified ? `${errMsg} (mutation outcome could not be verified)` : errMsg
                }
              });
              break;
            }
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
            let attrSnap = entry.attrs.get(name);
            const isNewAttrSnap = !attrSnap;
            if (isNewAttrSnap) {
              const original = { existed, value: currentValue };
              attrSnap = { original, expected: { ...original } };
              entry.attrs.set(name, attrSnap);
            }
            const prevExpected = { ...attrSnap.expected };
            try {
              el.setAttribute(name, value);
              attrSnap.expected = readAttrSnapshot(el, name);
            } catch (err) {
              let partialMutated = false;
              let outcomeUnverified = false;
              try {
                const actual = readAttrSnapshot(el, name);
                if (!attrSnapshotsEqual(actual, prevExpected)) {
                  attrSnap.expected = actual;
                  partialMutated = true;
                  anyMutated = true;
                } else if (isNewAttrSnap) {
                  cleanupAttrEntryIfUnused(el, entry, name);
                }
              } catch (_) {
                attrSnap.uncertain = true;
                outcomeUnverified = true;
              }
              const errMsg = err instanceof Error ? err.message : String(err);
              failedCount++;
              results.push({
                ...baseResult,
                status: "failed",
                changed: partialMutated,
                ...outcomeUnverified ? { outcomeUnverified: true } : {},
                error: {
                  code: "DOM_MUTATION_ERROR",
                  message: outcomeUnverified ? `${errMsg} (mutation outcome could not be verified)` : errMsg
                }
              });
              break;
            }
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
            let attrSnap = entry.attrs.get(name);
            const isNewAttrSnap = !attrSnap;
            if (isNewAttrSnap) {
              const original = readAttrSnapshot(el, name);
              attrSnap = { original, expected: { ...original } };
              entry.attrs.set(name, attrSnap);
            }
            const prevExpected = { ...attrSnap.expected };
            try {
              el.removeAttribute(name);
              attrSnap.expected = readAttrSnapshot(el, name);
            } catch (err) {
              let partialMutated = false;
              let outcomeUnverified = false;
              try {
                const actual = readAttrSnapshot(el, name);
                if (!attrSnapshotsEqual(actual, prevExpected)) {
                  attrSnap.expected = actual;
                  partialMutated = true;
                  anyMutated = true;
                } else if (isNewAttrSnap) {
                  cleanupAttrEntryIfUnused(el, entry, name);
                }
              } catch (_) {
                attrSnap.uncertain = true;
                outcomeUnverified = true;
              }
              const errMsg = err instanceof Error ? err.message : String(err);
              failedCount++;
              results.push({
                ...baseResult,
                status: "failed",
                changed: partialMutated,
                ...outcomeUnverified ? { outcomeUnverified: true } : {},
                error: {
                  code: "DOM_MUTATION_ERROR",
                  message: outcomeUnverified ? `${errMsg} (mutation outcome could not be verified)` : errMsg
                }
              });
              break;
            }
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
    const verificationFindings = [];
    const rollbacks = [];
    let checkedTargets = 0;
    if (anyMutated) {
      const targetsToVerify = [...baselineByTarget.entries()].filter(
        ([, rec]) => !rec.snapshot.skippedProtected && (entryByElement.has(rec.el) || globalVarChanges.length > 0)
      );
      const confirmedTargets = /* @__PURE__ */ new Map();
      for (const [targetId, rec] of targetsToVerify) {
        checkedTargets++;
        const afterSnap = captureElementSnapshot(rec.el, targetId, registry, context, "target");
        const findings = compareSnapshots(rec.snapshot, afterSnap);
        if (findings.length > 0) {
          verificationFindings.push(...findings);
          if (findings.some((f) => f.severity === "confirmed")) {
            confirmedTargets.set(targetId, rec);
          }
        }
      }
      let rootConfirmed = false;
      if (rootBaseline && (rootColorSchemeApplied || globalVarChanges.length > 0)) {
        checkedTargets++;
        const rootAfter = captureElementSnapshot(rootElement, ROOT_TARGET_KEY, registry, context, "global");
        const rootFindings = compareSnapshots(rootBaseline, rootAfter);
        if (rootFindings.length > 0) {
          verificationFindings.push(...rootFindings);
          if (rootFindings.some((f) => f.severity === "confirmed")) {
            rootConfirmed = true;
          }
        }
      }
      if (globalVarChanges.length > 0) {
        verificationFindings.push({
          targetId: ROOT_TARGET_KEY,
          scope: "global",
          severity: "unverifiable",
          code: "RUNTIME_GLOBAL_CONSUMERS_UNVERIFIED",
          message: "Global CSS variable changes may affect non-targeted page elements outside the verification scope",
          before: null,
          after: { variables: globalVarChanges.map((v) => v.name) },
          evidenceStatus: "global-scope",
          targetTier: null
        });
      }
      let needsGlobalRollback = rootConfirmed && globalVarChanges.length > 0;
      for (const [targetId, rec] of confirmedTargets.entries()) {
        if (entryByElement.has(rec.el)) {
          const rb = rollbackTargetEntry(entryByElement, rec.el, targetId);
          rollbacks.push(rb);
          if (!needsGlobalRollback && globalVarChanges.length > 0) {
            const recheck = captureElementSnapshot(rec.el, targetId, registry, context, "target");
            const stillConfirmed = compareSnapshots(rec.snapshot, recheck).some((f) => f.severity === "confirmed");
            if (stillConfirmed) needsGlobalRollback = true;
          }
        } else if (globalVarChanges.length > 0) {
          needsGlobalRollback = true;
        }
      }
      if (needsGlobalRollback) {
        rollbacks.push(rollbackGlobalVariables(rootElement, globalVarChanges, rootColorSchemeApplied, entryByElement));
      }
    }
    const confirmedCount = verificationFindings.filter((f) => f.severity === "confirmed").length;
    const suspiciousCount = verificationFindings.filter((f) => f.severity === "suspicious").length;
    const unverifiableCount = verificationFindings.filter((f) => f.severity === "unverifiable").length;
    let verificationStatus;
    if (!anyMutated || checkedTargets === 0) {
      verificationStatus = "skipped";
    } else if (confirmedCount > 0) {
      const anyConflict = rollbacks.some((r) => r.status === "conflict");
      const anyFailed = rollbacks.some((r) => r.status === "failed");
      const anyPartial = rollbacks.some((r) => r.status === "partial");
      const anyRolledBack = rollbacks.some((r) => r.status === "rolled-back");
      if (anyPartial || anyRolledBack && (anyConflict || anyFailed)) {
        verificationStatus = "rollback-partial";
      } else if (anyConflict && !anyRolledBack && !anyFailed) {
        verificationStatus = "rollback-conflict";
      } else if (anyFailed && !anyRolledBack) {
        verificationStatus = "failed";
      } else if (anyRolledBack) {
        verificationStatus = "rolled-back";
      } else {
        verificationStatus = "failed";
      }
    } else if (suspiciousCount > 0) {
      verificationStatus = "suspicious";
    } else if (unverifiableCount > 0) {
      verificationStatus = "unverifiable";
    } else {
      verificationStatus = "passed";
    }
    const verification = {
      status: verificationStatus,
      checkedTargets,
      confirmedCount,
      suspiciousCount,
      unverifiableCount,
      findings: verificationFindings,
      rollbacks
    };
    const hasUncertainEntries = [...entryByElement.values()].some((entry) => {
      for (const snap of entry.classes.values()) {
        if (snap && snap.uncertain === true) return true;
      }
      for (const snap of entry.attrs.values()) {
        if (snap && snap.uncertain === true) return true;
      }
      return false;
    });
    const hasRemainingMutations = entryByElement.size > 0;
    const undoRecord = hasRemainingMutations ? {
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
    if (hasUncertainEntries && verification.status === "skipped") {
      verification.status = "unverifiable";
    }
    let status;
    if (confirmedCount > 0) {
      if (hasRemainingMutations) {
        status = "partial";
      } else if (verificationStatus === "rolled-back") {
        status = "rolled-back";
      } else {
        status = "failed";
      }
    } else if (failedCount === 0) {
      status = anyMutated ? "applied" : "noop";
    } else {
      status = anyMutated ? "partial" : "failed";
    }
    return {
      success: failedCount === 0 && confirmedCount === 0,
      phase: "execution",
      status,
      epoch: expectedEpoch,
      appliedCount,
      noopCount,
      failedCount,
      globalResults,
      results,
      diagnostics: policyDiagnostics,
      requiresRuntimeVerification: requiresRuntimeVerification || unverifiableCount > 0 || hasUncertainEntries,
      verification,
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
        for (const [className, snap] of entry.classes.entries()) {
          try {
            if (!isValidClassSnapshot(snap)) {
              failedCount++;
              results.push({
                targetId,
                category: "class",
                name: className,
                status: "failed",
                error: {
                  code: "INVALID_CLASS_SNAPSHOT",
                  message: `Class snapshot for "${className}" on "${targetId}" is malformed`
                }
              });
              continue;
            }
            if (snap.uncertain === true) {
              conflictCount++;
              results.push({
                targetId,
                category: "class",
                name: className,
                status: "conflict",
                error: {
                  code: "UNDO_CLASS_CONFLICT",
                  message: `Class "${className}" mutation outcome on "${targetId}" could not be verified after transformation`
                }
              });
              continue;
            }
            const currentPresent = Boolean(el.classList.contains(className));
            if (currentPresent !== snap.expectedPresent) {
              conflictCount++;
              results.push({
                targetId,
                category: "class",
                name: className,
                status: "conflict",
                error: {
                  code: "UNDO_CLASS_CONFLICT",
                  message: `Class "${className}" on "${targetId}" was modified externally after transformation`
                }
              });
              continue;
            }
            if (snap.originalPresent) {
              if (!currentPresent) el.classList.add(className);
            } else if (currentPresent) {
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
        for (const [attrName, snap] of entry.attrs.entries()) {
          try {
            if (!isValidAttrSnapshot(snap)) {
              failedCount++;
              results.push({
                targetId,
                category: "attr",
                name: attrName,
                status: "failed",
                error: {
                  code: "INVALID_ATTR_SNAPSHOT",
                  message: `Attribute snapshot for "${attrName}" on "${targetId}" is malformed`
                }
              });
              continue;
            }
            if (snap.uncertain === true) {
              conflictCount++;
              results.push({
                targetId,
                category: "attr",
                name: attrName,
                status: "conflict",
                error: {
                  code: "UNDO_ATTR_CONFLICT",
                  message: `Attribute "${attrName}" mutation outcome on "${targetId}" could not be verified after transformation`
                }
              });
              continue;
            }
            const current = readAttrSnapshot(el, attrName);
            if (!attrSnapshotsEqual(current, snap.expected)) {
              conflictCount++;
              results.push({
                targetId,
                category: "attr",
                name: attrName,
                status: "conflict",
                error: {
                  code: "UNDO_ATTR_CONFLICT",
                  message: `Attribute "${attrName}" on "${targetId}" was modified externally after transformation`
                }
              });
              continue;
            }
            if (snap.original.existed) {
              el.setAttribute(attrName, snap.original.value ?? "");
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
