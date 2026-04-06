#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');

const firefoxCompatibilityCodes = new Set([
    'BACKGROUND_SERVICE_WORKER_NOFALLBACK',
    'ADDON_ID_REQUIRED',
    'MANIFEST_PERMISSIONS',
    'MISSING_DATA_COLLECTION_PERMISSIONS',
    'UNSUPPORTED_API'
]);

const acknowledgedFindings = [
    {
        code: 'UNSAFE_VAR_ASSIGNMENT',
        file: 'injector.js',
        line: 179,
        reason: 'markdown-it runs with html:false, so rendered inline markdown is escaped before insertion.'
    }
];

function extractFirstJsonObject(rawText) {
    const start = rawText.indexOf('{');
    if (start === -1) return null;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let index = start; index < rawText.length; index += 1) {
        const char = rawText[index];

        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (char === '\\') {
                escaped = true;
            } else if (char === '"') {
                inString = false;
            }
            continue;
        }

        if (char === '"') {
            inString = true;
            continue;
        }

        if (char === '{') {
            depth += 1;
            continue;
        }

        if (char === '}') {
            depth -= 1;
            if (depth === 0) {
                return rawText.slice(start, index + 1);
            }
        }
    }

    return null;
}

function isAcknowledgedFinding(issue) {
    return acknowledgedFindings.some((finding) =>
        issue.code === finding.code &&
        issue.file === finding.file &&
        issue.line === finding.line
    );
}

function formatIssue(issue) {
    const location = issue.line ? `${issue.file}:${issue.line}` : issue.file;
    return `- [${issue.code}] ${location}: ${issue.message}`;
}

const lintRun = spawnSync(
    'web-ext',
    ['lint', '--source-dir', repoRoot, '--self-hosted', '--output', 'json', '--boring'],
    { cwd: repoRoot, encoding: 'utf8' }
);

if (lintRun.error) {
    console.error(`Failed to run web-ext: ${lintRun.error.message}`);
    process.exit(1);
}

const rawOutput = `${lintRun.stdout || ''}\n${lintRun.stderr || ''}`;
const jsonText = extractFirstJsonObject(rawOutput);

if (!jsonText) {
    console.error('Failed to parse web-ext JSON output.');
    if (rawOutput.trim()) {
        console.error(rawOutput.trim());
    }
    process.exit(1);
}

const report = JSON.parse(jsonText);
const allIssues = [...report.errors, ...report.warnings];
const firefoxOnly = allIssues.filter((issue) => firefoxCompatibilityCodes.has(issue.code));
const acknowledged = allIssues.filter((issue) => isAcknowledgedFinding(issue));
const actionable = allIssues.filter((issue) =>
    !firefoxCompatibilityCodes.has(issue.code) && !isAcknowledgedFinding(issue)
);

console.log('Gemini Helper smoke test summary');
console.log(`- web-ext version check: expected installed`);
console.log(`- total findings: ${allIssues.length}`);
console.log(`- firefox-only compatibility findings: ${firefoxOnly.length}`);
console.log(`- acknowledged findings: ${acknowledged.length}`);
console.log(`- actionable findings: ${actionable.length}`);

if (firefoxOnly.length) {
    console.log('\nKnown Firefox-only compatibility findings (non-blocking for this Chrome-only repo):');
    firefoxOnly.forEach((issue) => console.log(formatIssue(issue)));
}

if (acknowledged.length) {
    console.log('\nAcknowledged findings:');
    acknowledged.forEach((issue) => {
        const finding = acknowledgedFindings.find((item) =>
            item.code === issue.code && item.file === issue.file && item.line === issue.line
        );
        console.log(`${formatIssue(issue)}\n  reason: ${finding.reason}`);
    });
}

if (actionable.length) {
    console.log('\nActionable findings:');
    actionable.forEach((issue) => console.log(formatIssue(issue)));
    process.exit(1);
}

console.log('\nSmoke test passed for the current Chrome target.');
