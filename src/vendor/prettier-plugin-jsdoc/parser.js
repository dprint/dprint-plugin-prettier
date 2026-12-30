// @nts-check
import { parse, tokenizers } from "comment-parser";
import { fromMarkdown } from "mdast-util-from-markdown";
import { addStarsToTheBeginningOfTheLines, convertToModernType, formatType, detectEndOfLine, findPluginByParser, isDefaultTag, } from "./utils.js";
import { DESCRIPTION, PARAM, RETURNS, EXAMPLE, IMPORT, SEE } from "./tags.js";
import { TAGS_DESCRIPTION_NEEDED, TAGS_GROUP_HEAD, TAGS_GROUP_CONDITION, TAGS_NAMELESS, TAGS_ORDER, TAGS_SYNONYMS, TAGS_TYPELESS, TAGS_VERTICALLY_ALIGN_ABLE, } from "./roles.js";
import { stringify } from "./stringify.js";
import { SPACE_TAG_DATA } from "./tags.js";
const { name: nameTokenizer, tag: tagTokenizer, type: typeTokenizer, description: descriptionTokenizer, } = tokenizers;
/** @link https://prettier.io/docs/en/api.html#custom-parser-api} */
export const getParser = (originalParse, /** @type {string | undefined} */ parserName) => async function jsdocParser(/** @type {string} */ text, parsersOrOptions, maybeOptions) {
    let options = (maybeOptions ?? parsersOrOptions);
    const prettierParse = findPluginByParser(parserName, options)?.parse || originalParse;
    const ast = (await prettierParse(text, options));
    options = {
        ...options,
        printWidth: options.jsdocPrintWidth ?? options.printWidth,
        jsdocEmptyCommentStrategy: options.jsdocEmptyCommentStrategy ?? "remove",
    };
    const eol = options.endOfLine === "auto" ? detectEndOfLine(text) : options.endOfLine;
    options = { ...options, endOfLine: "lf" };
    // Ensure comments array exists (some plugins might not provide it)
    if (!ast.comments) {
        ast.comments = [];
    }
    await Promise.all(ast.comments.map(async (comment) => {
        if (!isBlockComment(comment) ||
            hasMergeConflictMarkers(comment.value)) {
            return;
        }
        const paramsOrder = getParamsOrders(text, comment);
        const originalValue = comment.value;
        /** Issue: https://github.com/hosseinmd/prettier-plugin-jsdoc/issues/18 */
        comment.value = comment.value.replace(/^([*]+)/g, "*");
        // Create the full comment string with line ends normalized to \n
        // This means that all following code can assume \n and should only use
        // \n.
        const commentString = `/*${comment.value.replace(/\r\n?/g, "\n")}*/`;
        /**
         * Check if this comment block is a JSDoc. Based on:
         * https://github.com/jsdoc/jsdoc/blob/master/packages/jsdoc/plugins/commentsOnly.js
         */
        if (!/^\/\*\*[\s\S]+?\*\/$/.test(commentString))
            return;
        const parsed = parse(commentString, {
            spacing: "preserve",
            tokenizers: [
                tagTokenizer(),
                (spec) => {
                    if (isDefaultTag(spec.tag)) {
                        return spec;
                    }
                    return typeTokenizer("preserve")(spec);
                },
                (spec) => {
                    // A query string is part of the URL, not a parameter default.
                    if (spec.tag.toLowerCase() === SEE &&
                        /^https?:\/\/\S*=/i.test(spec.source[0].tokens.description)) {
                        return spec;
                    }
                    return nameTokenizer()(spec);
                },
                descriptionTokenizer("preserve"),
            ],
        })[0];
        comment.value = "";
        if (!parsed) {
            // Error on commentParser
            return;
        }
        mergeDecoratorsIntoExamples(parsed);
        normalizeTags(parsed);
        convertCommentDescToDescTag(parsed);
        const commentContentPrintWidth = getIndentationWidth(comment, text, options, ast);
        let maxTagTitleLength = 0;
        let maxTagTypeLength = 0;
        let maxTagNameLength = 0;
        let tags = parsed.tags
            // Prepare tags data
            .map(({ type, optional, ...rest }) => {
            if (type) {
                /**
                 * Convert optional to standard
                 * https://jsdoc.app/tags-type.html#:~:text=Optional%20parameter
                 */
                type = type.replace(/[=]$/, /** @returns {string} */ () => {
                    optional = true;
                    return "";
                });
                type = convertToModernType(type);
            }
            return {
                ...rest,
                type,
                optional,
            };
        });
        // Group tags
        tags = sortTags(tags, paramsOrder, {
            ...options,
            printWidth: commentContentPrintWidth,
        });
        if (options.jsdocSeparateReturnsFromParam) {
            tags = tags.flatMap((tag, index) => {
                if (tag.tag === RETURNS && tags[index - 1]?.tag === PARAM) {
                    return [SPACE_TAG_DATA, tag];
                }
                return [tag];
            });
        }
        if (options.jsdocAddDefaultToDescription) {
            tags = tags.map(addDefaultValueToDescription);
        }
        tags = await Promise.all(tags
            .map(assignOptionalAndDefaultToName)
            .map(async ({ type, ...rest }) => {
            if (type) {
                type = await formatType(type, {
                    ...options,
                    printWidth: commentContentPrintWidth,
                });
            }
            return {
                ...rest,
                type,
            };
        })).then((formattedTags) => formattedTags.map(({ type, name, description, tag, ...rest }) => {
            const isVerticallyAlignAbleTags = TAGS_VERTICALLY_ALIGN_ABLE.includes(tag);
            if (isVerticallyAlignAbleTags) {
                maxTagTitleLength = Math.max(maxTagTitleLength, tag.length);
                maxTagTypeLength = Math.max(maxTagTypeLength, type.length);
                maxTagNameLength = Math.max(maxTagNameLength, name.length);
            }
            return {
                type,
                name,
                description,
                tag,
                ...rest,
            };
        }));
        if (options.jsdocSeparateTagGroups) {
            tags = tags.flatMap((tag, index) => {
                const prevTag = tags[index - 1];
                if (prevTag &&
                    prevTag.tag !== DESCRIPTION &&
                    prevTag.tag !== EXAMPLE &&
                    prevTag.tag !== SPACE_TAG_DATA.tag &&
                    tag.tag !== SPACE_TAG_DATA.tag &&
                    prevTag.tag !== tag.tag) {
                    return [SPACE_TAG_DATA, tag];
                }
                return [tag];
            });
        }
        const filteredTags = tags.filter(/** @returns {boolean} */ ({ description, tag }) => {
            if (!description && TAGS_DESCRIPTION_NEEDED.includes(tag)) {
                return false;
            }
            return true;
        });
        // Create final jsDoc string
        for (const [tagIndex, tagData] of filteredTags.entries()) {
            const formattedTag = await stringify(tagData, tagIndex, filteredTags, { ...options, printWidth: commentContentPrintWidth }, maxTagTitleLength, maxTagTypeLength, maxTagNameLength);
            comment.value += formattedTag;
        }
        comment.value = comment.value
            .trimEnd()
            // A `*/` in the formatted text would end the comment early
            .replace(/\*\//g, "*\\/");
        if (comment.value) {
            comment.value = addStarsToTheBeginningOfTheLines(originalValue, comment.value, options);
        }
        if (eol === "cr") {
            comment.value = comment.value.replace(/\n/g, "\r");
        }
        else if (eol === "crlf") {
            comment.value = comment.value.replace(/\n/g, "\r\n");
        }
    }));
    if (options.jsdocEmptyCommentStrategy === "remove") {
        ast.comments = ast.comments.filter(/** @returns {boolean} */ (comment) => !(isBlockComment(comment) && !comment.value));
    }
    return ast;
};
function sortTags(tags, paramsOrder, options) {
    let canGroupNextTags = false;
    let shouldSortAgain = false;
    const importDetailsBySource = {};
    const tagGroups = tags.reduce((tagGroups, cur) => {
        if (tagGroups.length === 0 ||
            (TAGS_GROUP_HEAD.includes(cur.tag) && canGroupNextTags)) {
            canGroupNextTags = false;
            tagGroups.push([]);
        }
        if (TAGS_GROUP_CONDITION.includes(cur.tag)) {
            canGroupNextTags = true;
        }
        if (options.jsdocFormatImports && cur.tag === IMPORT) {
            const importDetails = getImportDetails(cur);
            if (importDetails) {
                // a namespace or attributes only belong to their own tag
                if (options.jsdocMergeImports &&
                    !importDetails.namespaceImport &&
                    !importDetails.attributes) {
                    const existingImport = importDetailsBySource[importDetails.src];
                    if (existingImport) {
                        importDetailsBySource[importDetails.src].push(importDetails);
                        // do not add duplicate import tags to tagGroups
                        return tagGroups;
                    }
                    importDetailsBySource[importDetails.src] = [importDetails];
                }
                else {
                    writeImportDetailsToSpec(importDetails, options);
                }
            }
        }
        tagGroups[tagGroups.length - 1].push(cur);
        return tagGroups;
    }, []);
    // Merge the import details for a given src into a printable tag description
    if (options.jsdocFormatImports && options.jsdocMergeImports) {
        Object.keys(importDetailsBySource).forEach((src) => {
            const importDetails = importDetailsBySource[src];
            // the first spec is the only one added to tagGroups
            const firstImpSpec = importDetails[0].spec;
            const { defaultImport, namedImports } = importDetails.reduce((prev, curr) => {
                prev.namedImports.push(...curr.namedImports);
                // NB: the last default import encountered will be the one used
                if (curr.defaultImport)
                    prev.defaultImport = curr.defaultImport;
                return prev;
            }, { namedImports: [], defaultImport: undefined });
            writeImportDetailsToSpec({ src, defaultImport, namedImports, spec: firstImpSpec }, options);
        });
    }
    tags = tagGroups.flatMap((tagGroup, index, array) => {
        // sort tags within groups
        tagGroup.sort(/** @returns {number} */ (a, b) => {
            if (paramsOrder &&
                paramsOrder.length > 1 &&
                a.tag === PARAM &&
                b.tag === PARAM) {
                const aIndex = paramsOrder.indexOf(a.name);
                const bIndex = paramsOrder.indexOf(b.name);
                if (aIndex > -1 && bIndex > -1) {
                    //sort params
                    return aIndex - bIndex;
                }
                return 0;
            }
            // sorts imports by source and places third party modes at the top
            if (options.jsdocFormatImports && a.tag === IMPORT && b.tag === IMPORT) {
                const aSrc = getImportSource(a);
                const bSrc = getImportSource(b);
                const aVal = aSrc.startsWith(".") ? 1 : 0;
                const bVal = bSrc.startsWith(".") ? 1 : 0;
                if (aVal === bVal)
                    return aSrc.localeCompare(bSrc);
                return aVal - bVal;
            }
            return (getTagOrderWeight(a.tag, options) - getTagOrderWeight(b.tag, options));
        });
        // add an empty line between groups
        if (array.length - 1 !== index) {
            tagGroup.push(SPACE_TAG_DATA);
        }
        if (index > 0 &&
            tagGroup[0]?.tag &&
            !TAGS_GROUP_HEAD.includes(tagGroup[0].tag)) {
            shouldSortAgain = true;
        }
        return tagGroup;
    });
    return shouldSortAgain ? sortTags(tags, paramsOrder, options) : tags;
}
/**
 * Control order of tags by weights. Smaller value brings tag higher.
 */
/** @returns {number} */ function getTagOrderWeight(/** @type {string} */ tag, options) {
    if (tag === DESCRIPTION && !options.jsdocDescriptionTag) {
        return -1;
    }
    let index;
    if (options.jsdocTagsOrder?.[tag] !== undefined) {
        index = options.jsdocTagsOrder[tag];
    }
    else {
        index = TAGS_ORDER[tag];
    }
    return index === undefined ? TAGS_ORDER.other : index;
}
/** @returns {boolean} */ function isBlockComment(comment) {
    return comment.type === "CommentBlock" || comment.type === "Block";
}
const MERGE_CONFLICT_START = /^<{7}(?:\s|$)/;
const MERGE_CONFLICT_SEPARATOR = /^={7}$/;
const MERGE_CONFLICT_END = /^>{7}(?:\s|$)/;
/** @returns {boolean} */ function hasMergeConflictMarkers(/** @type {string} */ commentValue) {
    const lines = commentValue.split(/\r\n?|\n/).map(/** @returns {string} */ (line) => line
        .trimStart()
        .replace(/^\*\s?/, "")
        .trimEnd());
    const startIndex = lines.findIndex(/** @returns {boolean} */ (line) => MERGE_CONFLICT_START.test(line));
    if (startIndex === -1)
        return false;
    const separatorIndex = lines.findIndex(/** @returns {boolean} */ (line, index) => index > startIndex && MERGE_CONFLICT_SEPARATOR.test(line));
    if (separatorIndex === -1)
        return false;
    return lines.some(/** @returns {boolean} */ (line, index) => index > separatorIndex && MERGE_CONFLICT_END.test(line));
}
/**
 * Comments are wrapped during parsing, before Prettier re-indents the code.
 * Estimate the indentation of the printed comment from the AST so misindented
 * input is wrapped for the column Prettier will actually use (and formatting
 * is idempotent).
 */
const INDENTED_NODE_TYPES = new Set([
    "BlockStatement",
    "ClassBody",
    "ObjectExpression",
    "ArrayExpression",
    "TSInterfaceBody",
    "TSEnumBody",
    "TSTypeLiteral",
    "SwitchStatement",
    "SwitchCase",
]);
// Prettier hugs these call arguments on the call's line, so the call itself
// does not add an indentation level for content inside them.
const SELF_INDENTING_ARGUMENT_TYPES = new Set([
    "FunctionExpression",
    "ArrowFunctionExpression",
    "ObjectExpression",
    "ArrayExpression",
    "ClassExpression",
]);
/** @returns {number} */ function getIndentationWidth(comment, /** @type {string} */ text, options, ast) {
    let indentation;
    if (ast) {
        const commentStart = comment.start ?? comment.range?.[0];
        if (commentStart !== undefined) {
            indentation =
                getAstIndentationLevel(ast, commentStart) * options.tabWidth;
        }
    }
    if (indentation === undefined) {
        const line = text.split(/\r\n?|\n/g)[comment.loc.start.line - 1];
        let spaces = 0;
        let tabs = 0;
        for (let i = comment.loc.start.column - 1; i >= 0; i--) {
            const c = line[i];
            if (c === " ") {
                spaces++;
            }
            else if (c === "\t") {
                tabs++;
            }
            else {
                break;
            }
        }
        indentation = spaces + tabs * options.tabWidth;
    }
    return options.printWidth - indentation - " * ".length;
}
/** @returns {boolean} */ function containsOffset(node, /** @type {number} */ offset) {
    if (!node || typeof node !== "object")
        return false;
    const { start, end, range } = node;
    const [nodeStart, nodeEnd] = typeof start === "number" && typeof end === "number"
        ? [start, end]
        : Array.isArray(range) && range.length >= 2
            ? range
            : [];
    return (typeof nodeStart === "number" &&
        typeof nodeEnd === "number" &&
        nodeStart <= offset &&
        offset <= nodeEnd);
}
/** @returns {number} */ function getAstIndentationLevel(ast, /** @type {number} */ offset) {
    const steps = [];
    let current = ast;
    const skippedKeys = new Set([
        "loc",
        "range",
        "comments",
        "tokens",
        "errors",
        "parent",
        "type",
        "start",
        "end",
    ]);
    while (current && typeof current === "object") {
        if (Array.isArray(current)) {
            current = current.find((item) => containsOffset(item, offset));
            continue;
        }
        const node = current;
        if (!containsOffset(node, offset))
            break;
        const step = { node };
        steps.push(step);
        let next;
        let nextKey;
        for (const [key, value] of Object.entries(node)) {
            if (skippedKeys.has(key) || !value || typeof value !== "object") {
                continue;
            }
            if (Array.isArray(value)) {
                const child = value.find((item) => containsOffset(item, offset));
                if (child) {
                    next = child;
                    nextKey = key;
                    break;
                }
            }
            else if (containsOffset(value, offset)) {
                next = value;
                nextKey = key;
                break;
            }
        }
        if (!next)
            break;
        step.childKey = nextKey;
        step.childType = next.type;
        current = next;
    }
    let level = 0;
    for (const { node, childKey, childType } of steps) {
        if (typeof node.type !== "string")
            continue;
        if (INDENTED_NODE_TYPES.has(node.type)) {
            level++;
        }
        else if (node.type === "CallExpression" || node.type === "NewExpression") {
            if (childKey === "arguments" &&
                (!childType || !SELF_INDENTING_ARGUMENT_TYPES.has(childType))) {
                level++;
            }
        }
    }
    return level;
}
const TAGS_ORDER_ENTRIES = Object.entries(TAGS_ORDER);
/**
 * This will adjust the casing of tag titles, resolve synonyms, fix
 * incorrectly parsed tags, correct incorrectly assigned names and types, and
 * trim spaces.
 *
 * @param parsed
 */
/**
 * `comment-parser` starts a new tag at every line which begins with `@`. Add the
 * decorators of an example back to the example they were cut from.
 */
function mergeDecoratorsIntoExamples(parsed) {
    parsed.tags = parsed.tags.reduce((tags, tag) => {
        const previous = tags[tags.length - 1];
        if (previous && isExample(previous) && isDecorator(tag, previous)) {
            previous.description += `\n${getSourceText(tag.source)}`;
        }
        else {
            tags.push(tag);
        }
        return tags;
    }, []);
}
/** The text of a tag as it is written, without the stars and the closing line. */
/** @returns {string} */ function getSourceText(source) {
    return source
        .filter(({ tokens }) => tokens.tag || tokens.description || !tokens.end)
        .map(/** @returns {string} */ ({ tokens }) => [
        tokens.delimiter ? tokens.postDelimiter.slice(1) : tokens.start,
        tokens.tag,
        tokens.postTag,
        tokens.type,
        tokens.postType,
        tokens.name,
        tokens.postName,
        tokens.description,
    ].join(""))
        .join("\n");
}
/** @returns {boolean} */ function isExample({ tag }) {
    const lower = tag.toLowerCase();
    return lower === EXAMPLE || lower === "examples";
}
/**
 * A decorator is either called or indented deeper than the example tag. The
 * names are case-sensitive, `@Param()` is a decorator and `@param` is a tag.
 */
/** @returns {boolean} */ function isDecorator({ tag, source }, example) {
    const [name] = /^[\w$.]*/.exec(tag);
    if (!name || name in TAGS_ORDER || name in TAGS_SYNONYMS)
        return false;
    if (tag[name.length] === "(")
        return true;
    const { tokens } = source[0];
    const { tokens: exampleTokens } = example.source[0];
    return tokens.delimiter && exampleTokens.delimiter
        ? tokens.postDelimiter.length > exampleTokens.postDelimiter.length
        : !tokens.delimiter &&
            !exampleTokens.delimiter &&
            tokens.start.length > exampleTokens.start.length;
}
function normalizeTags(parsed) {
    parsed.tags = parsed.tags.map(({ tag, type, name, description, default: _default, optional, source, ...rest }) => {
        tag = tag || "";
        type = type || "";
        name = name || "";
        description = description || "";
        _default = _default?.trim();
        /** When the space between tag and type is missing */
        const tagSticksToType = tag.indexOf("{");
        if (tagSticksToType !== -1 && tag[tag.length - 1] === "}") {
            type = tag.slice(tagSticksToType + 1, -1) + " " + type;
            tag = tag.slice(0, tagSticksToType);
        }
        tag = tag.trim();
        const lower = tag.toLowerCase();
        const tagIndex = TAGS_ORDER_ENTRIES.findIndex(/** @returns {boolean} */ ([key]) => key.toLowerCase() === lower);
        if (tagIndex >= 0) {
            tag = TAGS_ORDER_ENTRIES[tagIndex][0];
        }
        else if (lower in TAGS_SYNONYMS) {
            // resolve synonyms
            tag = TAGS_SYNONYMS[lower];
        }
        type = type.trim();
        name = name.trim();
        if (name && TAGS_NAMELESS.includes(tag)) {
            // A leading `[x]` is read as an optional name, but these tags have no name
            const text = (optional && source.find(({ tokens }) => tokens.name)?.tokens.name) ||
                name;
            description = `${text} ${description}`;
            name = "";
            optional = false;
            _default = undefined;
        }
        if (type && TAGS_TYPELESS.includes(tag)) {
            description = `{${type}} ${description}`;
            type = "";
        }
        return {
            tag,
            type,
            name,
            description,
            default: _default,
            optional,
            source,
            ...rest,
        };
    });
}
/**
 * This will merge the comment description and all `@description` tags into one
 * `@description` tag.
 *
 * @param parsed
 */
function convertCommentDescToDescTag(parsed) {
    let description = parsed.description || "";
    parsed.description = "";
    parsed.tags = parsed.tags.filter(/** @returns {boolean} */ ({ description: _description, tag }) => {
        if (tag.toLowerCase() === DESCRIPTION) {
            if (_description.trim()) {
                description += "\n\n" + _description;
            }
            return false;
        }
        else {
            return true;
        }
    });
    if (description) {
        parsed.tags.unshift({
            tag: DESCRIPTION,
            description,
            name: undefined,
            type: undefined,
            source: [],
            optional: false,
            problems: [],
        });
    }
}
/**
 * This is for find params of function name in code as strings of array. Since
 * tokens are not available in newer Prettier versions, we'll parse the text
 * directly.
 */
function getParamsOrders(/** @type {string} */ text, comment) {
    try {
        // Not every parser adds `loc` to the comments
        const commentEnd = comment.end ?? comment.range?.[1];
        if (commentEnd === undefined)
            return undefined;
        const textAfterComment = text.slice(commentEnd);
        const functionMatch = textAfterComment.match(/^\s*function\s+\w*\s*\(([^)]*)\)/);
        if (functionMatch) {
            const paramsString = functionMatch[1];
            const params = paramsString
                .split(",")
                .map(/** @returns {string} */ (param) => {
                const trimmed = param.trim();
                const colonIndex = trimmed.indexOf(":");
                const paramName = colonIndex > -1 ? trimmed.slice(0, colonIndex) : trimmed;
                return paramName.split(/\s+/)[0].replace(/[{}[\]]/g, "");
            })
                .filter((param) => param && param !== "...");
            return params;
        }
        const arrowMatch = textAfterComment.match(/^\s*(?:const|let|var)\s+\w+\s*=\s*\(([^)]*)\)\s*=>/);
        if (arrowMatch) {
            const paramsString = arrowMatch[1];
            const params = paramsString
                .split(",")
                .map(/** @returns {string} */ (param) => {
                const trimmed = param.trim();
                const colonIndex = trimmed.indexOf(":");
                const paramName = colonIndex > -1 ? trimmed.slice(0, colonIndex) : trimmed;
                return paramName.split(/\s+/)[0].replace(/[{}[\]]/g, "");
            })
                .filter((param) => param && param !== "...");
            return params;
        }
        const methodMatch = textAfterComment.match(/^\s*(\w+)\s*\(([^)]*)\)/);
        if (methodMatch) {
            const paramsString = methodMatch[2];
            const params = paramsString
                .split(",")
                .map(/** @returns {string} */ (param) => {
                const trimmed = param.trim();
                const colonIndex = trimmed.indexOf(":");
                const paramName = colonIndex > -1 ? trimmed.slice(0, colonIndex) : trimmed;
                return paramName.split(/\s+/)[0].replace(/[{}[\]]/g, "");
            })
                .filter((param) => param && param !== "...");
            return params;
        }
        return undefined;
    }
    catch (error) {
        return undefined;
    }
}
/**
 * If the given tag has a default value, then this will add a note to the
 * description with that default value. This is done because TypeScript does
 * not display the documented JSDoc default value (e.g. `@param [name="John"]`).
 *
 * If the description already contains such a note, it will be updated.
 */
function addDefaultValueToDescription(tag) {
    if (tag.optional && tag.default) {
        let { description } = tag;
        // A long default may wrap onto several lines, but not past a blank line.
        const oldNote = /(?:\s*Default\s+is\s+`(?:[^`\n]|\n(?![ \t]*\n))*`\.?)+/g;
        // Untagged fences can become indented code (two spaces for the tag,
        // four for the code). Only remove notes from the prose around examples.
        let prefix = "";
        let offset = 0;
        if (/\n(?:[ \t]*(?:`{3,}|~{3,})| {6})/.test(description)) {
            for (const block of fromMarkdown(description).children) {
                if (block.type !== "code")
                    continue;
                const { start, end } = block.position;
                prefix += description.slice(offset, start.offset).replace(oldNote, "");
                prefix += description.slice(start.offset, end.offset);
                offset = end.offset;
            }
        }
        description = description.slice(offset).replace(oldNote, "");
        // the space before `*/` is kept in the description; it must not count as
        // "needs a `.`" below, or every format adds another one
        description = description.replace(/[ \t]+$/, "");
        // add a `.` at the end of previous sentences
        if (description && !/[.\n]$/.test(description)) {
            description += ".";
        }
        const separator = prefix && !description.trim() ? "\n\n" : " ";
        description += `${separator}Default is \`${tag.default}\``;
        return {
            ...tag,
            description: prefix ? prefix + description : description.trim(),
        };
    }
    else {
        return tag;
    }
}
/**
 * This will combine the `name`, `optional`, and `default` properties into name
 * setting the other two to `false` and `undefined` respectively.
 */
function assignOptionalAndDefaultToName({ name, optional, default: default_, tag, type, source, description, ...rest }) {
    if (isDefaultTag(tag)) {
        const text = getSourceText(source).replace(/^\s*@\w+[ \t]*/, "");
        // Only a value on one line is formatted, the rest stays as it is written
        const match = text.match(/^(\[.*]|{.*}|(["'`])(?:\\.|(?!\2)[^\\\n])*\2(?![^]*\2))(\s[^]*)?$/);
        type = match?.[1] ?? "";
        description = match ? (match[3] ?? "").trimEnd() : text;
    }
    else if (optional) {
        if (name) {
            // Figure out if tag type have default value
            if (default_) {
                name = `[${name}=${default_}]`;
            }
            else {
                name = `[${name}]`;
            }
        }
        else {
            type = `${type} | undefined`;
        }
    }
    return {
        ...rest,
        tag,
        name,
        description,
        optional,
        type,
        source,
        default: default_,
    };
}
/**
 * Writes the import details given to the description field of the spec
 */
function writeImportDetailsToSpec(importDetails, options) {
    const { defaultImport, namespaceImport, namedImports, src, attributes, spec, } = importDetails;
    // sort the import details
    namedImports.sort(/** @returns {number} */ (a, b) => (a.alias ?? a.name).localeCompare(b.alias ?? b.name));
    const getDescription = /** @returns {string} */ (/** @type {boolean} */ makeMultiLine) => {
        const importClauses = [];
        if (defaultImport)
            importClauses.push(defaultImport);
        if (namespaceImport)
            importClauses.push(`* as ${namespaceImport}`);
        if (namedImports.length > 0) {
            const typeString = namedImports
                .map(/** @returns {string} */ (t) => {
                const val = t.alias ? `${t.name} as ${t.alias}` : `${t.name}`;
                return makeMultiLine ? `  ${val}` : val;
            })
                .join(makeMultiLine ? ",\n" : ", ");
            const namedImportClause = makeMultiLine
                ? `{\n${typeString}\n}`
                : options.jsdocNamedImportPadding
                    ? `{ ${typeString} }`
                    : `{${typeString}}`;
            importClauses.push(namedImportClause);
        }
        const quote = options.singleQuote ? "'" : '"';
        const description = `${importClauses.join(", ")} from ${quote}${src}${quote}`;
        return attributes ? `${description} ${attributes}` : description;
    };
    // write the merged import details to the spec description
    spec.description = getDescription(false);
    const tagLength = `@${IMPORT}`.length + options.jsdocSpaces + spec.description.length;
    if (namedImports.length > 1 &&
        (options.jsdocNamedImportLineSplitting || tagLength > options.printWidth)) {
        spec.description = getDescription(true);
    }
}
/** The src of any import tag, also of the ones which are kept as written */
/** @returns {string} */ function getImportSource({ description }) {
    return description.match(/from\s*["']([^"'\n]+)["']/)?.[1] ?? description;
}
/**
 * Extracts the imports and the src associated with a given import tag. Returns
 * null when a part of the tag isn't understood, so that it's kept as written.
 */
function getImportDetails(spec) {
    // step 1: capture the import clause, src and attributes
    const match = spec.description.match(/^(.*?)\sfrom\s*["']([^"'\n]+)["']\s*(with\s*\{[^{}]*\})?\s*;?\s*$/s);
    if (!match)
        return null;
    const [, clause, src, attributes] = match;
    // step 2: get the default import and the namespace or named imports
    const clauseMatch = clause.match(/^\s*(?:([^\s,{}*"']+)\s*(?:,\s*(?=[*{])|$))?(?:\*\s*as\s+([^\s,{}*"']+)|\{([^{}]*)\})?\s*$/);
    if (!clauseMatch)
        return null;
    const [, defaultImport, namespaceImport, namedImportsClause = ""] = clauseMatch;
    // step 3: get all named imports from the named import section
    const namedImports = [];
    for (const namedImport of namedImportsClause.split(",")) {
        if (!namedImport.trim())
            continue;
        const nameMatch = namedImport.match(/^\s*([^\s"']+)(?:\s+as\s+([^\s"']+))?\s*$/);
        if (!nameMatch)
            return null;
        namedImports.push({ name: nameMatch[1], alias: nameMatch[2] });
    }
    if (!defaultImport && !namespaceImport && namedImports.length === 0) {
        return null;
    }
    return {
        spec,
        src,
        namedImports,
        defaultImport,
        namespaceImport,
        attributes: attributes?.replace(/\s+/g, " "),
    };
}
//# sourceMappingURL=parser.js.map