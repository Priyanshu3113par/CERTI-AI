const extractionService = require('../services/extraction.service');

function createExtractionController(deps = {}) {
    const service = deps.extractionService || extractionService;

    async function extractCertificate(req, res, next) {
        try {
            const allowDuplicate =
                req.body?.allowDuplicate === true || req.body?.allowDuplicate === 'true';

            const result = await service.processCertificateExtraction(
                {
                    file: req.file,
                    driveLink: req.body?.driveLink,
                    allowDuplicate
                },
                deps
            );

            res.json({
                message: result.message,
                data: result.data,
                rawText: result.rawText
            });
        } catch (error) {
            next(error);
        }
    }

    return {
        extractCertificate
    };
}

module.exports = {
    createExtractionController
};
