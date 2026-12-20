/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import * as React from '@theia/core/shared/react';
import { diffTexts, formatChangeCounts } from '../../common/line-diff.js';

export interface LockerDiffViewProps {
    before: string;
    after: string;
    /** The most lines to show. The rest is summed up in one line. */
    maxLines?: number;
}

const DEFAULT_MAX_LINES = 60;

/** A small read-only diff: removed lines in red, added lines in green, a few unchanged lines around them. */
export const LockerDiffView: React.FC<LockerDiffViewProps> = ({ before, after, maxLines = DEFAULT_MAX_LINES }) => {
    const diff = React.useMemo(() => diffTexts(before, after, { context: 3, maxLines }), [before, after, maxLines]);
    if (diff.hunks.length === 0 && diff.hiddenLines === 0) {
        return <div className='locker-diff locker-diff-empty'>No changes.</div>;
    }
    return <div className='locker-diff' role='group' aria-label={`Changes: ${formatChangeCounts(diff.added, diff.removed)}`}>
        {diff.hunks.map((hunk, hunkIndex) => <React.Fragment key={hunkIndex}>
            {hunkIndex > 0 && <div className='locker-diff-gap' aria-hidden='true'>{'\u22ef'}</div>}
            {hunk.lines.map((line, lineIndex) => <div className={`locker-diff-line locker-diff-${line.kind}`} key={lineIndex}>
                <span className='locker-diff-number'>{line.oldNumber ?? ''}</span>
                <span className='locker-diff-number'>{line.newNumber ?? ''}</span>
                <span className='locker-diff-sign'>{line.kind === 'add' ? '+' : line.kind === 'remove' ? '\u2212' : ' '}</span>
                <span className='locker-diff-text'>{line.text === '' ? ' ' : line.text}</span>
            </div>)}
        </React.Fragment>)}
        {diff.hiddenLines > 0 && <div className='locker-diff-more'>
            {`\u2026 ${diff.hiddenLines} more ${diff.hiddenLines === 1 ? 'line' : 'lines'}. Open the diff to see all of it.`}
        </div>}
    </div>;
};

/** "+14 −2" with each number in its colour. Renders nothing when there is no change. */
export const LockerChangeCounts: React.FC<{ added: number; removed: number }> = ({ added, removed }) => {
    if (added <= 0 && removed <= 0) {
        // eslint-disable-next-line no-null/no-null
        return null;
    }
    return <span className='locker-change-counts'>
        {added > 0 && <span className='locker-change-added'>{`+${added}`}</span>}
        {removed > 0 && <span className='locker-change-removed'>{`\u2212${removed}`}</span>}
    </span>;
};
