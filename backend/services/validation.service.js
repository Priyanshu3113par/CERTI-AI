const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { z } = require('zod');

const CERTIFICATE_FIELDS = [
    'Name_of_Student',
    'Activity_Event',
    'Details',
    'Organized_by',
    'From_Date',
    'To_Date',
    'Venue',
    'Level',
    'Google_Drive_Link',
    'Achievement',
    'Domain',
    'Proficiency'
];

const ALLOWED_MIME_TYPES = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'application/pdf'
]);

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);

const MIME_TO_EXTENSIONS = {
    'image/jpeg': new Set(['.jpg', '.jpeg']),
    'image/jpg': new Set(['.jpg', '.jpeg']),
    'image/png': new Set(['.png']),
    'image/webp': new Set(['.webp']),
    'application/pdf': new Set(['.pdf'])
};

class AppError extends Error {
    constructor(statusCode, message, options = {}) {
        super(message);
        this.name = 'AppError';
        this.statusCode = statusCode;
        this.code = options.code || 'APP_ERROR';
        this.details = options.details || null;
    }
}

const optionalFieldSchema = z
    .union([z.string(), z.number(), z.null(), z.undefined()])
    .optional()
    .transform((val) => {
        if (val === null || val === undefined) return 'N/A';
        const trimmed = String(val).trim();
        return trimmed.length > 0 ? trimmed : 'N/A';
    });

const CertificateRecordSchema = z
    .object({
        Name_of_Student: optionalFieldSchema,
        Activity_Event: optionalFieldSchema,
        Details: optionalFieldSchema,
        Organized_by: optionalFieldSchema,
        From_Date: optionalFieldSchema,
        To_Date: optionalFieldSchema,
        Venue: optionalFieldSchema,
        Level: optionalFieldSchema,
        Google_Drive_Link: optionalFieldSchema,
        Achievement: optionalFieldSchema,
        Domain: optionalFieldSchema,
        Proficiency: optionalFieldSchema
    })
    .strip();

/**
 * Validate uploaded file MIME type and extension before saving/processing.
 */
function validateFileType(mimetype, originalname = '') {
    const ext = path.extname(originalname).toLowerCase();
    const mimeOk = mimetype ? ALLOWED_MIME_TYPES.has(mimetype.toLowerCase()) : false;
    const extOk = ext ? ALLOWED_EXTENSIONS.has(ext) : false;

    if (!mimeOk && !extOk) {
        return {
            valid: false,
            reason: `Unsupported file type (${mimetype || ext || 'unknown'}). Allowed formats: JPG, PNG, WEBP, PDF.`
        };
    }

    if (mimetype && ext) {
        const expectedExts = MIME_TO_EXTENSIONS[mimetype.toLowerCase()];
        if (!expectedExts || !expectedExts.has(ext)) {
            return {
                valid: false,
                reason: `File extension (${ext}) does not match MIME type (${mimetype}).`
            };
        }
    }

    return { valid: true, reason: null };
}

/**
 * Inspect magic bytes to verify actual file content matches an allowed image/PDF format.
 */
function detectFileSignature(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
        return null;
    }

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
    ) {
        return 'image/png';
    }

    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        return 'image/jpeg';
    }

    // WEBP: "RIFF"...."WEBP"
    if (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
        return 'image/webp';
    }

    // PDF: "%PDF-"
    if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
        return 'application/pdf';
    }

    return null;
}

function computeFileHash(filePath) {
    const fileBuffer = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(fileBuffer).digest('hex');
}

/**
 * Validate an uploaded or downloaded file on disk for size, non-emptiness, and magic bytes.
 */
function validateFileOnDisk(filePath, { maxSizeBytes = 5 * 1024 * 1024, mimetype, originalname } = {}) {
    if (!filePath || !fs.existsSync(filePath)) {
        throw new AppError(400, 'Uploaded file could not be found.', { code: 'FILE_NOT_FOUND' });
    }

    const stats = fs.statSync(filePath);
    if (stats.size === 0) {
        throw new AppError(400, 'Uploaded file is empty.', { code: 'EMPTY_FILE' });
    }
    if (stats.size > maxSizeBytes) {
        const maxMb = (maxSizeBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');
        throw new AppError(400, `File size exceeds the ${maxMb}MB limit.`, { code: 'FILE_TOO_LARGE' });
    }

    if (mimetype || originalname) {
        const typeCheck = validateFileType(mimetype, originalname);
        if (!typeCheck.valid) {
            throw new AppError(400, typeCheck.reason, { code: 'INVALID_FILE_TYPE' });
        }
    }

    const fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(16);
    try {
        fs.readSync(fd, header, 0, header.length, 0);
    } finally {
        fs.closeSync(fd);
    }

    const detectedType = detectFileSignature(header);
    if (!detectedType) {
        throw new AppError(400, 'File content is not a valid JPG, PNG, WEBP, or PDF certificate.', {
            code: 'INVALID_FILE_CONTENT'
        });
    }

    return {
        sizeBytes: stats.size,
        detectedType,
        sha256: computeFileHash(filePath)
    };
}

/**
 * Validate and convert a Google Drive shareable URL into a direct download URL.
 */
function getDriveDownloadUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;

    let parsed;
    try {
        parsed = new URL(rawUrl.trim());
    } catch {
        return null;
    }

    if (!['http:', 'https:'].includes(parsed.protocol)) {
        return null;
    }

    const allowedHosts = new Set(['drive.google.com', 'docs.google.com']);
    if (!allowedHosts.has(parsed.hostname.toLowerCase())) {
        return null;
    }

    const fileIdMatch =
        rawUrl.match(/\/d\/([a-zA-Z0-9_-]+)/) ||
        rawUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/);

    if (!fileIdMatch) {
        return null;
    }

    return `https://drive.google.com/uc?id=${fileIdMatch[1]}&export=download`;
}

/**
 * Safely extract and parse a JSON object from an LLM response string.
 */
function extractJsonObject(rawResponseText) {
    if (typeof rawResponseText !== 'string' || !rawResponseText.trim()) {
        throw new AppError(502, 'AI model returned an empty response.', { code: 'INVALID_AI_RESPONSE' });
    }

    const stripped = rawResponseText.replace(/```json/gi, '').replace(/```/g, '').trim();

    const candidates = [stripped];
    const firstBrace = stripped.indexOf('{');
    const lastBrace = stripped.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
        candidates.push(stripped.slice(firstBrace, lastBrace + 1));
    }

    for (const candidate of candidates) {
        try {
            const parsed = JSON.parse(candidate);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return parsed;
            }
        } catch {
            // try next candidate
        }
    }

    throw new AppError(502, 'AI model returned malformed JSON that could not be parsed.', {
        code: 'INVALID_AI_JSON'
    });
}

/**
 * Validate and normalize extracted certificate data with Zod.
 */
function validateCertificatePayload(rawPayload, driveLink) {
    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        throw new AppError(502, 'Extracted certificate data must be a JSON object.', {
            code: 'INVALID_EXTRACTION_SCHEMA'
        });
    }

    const parsed = CertificateRecordSchema.safeParse({
        ...rawPayload,
        Google_Drive_Link: driveLink || rawPayload.Google_Drive_Link || 'N/A'
    });

    if (!parsed.success) {
        throw new AppError(502, 'Extracted certificate JSON failed schema validation.', {
            code: 'INVALID_EXTRACTION_SCHEMA',
            details: parsed.error.flatten()
        });
    }

    const result = { ...parsed.data };
    CERTIFICATE_FIELDS.forEach((field) => {
        if (!result[field]) {
            result[field] = 'N/A';
        }
    });

    const meaningfulFields = ['Name_of_Student', 'Activity_Event', 'Details', 'Organized_by'].filter(
        (key) => result[key] !== 'N/A'
    );
    if (meaningfulFields.length === 0) {
        throw new AppError(422, 'Could not extract any meaningful certificate fields from the response.', {
            code: 'EMPTY_EXTRACTION'
        });
    }

    return result;
}

function normalizeValue(value) {
    if (!value) return '';
    const cleaned = String(value).trim().replace(/\s+/g, ' ').toLowerCase();
    return cleaned === 'n/a' ? '' : cleaned;
}

function buildRecordFingerprint(record) {
    const parts = [
        normalizeValue(record.Name_of_Student),
        normalizeValue(record.Activity_Event),
        normalizeValue(record.Organized_by),
        normalizeValue(record.From_Date),
        normalizeValue(record.To_Date),
        normalizeValue(record.Achievement)
    ];
    return parts.join('|');
}

/**
 * Detect whether a newly extracted certificate matches an existing record.
 */
function findDuplicateRecord(candidate, existingRecords = []) {
    if (!candidate || !Array.isArray(existingRecords) || existingRecords.length === 0) {
        return { isDuplicate: false, matchReason: null, existingRecord: null };
    }

    const candidateHash = candidate.file_hash || candidate.fileHash || null;
    if (candidateHash) {
        const hashMatch = existingRecords.find(
            (record) => (record.file_hash || record.fileHash) === candidateHash
        );
        if (hashMatch) {
            return {
                isDuplicate: true,
                matchReason: 'Exact same certificate file was already processed.',
                existingRecord: hashMatch
            };
        }
    }

    const candidateDriveLink = normalizeValue(candidate.Google_Drive_Link);
    if (candidateDriveLink) {
        const driveMatch = existingRecords.find(
            (record) => normalizeValue(record.Google_Drive_Link) === candidateDriveLink
        );
        if (driveMatch) {
            return {
                isDuplicate: true,
                matchReason: 'Matching Google Drive link already exists.',
                existingRecord: driveMatch
            };
        }
    }

    const candidateName = normalizeValue(candidate.Name_of_Student);
    const candidateOrg = normalizeValue(candidate.Organized_by);
    const candidateEvent = normalizeValue(candidate.Activity_Event);
    if (candidateName && (candidateOrg || candidateEvent)) {
        const candidateFingerprint = buildRecordFingerprint(candidate);
        const fingerprintMatch = existingRecords.find(
            (record) => buildRecordFingerprint(record) === candidateFingerprint
        );
        if (fingerprintMatch) {
            return {
                isDuplicate: true,
                matchReason: 'A certificate with the same student, event, organizer, dates, and achievement already exists.',
                existingRecord: fingerprintMatch
            };
        }
    }

    return { isDuplicate: false, matchReason: null, existingRecord: null };
}

/**
 * Compute field-level confidence, missing fields, and human-review flag based on OCR evidence.
 */
function assessExtractionQuality(record, ocrText = '') {
    const normalizedOcr = String(ocrText || '').toLowerCase();
    const coreFields = ['Name_of_Student', 'Activity_Event', 'Organized_by', 'From_Date'];
    const secondaryFields = ['Details', 'To_Date', 'Venue', 'Level', 'Achievement', 'Domain', 'Proficiency'];
    const allChecked = [...coreFields, ...secondaryFields];

    const missingFields = [];
    const fieldConfidence = {};
    let weightedSum = 0;
    let totalWeight = 0;

    for (const field of allChecked) {
        const weight = coreFields.includes(field) ? 2 : 1;
        totalWeight += weight;

        const value = record?.[field];
        const normVal = normalizeValue(value);

        if (!normVal) {
            missingFields.push(field);
            fieldConfidence[field] = 0;
            continue;
        }

        let score = 0.72;
        if (normalizedOcr) {
            const tokens = normVal.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
            if (tokens.length > 0) {
                const hits = tokens.filter((t) => normalizedOcr.includes(t)).length;
                const overlap = hits / tokens.length;
                score = overlap >= 0.5 ? 0.95 : overlap > 0 ? 0.82 : 0.7;
            }
        }

        fieldConfidence[field] = Number(score.toFixed(2));
        weightedSum += weight * score;
    }

    const confidenceScore = totalWeight > 0 ? Number((weightedSum / totalWeight).toFixed(2)) : 0;
    const needsReview =
        confidenceScore < 0.7 ||
        !normalizeValue(record?.Name_of_Student) ||
        !normalizeValue(record?.Organized_by);

    return {
        confidenceScore,
        needsReview,
        missingFields,
        fieldConfidence
    };
}

module.exports = {
    CERTIFICATE_FIELDS,
    ALLOWED_MIME_TYPES,
    ALLOWED_EXTENSIONS,
    AppError,
    CertificateRecordSchema,
    validateFileType,
    detectFileSignature,
    computeFileHash,
    validateFileOnDisk,
    getDriveDownloadUrl,
    extractJsonObject,
    validateCertificatePayload,
    buildRecordFingerprint,
    findDuplicateRecord,
    assessExtractionQuality
};
