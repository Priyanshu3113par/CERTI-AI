const { createCertificateRepository } = require('../repositories/certificate.repository');

/**
 * Compute live operational & engineering metrics from stored certificates and AI jobs.
 */
async function computeOperationalMetrics(deps = {}) {
    const repo = deps.repository || createCertificateRepository(deps);
    const [records, jobs] = await Promise.all([repo.listCertificates(), repo.listJobs()]);

    const totalRecords = records.length;
    const reviewFlagged = records.filter((r) => Boolean(r.needs_review)).length;
    const humanReviewRate = totalRecords > 0 ? Number((reviewFlagged / totalRecords).toFixed(4)) : 0;

    const completedJobs = jobs.filter((j) => j.status === 'completed');
    const failedJobs = jobs.filter((j) => j.status === 'failed');
    const recoveredJobs = completedJobs.filter((j) => (j.attempts || 1) > 1).length;
    const totalJobs = jobs.length;

    const successRate = totalJobs > 0 ? Number((completedJobs.length / totalJobs).toFixed(4)) : 1;
    const failureRecoveryRate =
        failedJobs.length + recoveredJobs > 0
            ? Number((recoveredJobs / (failedJobs.length + recoveredJobs)).toFixed(4))
            : 1;

    return {
        totalCertificates: totalRecords,
        humanReviewCount: reviewFlagged,
        humanReviewRate,
        totalJobs,
        completedJobs: completedJobs.length,
        failedJobs: failedJobs.length,
        jobSuccessRate: successRate,
        failureRecoveryRate,
        estimatedCostPerDocumentUsd: 0.00133
    };
}

module.exports = {
    computeOperationalMetrics
};
