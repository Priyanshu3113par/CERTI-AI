const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getEnv, ensureDirectories } = require('../config/env');
const { getPool, isDatabaseConfigured } = require('../config/database');
const excelService = require('../services/excel.service');

function normalizeStudentKey(name) {
    if (!name || String(name).trim().toLowerCase() === 'n/a') {
        return 'unknown-student';
    }
    return String(name).trim().toLowerCase().replace(/\s+/g, ' ');
}

function readJsonMetadata(metaPath) {
    if (!fs.existsSync(metaPath)) {
        return { certificates: [], jobs: [], auditLogs: [] };
    }
    try {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        return {
            certificates: Array.isArray(parsed.certificates) ? parsed.certificates : [],
            jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
            auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : []
        };
    } catch {
        return { certificates: [], jobs: [], auditLogs: [] };
    }
}

function writeJsonMetadata(metaPath, data) {
    const dir = path.dirname(metaPath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(metaPath, JSON.stringify(data, null, 2), 'utf8');
}

function toLegacyRecord(cert) {
    return {
        id: cert.id || null,
        Sl_No: cert.slNo ?? cert.Sl_No ?? null,
        Name_of_Student: cert.Name_of_Student || cert.student_name || 'N/A',
        Activity_Event: cert.Activity_Event || cert.activity_event || 'N/A',
        Details: cert.Details || cert.details || 'N/A',
        Organized_by: cert.Organized_by || cert.organized_by || 'N/A',
        From_Date: cert.From_Date || cert.from_date || 'N/A',
        To_Date: cert.To_Date || cert.to_date || 'N/A',
        Venue: cert.Venue || cert.venue || 'N/A',
        Level: cert.Level || cert.level || 'N/A',
        Google_Drive_Link: cert.Google_Drive_Link || cert.google_drive_link || 'N/A',
        Achievement: cert.Achievement || cert.achievement || 'N/A',
        Domain: cert.Domain || cert.domain || 'N/A',
        Proficiency: cert.Proficiency || cert.proficiency || 'N/A',
        status: cert.status || 'pending_review',
        confidence_score: cert.confidence_score ?? cert.confidenceScore ?? null,
        needs_review: cert.needs_review ?? cert.needsReview ?? false,
        missing_fields: cert.missing_fields ?? cert.missingFields ?? [],
        file_hash: cert.file_hash ?? cert.fileHash ?? null,
        created_at: cert.created_at || cert.createdAt || null
    };
}

/**
 * Unified certificate repository supporting PostgreSQL (primary when DATABASE_URL is set)
 * and Excel + sidecar JSON metadata fallback for local/test environments without PostgreSQL.
 */
function createCertificateRepository(deps = {}) {
    const resolveEnv = () => deps.env || getEnv();
    const excel = deps.excelService || excelService;

    function getSidecarPath() {
        const env = resolveEnv();
        ensureDirectories(env.paths);
        return path.join(env.paths.downloadDir, 'metadata_store.json');
    }

    async function listCertificates(filters = {}) {
        const env = resolveEnv();
        if (isDatabaseConfigured(env)) {
            const pool = deps.pool || getPool(env);
            const clauses = [];
            const params = [];

            if (filters.status) {
                params.push(filters.status);
                clauses.push(`c.status = $${params.length}`);
            }
            if (filters.needsReview !== undefined) {
                params.push(Boolean(filters.needsReview));
                clauses.push(`c.needs_review = $${params.length}`);
            }

            const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
            const res = await pool.query(
                `SELECT c.*, s.name AS student_name
                 FROM certificates c
                 LEFT JOIN students s ON s.id = c.student_id
                 ${whereSql}
                 ORDER BY c.created_at ASC`,
                params
            );

            return res.rows.map((row, idx) =>
                toLegacyRecord({
                    ...row,
                    Sl_No: idx + 1,
                    Name_of_Student: row.student_name || 'N/A'
                })
            );
        }

        const excelRecords = await excel.getAllRecords(env.paths.excelFilePath);
        const sidecar = readJsonMetadata(getSidecarPath());
        const bySlNo = new Map(sidecar.certificates.map((c) => [c.Sl_No, c]));

        const merged = excelRecords.map((rec) => {
            const meta = bySlNo.get(rec.Sl_No) || {};
            return toLegacyRecord({
                ...meta,
                ...rec,
                id: meta.id || `excel-${rec.Sl_No}`
            });
        });

        return merged.filter((item) => {
            if (filters.status && item.status !== filters.status) return false;
            if (filters.needsReview !== undefined && Boolean(item.needs_review) !== Boolean(filters.needsReview)) {
                return false;
            }
            return true;
        });
    }

    async function getCertificateById(id) {
        const all = await listCertificates();
        return all.find((c) => c.id === id) || null;
    }

    async function saveCertificateExtraction({
        parsedData,
        ocrText,
        parserUsed,
        modelName,
        promptVersion,
        quality,
        filePath,
        fileHash,
        latencyMs
    }) {
        const env = resolveEnv();
        const status = quality?.needsReview ? 'pending_review' : 'approved';
        const missingFields = quality?.missingFields || [];
        const confidenceScore = quality?.confidenceScore ?? 0.5;
        const fieldConfidence = quality?.fieldConfidence || {};

        if (isDatabaseConfigured(env)) {
            const pool = deps.pool || getPool(env);
            const client = await pool.connect();
            try {
                await client.query('BEGIN');
                const studentName = parsedData.Name_of_Student || 'N/A';
                const normName = normalizeStudentKey(studentName);

                const studentRes = await client.query(
                    `INSERT INTO students (name, normalized_name)
                     VALUES ($1, $2)
                     ON CONFLICT (normalized_name) DO UPDATE SET name = EXCLUDED.name
                     RETURNING id`,
                    [studentName, normName]
                );
                const studentId = studentRes.rows[0].id;

                const title =
                    parsedData.Details && parsedData.Details !== 'N/A'
                        ? parsedData.Details
                        : parsedData.Activity_Event;

                const certRes = await client.query(
                    `INSERT INTO certificates (
                        student_id, title, activity_event, details, organized_by,
                        from_date, to_date, venue, level, achievement, domain, proficiency,
                        google_drive_link, file_path, file_hash, status, confidence_score,
                        needs_review, missing_fields
                    ) VALUES (
                        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19
                    ) RETURNING *`,
                    [
                        studentId,
                        title,
                        parsedData.Activity_Event,
                        parsedData.Details,
                        parsedData.Organized_by,
                        parsedData.From_Date,
                        parsedData.To_Date,
                        parsedData.Venue,
                        parsedData.Level,
                        parsedData.Achievement,
                        parsedData.Domain,
                        parsedData.Proficiency,
                        parsedData.Google_Drive_Link,
                        filePath || null,
                        fileHash || null,
                        status,
                        confidenceScore,
                        Boolean(quality?.needsReview),
                        JSON.stringify(missingFields)
                    ]
                );
                const certRow = certRes.rows[0];

                await client.query(
                    `INSERT INTO extraction_results (
                        certificate_id, ocr_text, raw_json, normalized_json,
                        parser_used, model_name, prompt_version, field_confidence, latency_ms
                    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
                    [
                        certRow.id,
                        ocrText,
                        JSON.stringify(parsedData),
                        JSON.stringify(parsedData),
                        parserUsed,
                        modelName || null,
                        promptVersion || 'v2.0.0',
                        JSON.stringify(fieldConfidence),
                        latencyMs || null
                    ]
                );

                await client.query(
                    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details)
                     VALUES ($1, $2, $3, $4, $5)`,
                    [
                        'system',
                        'certificate.extracted',
                        'certificate',
                        certRow.id,
                        JSON.stringify({ parserUsed, confidenceScore, status })
                    ]
                );

                await client.query('COMMIT');
                return toLegacyRecord({ ...certRow, Name_of_Student: studentName });
            } catch (err) {
                await client.query('ROLLBACK');
                throw err;
            } finally {
                client.release();
            }
        }

        // Excel + sidecar metadata mode
        const { slNo } = await excel.appendRecord(parsedData, env.paths.excelFilePath);
        const sidecarPath = getSidecarPath();
        const sidecar = readJsonMetadata(sidecarPath);
        const id = crypto.randomUUID();
        const entry = {
            id,
            Sl_No: slNo,
            ...parsedData,
            ocr_text: ocrText,
            parser_used: parserUsed,
            model_name: modelName || null,
            prompt_version: promptVersion || 'v2.0.0',
            field_confidence: fieldConfidence,
            status,
            confidence_score: confidenceScore,
            needs_review: Boolean(quality?.needsReview),
            missing_fields: missingFields,
            file_path: filePath || null,
            file_hash: fileHash || null,
            created_at: new Date().toISOString()
        };

        sidecar.certificates.push(entry);
        sidecar.auditLogs.push({
            id: crypto.randomUUID(),
            actor_id: 'system',
            action: 'certificate.extracted',
            entity_type: 'certificate',
            entity_id: id,
            details: { parserUsed, confidenceScore, status },
            created_at: new Date().toISOString()
        });
        writeJsonMetadata(sidecarPath, sidecar);

        return toLegacyRecord(entry);
    }

    async function reviewCertificate(id, { status, corrections = {}, actorId = 'reviewer' }) {
        const env = resolveEnv();
        if (isDatabaseConfigured(env)) {
            const pool = deps.pool || getPool(env);
            const existing = await getCertificateById(id);
            if (!existing) return null;

            const merged = { ...existing, ...corrections };
            const res = await pool.query(
                `UPDATE certificates
                 SET activity_event = $1,
                     details = $2,
                     organized_by = $3,
                     from_date = $4,
                     to_date = $5,
                     venue = $6,
                     level = $7,
                     achievement = $8,
                     domain = $9,
                     proficiency = $10,
                     status = $11,
                     needs_review = $12,
                     reviewed_by = $13,
                     reviewed_at = NOW(),
                     updated_at = NOW()
                 WHERE id = $14
                 RETURNING *`,
                [
                    merged.Activity_Event,
                    merged.Details,
                    merged.Organized_by,
                    merged.From_Date,
                    merged.To_Date,
                    merged.Venue,
                    merged.Level,
                    merged.Achievement,
                    merged.Domain,
                    merged.Proficiency,
                    status || 'approved',
                    status === 'pending_review',
                    actorId,
                    id
                ]
            );

            await pool.query(
                `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details)
                 VALUES ($1, $2, $3, $4, $5)`,
                [actorId, 'certificate.reviewed', 'certificate', id, JSON.stringify({ status, corrections })]
            );

            return toLegacyRecord({ ...res.rows[0], Name_of_Student: merged.Name_of_Student });
        }

        const sidecarPath = getSidecarPath();
        const sidecar = readJsonMetadata(sidecarPath);
        let idx = sidecar.certificates.findIndex((c) => c.id === id || `excel-${c.Sl_No}` === id);

        if (idx === -1) {
            const all = await listCertificates();
            const found = all.find((c) => c.id === id);
            if (!found) return null;
            sidecar.certificates.push({ ...found });
            idx = sidecar.certificates.length - 1;
        }

        sidecar.certificates[idx] = {
            ...sidecar.certificates[idx],
            ...corrections,
            status: status || 'approved',
            needs_review: status === 'pending_review',
            reviewed_by: actorId,
            reviewed_at: new Date().toISOString()
        };
        sidecar.auditLogs.push({
            id: crypto.randomUUID(),
            actor_id: actorId,
            action: 'certificate.reviewed',
            entity_type: 'certificate',
            entity_id: id,
            details: { status, corrections },
            created_at: new Date().toISOString()
        });
        writeJsonMetadata(sidecarPath, sidecar);

        return toLegacyRecord(sidecar.certificates[idx]);
    }

    async function recordJob(job) {
        const env = resolveEnv();
        if (isDatabaseConfigured(env)) {
            const pool = deps.pool || getPool(env);
            const res = await pool.query(
                `INSERT INTO ai_jobs (job_type, status, certificate_id, payload, result, error_message, attempts)
                 VALUES ($1,$2,$3,$4,$5,$6,$7)
                 RETURNING *`,
                [
                    job.jobType || 'extract',
                    job.status || 'completed',
                    job.certificateId || null,
                    JSON.stringify(job.payload || {}),
                    job.result ? JSON.stringify(job.result) : null,
                    job.errorMessage || null,
                    job.attempts ?? 1
                ]
            );
            return res.rows[0];
        }

        const sidecarPath = getSidecarPath();
        const sidecar = readJsonMetadata(sidecarPath);
        const entry = {
            id: job.id || crypto.randomUUID(),
            job_type: job.jobType || 'extract',
            status: job.status || 'completed',
            certificate_id: job.certificateId || null,
            payload: job.payload || {},
            result: job.result || null,
            error_message: job.errorMessage || null,
            attempts: job.attempts ?? 1,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
        };
        sidecar.jobs.unshift(entry);
        sidecar.jobs = sidecar.jobs.slice(0, 100);
        writeJsonMetadata(sidecarPath, sidecar);
        return entry;
    }

    async function listJobs() {
        const env = resolveEnv();
        if (isDatabaseConfigured(env)) {
            const pool = deps.pool || getPool(env);
            const res = await pool.query('SELECT * FROM ai_jobs ORDER BY created_at DESC LIMIT 50');
            return res.rows;
        }
        return readJsonMetadata(getSidecarPath()).jobs;
    }

    return {
        listCertificates,
        getCertificateById,
        saveCertificateExtraction,
        reviewCertificate,
        recordJob,
        listJobs
    };
}

module.exports = {
    normalizeStudentKey,
    createCertificateRepository
};
