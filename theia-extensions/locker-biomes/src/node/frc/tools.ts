// SPDX-License-Identifier: MIT

import * as path from 'node:path';
import type { BiomeTool, BiomeToolContext } from '../../common/biome-tool.js';
import { DEFAULT_API_RESULT_CHARS, formatApiSearchResult } from './apiFormat.js';
import { searchWpilibApi } from './apiIndex.js';
import { detectFrcProject, FrcProjectInfo, readVendordepFolder } from './detect.js';
import { runGradleBuild } from './gradleBuild.js';
import { DEFAULT_BUILD_RESULT_CHARS } from './gradleLog.js';
import { findWpilibInstall, listWpilibInstalls, WpilibInstallMatch, WpilibInstallOptions, wpilibInstallRoots } from './wpilibInstall.js';

export interface FrcToolOptions {
    /** Where to look for WPILib installs. Defaults to the standard folders for this OS. */
    install?: WpilibInstallOptions;
    /** Extra arguments for every `frc_gradle_build` run, e.g. `['--offline']`. */
    gradleArgs?: string[];
    /** Build timeout in milliseconds (default 5 minutes). */
    gradleTimeoutMs?: number;
}

const COMMANDS_TEXT = {
    v2: 'Commands v2',
    v3: 'Commands v3',
    both: 'Commands v2 AND v3 vendordeps are both installed (they conflict: remove one)',
    none: 'none (no Commands vendordep installed)'
};

function errorText(error: unknown): string {
    return `Error: ${error instanceof Error ? error.message : String(error)}`;
}

/**
 * Where to look for WPILib installs during one tool call. The folders are worked out from the environment
 * the IDE gave the call, unless the tool options bring their own.
 */
function installOptions(ctx: BiomeToolContext, options: FrcToolOptions): WpilibInstallOptions | undefined {
    return ctx.env && !options.install?.env ? { ...options.install, env: ctx.env } : options.install;
}

async function noProjectText(workspaceRoot: string, where: WpilibInstallOptions | undefined): Promise<string> {
    const installs = await listWpilibInstalls(where);
    const installed = installs.length > 0
        ? `WPILib installed on this machine: ${installs.map(install => install.year).join(', ')}.`
        : 'No WPILib installation was found on this machine either.';
    return `No FRC robot project found in ${workspaceRoot}. Looked in that folder and its direct sub-folders for `
        + `.wpilib/wpilib_preferences.json or a build.gradle that uses GradleRIO. ${installed}`;
}

function installLine(match: WpilibInstallMatch, projectYear: string | undefined): string {
    const relation = !match.isFallback ? 'matches the project year'
        : projectYear ? `fallback: WPILib ${projectYear} is not installed, so APIs may differ`
        : 'best guess: the project does not state its WPILib year';
    return `WPILib install: ${match.install.path} (${relation})`;
}

export function formatProjectInfo(info: FrcProjectInfo): string {
    const robotClass = info.robotBaseClass
        ? `${info.robotClassFile} extends ${info.robotBaseClass}${info.robotBaseClassQualified ? ` (${info.robotBaseClassQualified})` : ''}`
        : 'not found (no Robot.java that extends a robot base class under src/main/java)';
    const lines = [
        `FRC robot project: ${info.projectRoot}`,
        `WPILib year: ${info.projectYear ?? 'unknown'}`,
        `Language: ${info.language ?? 'unknown'}`,
        `Team number: ${info.teamNumber ?? 'not set'}`,
        `GradleRIO version: ${info.gradleRioVersion ?? 'unknown'}`,
        `Robot class: ${robotClass}`,
        `Command framework: ${COMMANDS_TEXT[info.commandsVersion]}`,
        info.vendordeps.length > 0 ? `Vendordeps (${info.vendordeps.length}):` : 'Vendordeps: none'
    ];
    for (const dep of info.vendordeps) {
        lines.push(`- ${dep.name} ${dep.version} (${dep.fileName}${dep.year ? `, for WPILib ${dep.year}` : ''})`);
    }
    if (info.wpilibInstall) {
        lines.push(installLine(info.wpilibInstall, info.projectYear));
        lines.push(`JDK for builds: ${info.wpilibInstall.install.jdkPath ?? 'none in this install (the system Java will be used)'}`);
    } else {
        lines.push('WPILib install: none found');
    }
    if (info.warnings.length > 0) {
        lines.push('Warnings:', ...info.warnings.map(warning => `- ${warning}`));
    }
    return lines.join('\n');
}

/**
 * Libraries that cannot be used in this project because one of its vendordeps declares a conflict with them
 * (Commands v2 and v3 do this to each other). Keyed by Maven artifact id.
 */
async function conflictingArtifacts(project: FrcProjectInfo, installPath: string): Promise<Record<string, string>> {
    const warnings: Record<string, string> = {};
    const offered = await readVendordepFolder(path.join(installPath, 'vendordeps'));
    for (const dep of project.vendordeps) {
        for (const conflict of dep.conflictsWith) {
            // WPILib's own files do not always agree on the uuid, so the file name counts as well.
            const other = offered.find(candidate => (conflict.uuid !== undefined && candidate.uuid === conflict.uuid)
                || (conflict.fileName !== undefined && candidate.fileName === conflict.fileName));
            if (!other || project.vendordeps.some(installed => installed.fileName === other.fileName)) {
                continue;
            }
            const warning = `This is part of "${other.name}", which conflicts with the "${dep.name}" vendordep this project uses. Do not use it in this project.`;
            for (const artifact of other.javaArtifacts) {
                warnings[artifact.slice(artifact.indexOf(':') + 1)] = warning;
            }
        }
    }
    return warnings;
}

async function wpilibApi(args: Record<string, unknown>, ctx: BiomeToolContext, options: FrcToolOptions): Promise<string> {
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (!query) {
        return 'Error: frc_wpilib_api needs a "query", for example PIDController, PIDController.calculate or setSetpoint.';
    }
    const install = installOptions(ctx, options);
    const project = await detectFrcProject(ctx.workspaceRoot, install);
    const match = project ? project.wpilibInstall : await findWpilibInstall(undefined, install);
    if (!match) {
        const roots = install?.roots ?? wpilibInstallRoots(install);
        return `No WPILib installation found (looked in ${roots.join(', ')}), so the API cannot be looked up. `
            + 'Install WPILib from https://github.com/wpilibsuite/allwpilib/releases.';
    }
    const header = [`WPILib ${match.install.year} API, read from the sources in ${match.install.path}`];
    if (!project) {
        header.push('Note: this folder is not an FRC robot project, so the newest installed WPILib was used.');
    } else if (match.isFallback && project.projectYear) {
        header.push(`Note: the project targets WPILib ${project.projectYear}, which is not installed. These results are from ${match.install.year} and may not match the project.`);
    }
    const result = await searchWpilibApi(match.install.path, query, {
        signal: ctx.signal,
        artifactWarnings: project ? await conflictingArtifacts(project, match.install.path) : undefined,
        env: ctx.env
    });
    const prefix = `${header.join('\n')}\n\n`;
    return prefix + formatApiSearchResult(result, DEFAULT_API_RESULT_CHARS - prefix.length).text;
}

async function gradleBuild(ctx: BiomeToolContext, options: FrcToolOptions): Promise<string> {
    const install = installOptions(ctx, options);
    const project = await detectFrcProject(ctx.workspaceRoot, install);
    if (!project) {
        return noProjectText(ctx.workspaceRoot, install);
    }
    const match = project.wpilibInstall;
    const javaHome = match ? match.install.jdkPath : undefined;
    const notes: string[] = [];
    if (!javaHome) {
        notes.push('Note: no WPILib JDK was found, so the build used whatever Java is on this machine.');
    } else if (match && match.isFallback && project.projectYear) {
        notes.push(`Note: built with the JDK from WPILib ${match.install.year} because WPILib ${project.projectYear} is not installed.`);
    }
    const suffix = notes.length > 0 ? `\n${notes.join('\n')}` : '';
    const result = await runGradleBuild({
        projectRoot: project.projectRoot,
        javaHome,
        extraArgs: options.gradleArgs,
        timeoutMs: options.gradleTimeoutMs,
        signal: ctx.signal,
        maxChars: DEFAULT_BUILD_RESULT_CHARS - suffix.length,
        env: ctx.env
    });
    return result.summary + suffix;
}

/** Builds the FRC tool set. `options` lets the IDE (and tests) point at other installs or add Gradle arguments. */
export function createFrcTools(options: FrcToolOptions = {}): BiomeTool[] {
    // Tools must hand the model a message rather than throw, whatever goes wrong underneath.
    const safely = (run: (args: Record<string, unknown>, ctx: BiomeToolContext) => Promise<string>): BiomeTool['handler'] =>
        async (args, ctx) => {
            try {
                return await run(args ?? {}, ctx);
            } catch (error) {
                return errorText(error);
            }
        };
    return [
        {
            name: 'frc_project_info',
            description: 'Describes the FRC robot project in the open folder: WPILib year, language, team number, GradleRIO version, '
                + 'installed vendor libraries (vendordeps), whether it uses Commands v2 or v3, the robot base class, and which WPILib '
                + 'installation on this machine matches it. Call this first, before reading or writing robot code, so you know which '
                + 'WPILib year and command framework the code has to target.',
            parameters: { type: 'object', properties: {} },
            readOnly: true,
            handler: safely(async (_args, ctx) => {
                const install = installOptions(ctx, options);
                const info = await detectFrcProject(ctx.workspaceRoot, install);
                return info ? formatProjectInfo(info) : noProjectText(ctx.workspaceRoot, install);
            })
        },
        {
            name: 'frc_wpilib_api',
            description: 'Looks up a class, method or field in the source code of the WPILib version installed for this project and returns '
                + 'the real package name, signatures and Javadoc. WPILib changes between seasons (the 2027 release, for example, moved its '
                + 'Java packages from edu.wpi.first to org.wpilib), so what you remember may be from an older season. Call this before '
                + 'writing or changing code that uses a WPILib class, and again when a build fails with "cannot find symbol" or '
                + '"package does not exist". Only covers libraries whose sources are in the WPILib installation.',
            parameters: {
                type: 'object',
                properties: {
                    query: {
                        type: 'string',
                        description: 'A class name (PIDController), a class and member (PIDController.calculate), a member name on its own '
                            + '(setSetpoint), or a package (org.wpilib.math.controller) to list its classes.'
                    }
                },
                required: ['query']
            },
            readOnly: true,
            handler: safely((args, ctx) => wpilibApi(args, ctx, options))
        },
        {
            name: 'frc_gradle_build',
            description: 'Runs "./gradlew build" for the robot project with the JDK from the WPILib installation. This compiles the code and '
                + 'runs its unit tests; it does not deploy anything to the robot. Returns a short result: success, or the compiler errors as '
                + 'file:line: message plus the failed tests. Call this after changing robot code to check that it still builds, fix what it '
                + 'reports, and build again. A build can take from a few seconds to a few minutes.',
            parameters: { type: 'object', properties: {} },
            readOnly: false,
            handler: safely((_args, ctx) => gradleBuild(ctx, options))
        }
    ];
}

export const frcTools: BiomeTool[] = createFrcTools();
