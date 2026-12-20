// SPDX-License-Identifier: MIT

import * as path from 'node:path';
import { ApiClassMatch, ApiMemberMatch, ApiSearchResult } from './apiTypes.js';

export interface FormattedApiResult {
    text: string;
    /** True when classes, members or Javadoc were left out. The text then says so on its last line. */
    truncated: boolean;
}

export const DEFAULT_API_RESULT_CHARS = 6000;
const TRUNCATION_NOTICE = '[Results were cut to fit. Ask for one class or one Class.member to see the rest.]';
const MAX_NAME_LIST_CHARS = 500;

function memberTags(member: ApiMemberMatch): string {
    const tags = [
        member.deprecated ? 'deprecated' : '',
        member.declaredIn ? `in ${member.declaredIn}` : '',
        member.inheritedFrom ? `inherited from ${member.inheritedFrom}` : ''
    ].filter(Boolean);
    return tags.length > 0 ? `  [${tags.join(', ')}]` : '';
}

function memberLine(member: ApiMemberMatch): string {
    return `- ${member.signature}${memberTags(member)}`;
}

function memberBlock(member: ApiMemberMatch): string {
    const doc = member.doc ? `\n${member.doc.split('\n').map(line => `    ${line}`).join('\n')}` : '';
    return memberLine(member) + doc;
}

function classHeader(match: ApiClassMatch): string {
    const lines = [
        '',
        `## ${match.qualifiedName}`,
        `${match.kind === 'unknown' ? 'type' : match.kind}${match.deprecated ? ' (deprecated)' : ''} from ${path.basename(match.jar)}`
    ];
    if (match.summary) {
        lines.push(match.summary);
    }
    if (match.declaration) {
        lines.push(match.declaration);
    }
    for (const note of match.notes) {
        lines.push(`Note: ${note}`);
    }
    return lines.join('\n');
}

/** Joins names until the list gets long, then says how many were left out. */
function nameList(names: string[]): string {
    let list = '';
    for (let i = 0; i < names.length; i++) {
        if (list.length + names[i].length > MAX_NAME_LIST_CHARS) {
            return `${list} (+${names.length - i} more)`;
        }
        list += (i > 0 ? ', ' : '') + names[i];
    }
    return list;
}

/** Renders a search result as plain text for the model, never longer than `maxChars`. */
export function formatApiSearchResult(result: ApiSearchResult, maxChars = DEFAULT_API_RESULT_CHARS): FormattedApiResult {
    const parts: string[] = [];
    let used = 0;
    let truncated = result.truncated;
    const add = (part: string): void => {
        parts.push(part);
        used += part.length + 1;
    };

    result.notes.forEach(add);
    for (const listing of result.packages) {
        add(`\n## package ${listing.packageName}\n${nameList(listing.classNames)}`);
    }

    const footer: string[] = [];
    if (result.otherClasses.length > 0) {
        footer.push(`\nShowing ${result.classes.length} of ${result.totalClasses} matching classes. Others: ${nameList(result.otherClasses)}`);
    }
    if (result.similarClasses.length > 0) {
        footer.push(`\nSimilar class names: ${nameList(result.similarClasses)}`);
    }
    const reserved = footer.reduce((sum, line) => sum + line.length + 1, 0) + TRUNCATION_NOTICE.length + 1;

    result.classes.forEach((match, index) => {
        // Each class may use an equal share of what is left, so one huge class cannot crowd out the others.
        const limit = used + (maxChars - reserved - used) / (result.classes.length - index);
        add(classHeader(match));
        let omitted = 0;
        for (const member of match.members.length > 0 ? match.members : match.overview) {
            const block = memberBlock(member);
            const line = memberLine(member);
            if (used + block.length < limit) {
                add(block);
            } else if (block !== line && used + line.length < limit) {
                add(line);
                truncated = true;
            } else {
                omitted++;
            }
        }
        if (omitted > 0) {
            add(`... and ${omitted} more members of ${match.className} not shown.`);
            truncated = true;
        } else if (match.overview.length > 0 && match.members.length === 0) {
            add(`(Ask for ${match.className}.<member> to get the Javadoc of one member.)`);
        }
    });

    footer.forEach(add);
    if (truncated) {
        add(TRUNCATION_NOTICE);
    }
    const text = parts.join('\n').trim();
    if (text.length <= maxChars) {
        return { text, truncated };
    }
    // Last resort for tiny limits: the headers alone were too long.
    return { text: `${text.slice(0, Math.max(0, maxChars - TRUNCATION_NOTICE.length - 1)).trimEnd()}\n${TRUNCATION_NOTICE}`, truncated: true };
}
