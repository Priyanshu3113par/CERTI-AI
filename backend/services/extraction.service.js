const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { getEnv, ensureDirectories } = require('../config/env');
const { createCertificateRepository } = require('../repositories/certificate.repository');
const ocrService = require('./ocr.service');
const geminiService = require('./gemini.service');
const excelService = require('./excel.service');
const {
    AppError,
    validateFileOnDisk,
    getDriveDownloadUrl,
    validateCertificatePayload,
    findDuplicateRecord,
    assessExtractionQuality
} = require('./validation.service');

/**
 * Download a certificate file from a validated Google Drive direct download URL.
 */
async function downloadFromDrive(downloadUrl, dest, options = {}) {
    const httpClient = options.httpClient || axios;
    const maxBytes = options.maxSizeBytes || 5 * 1024 * 1024;

    const response = await httpClient({
        url: downloadUrl,
        method: 'GET',
        responseType: 'stream',
        maxContentLength: maxBytes,
        timeout: options.timeoutMs || 30000
    });

    return new Promise((resolve, reject) => {
        const writer = fs.createWriteStream(dest);
        let receivedBytes = 0;
        let settled = false;

        const fail = (err) => {
            if (settled) return;
            settled = true;
            response.data.destroy();
            writer.destroy();
            if (fs.existsSync(dest)) {
                try {
                    fs.unlinkSync(dest);
                } catch {
                    // ignore cleanup error
                }
            }
            reject(err);
        };

        response.data.on('data', (chunk) => {
            receivedBytes += chunk.length;
            if (receivedBytes > maxBytes) {
                fail(
                    new AppError(400, 'Downloaded file exceeds the maximum allowed size.', {
                        code: 'FILE_TOO_LARGE'
                    })
                );
            }
        });

        response.data.on('error', (err) => fail(err));
        writer.on('error', (err) => fail(err));
        writer.on('close', () => {
            if (!settled) {
                settled = true;
                resolve(dest);
            }
        });

        response.data.pipe(writer);
    });
}

/**
 * Heuristic regex fallback parser preserved for environments without GEMINI_API_KEY.
 */
function parseCertificateText(text, driveLink) {
    const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l);

    const data = {
        Name_of_Student: 'N/A',
        Activity_Event: 'N/A',
        Details: 'N/A',
        Organized_by: 'N/A',
        From_Date: 'N/A',
        To_Date: 'N/A',
        Venue: 'N/A',
        Level: 'N/A',
        Google_Drive_Link: driveLink || 'N/A',
        Achievement: 'N/A',
        Domain: 'N/A',
        Proficiency: 'N/A'
    };

    const textLower = text.toLowerCase();

    const months =
        'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
    const dateRegex = new RegExp(
        `\\b(?:\\d{1,2}[\\/\\-\\.\\s]+(?:${months})[\\/\\-\\.\\s,]+\\d{2,4}|(?:${months})[\\s\\.\\,]+\\d{1,2}[\\s\\.\\,]+\\d{2,4}|\\d{1,2}[\\/\\-\\.]\\d{1,2}[\\/\\-\\.]\\d{2,4})\\b`,
        'ig'
    );
    let dates = [];
    let match;
    while ((match = dateRegex.exec(text)) !== null) {
        dates.push(match[0].trim());
    }
    dates = [...new Set(dates)];

    if (dates.length >= 1) data.From_Date = dates[0];
    if (dates.length >= 2) data.To_Date = dates[1];
    if (dates.length === 1) data.To_Date = dates[0];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const lowerLine = line.toLowerCase();

        if (
            lowerLine.includes('this is to certify that') ||
            lowerLine.includes('awarded to') ||
            lowerLine.includes('proudly presented to')
        ) {
            if (i + 1 < lines.length) {
                data.Name_of_Student = lines[i + 1].replace(/^[:\s]+/, '').trim();
            }
        } else if (
            lowerLine.startsWith('mr') ||
            lowerLine.startsWith('ms') ||
            lowerLine.startsWith('prof') ||
            lowerLine.startsWith('dr')
        ) {
            if (data.Name_of_Student === 'N/A') data.Name_of_Student = line;
        }

        if (
            lowerLine.includes('organized by') ||
            lowerLine.includes('conducted by') ||
            lowerLine.includes('hosted by')
        ) {
            const idx = Math.max(
                lowerLine.indexOf('organized by'),
                lowerLine.indexOf('conducted by'),
                lowerLine.indexOf('hosted by')
            );
            const keyphraseLen = lowerLine.includes('organized by')
                ? 12
                : lowerLine.includes('conducted by')
                  ? 12
                  : 9;
            const remainder = line.substring(idx + keyphraseLen).replace(/^[:\s]+/, '').trim();

            if (remainder.length > 3) data.Organized_by = remainder;
            else if (i + 1 < lines.length) data.Organized_by = lines[i + 1];
        }

        if (lowerLine.includes('venue')) {
            const remainder = line.substring(lowerLine.indexOf('venue') + 5).replace(/^[:\s]+/, '').trim();
            if (remainder.length > 2) data.Venue = remainder;
            else if (i + 1 < lines.length) data.Venue = lines[i + 1];
        } else if (lowerLine.includes('college name') || lowerLine.includes('institute name')) {
            data.Venue = line.split(/college name|institute name/i)[1].replace(/^[:\s]+/, '').trim();
        }

        if (lowerLine.includes('national') || lowerLine.includes('aicte')) data.Level = 'National';
        else if (lowerLine.includes('international')) data.Level = 'International';
        else if (lowerLine.includes('state')) data.Level = 'State';

        if (lowerLine.includes('participation') || lowerLine.includes('participated')) {
            data.Achievement = 'Participation';
        } else if (
            lowerLine.includes('completion') ||
            lowerLine.includes('successfully completing') ||
            lowerLine.includes('successfully completed')
        ) {
            data.Achievement = 'Completion';
        } else if (
            lowerLine.includes('excellence') ||
            lowerLine.includes('merit') ||
            lowerLine.includes('winner')
        ) {
            data.Achievement = 'Merit/Winner';
        } else if (lowerLine.includes('coordinator')) {
            data.Achievement = 'Coordinator';
        }

        if (
            lowerLine.includes('completing the course') ||
            lowerLine.includes('participating in') ||
            lowerLine.includes('completion of')
        ) {
            if (
                i + 1 < lines.length &&
                !lines[i + 1].toLowerCase().includes('on ') &&
                lines[i + 1].length > 4
            ) {
                data.Details = lines[i + 1];
            }
        }
    }

    if (data.Organized_by === 'N/A') {
        const orgKeywords = [
            'university',
            'institute',
            'college',
            'foundation',
            'limited',
            'inc.',
            'academy',
            'corporation'
        ];
        const foundOrg = lines.find(
            (l) =>
                orgKeywords.some((k) => l.toLowerCase().includes(k)) &&
                l.split(' ').length <= 6 &&
                !l.toLowerCase().includes('certif')
        );
        if (foundOrg) data.Organized_by = foundOrg.replace(/[^a-zA-Z0-9\s&,-]/g, '').trim();
    }

    if (textLower.includes('internship')) data.Activity_Event = 'Internship';
    else if (textLower.includes('workshop')) data.Activity_Event = 'Workshop';
    else if (textLower.includes('hackathon')) data.Activity_Event = 'Hackathon';
    else if (textLower.includes('seminar')) data.Activity_Event = 'Seminar';
    else if (textLower.includes('conference')) data.Activity_Event = 'Conference';
    else if (textLower.includes('symposium')) data.Activity_Event = 'Symposium';
    else if (textLower.includes('training program')) data.Activity_Event = 'Training Program';
    else if (textLower.includes('course') || textLower.includes('certification')) {
        data.Activity_Event = 'Course/Certification';
    } else data.Activity_Event = 'Event';

    const detailsLine = lines.find(
        (l) =>
            l.toLowerCase().includes('on the topic') ||
            l.toLowerCase().includes('entitled') ||
            (l.toLowerCase().includes('leveraging') && l.length > 20)
    );
    if (detailsLine) {
        data.Details = detailsLine;
    } else if (data.Details === 'N/A') {
        data.Details = `${data.Achievement} in ${data.Activity_Event}`;
    }

    return validateCertificatePayload(data, driveLink);
}

function safeUnlink(filePath) {
    if (filePath && fs.existsSync(filePath)) {
        try {
            fs.unlinkSync(filePath);
        } catch {
            // ignore cleanup errors
        }
    }
}

async function indexCertificateInAiService(savedRecord, ocrText, env, aiClient) {
    const client = aiClient || axios;
    if (!env.aiServiceUrl) return { indexed: false, skipped: true };
    if (env.nodeEnv === 'test' && !aiClient) return { indexed: false, skipped: true };

    try {
        await client.post(
            `${env.aiServiceUrl.replace(/\/$/, '')}/ingest/certificate`,
            {
                certificate_id: savedRecord.id,
                ocr_text: ocrText,
                metadata: savedRecord
            },
            { timeout: 3000 }
        );
        return { indexed: true };
    } catch (err) {
        return { indexed: false, error: err.message };
    }
}

/**
 * End-to-end certificate extraction workflow:
 * source resolution -> file validation -> OCR -> Gemini/fallback parse ->
 * quality check -> duplicate detection -> repository storage -> AI indexing.
 */
async function processCertificateExtraction({ file, driveLink, allowDuplicate = false }, deps = {}) {
    const startedAt = Date.now();
    const env = deps.env || getEnv();
    ensureDirectories(env.paths);

    const ocr = deps.ocrService || ocrService;
    const gemini = deps.geminiService || geminiService;
    const excel = deps.excelService || excelService;
    const repo = deps.repository || createCertificateRepository({ env, excelService: excel });
    const downloadFn = deps.downloadFromDrive || downloadFromDrive;

    let filePath = null;
    let fileMeta = null;

    if (file) {
        filePath = file.path;
        try {
            fileMeta = validateFileOnDisk(filePath, {
                maxSizeBytes: env.maxUploadSizeBytes,
                mimetype: file.mimetype,
                originalname: file.originalname
            });
        } catch (err) {
            safeUnlink(filePath);
            throw err;
        }
    } else if (driveLink) {
        const downloadUrl = getDriveDownloadUrl(driveLink);
        if (!downloadUrl) {
            throw new AppError(400, 'Invalid Google Drive link provided.', { code: 'INVALID_DRIVE_LINK' });
        }

        if (!allowDuplicate) {
            const existingRecords = await repo.listCertificates();
            const driveDup = findDuplicateRecord({ Google_Drive_Link: driveLink }, existingRecords);
            if (driveDup.isDuplicate) {
                throw new AppError(409, driveDup.matchReason || 'Duplicate certificate detected.', {
                    code: 'DUPLICATE_CERTIFICATE',
                    details: {
                        duplicate: true,
                        matchReason: driveDup.matchReason,
                        existingRecord: driveDup.existingRecord
                    }
                });
            }
        }

        filePath = path.join(env.paths.uploadDir, `drive_${Date.now()}.jpg`);
        await downloadFn(downloadUrl, filePath, { maxSizeBytes: env.maxUploadSizeBytes });

        try {
            fileMeta = validateFileOnDisk(filePath, {
                maxSizeBytes: env.maxUploadSizeBytes
            });
        } catch (err) {
            safeUnlink(filePath);
            throw err;
        }
    } else {
        throw new AppError(400, 'Please provide either an image file or a Google Drive link.', {
            code: 'MISSING_INPUT'
        });
    }

    if (!allowDuplicate && fileMeta?.sha256) {
        const existingRecords = await repo.listCertificates();
        const hashDup = findDuplicateRecord({ file_hash: fileMeta.sha256 }, existingRecords);
        if (hashDup.isDuplicate) {
            safeUnlink(filePath);
            throw new AppError(409, hashDup.matchReason || 'Duplicate certificate detected.', {
                code: 'DUPLICATE_CERTIFICATE',
                details: {
                    duplicate: true,
                    matchReason: hashDup.matchReason,
                    existingRecord: hashDup.existingRecord
                }
            });
        }
    }

    const ocrText = await ocr.performOCR(filePath);
    if (!ocrText || !ocrText.trim()) {
        throw new AppError(422, 'OCR failed to extract any text from the image.', {
            code: 'EMPTY_OCR_TEXT'
        });
    }

    let parsedData;
    let parserUsed;
    let modelName = null;
    if (env.geminiApiKey) {
        parserUsed = 'gemini';
        modelName = gemini.MODEL_NAME || 'gemini-flash-latest';
        parsedData = await gemini.parseWithGemini(ocrText, driveLink, { apiKey: env.geminiApiKey });
    } else {
        parserUsed = 'regex-fallback';
        parsedData = parseCertificateText(ocrText, driveLink);
    }

    if (!allowDuplicate) {
        const existingRecords = await repo.listCertificates();
        const duplicateCheck = findDuplicateRecord(
            { ...parsedData, file_hash: fileMeta?.sha256 },
            existingRecords
        );
        if (duplicateCheck.isDuplicate) {
            throw new AppError(409, duplicateCheck.matchReason || 'Duplicate certificate detected.', {
                code: 'DUPLICATE_CERTIFICATE',
                details: {
                    duplicate: true,
                    matchReason: duplicateCheck.matchReason,
                    existingRecord: duplicateCheck.existingRecord,
                    data: parsedData
                }
            });
        }
    }

    const quality = assessExtractionQuality(parsedData, ocrText);
    const promptVersion = gemini.PROMPT_VERSION || 'v2.0.0';
    const latencyMs = Date.now() - startedAt;

    const savedRecord = await repo.saveCertificateExtraction({
        parsedData,
        ocrText,
        parserUsed,
        modelName,
        promptVersion,
        quality,
        filePath,
        fileHash: fileMeta?.sha256 || null,
        latencyMs
    });

    await repo.recordJob({
        jobType: 'certificate.extract',
        status: 'completed',
        certificateId: savedRecord.id,
        payload: { parserUsed, promptVersion },
        result: { confidenceScore: quality.confidenceScore, needsReview: quality.needsReview }
    });

    const indexing = await indexCertificateInAiService(savedRecord, ocrText, env, deps.aiClient);

    return {
        message: 'Successfully extracted data and saved certificate record.',
        data: savedRecord,
        rawText: ocrText,
        quality,
        parserUsed,
        promptVersion,
        indexing,
        fileMeta
    };
}

module.exports = {
    getDriveDownloadUrl,
    downloadFromDrive,
    parseCertificateText,
    processCertificateExtraction
};
