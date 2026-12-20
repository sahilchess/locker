// SPDX-License-Identifier: MIT

export interface ParsedApiQuery {
    packageName?: string;
    className?: string;
    memberName?: string;
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** Accepts `Class`, `Class.member`, `pkg.Class`, `pkg.Class.member`, `member`, plus `Class#member`, `Class::member`, `foo(...)`. */
export function parseApiQuery(raw: string): ParsedApiQuery | undefined {
    const cleaned = raw
        .trim()
        .replace(/^[`'"]+|[`'"]+$/g, '')
        .replace(/\(.*$/, '')
        .replace(/^new\s+/, '')
        .replace(/<[^<>]*>/g, '')
        .replace(/#|::/g, '.')
        .trim();
    const segments = cleaned.split('.').map(segment => segment.trim()).filter(Boolean);
    if (segments.length === 0 || !segments.every(segment => IDENTIFIER.test(segment))) {
        return undefined;
    }
    const classIndex = segments.findIndex(segment => /^[A-Z]/.test(segment));
    if (classIndex === -1) {
        return segments.length === 1 ? { memberName: segments[0] } : { packageName: segments.join('.') };
    }
    return {
        packageName: classIndex > 0 ? segments.slice(0, classIndex).join('.') : undefined,
        className: segments[classIndex],
        memberName: segments.length > classIndex + 1 ? segments[segments.length - 1] : undefined
    };
}

/** 0 = same name, 1 = same name ignoring case, 2 = starts with it, 3 = contains it, -1 = no match. */
export function nameMatch(candidate: string, wanted: string): number {
    if (candidate === wanted) {
        return 0;
    }
    const lower = candidate.toLowerCase();
    const wantedLower = wanted.toLowerCase();
    return lower === wantedLower ? 1 : lower.startsWith(wantedLower) ? 2 : lower.includes(wantedLower) ? 3 : -1;
}
