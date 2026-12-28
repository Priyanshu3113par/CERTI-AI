const fs = require('fs');
const ExcelJS = require('exceljs');
const { getEnv } = require('../config/env');
const { createCertificateRepository } = require('../repositories/certificate.repository');
const excelService = require('../services/excel.service');
const { computeOperationalMetrics } = require('../services/metrics.service');
const { AppError } = require('../services/validation.service');

function createCertificateController(deps = {}) {
    const excel = deps.excelService || excelService;
    const resolveEnv = () => deps.env || getEnv();
    const getRepo = () => deps.repository || createCertificateRepository({ env: resolveEnv(), excelService: excel });

    async function listRecords(req, res, next) {
        try {
            const filters = {};
            if (req.query?.status) filters.status = req.query.status;
            if (req.query?.needsReview !== undefined) {
                filters.needsReview = req.query.needsReview === 'true';
            }
            const records = await getRepo().listCertificates(filters);
            res.json(records);
        } catch (error) {
            next(error);
        }
    }

    async function getReviewQueue(_req, res, next) {
        try {
            const records = await getRepo().listCertificates({ needsReview: true });
            res.json(records);
        } catch (error) {
            next(error);
        }
    }

    async function getCertificateById(req, res, next) {
        try {
            const record = await getRepo().getCertificateById(req.params.id);
            if (!record) {
                throw new AppError(404, 'Certificate not found.', { code: 'NOT_FOUND' });
            }
            res.json(record);
        } catch (error) {
            next(error);
        }
    }

    async function reviewCertificate(req, res, next) {
        try {
            const { status, corrections } = req.body || {};
            const allowedStatuses = new Set(['approved', 'rejected', 'pending_review']);
            if (status && !allowedStatuses.has(status)) {
                throw new AppError(400, 'Invalid review status.', { code: 'INVALID_STATUS' });
            }

            const updated = await getRepo().reviewCertificate(req.params.id, {
                status: status || 'approved',
                corrections: corrections && typeof corrections === 'object' ? corrections : {},
                actorId: req.user?.email || 'reviewer'
            });

            if (!updated) {
                throw new AppError(404, 'Certificate not found.', { code: 'NOT_FOUND' });
            }
            res.json({ message: 'Certificate review saved.', data: updated });
        } catch (error) {
            next(error);
        }
    }

    async function listJobs(_req, res, next) {
        try {
            const jobs = await getRepo().listJobs();
            res.json(jobs);
        } catch (error) {
            next(error);
        }
    }

    function downloadExcel(_req, res) {
        const env = resolveEnv();
        const excelPath = env.paths.excelFilePath;
        if (fs.existsSync(excelPath)) {
            return res.download(excelPath, 'certificates.xlsx');
        }
        return res.status(404).send('Excel file not found. Process a certificate first.');
    }

    async function exportFilteredExcel(req, res, next) {
        try {
            const records = await getRepo().listCertificates();
            const queryDomain = String(req.body?.domain || req.query?.domain || '').toLowerCase();
            const queryKeyword = String(req.body?.keyword || req.query?.keyword || '').toLowerCase();

            const filtered = records.filter((rec) => {
                if (queryDomain && !String(rec.Domain || '').toLowerCase().includes(queryDomain)) {
                    return false;
                }
                if (queryKeyword) {
                    const haystack = `${rec.Name_of_Student} ${rec.Activity_Event} ${rec.Details} ${rec.Organized_by} ${rec.Domain}`.toLowerCase();
                    if (!haystack.includes(queryKeyword)) return false;
                }
                return true;
            });

            const workbook = new ExcelJS.Workbook();
            const worksheet = workbook.addWorksheet('Filtered Certificates');
            worksheet.columns = excelService.EXCEL_COLUMNS;

            filtered.forEach((rec, idx) => {
                worksheet.addRow([
                    idx + 1,
                    rec.Name_of_Student,
                    rec.Activity_Event,
                    rec.Details,
                    rec.Organized_by,
                    rec.From_Date,
                    rec.To_Date,
                    rec.Venue,
                    rec.Level,
                    rec.Google_Drive_Link,
                    rec.Achievement,
                    rec.Domain,
                    rec.Proficiency
                ]);
            });

            const buffer = await workbook.xlsx.writeBuffer();
            res.setHeader(
                'Content-Type',
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            );
            res.setHeader('Content-Disposition', 'attachment; filename="filtered_certificates.xlsx"');
            res.send(Buffer.from(buffer));
        } catch (error) {
            next(error);
        }
    }

    async function getAnalyticsSummary(_req, res, next) {
        try {
            const records = await getRepo().listCertificates();

            const students = new Set();
            const domainCounts = {};
            const levelCounts = {};
            let pendingReviewCount = 0;

            for (const record of records) {
                if (record.Name_of_Student && record.Name_of_Student !== 'N/A') {
                    students.add(record.Name_of_Student);
                }
                const domain = record.Domain || 'N/A';
                domainCounts[domain] = (domainCounts[domain] || 0) + 1;

                const level = record.Level || 'N/A';
                levelCounts[level] = (levelCounts[level] || 0) + 1;

                if (record.needs_review) {
                    pendingReviewCount++;
                }
            }

            res.json({
                totalCertificates: records.length,
                totalStudents: students.size,
                pendingReviewCount,
                domainCounts,
                levelCounts
            });
        } catch (error) {
            next(error);
        }
    }

    async function getOperationalMetrics(_req, res, next) {
        try {
            const metrics = await computeOperationalMetrics({
                env: resolveEnv(),
                repository: getRepo()
            });
            res.json(metrics);
        } catch (error) {
            next(error);
        }
    }

    return {
        listRecords,
        getReviewQueue,
        getCertificateById,
        reviewCertificate,
        listJobs,
        downloadExcel,
        exportFilteredExcel,
        getAnalyticsSummary,
        getOperationalMetrics
    };
}

module.exports = {
    createCertificateController
};
