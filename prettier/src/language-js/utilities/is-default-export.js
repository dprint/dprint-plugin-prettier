// @nts-check
const isDefaultExport = /** @returns {boolean} */ (/** @type {import("../types/estree.js").Node} */ node) =>
  node.type === "ExportDefaultDeclaration" ||
  (node.type === "DeclareExportDeclaration" && node.default);

export { isDefaultExport };
