// SPDX-License-Identifier: MIT

import { JavaMemberKind, JavaTypeKind } from './javaScan.js';

export interface ApiMemberMatch {
    kind: JavaMemberKind;
    name: string;
    signature: string;
    /** Cleaned Javadoc (description and @param/@return/@throws lines). Empty when the member has none. */
    doc: string;
    deprecated: boolean;
    /** Nested type that declares the member, e.g. `DriverStation.Alliance`. */
    declaredIn?: string;
    /** Qualified name of the supertype the member is inherited from. */
    inheritedFrom?: string;
}

export interface ApiClassMatch {
    qualifiedName: string;
    packageName: string;
    className: string;
    kind: JavaTypeKind | 'unknown';
    /** Absolute path of the sources jar the class was read from. */
    jar: string;
    artifact: string;
    declaration: string;
    /** First sentence of the class Javadoc. */
    summary: string;
    deprecated: boolean;
    /** Members matching a member query, with Javadoc. */
    members: ApiMemberMatch[];
    /** For class-only queries: the public members, without Javadoc. */
    overview: ApiMemberMatch[];
    /** Anything the reader must know, e.g. that the member was not found or the library conflicts with the project. */
    notes: string[];
    /** False when a member was asked for but this class (and its supertypes) has none with that name. */
    memberFound: boolean;
}

export interface ApiPackageListing {
    packageName: string;
    classNames: string[];
}

export interface ApiSearchResult {
    query: string;
    classes: ApiClassMatch[];
    /** How many classes matched before `maxClasses` was applied. */
    totalClasses: number;
    /** Qualified names of matching classes that were left out by `maxClasses`. */
    otherClasses: string[];
    /** Qualified names of classes with a similar name, as a hint for the next lookup. */
    similarClasses: string[];
    packages: ApiPackageListing[];
    notes: string[];
    /** True when matches were left out (more classes than `maxClasses`, or long lists cut short). */
    truncated: boolean;
}

export interface ApiSearchOptions {
    /** Most classes to return in full (default 5). */
    maxClasses?: number;
    signal?: AbortSignal;
    /**
     * Maven artifact id -> why its classes must not be used in this project (e.g. the Commands v3 library
     * in a Commands v2 project). Those classes are ranked last and carry the text as a note.
     */
    artifactWarnings?: Record<string, string>;
    /** Environment for the `unzip` processes that read the jars. Default: `process.env`. */
    env?: NodeJS.ProcessEnv;
}
