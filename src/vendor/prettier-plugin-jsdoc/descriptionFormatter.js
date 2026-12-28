// @nts-check
import { format } from "prettier";
import { DESCRIPTION, EXAMPLE, TODO } from "./tags.js";
import { capitalizer, formatCode } from "./utils.js";
import { TAGS_PEV_FORMATE_DESCRIPTION } from "./roles.js";
import { fromMarkdown } from "mdast-util-from-markdown";
const TABLE = "2@^5!~#sdE!_TABLE";
/** @returns {string} */ function maskPipesInInlineCode(/** @type {string} */ line, /** @type {string} */ placeholder) {
    let result = "";
    let index = 0;
    while (index < line.length) {
        if (line[index] === "\\" && index + 1 < line.length) {
            result += line.slice(index, index + 2);
            index += 2;
            continue;
        }
        if (line[index] !== "`") {
            result += line[index];
            index += 1;
            continue;
        }
        let ticks = 1;
        while (line[index + ticks] === "`")
            ticks += 1;
        let searchFrom = index + ticks;
        let closeIndex = -1;
        while (searchFrom < line.length) {
            if (line[searchFrom] !== "`") {
                searchFrom += 1;
                continue;
            }
            let closingTicks = 1;
            while (line[searchFrom + closingTicks] === "`")
                closingTicks += 1;
            if (closingTicks === ticks) {
                closeIndex = searchFrom;
                break;
            }
            searchFrom += closingTicks;
        }
        if (closeIndex === -1) {
            result += line.slice(index, index + ticks);
            index += ticks;
            continue;
        }
        const delimiter = "`".repeat(ticks);
        const content = line.slice(index + ticks, closeIndex);
        result += delimiter + content.replace(/\|/g, placeholder) + delimiter;
        index = closeIndex + ticks;
    }
    return result;
}
/** @returns {string} */ function getPipePlaceholder(/** @type {string} */ text) {
    for (let codePoint = 0xe000; codePoint <= 0xf8ff; codePoint += 1) {
        const candidate = String.fromCodePoint(codePoint);
        if (!text.includes(candidate))
            return candidate;
    }
    return "\uE000";
}
const keepSource = function (token) {
    const { line, column, offset } = token.end;
    const text = this.stack.pop();
    text.value += this.sliceSerialize(token);
    text.position.end = { line, column, offset };
};
const keepEscapes = {
    exit: {
        characterEscapeValue() { },
        characterEscape: keepSource,
        characterReferenceValue() { },
        characterReference: keepSource,
        labelText(token) {
            const reference = this.stack[this.stack.length - 2];
            reference.label = this.sliceSerialize(token);
        },
    },
};
const parserSynonyms = (/** @type {string} */ lang) => {
    switch (lang) {
        case "js":
        case "javascript":
        case "jsx":
            return ["babel", "babel-flow", "vue"];
        case "ts":
        case "typescript":
        case "tsx":
            return ["typescript", "babel-ts", "angular"];
        case "json":
        case "css":
            return ["css"];
        case "less":
            return ["less"];
        case "scss":
            return ["scss"];
        case "html":
            return ["html"];
        case "yaml":
            return ["yaml"];
        default:
            return ["babel"];
    }
};
/** @returns {string} */ function descriptionEndLine({ tag, isEndTag, linesAfterDescription, }) {
    if (isEndTag) {
        return "";
    }
    if (tag === DESCRIPTION) {
        return "\n".repeat(linesAfterDescription);
    }
    return [EXAMPLE, TODO].includes(tag) ? "\n" : "";
}
/** @returns {string} */ function formatTitle(title) {
    return title
        ? ` "${title.replace(/\\.|"/gs, /** @returns {string} */ (part) => (part === '"' ? '\\"' : part))}"`
        : "";
}
async function formatDescription(/** @type {string} */ tag, /** @type {string} */ text, options, formatOptions) {
    if (!text)
        return text;
    const { printWidth } = options;
    const { tagStringLength = 0, beginningSpace } = formatOptions;
    text = text.replace(/^(\d+)[-][\s|]+/g, "$1. ");
    text = text.replace(/\n+(\s*\d+)[-][\s]+/g, "\n$1. ");
    const fencedCodeBlocks = text.matchAll(/```\S*?\n[\s\S]+?```/gm);
    const indentedCodeBlocks = text.matchAll(/^\r?\n^(?:(?:(?:[ ]{4}|\t).*(?:\r?\n|$))+)/gm);
    const allCodeBlocks = [...fencedCodeBlocks, ...indentedCodeBlocks];
    const tables = [];
    text = text.replace(/((\n|^)\|[\s\S]*?)((\n[^|])|$)/g, /** @returns {string} */ (code, _1, _2, _3, _, offs) => {
        for (const block of allCodeBlocks) {
            if (block.index !== undefined &&
                block.index <= offs + 1 &&
                offs + code.length + 1 <= block.index + block[0].length) {
                return code;
            }
        }
        code = _3 ? code.slice(0, -1) : code;
        tables.push(code);
        return `\n\n${TABLE}\n\n${_3 ? _3.slice(1) : ""}`;
    });
    if (options.jsdocCapitalizeDescription &&
        !TAGS_PEV_FORMATE_DESCRIPTION.includes(tag)) {
        text = capitalizer(text);
    }
    text = `${tagStringLength ? `${"!".repeat(tagStringLength - 1)}?` : ""}${text.startsWith("```") ? "\n" : ""}${text}`;
    let tableIndex = 0;
    text = text.replace(new RegExp("\\n" + `[\u0020]{${beginningSpace.length}}`, "g"), "\n");
    const rootAst = fromMarkdown(text, { mdastExtensions: [keepEscapes] });
    async function stringifyASTWithoutChildren(mdAst, /** @type {string} */ intention, parent) {
        if (mdAst.type === "inlineCode") {
            return `\`${mdAst.value}\``;
        }
        if (mdAst.type === "code") {
            let result = mdAst.value || "";
            let _intention = intention;
            if (result) {
                if (mdAst.lang) {
                    const supportParsers = parserSynonyms(mdAst.lang.toLowerCase());
                    const parser = supportParsers?.includes(options.parser)
                        ? options.parser
                        : supportParsers?.[0] || mdAst.lang;
                    result = await formatCode(result, intention, {
                        ...options,
                        parser,
                        jsdocKeepUnParseAbleExampleIndent: true,
                    });
                }
                else if (options.jsdocPreferCodeFences || false) {
                    result = await formatCode(result, _intention, {
                        ...options,
                        jsdocKeepUnParseAbleExampleIndent: true,
                    });
                }
                else {
                    _intention = intention + " ".repeat(4);
                    result = await formatCode(result, _intention, {
                        ...options,
                        jsdocKeepUnParseAbleExampleIndent: true,
                    });
                }
            }
            const addFence = options.jsdocPreferCodeFences || !!mdAst.lang;
            result = addFence ? result : result.trimEnd();
            return result
                ? addFence
                    ? `\n\n${_intention}\`\`\`${mdAst.lang || ""}${result}\`\`\``
                    : `\n${result}`
                : "";
        }
        if (mdAst.value === TABLE) {
            if (parent) {
                parent.costumeType = TABLE;
            }
            if (tables.length > 0) {
                let result = tables?.[tableIndex] || "";
                tableIndex++;
                if (result) {
                    const placeholder = getPipePlaceholder(result);
                    const masked = result
                        .split("\n")
                        .map((line) => maskPipesInInlineCode(line, placeholder))
                        .join("\n");
                    result = (await format(masked, {
                        ...options,
                        parser: "markdown",
                    })).trim();
                    result = result.split(placeholder).join("|");
                }
                return `${result
                    ? `\n\n${intention}${result.split("\n").join(`\n${intention}`)}`
                    : mdAst.value}`;
            }
        }
        if (mdAst.type === "break") {
            return `\\\n`;
        }
        return mdAst.value || "";
    }
    async function stringyfy(mdAst, /** @type {string} */ intention, parent) {
        if (!Array.isArray(mdAst.children)) {
            return stringifyASTWithoutChildren(mdAst, intention, parent);
        }
        return (await Promise.all(mdAst.children.map(async (ast, index) => {
            switch (ast.type) {
                case "listItem": {
                    let _listCount = `\n${intention}- `;
                    if (typeof mdAst.start === "number") {
                        const count = index + (mdAst.start ?? 1);
                        _listCount = `\n${intention}${count}. `;
                    }
                    const markerWidth = _listCount.length - 1 - intention.length;
                    const _intention = intention + " ".repeat(markerWidth);
                    const firstChild = ast.children[0];
                    if (firstChild && firstChild.type === "paragraph") {
                        firstChild.firstLineOffset = _intention.length;
                    }
                    const result = (await stringyfy(ast, _intention, mdAst)).trim();
                    const separator = mdAst.spread && index > 0 ? "\n" : "";
                    return `${separator}${_listCount}${result}`;
                }
                case "list": {
                    let end = "";
                    if (tag !== DESCRIPTION &&
                        mdAst.type === "root" &&
                        index === mdAst.children.length - 1) {
                        end = "\n";
                    }
                    const start = mdAst.type === "listItem" &&
                        !mdAst.spread &&
                        mdAst.children[index - 1]?.type === "paragraph"
                        ? ""
                        : "\n";
                    return `${start}${await stringyfy(ast, intention, mdAst)}${end}`;
                }
                case "paragraph": {
                    const paragraph = await stringyfy(ast, intention, parent);
                    if (ast.costumeType === TABLE) {
                        return paragraph;
                    }
                    return `\n\n${paragraph
                        .split("\\\n")
                        .map(/** @returns {string} */ (_paragraph) => {
                        const links = [];
                        _paragraph = _paragraph.replace(/{@(link|linkcode|linkplain)[\s](([^{}])*)}/g, /** @returns {string} */ (_, tag, link) => {
                            links.push(link);
                            return `{@${tag}${"_".repeat(link.length)}}`;
                        });
                        const applyCapitalization = /** @returns {string} */ (/** @type {string} */ text) => {
                            const shouldCapitalize = options.jsdocCapitalizeDescription &&
                                !TAGS_PEV_FORMATE_DESCRIPTION.includes(tag);
                            return shouldCapitalize ? capitalizer(text) : text;
                        };
                        const applyTrailingDot = /** @returns {string} */ (/** @type {string} */ text) => {
                            return options.jsdocDescriptionWithDot
                                ? text.replace(/([\w\p{L}])$/u, "$1.")
                                : text;
                        };
                        const applyStandardFormatting = /** @returns {string} */ (/** @type {string} */ text) => {
                            return applyTrailingDot(applyCapitalization(text));
                        };
                        const joinWithIndentation = /** @returns {string} */ (lines) => {
                            const indentedLines = lines.map(/** @returns {string} */ (line) => `${intention}${line}`);
                            return indentedLines.join("\n");
                        };
                        const applyGreedyWrapping = /** @returns {string} */ (/** @type {string} */ text) => {
                            const singleLine = text.replace(/\s+/g, " ");
                            const formatted = applyStandardFormatting(singleLine);
                            return breakDescriptionToLines(formatted, printWidth, intention, ast.firstLineOffset || 0);
                        };
                        const isBalanceMode = options.jsdocLineWrappingStyle === "balance";
                        const lines = _paragraph
                            .split("\n")
                            .map(/** @returns {string} */ (line) => line.trim())
                            .filter(/** @returns {boolean} */ (line) => line.length > 0);
                        let result;
                        if (isBalanceMode && lines.length > 1) {
                            const allLinesFit = lines.every(/** @returns {boolean} */ (line) => intention.length + line.length <= printWidth);
                            if (allLinesFit) {
                                const formattedLines = lines.map(/** @returns {string} */ (line, index) => {
                                    const isFirstLine = index === 0;
                                    const isLastLine = index === lines.length - 1;
                                    let formatted = line;
                                    if (isFirstLine) {
                                        formatted = applyCapitalization(formatted);
                                    }
                                    if (isLastLine) {
                                        formatted = applyTrailingDot(formatted);
                                    }
                                    return formatted;
                                });
                                result = joinWithIndentation(formattedLines);
                            }
                            else {
                                result = applyGreedyWrapping(_paragraph);
                            }
                        }
                        else {
                            result = applyGreedyWrapping(_paragraph);
                        }
                        result = result.replace(/{@(link|linkcode|linkplain)([_]+)}/g, /** @returns {string} */ (original, tag, underline) => {
                            const link = links[0];
                            if (link.length === underline.length) {
                                links.shift();
                                return `{@${tag} ${link}}`;
                            }
                            return original;
                        });
                        return result;
                    })
                        .join("\\\n")}`;
                }
                case "strong": {
                    return `**${await stringyfy(ast, intention, mdAst)}**`;
                }
                case "emphasis": {
                    return `_${await stringyfy(ast, intention, mdAst)}_`;
                }
                case "heading": {
                    return `\n\n${intention}${"#".repeat(ast.depth)} ${await stringyfy(ast, intention, mdAst)}`;
                }
                case "thematicBreak": {
                    const rule = text.slice(ast.position?.start.offset, ast.position?.end.offset);
                    return `\n\n${intention}${rule}`;
                }
                case "link": {
                    return `[${await stringyfy(ast, intention, mdAst)}](${ast.url}${formatTitle(ast.title)})`;
                }
                case "image":
                case "imageReference": {
                    return text.slice(ast.position?.start.offset, ast.position?.end.offset);
                }
                case "linkReference": {
                    return `[${await stringyfy(ast, intention, mdAst)}][${ast.label}]`;
                }
                case "definition": {
                    return `\n\n[${ast.label}]: ${ast.url}${formatTitle(ast.title)}`;
                }
                case "blockquote": {
                    if (isAlert(ast, text)) {
                        return `\n\n${text
                            .slice(ast.position?.start.offset, ast.position?.end.offset)
                            .split("\n")
                            .map((line) => `${intention}${line.trimStart()}`)
                            .join("\n")}`;
                    }
                    const paragraph = await stringyfy(ast, "", mdAst);
                    return `\n\n> ${paragraph
                        .trim()
                        .replace(/(\n+)/g, `$1${intention}> `)}`;
                }
            }
            return stringyfy(ast, intention, mdAst);
        }))).join("");
    }
    let result = await stringyfy(rootAst, beginningSpace, null);
    result = result.replace(/^[\s\n]+/g, "");
    result = result.replace(/^([!]+\?)/g, "");
    return result;
}
/** @returns {boolean} */ function isAlert(quote, /** @type {string} */ text) {
    const start = quote.position?.start.offset ?? 0;
    const linePrefix = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
    const [firstBlock] = quote.children;
    const marker = firstBlock?.type === "paragraph" ? firstBlock.children[0] : undefined;
    return (!linePrefix.includes(">") &&
        marker?.type === "text" &&
        /^\[![a-z]+\]/i.test(marker.value));
}
/** @returns {string} */ function breakDescriptionToLines(/** @type {string} */ desContent, /** @type {number} */ maxWidth, /** @type {string} */ beginningSpace, /** @type {number} */ firstLineOffset = 0) {
    let str = desContent.trim();
    if (!str) {
        return str;
    }
    let result = "";
    let lineMaxWidth = maxWidth - firstLineOffset;
    while (str.length > lineMaxWidth) {
        let sliceIndex = str.lastIndexOf(" ", str.startsWith("\n") ? lineMaxWidth + 1 : lineMaxWidth);
        const minSlice = result ? beginningSpace.length : 0;
        if (sliceIndex <= minSlice)
            sliceIndex = str.indexOf(" ", minSlice + 1);
        if (sliceIndex === -1)
            sliceIndex = str.length;
        result += str.substring(0, sliceIndex);
        str = str.substring(sliceIndex + 1);
        if (str) {
            str = `${beginningSpace}${str}`;
            str = `\n${str}`;
        }
        lineMaxWidth = maxWidth;
    }
    result += str;
    return `${beginningSpace}${result}`;
}
export { descriptionEndLine, formatDescription };
//# sourceMappingURL=descriptionFormatter.js.map