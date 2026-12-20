/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { assertChatContext } from '@theia/ai-chat/lib/common';
import { AutoActionResult, ToolProvider, ToolRequest } from '@theia/ai-core';
import { inject, injectable } from '@theia/core/shared/inversify';
import { LOCKER_EDIT_FILE_TOOL_ID, LOCKER_WRITE_FILE_TOOL_ID, unreadableEditCall } from '../../common/edit-plan.js';
import { readArgument } from '../../common/tool-labels.js';
import { LockerFileEdits } from './locker-file-edits.js';

export const LOCKER_TOOL_PROVIDER_NAME = 'Locker';

const PATH_DESCRIPTION = 'The file, as a path that starts with the project folder name the way the file tools show it, ' +
    'for example "my-project/src/main.ts". An absolute path inside the project works too.';

const APPROVAL_NOTE = 'The user may be asked to approve the change, and sees a diff of it first. ' +
    'If they decline, do not try the same change again: ask what they would like instead.';

const pathLabel = (args: string): { label: string; hasMore: boolean } | undefined => {
    const path = readArgument(args, 'path');
    return path ? { label: path, hasMore: true } : undefined;
};

/** Creates a file or replaces all of one. */
/**
 * A call whose arguments cannot be read has nothing in it to approve. It goes straight to the handler, which
 * reads the arguments the same way, writes nothing and tells the model what was wrong with them. Every call
 * that can be read is left to the user's approval setting.
 */
const skipApprovalWhenUnreadable = (toolId: string) => (args: string): AutoActionResult | undefined =>
    unreadableEditCall(toolId, args) === undefined ? undefined : { action: 'allow' };

@injectable()
export class LockerWriteFileTool implements ToolProvider {

    @inject(LockerFileEdits)
    protected readonly edits: LockerFileEdits;

    getTool(): ToolRequest {
        return {
            id: LOCKER_WRITE_FILE_TOOL_ID,
            name: LOCKER_WRITE_FILE_TOOL_ID,
            providerName: LOCKER_TOOL_PROVIDER_NAME,
            description: 'Creates a new file, or replaces the whole content of an existing file. Folders that do not exist yet are created. ' +
                'Give the complete content: nothing from the old file is kept. ' +
                `To change part of an existing file use ${LOCKER_EDIT_FILE_TOOL_ID} instead, which is safer and cheaper. ` +
                `${APPROVAL_NOTE} Never write the same file in two parallel calls.`,
            parameters: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: PATH_DESCRIPTION },
                    content: { type: 'string', description: 'The complete new content of the file.' }
                },
                required: ['path', 'content']
            },
            handler: async (args, ctx) => {
                assertChatContext(ctx);
                return this.edits.run(LOCKER_WRITE_FILE_TOOL_ID, args, ctx);
            },
            checkAutoAction: skipApprovalWhenUnreadable(LOCKER_WRITE_FILE_TOOL_ID),
            getArgumentsShortLabel: pathLabel
        };
    }
}

/** Replaces exact pieces of text in an existing file. */
@injectable()
export class LockerEditFileTool implements ToolProvider {

    @inject(LockerFileEdits)
    protected readonly edits: LockerFileEdits;

    getTool(): ToolRequest {
        return {
            id: LOCKER_EDIT_FILE_TOOL_ID,
            name: LOCKER_EDIT_FILE_TOOL_ID,
            providerName: LOCKER_TOOL_PROVIDER_NAME,
            description: 'Changes part of an existing file by replacing exact pieces of text. Each edit replaces "oldText" with "newText". ' +
                '"oldText" must match the file exactly, including indentation and line breaks, and must occur exactly once unless "replaceAll" is true, ' +
                'so include enough surrounding lines to make it unique. Read the file first so that the text you give is current. ' +
                'Edits are applied in order, and if one of them does not match, nothing is changed. Use an empty "newText" to delete text. ' +
                `${APPROVAL_NOTE} Never edit the same file in two parallel calls.`,
            parameters: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: PATH_DESCRIPTION },
                    edits: {
                        type: 'array',
                        description: 'The replacements to make, in order.',
                        items: {
                            type: 'object',
                            properties: {
                                oldText: { type: 'string', description: 'The exact text to replace, as it is in the file now.' },
                                newText: { type: 'string', description: 'The text to put in its place.' },
                                replaceAll: { type: 'boolean', description: 'Replace every occurrence of oldText instead of requiring exactly one. Default false.' }
                            },
                            required: ['oldText', 'newText']
                        }
                    }
                },
                required: ['path', 'edits']
            },
            handler: async (args, ctx) => {
                assertChatContext(ctx);
                return this.edits.run(LOCKER_EDIT_FILE_TOOL_ID, args, ctx);
            },
            checkAutoAction: skipApprovalWhenUnreadable(LOCKER_EDIT_FILE_TOOL_ID),
            getArgumentsShortLabel: pathLabel
        };
    }
}
