// @nts-check
import { shouldIgnoredExportDeclarationOmitSemicolon } from "../semicolon/should-omit-semicolon.js";
import { createTypeCheckFunction } from "../utilities/create-type-check-function.js";
import {
  classPropertyTypes,
  isExportDeclaration,
} from "../utilities/node-types.js";
import { locEndWithFullText } from "./end-with-full-text.js";
import { locStart } from "./start.js";

/**
@import {Node, Comment, NodeMap} from "../types/estree.js";
@typedef {typeof locEnd} LocEnd
*/

/**
@template {Node} [InputNode = Node]
@typedef {(node: InputNode) => number} LocEndOverride
*/

const BREAK_KEYWORD_LENGTH = "break".length;
const CONTINUE_KEYWORD_LENGTH = "continue".length;
const DEBUGGER_KEYWORD_LENGTH = "debugger".length;

const overrideBreakOrContinueEnd =
  /**
  @param {BREAK_KEYWORD_LENGTH | CONTINUE_KEYWORD_LENGTH} keywordLength
  @returns {LocEndOverride<NodeMap["BreakStatement"] | NodeMap["ContinueStatement"]>}
  */
  (keywordLength) => /** @returns {number} */ (/** @type {import("../types/estree.js").Node} */ node) =>
    node.label ? locEnd(node.label) : locStart(node) + keywordLength;
/** @type {LocEndOverride} */
const getContentEnd = /** @returns {number | undefined} */ (/** @type {import("../types/estree.js").Node} */ node) => node.__contentEnd ?? locEndWithFullText(node);

const nodeTypesWithContentEnd = /** @type {const} */ ([
  // Statements
  "ExpressionStatement",
  "Directive",
  "ImportDeclaration",
  "ExportDefaultDeclaration",
  "ExportNamedDeclaration",
  "ExportAllDeclaration",
  "ReturnStatement",
  "ThrowStatement",
  "DoWhileStatement",

  // Properties
  ...classPropertyTypes,
]);
const isNodeTypesWithContentEnd = createTypeCheckFunction(
  nodeTypesWithContentEnd,
);

const overrides =
  // @ts-expect-error -- Unknown
  new Map([
    ["BreakStatement", overrideBreakOrContinueEnd(BREAK_KEYWORD_LENGTH)],
    ["ContinueStatement", overrideBreakOrContinueEnd(CONTINUE_KEYWORD_LENGTH)],
    ["DebuggerStatement", (/** @type {import("../types/estree.js").Node} */ node) => locStart(node) + DEBUGGER_KEYWORD_LENGTH],
    // @ts-expect-error -- ignore
    ["VariableDeclaration", /** @returns {number} */ (/** @type {import("../types/estree.js").Node} */ node) => locEnd(/** @type {import("../types/estree.js").Node[]} */ (node.declarations).at(-1))],
    ...nodeTypesWithContentEnd.map((type) => [type, getContentEnd]),
  ]);

const shouldAddContentEnd = /** @returns {boolean} */ (/** @type {import("../types/estree.js").Node} */ node) =>
  isNodeTypesWithContentEnd(node) &&
  !(
    isExportDeclaration(node) &&
    shouldIgnoredExportDeclarationOmitSemicolon(node)
  );

/**
@param {import("../types/estree.js").Node} node
@return {number}
*/
function locEnd(node) {
  const { type } = node;

  // Effected by children
  if (type === "IfStatement") {
    return locEnd(node.alternate ?? node.consequent);
  }

  if (
    type === "ForInStatement" ||
    type === "ForOfStatement" ||
    type === "ForStatement" ||
    type === "LabeledStatement" ||
    type === "WithStatement" ||
    type === "WhileStatement"
  ) {
    return locEnd(node.body);
  }

  return (
    overrides.get(type)?.(
      // @ts-expect-error -- Comment types
      node,
    ) ?? locEndWithFullText(node)
  );
}

export { locEnd, shouldAddContentEnd };
